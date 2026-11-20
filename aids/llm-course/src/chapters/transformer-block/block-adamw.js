// block-adamw: 2-D ravine optimization lab comparing SGD, Momentum, Adam (coupled L2),
// and AdamW (decoupled weight decay), paired with live loss curves and a warmup +
// cosine learning-rate schedule readout.

import { frame, slider, toggle, button, readout, playButton, animate, canvasBox } from '../../kit/widgets.js';
import { palette } from '../../kit/palette.js';
import { clamp } from '../../sims/util.js';
import { traceOptimizer, lrSchedule, ravineLoss } from '../../sims/optim.js';

const STEPS = 120;
const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

const METHODS = [
  { id: 'sgd', label: 'SGD', color: 's2', dash: [4, 3], width: 2.0 },
  { id: 'momentum', label: 'Momentum', color: 's3', dash: [8, 4], width: 2.1 },
  { id: 'adam', label: 'Adam (L2)', color: 's4', dash: [2, 3], width: 2.3 },
  { id: 'adamw', label: 'AdamW', color: 's1', dash: [], width: 2.8 },
];

// Domain bounds: flat theta2 on horizontal x-axis, steep theta1 on vertical y-axis.
const X_MIN = -1.45;
const X_MAX = 1.45;
const Y_MIN = -0.62;
const Y_MAX = 0.62;

function fmtLoss(v) {
  if (!Number.isFinite(v) || v > 1e12) return 'diverged';
  if (v < 1e-3) return v.toExponential(2);
  return v.toPrecision(3);
}

