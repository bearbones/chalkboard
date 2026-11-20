// kv-roofline: Interactive log-log hardware Roofline comparing Prefill and Decode
// operating points across GPU profile, precision, batch size B, context length T,
// and GQA ratio (H / n_kv).

import { frame, slider, segmented, readout } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { rooflineMetrics, decodeBatchSweep } from '../../sims/inference.js';

const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const BATCH_SWEEP = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
const X_MIN = 0.25;
const X_MAX = 1e6;
const Y_MIN = 1;
const Y_MAX = 4000;

const PRESETS = {
  default: { gpu: 'h100-sxm', precision: 'bf16', nKv: '8', B: 1, T: 4096 },
  'decode-starved': { gpu: 'h100-sxm', precision: 'bf16', nKv: '32', B: 1, T: 4096 },
  batched: { gpu: 'h100-sxm', precision: 'fp8', nKv: '8', B: 64, T: 4096 },
};

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

function fmtRate(tokPerSec) {
  if (tokPerSec >= 1e6) return `${(tokPerSec / 1e6).toFixed(2)}M tok/s`;
  if (tokPerSec >= 1e3) return `${(tokPerSec / 1e3).toFixed(1)}k tok/s`;
  return `${Math.round(tokPerSec)} tok/s`;
}

export function mountKvRoofline(fig, { signal }) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'Hardware roofline: Prefill vs. autoregressive Decode (Llama-3 8B class)', wide: true });

  const plot = new Plot(f.stage, {
    x: { label: 'Arithmetic intensity I (FLOP / byte)', log: true, min: X_MIN, max: X_MAX },
    y: { label: 'Attained performance (TFLOP / s)', log: true, min: Y_MIN, max: Y_MAX },
    aspect: 1.85,
    minHeight: 230,
    maxHeight: 440,
    label: 'Log-log roofline showing memory-bandwidth slope, compute ceiling, hardware ridge point, and Prefill vs Decode operating points',
  });

  // Pre-allocated typed arrays for Roofline ceiling (3 segments) and operating points.
  const roofX = new Float64Array(3);
  const roofY = new Float64Array(3);
  const decX = new Float64Array(1);
  const decY = new Float64Array(1);
  const preX = new Float64Array(1);
  const preY = new Float64Array(1);

  const gpuCtl = segmented(f.controls, {
    label: 'GPU',
    options: [
      ['h100-sxm', 'H100 SXM'],
      ['a100-80gb', 'A100 80 GB'],
    ],
    value: p.gpu,
    onChange: () => update(),
  });
  const precCtl = segmented(f.controls, {
    label: 'Precision',
    options: [
      ['bf16', 'BF16 (2 B)'],
      ['fp8', 'FP8 (1 B)'],
    ],
    value: p.precision,
    onChange: () => update(),
  });
  const gqaCtl = segmented(f.controls, {
    label: 'KV heads (GQA)',
    options: [
      ['32', 'MHA (32 KV)'],
      ['8', 'GQA-8 (4×)'],
      ['4', 'GQA-4 (8×)'],
      ['1', 'MQA (32×)'],
    ],
    value: p.nKv,
    onChange: () => update(),
  });
  const batchCtl = slider(f.controls, {
    label: 'Batch size B',
    min: 1,
    max: 256,
    log: true,
    value: p.B,
    fmt: (v) => String(Math.max(1, Math.round(v))),
    onInput: () => update(),
  });
  const seqCtl = slider(f.controls, {
    label: 'Context length T',
    min: 256,
    max: 32768,
    log: true,
    value: p.T,
    fmt: (v) => `${Math.round(v).toLocaleString('en-US')} tok`,
    onInput: () => update(),
  });

  const rdRidge = readout(f.readouts, { label: 'ridge point I*' });
  const rdDecode = readout(f.readouts, { label: 'decode (I / rate)' });
  const rdPrefill = readout(f.readouts, { label: 'prefill (I / rate)' });
  const rdUtil = readout(f.readouts, { label: 'decode compute util' });
  const rdVram = readout(f.readouts, { label: 'VRAM (weights + KV)' });

  let lastStatus = '';

  function update() {
    const gpu = gpuCtl.value;
    const precision = precCtl.value;
    const nKv = Number(gqaCtl.value);
    const B = Math.max(1, Math.round(batchCtl.value));
    const T = Math.max(256, Math.round(seqCtl.value));

    const opts = { gpu, precision, B, T, nKv, H: 32 };
    const m = rooflineMetrics(opts);
    const sweep = decodeBatchSweep(opts, BATCH_SWEEP);

    const bwTB = m.bandwidthBytesPerSec / 1e12;
    const peakTF = m.peakFlops / 1e12;

    roofX[0] = X_MIN;
    roofY[0] = Math.max(Y_MIN * 0.2, X_MIN * bwTB);
    roofX[1] = m.ridgePoint;
    roofY[1] = peakTF;
    roofX[2] = X_MAX;
    roofY[2] = peakTF;

    decX[0] = Math.min(Math.max(m.decode.intensity, X_MIN), X_MAX);
    decY[0] = Math.max(m.decode.attainedTflops, Y_MIN);
    preX[0] = Math.min(Math.max(m.prefill.intensity, X_MIN), X_MAX);
    preY[0] = Math.max(m.prefill.attainedTflops, Y_MIN);

    plot.draw(
      [
        { x: roofX, y: roofY, color: 'ink', width: 2.5, label: 'Hardware roofline' },
        { x: sweep.intensities, y: sweep.attainedTflops, color: 's2', dash: [5, 4], width: 1.8, label: 'Decode batch sweep (B = 1…512)' },
        { x: decX, y: decY, color: 's1', width: 0, points: 6, label: 'Decode point' },
        { x: preX, y: preY, color: 's3', width: 0, points: 6, label: 'Prefill point' },
      ],
      {
        under(ctx, tx, ty, area, pal) {
          const rx = tx(m.ridgePoint);
          ctx.fillStyle = pal.css('bad', 0.05);
          ctx.fillRect(area.x0, area.y0, Math.max(0, rx - area.x0), area.y1 - area.y0);
          ctx.strokeStyle = pal.css('muted', 0.65);
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(rx, area.y0);
          ctx.lineTo(rx, area.y1);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = pal.css('muted');
          ctx.font = `11px ${FONT}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(`Memory-bound (I < ${Math.round(m.ridgePoint)})`, area.x0 + 8, area.y0 + 6);
          ctx.textAlign = 'right';
          ctx.fillText('Compute-bound', area.x1 - 8, area.y0 + 6);
        },
        extra(ctx, tx, ty, area, pal) {
          // Decode marker (filled circle + label)
          const dx = tx(decX[0]);
          const dy = ty(decY[0]);
          ctx.fillStyle = pal.css('s1');
          ctx.strokeStyle = pal.css('board');
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(dx, dy, 6.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = pal.css('ink');
          ctx.font = `700 11.5px ${FONT}`;
          ctx.textAlign = dx > area.x1 - 90 ? 'right' : 'left';
          ctx.textBaseline = dy > area.y1 - 24 ? 'bottom' : 'middle';
          ctx.fillText(`Decode (B=${B})`, dx + (dx > area.x1 - 90 ? -10 : 10), dy - (dy > area.y1 - 24 ? 10 : 0));

          // Prefill marker (diamond + label so shape differs from Decode)
          const px = tx(preX[0]);
          const py = ty(preY[0]);
          ctx.fillStyle = pal.css('s3');
          ctx.strokeStyle = pal.css('board');
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px, py - 8);
          ctx.lineTo(px + 8, py);
          ctx.lineTo(px, py + 8);
          ctx.lineTo(px - 8, py);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = pal.css('ink');
          ctx.textAlign = px > area.x1 - 95 ? 'right' : 'left';
          ctx.textBaseline = 'top';
          ctx.fillText('Prefill', px + (px > area.x1 - 95 ? -11 : 11), py + 9);
        },
      },
    );

    const decBound = m.decode.bottleneck;
    const preBound = m.prefill.bottleneck;
    const utilPct = m.decode.utilisation * 100;
    const vramGb = m.totalVramBytes / 1e9;
    const capGb = m.vramBytes / 1e9;

    rdRidge.set(`${Math.round(m.ridgePoint)} FLOP/B`);
    rdDecode.set(`${m.decode.intensity.toFixed(1)} FLOP/B · ${fmtRate(m.decode.tokensPerSec)}`, decBound === 'memory-bound' ? 'bad' : 'good');
    rdPrefill.set(`${Math.round(m.prefill.intensity).toLocaleString('en-US')} FLOP/B · ${fmtRate(m.prefill.tokensPerSec)}`, preBound === 'compute-bound' ? 'good' : '');
    rdUtil.set(`${utilPct < 1 ? utilPct.toFixed(2) : utilPct.toFixed(1)}% (${decBound})`, utilPct < 10 ? 'bad' : 'good');
    rdVram.set(`${vramGb.toFixed(1)} / ${capGb.toFixed(0)} GB${m.exceedsVram ? ' OOM' : ''}`, m.exceedsVram ? 'bad' : '');

    let msg;
    if (m.exceedsVram) {
      msg = `VRAM overflow: ${(m.weightBytes / 1e9).toFixed(1)} GB weights + ${(m.kvBytes / 1e9).toFixed(1)} GB KV cache = ${vramGb.toFixed(1)} GB exceeds ${capGb.toFixed(0)} GB. Switch to GQA/FP8 or shrink batch B.`;
    } else if (B === 1) {
      msg = `Batch-1 decode is deeply memory-bound at I = ${m.decode.intensity.toFixed(2)} FLOP/B (${utilPct.toFixed(2)}% GPU compute used), while prefill hits ${Math.round(m.prefill.utilisation * 100)}% compute saturation.`;
    } else {
      msg = `Batch B = ${B} lifts decode to I = ${m.decode.intensity.toFixed(1)} FLOP/B (${fmtRate(m.decode.tokensPerSec)}), bounded asymptotically by KV attention ceiling 2(H/n_kv)/b = ${m.attnKvAsymptote.toFixed(0)} FLOP/B.`;
    }
    if (msg !== lastStatus) f.status.textContent = lastStatus = msg;
  }

  signal?.addEventListener('abort', () => plot.destroy());
  update();
  return () => plot.destroy();
}
