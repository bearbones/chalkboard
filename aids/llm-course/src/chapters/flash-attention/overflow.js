// flash-overflow: interactive demonstration of float16 naive softmax overflow
// past ln(65504) ≈ 11.09, compared against 2-pass max-shifted safe softmax and
// single-pass online softmax (Milakov & Gimelshein 2018).

import { fmt, sci } from '../../kit/dom.js';
import { frame, slider, select, button, readout, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette } from '../../kit/palette.js';
import {
  FP16_MAX,
  FP16_OVERFLOW_LOGIT,
  fp16OverflowCompare,
  sampleOverflowLogits,
} from '../../sims/flash.js';

const PRESETS = {
  default: { scale: 6.0, mode: 'peaked' },
  'fp16-overflow': { scale: 12.5, mode: 'peaked' },
};

const N_LOGITS = 8;
const SWEEP_N = 64;
const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

export function mountFlashOverflow(fig, _ctx) {
  const p = PRESETS[fig.dataset.preset] || PRESETS.default;
  const f = frame(fig, { title: 'Float16 softmax overflow vs. safe & online rescaling', wide: true });
  f.stage.classList.add('cols');

  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const box = canvasBox(left, {
    aspect: 1.25,
    minHeight: 230,
    label: 'Logits against the float16 overflow threshold (11.09) and resulting naive float16 vs. online softmax probabilities',
  });
  const plot = new Plot(right, {
    x: { label: 'logit scale', min: 1, max: 1000, log: true },
    y: { label: 'max prob error', min: 1e-16, max: 10, log: true },
    aspect: 1.25,
    label: 'Max probability error against exact double-precision softmax across logit scales from 1 to 1000',
  });

  // Preallocated scratch buffers (zero per-frame heap churn)
  const logitsBuf = new Float64Array(N_LOGITS);
  const sweepLogits = new Float64Array(N_LOGITS);
  const sweepScale = new Float64Array(SWEEP_N);
  const sweepNaiveErr = new Float64Array(SWEEP_N);
  const sweepOnlineErr = new Float64Array(SWEEP_N);
  for (let k = 0; k < SWEEP_N; k++) {
    sweepScale[k] = 10 ** ((3 * k) / (SWEEP_N - 1));
  }

  const ws = {
    raw: new Float64Array(N_LOGITS),
    naiveExps: new Float64Array(N_LOGITS),
    naiveProbs: new Float64Array(N_LOGITS),
    safeExps: new Float64Array(N_LOGITS),
    safeProbs: new Float64Array(N_LOGITS),
    safeFp16Probs: new Float64Array(N_LOGITS),
    onlineProbs: new Float64Array(N_LOGITS),
    onlineScratch: new Float64Array(N_LOGITS),
  };

  let cur = null;
  let sweepDirty = true;

  const scaleS = slider(f.controls, {
    label: 'logit scale',
    min: 1,
    max: 1000,
    log: true,
    value: p.scale,
    fmt: (v) => (v >= 100 ? v.toFixed(0) : v.toFixed(2)),
    onInput: () => update(),
  });

  const modeSel = select(f.controls, {
    label: 'pattern',
    options: [
      ['peaked', 'Moderate spread'],
      ['spike', 'Single outlier spike'],
      ['negative', 'All negative (underflow)'],
    ],
    value: p.mode,
    onChange: () => {
      sweepDirty = true;
      update();
    },
  });

  button(f.controls, {
    label: 'Safe (6.0)',
    onClick: () => {
      modeSel.set('peaked', { silent: true });
      sweepDirty = true;
      scaleS.set(6.0);
    },
  });
  button(f.controls, {
    label: 'Overflow (12.5)',
    onClick: () => {
      modeSel.set('peaked', { silent: true });
      sweepDirty = true;
      scaleS.set(12.5);
    },
  });
  button(f.controls, {
    label: 'Extreme (1000)',
    onClick: () => {
      modeSel.set('peaked', { silent: true });
      sweepDirty = true;
      scaleS.set(1000);
    },
  });

  const rdMaxLogit = readout(f.readouts, { label: 'max logit' });
  const rdMaxExp = readout(f.readouts, { label: 'fp16 max exp(x)' });
  const rdNaiveSum = readout(f.readouts, { label: 'naive fp16 sum' });
  const rdOnlineSum = readout(f.readouts, { label: 'online softmax sum' });
  const rdDiff = readout(f.readouts, { label: '|online − safe| max' });

  function recomputeSweep() {
    const mode = modeSel.value;
    for (let k = 0; k < SWEEP_N; k++) {
      sampleOverflowLogits(sweepScale[k], { n: N_LOGITS, seed: 11, mode }, sweepLogits);
      const r = fp16OverflowCompare(sweepLogits);
      const ne = r.naive.maxAbsError;
      sweepNaiveErr[k] = Number.isNaN(ne) ? NaN : Math.max(1e-16, ne);
      sweepOnlineErr[k] = Math.max(1e-16, r.online.maxAbsDiffFromSafe);
    }
    sweepDirty = false;
  }

  function update() {
    if (sweepDirty) recomputeSweep();
    sampleOverflowLogits(scaleS.value, { n: N_LOGITS, seed: 11, mode: modeSel.value }, logitsBuf);
    cur = fp16OverflowCompare(logitsBuf, ws);
    draw();
  }

  function drawBars() {
    if (!cur) return;
    const { ctx, width: W, height: H } = box;
    const pal = palette();
    box.clear();

    const padL = 36;
    const padR = 14;
    const padT = 24;
    const midY = Math.round(H * 0.44);
    const padB = 28;
    const plotW = Math.max(40, W - padL - padR);
    const colW = plotW / N_LOGITS;

    // Top panel: logits vs float16 overflow wall (ln 65504 ≈ 11.09)
    const topH = Math.max(40, midY - padT - 12);
    const topBase = padT + topH;
    let maxAbsX = 14;
    for (let i = 0; i < N_LOGITS; i++) {
      const ax = Math.abs(cur.logits[i]);
      if (ax > maxAbsX) maxAbsX = ax;
    }
    const xCeil = maxAbsX * 1.1;

    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = pal.css('muted');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Logits xᵢ vs. fp16 overflow ceiling (11.09)', padL, 5);

    const isNeg = modeSel.value === 'negative';
    const threshVal = isNeg ? -16.6 : FP16_OVERFLOW_LOGIT;
    const yNorm = (v) => topBase - (Math.min(Math.abs(v), xCeil) / xCeil) * topH;

    // Threshold line
    const ty = yNorm(threshVal);
    ctx.strokeStyle = pal.css('bad', 0.8);
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, ty);
    ctx.lineTo(W - padR, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = pal.css('bad');
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(isNeg ? '|x| > 16.6 → exp = 0' : 'ln(65504) ≈ 11.09', W - padR, Math.max(padT + 11, ty - 2));

    // Zero baseline
    ctx.strokeStyle = pal.css('line');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, topBase);
    ctx.lineTo(W - padR, topBase);
    ctx.stroke();

    for (let i = 0; i < N_LOGITS; i++) {
      const bx = padL + i * colW + colW * 0.18;
      const bw = Math.max(6, colW * 0.64);
      const y = yNorm(cur.logits[i]);
      const broken = !Number.isFinite(cur.naive.exps[i]) || cur.naive.underflowed;
      ctx.fillStyle = broken ? pal.css('bad', 0.72) : pal.css('s3', 0.72);
      ctx.fillRect(bx, y, bw, topBase - y);
      if (broken && cur.logits[i] > FP16_OVERFLOW_LOGIT) {
        ctx.fillStyle = pal.css('bad');
        ctx.font = `10px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('∞', bx + bw / 2, Math.max(padT + 10, y - 1));
      }
    }

    // Bottom panel: probabilities (naive fp16 vs online)
    const botTop = midY + 18;
    const botH = Math.max(48, H - botTop - padB);
    const botBase = botTop + botH;

    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = pal.css('muted');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Softmax pᵢ: online (blue) vs. naive fp16 (orange / NaN)', padL, midY + 2);

    ctx.strokeStyle = pal.css('line');
    ctx.beginPath();
    ctx.moveTo(padL, botBase);
    ctx.lineTo(W - padR, botBase);
    ctx.stroke();

    for (let i = 0; i < N_LOGITS; i++) {
      const cx = padL + i * colW;
      const bw = Math.max(4, colW * 0.34);
      const pOn = cur.online.probs[i];
      const pNv = cur.naive.probs[i];

      // Online probability bar (s1)
      const hOn = Math.max(0, Math.min(1, pOn)) * botH;
      ctx.fillStyle = pal.css('s1', 0.9);
      ctx.fillRect(cx + colW * 0.12, botBase - hOn, bw, hOn);

      // Naive fp16 probability bar (s2) or NaN hatch box (bad)
      const nx = cx + colW * 0.14 + bw;
      if (Number.isNaN(pNv)) {
        const boxH = Math.max(16, botH * 0.28);
        ctx.strokeStyle = pal.css('bad');
        ctx.fillStyle = pal.css('bad', 0.18);
        ctx.lineWidth = 1.2;
        ctx.fillRect(nx, botBase - boxH, bw, boxH);
        ctx.strokeRect(nx + 0.5, botBase - boxH + 0.5, bw - 1, boxH - 1);
        ctx.fillStyle = pal.css('bad');
        ctx.font = `9px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (bw >= 12) ctx.fillText('NaN', nx + bw / 2, botBase - boxH / 2);
      } else {
        const hNv = Math.max(0, Math.min(1, pNv)) * botH;
        ctx.fillStyle = pal.css('s2', 0.85);
        ctx.fillRect(nx, botBase - hNv, bw, hNv);
      }

      // Token index label
      ctx.fillStyle = pal.css('muted');
      ctx.font = `10px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`x${i}`, cx + colW / 2, botBase + 5);
    }
  }

  function drawPlot() {
    if (!cur) return;
    const curScale = scaleS.value;
    plot.draw(
      [
        { x: sweepScale, y: sweepNaiveErr, color: 's2', dash: [5, 4], width: 2, label: 'naive fp16 (breaks past 11.09)' },
        { x: sweepScale, y: sweepOnlineErr, color: 's1', width: 2.2, label: 'online / safe (exact)' },
      ],
      {
        extra(ctx, tx, ty, area, pal) {
          if (modeSel.value !== 'negative') {
            const wx = tx(FP16_OVERFLOW_LOGIT);
            ctx.strokeStyle = pal.css('bad', 0.75);
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(wx, area.y0);
            ctx.lineTo(wx, area.y1);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = pal.css('bad');
            ctx.font = `11px ${FONT}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText('11.09 wall', Math.min(area.x1 - 58, wx + 4), area.y0 + 4);
          }

          // Current scale marker
          const cx = tx(curScale);
          const onY = ty(Math.max(1e-16, cur.online.maxAbsDiffFromSafe));
          ctx.fillStyle = pal.css('s1');
          ctx.beginPath();
          ctx.arc(cx, onY, 4.5, 0, 2 * Math.PI);
          ctx.fill();

          if (cur.naive.hasNaN) {
            ctx.fillStyle = pal.css('bad');
            ctx.font = `11px ${MONO}`;
            ctx.textAlign = cx > (area.x0 + area.x1) * 0.65 ? 'right' : 'left';
            ctx.textBaseline = 'top';
            const off = cx > (area.x0 + area.x1) * 0.65 ? -6 : 6;
            ctx.fillText('naive = NaN', cx + off, area.y0 + 20);
          } else {
            const nvY = ty(Math.max(1e-16, cur.naive.maxAbsError));
            ctx.fillStyle = pal.css('s2');
            ctx.beginPath();
            ctx.arc(cx, nvY, 4.5, 0, 2 * Math.PI);
            ctx.fill();
          }
        },
      },
    );
  }

  function draw() {
    drawBars();
    drawPlot();

    let maxExp = 0;
    for (let i = 0; i < N_LOGITS; i++) {
      const e = cur.naive.exps[i];
      if (!Number.isFinite(e)) {
        maxExp = Infinity;
        break;
      }
      if (e > maxExp) maxExp = e;
    }

    rdMaxLogit.set(fmt(cur.maxLogit, 3));
    if (!Number.isFinite(maxExp)) {
      rdMaxExp.set(`∞ (> ${FP16_MAX})`, 'bad');
    } else if (cur.naive.underflowed) {
      rdMaxExp.set('0 (underflow)', 'bad');
    } else {
      rdMaxExp.set(fmt(maxExp, 4), 'good');
    }

    rdNaiveSum.set(Number.isNaN(cur.naive.probSum) ? 'NaN' : fmt(cur.naive.probSum, 4), cur.naive.hasNaN ? 'bad' : '');
    rdOnlineSum.set(fmt(cur.online.probSum, 6), 'good');
    rdDiff.set(cur.online.maxAbsDiffFromSafe === 0 ? '0' : sci(cur.online.maxAbsDiffFromSafe, 2), 'good');

    let statusText;
    if (cur.naive.overflowed) {
      statusText = `Overflow: max logit ${fmt(cur.maxLogit, 3)} > ln(65504) ≈ 11.09, so float16 exp(x) hits Infinity and naive softmax yields ∞/∞ = NaN. Online softmax stays exact.`;
    } else if (cur.naive.underflowed) {
      statusText = `Underflow: all logits below −16.6 round exp(x) to 0 in float16, so naive softmax computes 0/0 = NaN. Online softmax shifts by the running max and stays exact.`;
    } else {
      statusText = `Finite regime: max logit ${fmt(cur.maxLogit, 3)} stays under 11.09, so float16 exponentials stay below 65,504. Slide past 11.09 to trigger overflow.`;
    }
    if (f.status.textContent !== statusText) f.status.textContent = statusText;
  }

  box.onResize(() => drawBars());
  update();

  return () => {
    box.destroy();
    plot.destroy();
  };
}
