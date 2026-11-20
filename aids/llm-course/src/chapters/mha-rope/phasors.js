// mha-rope/phasors.js: Complex-plane RoPE phasor dials across low/mid/high
// frequency pairs and relative-lag inner product curve for base 10,000 vs 500,000.

import { fmt, sci } from '../../kit/dom.js';
import { frame, slider, segmented, readout, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette } from '../../kit/palette.js';
import { ropeDotProduct, ropeSpectrum, ropeLagCurve } from '../../sims/rope.js';

const PRESETS = {
  default: { m: 18, n: 6, delta: 0, base: '10000', span: '256' },
  extrapolation: { m: 24, n: 6, delta: 0, base: '10000', span: '8192' },
};

const D_HEAD = 64;
const DIAL_PAIRS = [
  { idx: 0, name: 'High freq (i = 0)' },
  { idx: 16, name: 'Mid freq (i = 16)' },
  { idx: 31, name: 'Low freq (i = 31)' },
];
const N_CURVE = 241;
const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

function drawArrow(ctx, x0, y0, x1, y1, color, width = 2) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return;
  const ux = dx / len;
  const uy = dy / len;
  const hl = Math.min(7, len * 0.35);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - ux * hl - uy * hl * 0.45, y1 - uy * hl + ux * hl * 0.45);
  ctx.lineTo(x1 - ux * hl + uy * hl * 0.45, y1 - uy * hl - ux * hl * 0.45);
  ctx.closePath();
  ctx.fill();
}

