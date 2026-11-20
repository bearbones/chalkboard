// kv-memory-trace: Step-by-step Prefill vs. Decode KV cache tracer driven by
// traceKvSteps(), paired with a stacked HBM memory breakdown comparing model
// weights, MHA KV cache, and GQA/FP8 savings against an 80 GB GPU cap.

import { frame, slider, segmented, button, readout, playButton, animate, canvasBox } from '../../kit/widgets.js';
import { palette } from '../../kit/palette.js';
import { kvCacheCompare, modelActiveParams, traceKvSteps } from '../../sims/inference.js';

const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';
const PROMPT_LEN = 6;
const DECODE_STEPS = 12;
const TOTAL_SLOTS = PROMPT_LEN + DECODE_STEPS;
const VRAM_CAP_GB = 80;

function fmtGb(bytes) {
  const gb = bytes / 1e9;
  return gb >= 10 ? `${gb.toFixed(1)} GB` : `${gb.toFixed(2)} GB`;
}

function fmtMb(bytes) {
  const mb = bytes / 1e6;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

export function mountKvMemoryTrace(fig, { signal }) {
  const f = frame(fig, { title: 'KV cache trace: parallel Prefill vs. sequential Decode + HBM memory breakdown', wide: true });
  f.stage.classList.add('cols');

  const leftWrap = document.createElement('div');
  const rightWrap = document.createElement('div');
  f.stage.append(leftWrap, rightWrap);

  const traceBox = canvasBox(leftWrap, {
    aspect: 1.32,
    minHeight: 225,
    label: 'Step-by-step KV cache slot allocation showing parallel prefill writes and sequential decode full-cache reads',
  });
  const memBox = canvasBox(rightWrap, {
    aspect: 1.32,
    minHeight: 225,
    label: 'Stacked GPU HBM breakdown comparing model weights against MHA and GQA KV cache memory',
  });

  // Pre-allocated step history for the 18-token trace.
  const stepReadsMb = new Float64Array(DECODE_STEPS + 1);
  let events = [];
  let cursor = 0;
  let acc = 0;
  let lastStatus = '';

  const gqaCtl = segmented(f.controls, {
    label: 'KV heads',
    options: [
      ['32', 'MHA (32)'],
      ['8', 'GQA-8 (4×)'],
      ['4', 'GQA-4 (8×)'],
      ['1', 'MQA (1)'],
    ],
    value: '8',
    onChange: () => rebuildTrace(false),
  });
  const precCtl = segmented(f.controls, {
    label: 'Precision',
    options: [
      ['bf16', 'BF16 (2 B)'],
      ['fp8', 'FP8 (1 B)'],
    ],
    value: 'bf16',
    onChange: () => rebuildTrace(false),
  });
  const batchCtl = slider(f.controls, {
    label: 'Serving batch B',
    min: 1,
    max: 64,
    step: 1,
    value: 16,
    fmt: (v) => String(Math.round(v)),
    onInput: () => draw(),
  });
  const ctxCtl = slider(f.controls, {
    label: 'Serving context T',
    min: 2048,
    max: 32768,
    step: 2048,
    value: 8192,
    fmt: (v) => `${Math.round(v).toLocaleString('en-US')} tok`,
    onInput: () => draw(),
  });

  const loop = animate(fig, tick, { autoplay: false, signal });
  playButton(f.controls, loop);
  button(f.controls, {
    label: 'Next step',
    onClick: () => {
      loop.pause();
      if (cursor >= events.length - 1) cursor = 0;
      else cursor++;
      draw();
    },
  });
  button(f.controls, {
    label: 'Finish trace',
    onClick: () => {
      loop.pause();
      cursor = events.length - 1;
      draw();
    },
  });
  button(f.controls, {
    label: 'Reset',
    onClick: () => {
      loop.pause();
      cursor = 0;
      draw();
    },
  });

  const rdPhase = readout(f.readouts, { label: 'trace phase' });
  const rdLen = readout(f.readouts, { label: 'cached tokens' });
  const rdStepKv = readout(f.readouts, { label: 'KV read this step' });
  const rdMha = readout(f.readouts, { label: 'MHA KV (serving)' });
  const rdGqa = readout(f.readouts, { label: 'active KV (saved)' });
  const rdVram = readout(f.readouts, { label: 'total VRAM (80 GB cap)' });

  loop.onChange((playing) => {
    if (playing && cursor >= events.length - 1) cursor = 0;
  });

  function rebuildTrace(resetCursor = true) {
    const nKv = Number(gqaCtl.value);
    const bytesPerElem = precCtl.value === 'fp8' ? 1 : 2;
    const gen = traceKvSteps({
      promptLen: PROMPT_LEN,
      decodeSteps: DECODE_STEPS,
      L: 32,
      H: 32,
      nKv,
      dHead: 128,
      B: 1,
      bytesPerElem,
    });
    const list = [];
    for (;;) {
      const r = gen.next();
      if (r.done) break;
      if (r.value.t === 'op') list.push(r.value);
    }
    events = list;
    for (let i = 0; i < events.length; i++) {
      stepReadsMb[i] = events[i].kvBytesRead / 1e6;
    }
    if (resetCursor || cursor >= events.length) cursor = 0;
    draw();
  }

  function tick(dt) {
    acc += dt * 2.2;
    if (acc >= 1) {
      acc -= 1;
      if (cursor < events.length - 1) {
        cursor++;
        draw();
      }
      if (cursor >= events.length - 1) loop.pause();
    }
  }

  function drawTrace() {
    const { ctx, width: W, height: H } = traceBox;
    const pal = palette();
    traceBox.clear();

    const ev = events[cursor];
    if (!ev) return;

    const padL = 14;
    const padR = 14;
    const innerW = W - padL - padR;
    const cellGap = 3;
    const cellW = Math.max(8, (innerW - cellGap * (TOTAL_SLOTS - 1)) / TOTAL_SLOTS);
    const trackH = Math.max(22, Math.min(34, H * 0.14));
    const yK = 42;
    const yV = yK + trackH + 10;

    ctx.font = `700 11.5px ${FONT}`;
    ctx.fillStyle = pal.css('ink');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const title = ev.phase === 'prefill'
      ? `Prefill: writing ${PROMPT_LEN} prompt K/V slots in parallel`
      : `Decode step ${ev.step}: read ${ev.cacheLen - 1} K/V slots + append #${ev.cacheLen}`;
    ctx.fillText(title, padL, 12);

    // Draw K and V cache slot tracks
    for (const [label, yTop] of [['K', yK], ['V', yV]]) {
      ctx.font = `700 11px ${MONO}`;
      ctx.fillStyle = pal.css('muted');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${label} cache`, padL, yTop - 2);

      for (let i = 0; i < TOTAL_SLOTS; i++) {
        const x = padL + i * (cellW + cellGap);
        const filled = i < ev.cacheLen;
        const isWrite = ev.phase === 'prefill' ? i < PROMPT_LEN : i === ev.cacheLen - 1;
        const isRead = ev.phase === 'decode' && i < ev.cacheLen - 1;

        if (!filled) {
          ctx.strokeStyle = pal.css('line');
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, yTop + 0.5, cellW - 1, trackH - 1);
        } else {
          ctx.fillStyle = pal.css(isWrite ? 'write' : isRead ? 'read' : 's1', isWrite ? 0.34 : 0.24);
          ctx.fillRect(x, yTop, cellW, trackH);
          ctx.strokeStyle = pal.css(isWrite ? 'write' : 'read');
          ctx.lineWidth = isWrite ? 2 : 1.2;
          ctx.strokeRect(x + 0.5, yTop + 0.5, cellW - 1, trackH - 1);
          if (cellW >= 16) {
            ctx.fillStyle = pal.css('ink');
            ctx.font = `10px ${MONO}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(i + 1), x + cellW / 2, yTop + trackH / 2);
          }
        }
      }
    }

    // Legend for write / read slots
    const legY = yV + trackH + 12;
    ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.css('write', 0.45);
    ctx.fillRect(padL, legY - 5, 12, 10);
    ctx.strokeStyle = pal.css('write');
    ctx.strokeRect(padL + 0.5, legY - 4.5, 11, 9);
    ctx.fillStyle = pal.css('ink');
    ctx.fillText('Write new K/V', padL + 16, legY);

    const rx0 = padL + 114;
    ctx.fillStyle = pal.css('read', 0.3);
    ctx.fillRect(rx0, legY - 5, 12, 10);
    ctx.strokeStyle = pal.css('read');
    ctx.strokeRect(rx0 + 0.5, legY - 4.5, 11, 9);
    ctx.fillStyle = pal.css('ink');
    ctx.fillText('Read entire cache from HBM', rx0 + 16, legY);

    // Bottom bar chart: KV bytes read per step (showing linear growth per step -> quadratic cumulative traffic)
    const chartTop = legY + 26;
    const chartBot = H - 24;
    const chartH = Math.max(40, chartBot - chartTop);
    const maxRead = Math.max(1e-6, stepReadsMb[events.length - 1]);

    ctx.fillStyle = pal.css('muted');
    ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('KV HBM read per step (linear → O(t²) total)', padL, chartTop - 4);

    ctx.strokeStyle = pal.css('grid');
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, chartTop + 0.5, innerW - 1, chartH - 1);

    const barGap = 4;
    const barW = Math.max(4, (innerW - 12 - barGap * (events.length - 1)) / events.length);
    for (let i = 0; i < events.length; i++) {
      const bx = padL + 6 + i * (barW + barGap);
      const frac = stepReadsMb[i] / maxRead;
      const bh = Math.max(i === 0 ? 2 : 4, frac * (chartH - 10));
      const by = chartBot - 4 - bh;
      const active = i <= cursor;
      ctx.fillStyle = pal.css(i === cursor ? 'write' : active ? 'read' : 'grid', i === cursor ? 0.85 : active ? 0.55 : 0.7);
      ctx.fillRect(bx, by, barW, bh);
    }

    ctx.fillStyle = pal.css('muted');
    ctx.font = `10.5px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Prefill + decode steps (0 → 12)', padL + innerW / 2, chartBot + 5);
  }

  function drawMemory() {
    const { ctx, width: W, height: H } = memBox;
    const pal = palette();
    memBox.clear();

    const nKv = Number(gqaCtl.value);
    const bytesPerElem = precCtl.value === 'fp8' ? 1 : 2;
    const B = Math.round(batchCtl.value);
    const T = Math.round(ctxCtl.value);

    const { activeParams } = modelActiveParams({ L: 32, dModel: 4096, dFfn: 14336, H: 32, nKv: 8, dHead: 128, vocab: 128256 });
    const weightsGb = (activeParams * bytesPerElem) / 1e9;
    const cmp = kvCacheCompare({ L: 32, H: 32, nKv, dHead: 128, T, B, bytesPerElem });
    const mhaKvGb = cmp.mhaBytes / 1e9;
    const activeKvGb = cmp.gqaBytes / 1e9;
    const mhaTotalGb = weightsGb + mhaKvGb;
    const activeTotalGb = weightsGb + activeKvGb;

    const maxGb = Math.max(VRAM_CAP_GB * 1.15, mhaTotalGb * 1.08, activeTotalGb * 1.08);
    const pad = { l: 20, r: 20, t: 38, b: 46 };
    const plotW = W - pad.l - pad.r;
    const plotH = H - pad.t - pad.b;
    const toX = (gb) => pad.l + (gb / maxGb) * plotW;

    ctx.fillStyle = pal.css('ink');
    ctx.font = `700 12px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`Serving HBM footprint: B = ${B}, T = ${T.toLocaleString('en-US')}`, pad.l, 12);

    // Draw 80 GB VRAM ceiling vertical line
    const capX = Math.round(toX(VRAM_CAP_GB)) + 0.5;
    ctx.strokeStyle = pal.css('bad', 0.85);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(capX, pad.t - 4);
    ctx.lineTo(capX, pad.t + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = pal.css('bad');
    ctx.font = `700 10.5px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('80 GB HBM', capX, pad.t - 5);

    const barH = Math.min(44, Math.max(28, plotH * 0.25));
    const yMha = pad.t + plotH * 0.16;
    const yAct = pad.t + plotH * 0.58;

    const drawBar = (y, label, kvGb, isMha) => {
      const wW = toX(weightsGb) - pad.l;
      const wKv = toX(weightsGb + kvGb) - toX(weightsGb);
      const total = weightsGb + kvGb;

      ctx.fillStyle = pal.css('ink');
      ctx.font = `700 11.5px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${label}: ${total.toFixed(1)} GB${total > VRAM_CAP_GB ? ' (OOM)' : ''}`, pad.l, y - 4);

      // Weights segment
      ctx.fillStyle = pal.css('s2', 0.82);
      ctx.fillRect(pad.l, y, wW, barH);
      // KV segment
      ctx.fillStyle = pal.css(isMha ? 'muted' : 's1', isMha ? 0.55 : 0.88);
      ctx.fillRect(pad.l + wW, y, wKv, barH);

      // Saved GQA ghost outline on active bar
      if (!isMha && mhaKvGb > kvGb) {
        const wSaved = toX(weightsGb + mhaKvGb) - toX(weightsGb + kvGb);
        ctx.fillStyle = pal.css('s3', 0.14);
        ctx.fillRect(pad.l + wW + wKv, y, wSaved, barH);
        ctx.strokeStyle = pal.css('s3');
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(pad.l + wW + wKv + 0.5, y + 0.5, wSaved - 1, barH - 1);
        ctx.setLineDash([]);
        if (wSaved > 64) {
          ctx.fillStyle = pal.css('good');
          ctx.font = `700 10.5px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`−${(mhaKvGb - kvGb).toFixed(1)} GB`, pad.l + wW + wKv + wSaved / 2, y + barH / 2);
        }
      }

      ctx.strokeStyle = pal.css('ink', 0.35);
      ctx.lineWidth = 1;
      ctx.strokeRect(pad.l + 0.5, y + 0.5, wW + wKv - 1, barH - 1);

      if (wW > 46) {
        ctx.fillStyle = pal.css('board');
        ctx.font = `700 10.5px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${weightsGb.toFixed(1)}G`, pad.l + wW / 2, y + barH / 2);
      }
      if (wKv > 40) {
        ctx.fillStyle = pal.css(isMha ? 'ink' : 'board');
        ctx.font = `700 10.5px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${kvGb.toFixed(1)}G`, pad.l + wW + wKv / 2, y + barH / 2);
      }
    };

    drawBar(yMha, 'MHA baseline (32 KV heads)', mhaKvGb, true);
    const activeLabel = nKv === 32 ? 'Active: MHA (1×)' : nKv === 1 ? 'Active: MQA (32× smaller KV)' : `Active: GQA-${nKv} (${32 / nKv}× smaller KV)`;
    drawBar(yAct, activeLabel, activeKvGb, false);

    // Axis ticks at bottom
    const axY = pad.t + plotH;
    ctx.strokeStyle = pal.css('line');
    ctx.beginPath();
    ctx.moveTo(pad.l, axY);
    ctx.lineTo(W - pad.r, axY);
    ctx.stroke();

    ctx.fillStyle = pal.css('muted');
    ctx.font = `10.5px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const stepGb = maxGb > 200 ? 50 : maxGb > 100 ? 25 : 20;
    for (let g = 0; g <= maxGb; g += stepGb) {
      const gx = toX(g);
      ctx.fillText(`${g} GB`, gx, axY + 5);
    }

    // Legend row at bottom
    ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = pal.css('s2', 0.82);
    ctx.fillRect(pad.l, H - 15, 11, 10);
    ctx.fillStyle = pal.css('ink');
    ctx.fillText('Weights', pad.l + 15, H - 4);

    ctx.fillStyle = pal.css('s1', 0.88);
    ctx.fillRect(pad.l + 78, H - 15, 11, 10);
    ctx.fillStyle = pal.css('ink');
    ctx.fillText('Active KV cache', pad.l + 93, H - 4);

    ctx.fillStyle = pal.css('s3', 0.35);
    ctx.fillRect(pad.l + 194, H - 15, 11, 10);
    ctx.fillStyle = pal.css('ink');
    ctx.fillText('GQA savings', pad.l + 209, H - 4);
  }

  function draw() {
    drawTrace();
    drawMemory();

    const ev = events[cursor];
    const nKv = Number(gqaCtl.value);
    const bytesPerElem = precCtl.value === 'fp8' ? 1 : 2;
    const B = Math.round(batchCtl.value);
    const T = Math.round(ctxCtl.value);
    const { activeParams } = modelActiveParams({ L: 32, dModel: 4096, dFfn: 14336, H: 32, nKv: 8, dHead: 128, vocab: 128256 });
    const weightsBytes = activeParams * bytesPerElem;
    const cmp = kvCacheCompare({ L: 32, H: 32, nKv, dHead: 128, T, B, bytesPerElem });
    const totalBytes = weightsBytes + cmp.gqaBytes;
    const oom = totalBytes / 1e9 > VRAM_CAP_GB;

    if (ev) {
      rdPhase.set(ev.phase === 'prefill' ? 'prefill (parallel)' : `decode step ${ev.step}`);
      rdLen.set(`${ev.cacheLen} / ${TOTAL_SLOTS} slots`);
      rdStepKv.set(ev.phase === 'prefill' ? `0 MB read (${fmtMb(ev.kvBytesWritten)} written)` : fmtMb(ev.kvBytesRead));
    }
    rdMha.set(fmtGb(cmp.mhaBytes));
    rdGqa.set(`${fmtGb(cmp.gqaBytes)} (${cmp.gqaRatio}× smaller)`, cmp.gqaRatio > 1 ? 'good' : '');
    rdVram.set(`${fmtGb(totalBytes)}${oom ? ' (exceeds 80 GB!)' : ''}`, oom ? 'bad' : 'good');

    let msg;
    if (oom) {
      msg = `Out of memory at B = ${B}, T = ${T.toLocaleString('en-US')}: weights + KV cache need ${fmtGb(totalBytes)} (> 80 GB). Increase GQA ratio or use FP8.`;
    } else if (ev?.phase === 'prefill') {
      msg = `Prefill processes all ${PROMPT_LEN} prompt tokens in one matrix pass without reading past KV slots. Press Next step or Play to trace decode.`;
    } else {
      msg = `Decode step ${ev?.step ?? 0}: appends 1 new K/V slot while re-reading all ${ev ? ev.cacheLen - 1 : 0} cached slots (${fmtMb(ev?.kvBytesRead ?? 0)}) plus model weights.`;
    }
    if (msg !== lastStatus) f.status.textContent = lastStatus = msg;
  }

  traceBox.onResize(() => drawTrace());
  memBox.onResize(() => drawMemory());
  signal?.addEventListener('abort', () => {
    traceBox.destroy();
    memBox.destroy();
  });

  rebuildTrace(true);
  return () => {
    traceBox.destroy();
    memBox.destroy();
  };
}