export function mountBlockAdamW(fig, { signal }) {
  const f = frame(fig, { title: 'Ill-conditioned ravine: SGD vs. Momentum vs. Adam (L2) vs. AdamW', wide: true });
  f.stage.classList.add('cols');

  const leftWrap = document.createElement('div');
  const rightWrap = document.createElement('div');
  f.stage.append(leftWrap, rightWrap);

  const contourBox = canvasBox(leftWrap, {
    aspect: 1.32,
    minHeight: 220,
    label: '2-D loss contours of the ill-conditioned ravine with optimization trajectories for SGD, Momentum, Adam, and AdamW',
  });
  contourBox.canvas.style.touchAction = 'none';
  contourBox.canvas.style.cursor = 'crosshair';

  const metricsBox = canvasBox(rightWrap, {
    aspect: 1.32,
    minHeight: 220,
    label: 'Log-loss convergence across steps and the linear warmup plus cosine learning-rate schedule',
  });

  // Pre-allocated trajectory and schedule storage (zero per-frame heap allocation).
  const paths = Object.fromEntries(
    METHODS.map((m) => [
      m.id,
      {
        th1: new Float64Array(STEPS + 1),
        th2: new Float64Array(STEPS + 1),
        loss: new Float64Array(STEPS + 1),
        effX: 1,
        effY: 1,
        diverged: false,
      },
    ]),
  );
  const lrCurve = new Float64Array(STEPS + 1);

  let x0 = [0.38, 1.24]; // [steep theta1, flat theta2]
  let curStep = STEPS;
  let acc = 0;
  let dragging = false;
  let lastStatus = '';

  // Cached offscreen contour bitmap so animation frames never recompute grid contours.
  let bgCanvas = null;
  let bgKey = '';

  const lrCtl = slider(f.controls, {
    label: 'Peak LR η',
    min: 0.004,
    max: 0.06,
    step: 0.002,
    value: 0.032,
    fmt: (v) => v.toFixed(3),
    onInput: () => recompute(),
  });
  const wdCtl = slider(f.controls, {
    label: 'Weight decay λ',
    min: 0,
    max: 0.5,
    step: 0.02,
    value: 0.14,
    fmt: (v) => v.toFixed(2),
    onInput: () => recompute(),
  });
  const kappaCtl = slider(f.controls, {
    label: 'Condition κ',
    min: 20,
    max: 180,
    step: 10,
    value: 100,
    fmt: (v) => String(Math.round(v)),
    onInput: () => recompute(),
  });
  const warmupCtl = slider(f.controls, {
    label: 'Warmup steps',
    min: 0,
    max: 30,
    step: 2,
    value: 10,
    fmt: (v) => String(Math.round(v)),
    onInput: () => recompute(),
  });
  const schedCtl = toggle(f.controls, {
    label: 'Warmup + cosine decay',
    checked: true,
    onChange: () => recompute(),
  });

  const loop = animate(fig, tick, { autoplay: false, signal });
  playButton(f.controls, loop);
  button(f.controls, {
    label: 'Step',
    onClick: () => {
      loop.pause();
      if (curStep >= STEPS) curStep = 0;
      else curStep = Math.min(STEPS, curStep + 1);
      draw();
    },
  });
  button(f.controls, {
    label: 'Reset',
    onClick: () => {
      loop.pause();
      x0 = [0.38, 1.24];
      curStep = STEPS;
      recompute();
    },
  });

  const rdStep = readout(f.readouts, { label: 'step / LR η' });
  const rdSgd = readout(f.readouts, { label: 'SGD loss' });
  const rdMom = readout(f.readouts, { label: 'Momentum loss' });
  const rdAdam = readout(f.readouts, { label: 'Adam (L2) loss' });
  const rdAdamW = readout(f.readouts, { label: 'AdamW loss' });
  const rdSkew = readout(f.readouts, { label: 'Adam L2 decay skew' });

  loop.onChange((playing) => {
    if (playing && curStep >= STEPS) curStep = 0;
  });

  function recompute() {
    const lr = lrCtl.value;
    const wd = wdCtl.value;
    const kappa = Math.round(kappaCtl.value);
    const warmup = Math.round(warmupCtl.value);
    const useSchedule = schedCtl.value;
    const minLr = lr * 0.05;

    for (let k = 0; k <= STEPS; k++) {
      lrCurve[k] = useSchedule ? lrSchedule(k, STEPS, warmup, lr, minLr) : lr;
    }

    for (const m of METHODS) {
      const store = paths[m.id];
      const gen = traceOptimizer({
        method: m.id,
        lr,
        weightDecay: wd,
        steps: STEPS,
        kappa,
        x0,
        warmup,
        minLr,
        useSchedule,
      });
      store.th1[0] = x0[0];
      store.th2[0] = x0[1];
      store.loss[0] = ravineLoss(x0[0], x0[1], kappa);
      let k = 0;
      for (;;) {
        const r = gen.next();
        if (r.done) {
          store.effX = r.value.effDecayX;
          store.effY = r.value.effDecayY;
          store.diverged = r.value.diverged;
          break;
        }
        k++;
        store.th1[k] = r.value.x;
        store.th2[k] = r.value.y;
        store.loss[k] = r.value.loss;
      }
    }
    draw();
  }

  function tick(dt) {
    acc += dt * 32;
    const adv = Math.floor(acc);
    if (adv > 0) {
      acc -= adv;
      curStep = Math.min(STEPS, curStep + adv);
      draw();
      if (curStep >= STEPS) loop.pause();
    }
  }

  function ensureContourBg(W, H, pad, kappa, pal) {
    const pw = Math.max(1, Math.round(pad.x1 - pad.x0));
    const ph = Math.max(1, Math.round(pad.y1 - pad.y0));
    const key = `${pw}x${ph}:${kappa}:${pal.dark ? 'd' : 'l'}`;
    if (bgCanvas && bgKey === key) return bgCanvas;
    bgKey = key;
    if (!bgCanvas) bgCanvas = document.createElement('canvas');
    bgCanvas.width = pw;
    bgCanvas.height = ph;
    const bctx = bgCanvas.getContext('2d');
    const img = bctx.createImageData(pw, ph);
    const data = img.data;
    const lut = pal.lut.seq;
    const minLog = -5;
    const maxLog = Math.log10(0.5 * (kappa * Y_MAX * Y_MAX + X_MAX * X_MAX));

    for (let py = 0; py < ph; py++) {
      const th1 = Y_MAX - (py / (ph - 1 || 1)) * (Y_MAX - Y_MIN);
      for (let px = 0; px < pw; px++) {
        const th2 = X_MIN + (px / (pw - 1 || 1)) * (X_MAX - X_MIN);
        const l = 0.5 * (kappa * th1 * th1 + th2 * th2);
        const t = clamp((Math.log10(Math.max(l, 1e-6)) - minLog) / (maxLog - minLog), 0, 1);
        // Compress toward soft pastel range so trajectories stay high contrast.
        const idx = Math.min(255, Math.floor(t * 0.65 * 255)) * 4;
        const o = (py * pw + px) * 4;
        data[o] = lut[idx];
        data[o + 1] = lut[idx + 1];
        data[o + 2] = lut[idx + 2];
        data[o + 3] = 255;
      }
    }
    bctx.putImageData(img, 0, 0);

    // Subtle iso-loss ellipses
    bctx.strokeStyle = pal.css('line', 0.55);
    bctx.lineWidth = 1;
    for (const lvl of [0.02, 0.1, 0.5, 2.0, 8.0, 25.0]) {
      const rx = (Math.sqrt(2 * lvl) / (X_MAX - X_MIN)) * pw;
      const ry = (Math.sqrt((2 * lvl) / kappa) / (Y_MAX - Y_MIN)) * ph;
      if (rx < 2 || ry < 1) continue;
      bctx.beginPath();
      bctx.ellipse(pw / 2, ph / 2, rx, ry, 0, 0, Math.PI * 2);
      bctx.stroke();
    }
    return bgCanvas;
  }

  function drawContour() {
    const { ctx, width: W, height: H } = contourBox;
    const pal = palette();
    contourBox.clear();

    const pad = { x0: 46, x1: W - 12, y0: 14, y1: H - 30 };
    const areaW = pad.x1 - pad.x0;
    const areaH = pad.y1 - pad.y0;
    const kappa = Math.round(kappaCtl.value);
    const bg = ensureContourBg(W, H, pad, kappa, pal);
    ctx.drawImage(bg, pad.x0, pad.y0, areaW, areaH);

    const toPx = (th2) => pad.x0 + ((th2 - X_MIN) / (X_MAX - X_MIN)) * areaW;
    const toPy = (th1) => pad.y0 + ((Y_MAX - th1) / (Y_MAX - Y_MIN)) * areaH;

    // Axes & origin marker
    ctx.strokeStyle = pal.css('muted', 0.45);
    ctx.lineWidth = 1;
    const ox = toPx(0);
    const oy = toPy(0);
    ctx.beginPath();
    ctx.moveTo(pad.x0, oy);
    ctx.lineTo(pad.x1, oy);
    ctx.moveTo(ox, pad.y0);
    ctx.lineTo(ox, pad.y1);
    ctx.stroke();

    // Target minimum cross
    ctx.strokeStyle = pal.css('ink', 0.85);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ox - 5, oy - 5);
    ctx.lineTo(ox + 5, oy + 5);
    ctx.moveTo(ox - 5, oy + 5);
    ctx.lineTo(ox + 5, oy - 5);
    ctx.stroke();

    // Trajectories clipped to plot box
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.x0, pad.y0, areaW, areaH);
    ctx.clip();

    for (const m of METHODS) {
      const store = paths[m.id];
      ctx.strokeStyle = pal.css(m.color);
      ctx.fillStyle = pal.css(m.color);
      ctx.lineWidth = m.width;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash(m.dash);
      ctx.beginPath();
      let started = false;
      for (let k = 0; k <= curStep; k++) {
        const px = toPx(store.th2[k]);
        const py = toPy(store.th1[k]);
        if (!Number.isFinite(px) || !Number.isFinite(py)) break;
        const cpx = clamp(px, pad.x0 - 40, pad.x1 + 40);
        const cpy = clamp(py, pad.y0 - 40, pad.y1 + 40);
        if (!started) {
          ctx.moveTo(cpx, cpy);
          started = true;
        } else ctx.lineTo(cpx, cpy);
        if (Math.abs(store.th1[k]) > 5 || Math.abs(store.th2[k]) > 5) break;
      }
      ctx.stroke();
      ctx.setLineDash([]);

      const endX = clamp(toPx(store.th2[curStep]), pad.x0 + 2, pad.x1 - 2);
      const endY = clamp(toPy(store.th1[curStep]), pad.y0 + 2, pad.y1 - 2);
      ctx.beginPath();
      ctx.arc(endX, endY, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.css('board');
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();

    // Draggable start dot
    const sx = toPx(x0[1]);
    const sy = toPy(x0[0]);
    ctx.fillStyle = pal.css('write');
    ctx.strokeStyle = pal.css('ink');
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Frame & labels
    ctx.strokeStyle = pal.css('muted', 0.7);
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.x0 + 0.5, pad.y0 + 0.5, areaW - 1, areaH - 1);

    ctx.fillStyle = pal.css('muted');
    ctx.font = `11.5px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('θ₂ (flat valley, curvature 1) — drag start point', pad.x0 + areaW / 2, H - 4);

    ctx.save();
    ctx.translate(14, pad.y0 + areaH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'middle';
    ctx.fillText(`θ₁ (steep wall, κ = ${kappa})`, 0, 0);
    ctx.restore();

    // Compact legend strip inside top-left of contour box (wraps cleanly at phone widths)
    ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let lx = pad.x0 + 8;
    let ly = pad.y0 + 13;
    for (const m of METHODS) {
      const itemW = 24 + ctx.measureText(m.label).width;
      if (lx + itemW > pad.x1 - 6 && lx > pad.x0 + 8) {
        lx = pad.x0 + 8;
        ly += 15;
      }
      ctx.strokeStyle = pal.css(m.color);
      ctx.lineWidth = m.width;
      ctx.setLineDash(m.dash);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + 14, ly);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = pal.css('ink');
      ctx.fillText(m.label, lx + 17, ly);
      lx += itemW;
    }
  }

  function drawMetrics() {
    const { ctx, width: W, height: H } = metricsBox;
    const pal = palette();
    metricsBox.clear();

    const splitY = Math.round(H * 0.58);
    const padL = 48;
    const padR = 14;
    const topBox = { x0: padL, x1: W - padR, y0: 14, y1: splitY - 18 };
    const botBox = { x0: padL, x1: W - padR, y0: splitY + 18, y1: H - 24 };

    // ---- Top panel: log10 loss vs step
    const minLog = -6;
    const maxLog = 2.5;
    const tx = (k) => topBox.x0 + (k / STEPS) * (topBox.x1 - topBox.x0);
    const tyLoss = (l) => {
      const lv = clamp(Math.log10(Math.max(l, 1e-8)), minLog, maxLog);
      return topBox.y1 - ((lv - minLog) / (maxLog - minLog)) * (topBox.y1 - topBox.y0);
    };

    ctx.font = `10.5px ${FONT}`;
    ctx.strokeStyle = pal.css('grid');
    ctx.fillStyle = pal.css('muted');
    ctx.lineWidth = 1;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const e of [-6, -4, -2, 0, 2]) {
      const py = Math.round(tyLoss(10 ** e)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(topBox.x0, py);
      ctx.lineTo(topBox.x1, py);
      ctx.stroke();
      ctx.fillText(`10^${e}`, topBox.x0 - 5, py);
    }

    ctx.strokeStyle = pal.css('muted', 0.6);
    ctx.strokeRect(topBox.x0 + 0.5, topBox.y0 + 0.5, topBox.x1 - topBox.x0 - 1, topBox.y1 - topBox.y0 - 1);

    ctx.save();
    ctx.beginPath();
    ctx.rect(topBox.x0, topBox.y0, topBox.x1 - topBox.x0, topBox.y1 - topBox.y0);
    ctx.clip();
    for (const m of METHODS) {
      const store = paths[m.id];
      ctx.strokeStyle = pal.css(m.color);
      ctx.lineWidth = m.width;
      ctx.setLineDash(m.dash);
      ctx.beginPath();
      for (let k = 0; k <= curStep; k++) {
        const px = tx(k);
        const py = tyLoss(store.loss[k]);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();

    // Current step playhead across both panels
    const cx = Math.round(tx(curStep)) + 0.5;
    ctx.strokeStyle = pal.css('write', 0.85);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, topBox.y0);
    ctx.lineTo(cx, topBox.y1);
    ctx.moveTo(cx, botBox.y0);
    ctx.lineTo(cx, botBox.y1);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = pal.css('muted');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = `11px ${FONT}`;
    ctx.fillText('Loss f(θ) on log scale', topBox.x0, topBox.y0 - 2);

    // ---- Bottom panel: Warmup + Cosine LR schedule
    const maxLr = Math.max(0.01, lrCtl.value * 1.12);
    const tyLr = (v) => botBox.y1 - (v / maxLr) * (botBox.y1 - botBox.y0);
    ctx.strokeStyle = pal.css('grid');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(botBox.x0, Math.round(tyLr(lrCtl.value)) + 0.5);
    ctx.lineTo(botBox.x1, Math.round(tyLr(lrCtl.value)) + 0.5);
    ctx.stroke();

    ctx.strokeStyle = pal.css('muted', 0.6);
    ctx.strokeRect(botBox.x0 + 0.5, botBox.y0 + 0.5, botBox.x1 - botBox.x0 - 1, botBox.y1 - botBox.y0 - 1);

    ctx.strokeStyle = pal.css('accent');
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let k = 0; k <= STEPS; k++) {
      const px = tx(k);
      const py = tyLr(lrCurve[k]);
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    ctx.fillStyle = pal.css('accent');
    ctx.beginPath();
    ctx.arc(cx, tyLr(lrCurve[curStep]), 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = pal.css('muted');
    ctx.font = `10.5px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(lrCtl.value.toFixed(3), botBox.x0 - 5, tyLr(lrCtl.value));
    ctx.fillText('0', botBox.x0 - 5, botBox.y1);

    ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Learning-rate schedule η_t (linear warmup + cosine)', botBox.x0, botBox.y0 - 3);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Optimiser step t', (botBox.x0 + botBox.x1) / 2, botBox.y1 + 5);
  }

  function draw() {
    drawContour();
    drawMetrics();

    const lr = lrCtl.value;
    const kappa = Math.round(kappaCtl.value);
    const sgdLoss = paths.sgd.loss[curStep];
    const momLoss = paths.momentum.loss[curStep];
    const adamLoss = paths.adam.loss[curStep];
    const adamwLoss = paths.adamw.loss[curStep];
    const skew = paths.adam.effY / Math.max(paths.adam.effX, 1e-12);

    rdStep.set(`${curStep} / ${STEPS} (η = ${lrCurve[curStep].toFixed(4)})`);
    rdSgd.set(fmtLoss(sgdLoss), paths.sgd.diverged || sgdLoss > 5 ? 'bad' : '');
    rdMom.set(fmtLoss(momLoss), '');
    rdAdam.set(fmtLoss(adamLoss), '');
    rdAdamW.set(fmtLoss(adamwLoss), adamwLoss < 1e-3 ? 'good' : '');
    rdSkew.set(`×${skew.toFixed(1)} (Adam) vs ×1.0 (AdamW)`, '');

    let msg;
    if (paths.sgd.diverged || sgdLoss > 10) {
      msg = `η = ${lr.toFixed(3)} exceeds SGD stability limit 2/κ = ${(2 / kappa).toFixed(3)}: SGD blows up across the steep wall while AdamW reaches loss ${fmtLoss(adamwLoss)}.`;
    } else {
      msg = `SGD stays inside 2/κ = ${(2 / kappa).toFixed(3)}, yet crawls along the flat valley (loss ${fmtLoss(sgdLoss)}) while AdamW reaches ${fmtLoss(adamwLoss)}; coupled L2 skews Adam decay ×${skew.toFixed(1)} across axes.`;
    }
    if (msg !== lastStatus) f.status.textContent = lastStatus = msg;
  }

  // Pointer dragging to move starting coordinates on the 2-D contour board.
  const setStartFromPointer = (e) => {
    const { width: W, height: H } = contourBox;
    const pad = { x0: 46, x1: W - 12, y0: 14, y1: H - 30 };
    const p = contourBox.pointer(e);
    const th2 = clamp(X_MIN + ((p.x - pad.x0) / (pad.x1 - pad.x0)) * (X_MAX - X_MIN), X_MIN + 0.05, X_MAX - 0.05);
    const th1 = clamp(Y_MAX - ((p.y - pad.y0) / (pad.y1 - pad.y0)) * (Y_MAX - Y_MIN), Y_MIN + 0.04, Y_MAX - 0.04);
    x0 = [th1, th2];
    recompute();
  };

  contourBox.canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    contourBox.canvas.setPointerCapture?.(e.pointerId);
    setStartFromPointer(e);
  });
  contourBox.canvas.addEventListener('pointermove', (e) => {
    if (dragging) setStartFromPointer(e);
  });
  contourBox.canvas.addEventListener('pointerup', () => {
    dragging = false;
  });

  contourBox.onResize(() => drawContour());
  metricsBox.onResize(() => drawMetrics());
  signal?.addEventListener('abort', () => {
    contourBox.destroy();
    metricsBox.destroy();
  });

  recompute();
  return () => {
    contourBox.destroy();
    metricsBox.destroy();
  };
}