export function mountRopePhasors(fig, { signal }) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'RoPE complex-plane phasors & relative lag curve', wide: true });
  f.stage.classList.add('cols');

  const leftCol = document.createElement('div');
  const rightCol = document.createElement('div');
  f.stage.append(leftCol, rightCol);

  const dialBox = canvasBox(leftCol, {
    aspect: 1.25,
    minHeight: 220,
    maxHeight: 400,
    label: 'Three complex-plane rotary phasor pairs (high, mid, low frequency) for query m+Delta and key n+Delta',
  });

  const lagPlot = new Plot(rightCol, {
    x: { label: 'relative lag ℓ = m − n (tokens)', min: 0, max: Number(p.span) },
    y: { label: 'normalised ⟨R_m q, R_n k⟩', min: -0.35, max: 1.08 },
    aspect: 1.25,
    minHeight: 220,
    label: 'Normalised rotary inner product vs relative lag for base 10,000 and base 500,000',
  });

  // Aligned unit-scale probe vectors q = k = [1, 0, 1, 0, ...] / sqrt(32)
  const qVec = new Float64Array(D_HEAD);
  const kVec = new Float64Array(D_HEAD);
  const invRoot = 1 / Math.sqrt(D_HEAD >> 1);
  for (let i = 0; i < D_HEAD >> 1; i++) {
    qVec[2 * i] = invRoot;
    kVec[2 * i] = invRoot;
  }

  // Preallocated curve buffers for base 10k and 500k
  const curve10k = { lags: new Float64Array(N_CURVE), dots: new Float64Array(N_CURVE) };
  const curve500k = { lags: new Float64Array(N_CURVE), dots: new Float64Array(N_CURVE) };
  let cachedSpan = -1;

  const mS = slider(f.controls, {
    label: 'query pos m',
    min: 0,
    max: 64,
    step: 1,
    value: p.m,
    fmt: (v) => String(Math.round(v)),
    onInput: () => update(),
  });
  const nS = slider(f.controls, {
    label: 'key pos n',
    min: 0,
    max: 64,
    step: 1,
    value: p.n,
    fmt: (v) => String(Math.round(v)),
    onInput: () => update(),
  });
  const dS = slider(f.controls, {
    label: 'global shift Δ',
    min: 0,
    max: 200,
    step: 1,
    value: p.delta,
    fmt: (v) => `+${Math.round(v)}`,
    onInput: () => update(),
  });
  const baseSeg = segmented(f.controls, {
    label: 'base θ',
    options: [
      ['10000', '10,000'],
      ['500000', '500,000'],
    ],
    value: p.base,
    onChange: () => update(),
  });
  const spanSeg = segmented(f.controls, {
    label: 'lag window',
    options: [
      ['256', '0–256'],
      ['8192', '0–8,192'],
    ],
    value: p.span,
    onChange: () => update(),
  });

  const rdLag = readout(f.readouts, { label: 'lag m − n' });
  const rdDotMN = readout(f.readouts, { label: '⟨R_m q, R_n k⟩' });
  const rdDotShift = readout(f.readouts, { label: '⟨R_{m+Δ} q, R_{n+Δ} k⟩' });
  const rdErr = readout(f.readouts, { label: 'shift error |Δ_dot|' });
  const rdLamMax = readout(f.readouts, { label: 'slowest λ_31' });
  const rdUnder = readout(f.readouts, { label: 'pairs > 4,096 tok' });

  function drawDials() {
    const pal = palette();
    const { ctx, width: W, height: H } = dialBox;
    dialBox.clear(pal.css('board'));

    const m = Math.round(mS.value);
    const n = Math.round(nS.value);
    const delta = Math.round(dS.value);
    const base = Number(baseSeg.value);
    const spec = ropeSpectrum(D_HEAD, base, 4096);

    const colW = W / 3;
    const cy = H * 0.51;
    const rad = Math.max(22, Math.min(colW * 0.37, H * 0.27));

    ctx.font = `700 ${W < 360 ? 10 : 12}px ${FONT}`;
    ctx.fillStyle = pal.css('ink');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`Phasor dials at base θ = ${base.toLocaleString('en-US')} (shift Δ = +${delta})`, W / 2, 8);

    for (let k = 0; k < DIAL_PAIRS.length; k++) {
      const { idx, name } = DIAL_PAIRS[k];
      const cx = colW * (k + 0.5);
      const theta = spec.thetas[idx];
      const lam = spec.wavelengths[idx];

      // Unit circle & crosshair
      ctx.strokeStyle = pal.css('grid');
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - rad - 4, cy);
      ctx.lineTo(cx + rad + 4, cy);
      ctx.moveTo(cx, cy - rad - 4);
      ctx.lineTo(cx, cy + rad + 4);
      ctx.stroke();

      ctx.strokeStyle = pal.css('line');
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, 2 * Math.PI);
      ctx.stroke();

      // Canvas y points down, so negate angle for mathematical CCW rotation
      const angQ = -((m + delta) * theta);
      const angK = -((n + delta) * theta);
      const diffAng = -(m - n) * theta;

      // Draw principal relative-angle arc between key and query
      let shortArc = diffAng % (2 * Math.PI);
      if (shortArc > Math.PI) shortArc -= 2 * Math.PI;
      if (shortArc < -Math.PI) shortArc += 2 * Math.PI;
      if (Math.abs(shortArc) > 1e-3) {
        ctx.strokeStyle = pal.css('write', 0.85);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, rad * 0.55, angK, angK + shortArc, shortArc < 0);
        ctx.stroke();
      }

      // Key phasor (s2) and Query phasor (s1)
      const kx = cx + rad * 0.92 * Math.cos(angK);
      const ky = cy + rad * 0.92 * Math.sin(angK);
      const qx = cx + rad * 0.92 * Math.cos(angQ);
      const qy = cy + rad * 0.92 * Math.sin(angQ);

      drawArrow(ctx, cx, cy, kx, ky, pal.css('s2'), 2.2);
      drawArrow(ctx, cx, cy, qx, qy, pal.css('s1'), 2.4);

      // Pair header & wavelength readout
      ctx.fillStyle = pal.css('ink');
      ctx.font = `700 ${W < 360 ? 10 : 11}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(name, cx, cy - rad - 10);

      ctx.fillStyle = pal.css('muted');
      ctx.font = `500 ${W < 360 ? 9 : 10}px ${MONO}`;
      ctx.textBaseline = 'top';
      ctx.fillText(`λ=${fmt(lam, 3)}`, cx, cy + rad + 8);
      const dphi = (m - n) * theta;
      ctx.fillStyle = pal.css('write');
      ctx.fillText(`Δφ=${dphi.toFixed(2)} rad`, cx, cy + rad + 22);
    }

    // Legend tags along bottom
    ctx.font = `600 10px ${FONT}`;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'center';
    ctx.fillStyle = pal.css('s1');
    ctx.fillText('● query R_{m+Δ}q', W * 0.22, H - 6);
    ctx.fillStyle = pal.css('s2');
    ctx.fillText('● key R_{n+Δ}k', W * 0.52, H - 6);
    ctx.fillStyle = pal.css('write');
    ctx.fillText('◠ lag arc (m−n)θ_i', W * 0.81, H - 6);
  }

  function update() {
    const m = Math.round(mS.value);
    const n = Math.round(nS.value);
    const delta = Math.round(dS.value);
    const base = Number(baseSeg.value);
    const span = Number(spanSeg.value);

    if (cachedSpan !== span) {
      cachedSpan = span;
      ropeLagCurve({ dHead: D_HEAD, base: 10000, maxLag: span, nPoints: N_CURVE, out: curve10k });
      ropeLagCurve({ dHead: D_HEAD, base: 500000, maxLag: span, nPoints: N_CURVE, out: curve500k });
      lagPlot.setAxes({ x: { min: 0, max: span } });
    }

    const dotMN = ropeDotProduct(qVec, kVec, m, n, base);
    const dotShift = ropeDotProduct(qVec, kVec, m + delta, n + delta, base);
    const shiftErr = Math.abs(dotMN - dotShift);
    const spec = ropeSpectrum(D_HEAD, base, 4096);
    const absLag = Math.abs(m - n);

    drawDials();

    lagPlot.draw(
      [
        {
          x: curve10k.lags,
          y: curve10k.dots,
          color: 's1',
          width: base === 10000 ? 2.5 : 1.5,
          label: 'base θ = 10,000',
        },
        {
          x: curve500k.lags,
          y: curve500k.dots,
          color: 's2',
          width: base === 500000 ? 2.5 : 1.5,
          dash: [6, 4],
          label: 'base θ = 500,000',
        },
      ],
      {
        extra(ctx, tx, ty, area, pal) {
          const px = tx(absLag);
          const py = ty(dotMN);
          if (px >= area.x0 && px <= area.x1) {
            ctx.save();
            ctx.strokeStyle = pal.css('write', 0.8);
            ctx.setLineDash([3, 3]);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(px, area.y0);
            ctx.lineTo(px, area.y1);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = pal.css(base === 10000 ? 's1' : 's2');
            ctx.strokeStyle = pal.css('board');
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(px, py, 5, 0, 2 * Math.PI);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        },
      },
    );

    rdLag.set(`${m - n} tok`);
    rdDotMN.set(dotMN.toFixed(6));
    rdDotShift.set(dotShift.toFixed(6));
    rdErr.set(shiftErr === 0 ? '0' : sci(shiftErr, 2), shiftErr < 1e-12 ? 'good' : 'bad');
    rdLamMax.set(`${fmt(spec.wavelengths[31], 3)} tok`);
    rdUnder.set(`${spec.undertrainedPairs} / 32`);

    if (span >= 8192 && base === 10000) {
      f.status.textContent = `At long lags (0–8,192), base 10,000 oscillates/aliases faster while 500,000 preserves slower monotonic decay.`;
    } else {
      f.status.textContent = `Shift Δ = +${delta} rotates every phasor equally, keeping the lag arc (m−n)θ_i and inner product ${dotMN.toFixed(4)} invariant (error ${shiftErr === 0 ? '0' : sci(shiftErr, 2)}).`;
    }
  }

  dialBox.onResize(() => drawDials());
  update();

  const onAbort = () => {
    dialBox.destroy();
    lagPlot.destroy();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  return onAbort;
}
