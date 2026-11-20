// block-norm: Pre-RMSNorm vs Post-LayerNorm deep residual stack lab.
// Runs genuine forward and reverse-mode backward passes across L = 12..48
// Transformer blocks (linear mixing + SwiGLU FFN) from src/sims/optim.js.

import { frame, slider, segmented, toggle, readout } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { simulateBlockStack, createBlockStackWorkspace } from '../../sims/optim.js';

const MAX_LAYERS = 48;
const D_MODEL = 24;
const D_FFN = 48;
const SEED = 7;

const PRESETS = {
  default: { mode: 'compare', initScale: 1.0, layers: 48, residualScale: false },
  'postnorm-blowup': { mode: 'post-ln', initScale: 1.5, layers: 48, residualScale: false },
  stable: { mode: 'pre-rmsnorm', initScale: 1.0, layers: 48, residualScale: true },
};

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

function fmtNum(v) {
  if (!Number.isFinite(v)) return '∞ (overflow)';
  if (v >= 1e4 || (v > 0 && v < 1e-2)) return v.toExponential(2);
  if (v >= 100) return v.toFixed(0);
  return v.toFixed(2);
}

export function mountBlockNorm(fig, { signal }) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'Depth 48 residual stack: Pre-RMSNorm vs. Post-LayerNorm', wide: true });
  f.stage.classList.add('cols');

  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const actPlot = new Plot(left, {
    x: { label: 'Block depth ℓ', min: 0, max: p.layers },
    y: { label: 'Activation RMS', min: 0, max: 16 },
    aspect: 1.45,
    label: 'Forward activation RMS across Transformer blocks',
  });
  const gradPlot = new Plot(right, {
    x: { label: 'Block depth ℓ', min: 0, max: p.layers },
    y: { label: '‖∂L/∂x_ℓ‖₂ (log)', log: true, min: 0.1, max: 1e4 },
    aspect: 1.45,
    label: 'Backward gradient norm across Transformer blocks on a logarithmic scale',
  });

  // Pre-allocate workspaces per depth (12..48 in steps of 4) on demand and reuse output buffers.
  const workspaces = new Map();
  const getWs = (L) => {
    let ws = workspaces.get(L);
    if (!ws) {
      ws = createBlockStackWorkspace({ layers: L, dModel: D_MODEL, dFfn: D_FFN, seed: SEED });
      workspaces.set(L, ws);
    }
    return ws;
  };

  // Pre-allocated plot arrays sliced to current length L + 1.
  const xsBuf = new Float64Array(MAX_LAYERS + 1);
  const preActBuf = new Float64Array(MAX_LAYERS + 1);
  const preGradBuf = new Float64Array(MAX_LAYERS + 1);
  const postActBuf = new Float64Array(MAX_LAYERS + 1);
  const postGradBuf = new Float64Array(MAX_LAYERS + 1);
  const noActBuf = new Float64Array(MAX_LAYERS + 1);
  const noGradBuf = new Float64Array(MAX_LAYERS + 1);
  for (let i = 0; i <= MAX_LAYERS; i++) xsBuf[i] = i;

  const modeCtl = segmented(f.controls, {
    label: 'Norm placement',
    options: [
      ['compare', 'Pre vs Post'],
      ['pre-rmsnorm', 'Pre-RMSNorm'],
      ['post-ln', 'Post-LayerNorm'],
      ['no-norm', 'No norm'],
    ],
    value: p.mode,
    onChange: () => update(),
  });
  const scaleCtl = slider(f.controls, {
    label: 'Init scale σ',
    min: 0.3,
    max: 1.6,
    step: 0.05,
    value: p.initScale,
    fmt: (v) => v.toFixed(2),
    onInput: () => update(),
  });
  const depthCtl = slider(f.controls, {
    label: 'Depth L',
    min: 12,
    max: 48,
    step: 4,
    value: p.layers,
    fmt: (v) => `${Math.round(v)} blocks`,
    onInput: () => update(),
  });
  const resScaleCtl = toggle(f.controls, {
    label: 'GPT-2 residual scale 1/√(2L)',
    checked: p.residualScale,
    onChange: () => update(),
  });

  const rdPreRms = readout(f.readouts, { label: 'Pre-RMSNorm output RMS' });
  const rdPostRms = readout(f.readouts, { label: 'Post-LN output RMS' });
  const rdPreRatio = readout(f.readouts, { label: 'Pre-RMSNorm grad ratio' });
  const rdPostRatio = readout(f.readouts, { label: 'Post-LN grad ratio' });

  let lastStatus = '';

  function copyBounded(src, dst, len, cap) {
    for (let i = 0; i < len; i++) {
      const v = src[i];
      dst[i] = Number.isFinite(v) && v <= cap ? v : NaN;
    }
    return dst.subarray(0, len);
  }

  function update() {
    const mode = modeCtl.value;
    const initScale = scaleCtl.value;
    const L = Math.round(depthCtl.value);
    const residualScale = resScaleCtl.value;
    const ws = getWs(L);
    const n = L + 1;
    const xs = xsBuf.subarray(0, n);

    // Always evaluate Pre-RMSNorm and Post-LN cleanly so both readouts stay informative.
    const pre = simulateBlockStack({ layers: L, normMode: 'pre-rmsnorm', initScale, dModel: D_MODEL, dFfn: D_FFN, seed: SEED, residualScale, workspace: ws });
    const preAct = copyBounded(pre.actRms, preActBuf, n, 1e6);
    const preGrad = copyBounded(pre.gradNorm, preGradBuf, n, 1e8);

    const post = simulateBlockStack({ layers: L, normMode: 'post-ln', initScale, dModel: D_MODEL, dFfn: D_FFN, seed: SEED, residualScale, workspace: ws });
    const postAct = copyBounded(post.actRms, postActBuf, n, 1e6);
    const postGrad = copyBounded(post.gradNorm, postGradBuf, n, 1e8);

    let noNorm = null;
    if (mode === 'no-norm') {
      noNorm = simulateBlockStack({ layers: L, normMode: 'no-norm', initScale, dModel: D_MODEL, dFfn: D_FFN, seed: SEED, residualScale, workspace: ws });
    }

    const actSeries = [];
    const gradSeries = [];

    if (mode === 'compare' || mode === 'pre-rmsnorm') {
      actSeries.push({ x: xs, y: preAct, color: 's1', width: 2.4, label: 'Pre-RMSNorm' });
      gradSeries.push({ x: xs, y: preGrad, color: 's1', width: 2.4, label: 'Pre-RMSNorm' });
    }
    if (mode === 'compare' || mode === 'post-ln') {
      actSeries.push({ x: xs, y: postAct, color: 's2', dash: mode === 'compare' ? [6, 4] : null, width: 2.4, label: 'Post-LayerNorm' });
      gradSeries.push({ x: xs, y: postGrad, color: 's2', dash: mode === 'compare' ? [6, 4] : null, width: 2.4, label: 'Post-LayerNorm' });
    }
    if (mode === 'post-ln') {
      // Keep Pre-RMSNorm as a subtle dashed reference when isolating Post-LN.
      actSeries.push({ x: xs, y: preAct, color: 's1', dash: [3, 4], width: 1.5, alpha: 0.7, label: 'Pre-RMSNorm (ref)' });
      gradSeries.push({ x: xs, y: preGrad, color: 's1', dash: [3, 4], width: 1.5, alpha: 0.7, label: 'Pre-RMSNorm (ref)' });
    }
    if (mode === 'no-norm' && noNorm) {
      const noAct = copyBounded(noNorm.actRms, noActBuf, n, 1e6);
      const noGrad = copyBounded(noNorm.gradNorm, noGradBuf, n, 1e8);
      actSeries.push({ x: xs, y: preAct, color: 's1', dash: [3, 4], width: 1.5, alpha: 0.75, label: 'Pre-RMSNorm (ref)' });
      actSeries.push({ x: xs, y: noAct, color: 'bad', width: 2.4, points: 2.5, label: 'Unnormalised' });
      gradSeries.push({ x: xs, y: preGrad, color: 's1', dash: [3, 4], width: 1.5, alpha: 0.75, label: 'Pre-RMSNorm (ref)' });
      gradSeries.push({ x: xs, y: noGrad, color: 'bad', width: 2.4, points: 2.5, label: 'Unnormalised' });
    }

    const isNoNorm = mode === 'no-norm';
    const actMax = isNoNorm ? 1e6 : Math.max(2, Math.ceil(pre.maxActRms * 1.15));
    actPlot.setAxes({
      x: { min: 0, max: L },
      y: { log: isNoNorm, min: isNoNorm ? 0.5 : 0, max: actMax },
    });
    const maxG = Math.max(
      10,
      mode === 'pre-rmsnorm' ? pre.maxGradNorm : Math.max(pre.maxGradNorm, Number.isFinite(post.maxGradNorm) ? post.maxGradNorm : 1e5),
    );
    const minG = Math.min(0.5, pre.minGradNorm, post.minGradNorm);
    gradPlot.setAxes({
      x: { min: 0, max: L },
      y: { log: true, min: 10 ** Math.floor(Math.log10(Math.max(1e-4, minG))), max: 10 ** Math.ceil(Math.log10(Math.min(1e7, maxG * 1.3))) },
    });

    actPlot.draw(actSeries);
    gradPlot.draw(gradSeries);

    rdPreRms.set(fmtNum(pre.finalActRms), '');
    rdPostRms.set(fmtNum(post.finalActRms), '');
    rdPreRatio.set(`×${fmtNum(pre.gradRatio)}`, pre.gradRatio < 35 ? 'good' : '');
    rdPostRatio.set(`×${fmtNum(post.gradRatio)}`, post.gradRatio > 80 ? 'bad' : post.gradRatio < 35 ? 'good' : '');

    let msg;
    if (mode === 'no-norm') {
      msg = `No normalisation: forward RMS explodes past 10⁶ and overflows Float64 by block ${noNorm.overflowLayer > 0 ? noNorm.overflowLayer : L}.`;
    } else if (post.gradRatio > 80) {
      msg = `Post-LayerNorm instability: forward RMS stays hidden at 1.00 while backward gradients amplify ×${fmtNum(post.gradRatio)} across ${L} blocks (Pre-RMSNorm stays at ×${fmtNum(pre.gradRatio)}).`;
    } else if (residualScale) {
      msg = `Residual scaling 1/√(2L) keeps both forward RMS (${fmtNum(pre.finalActRms)}) and Pre-RMSNorm gradient ratio (×${fmtNum(pre.gradRatio)}) tight across ${L} blocks.`;
    } else {
      msg = `Bounded regime: Pre-RMSNorm forward RMS grows smoothly like √ℓ to ${fmtNum(pre.finalActRms)}, with gradient ratio ×${fmtNum(pre.gradRatio)} vs. Post-LN ×${fmtNum(post.gradRatio)}.`;
    }
    if (msg !== lastStatus) f.status.textContent = lastStatus = msg;
  }

  signal?.addEventListener('abort', () => {
    actPlot.destroy();
    gradPlot.destroy();
  });

  update();
  return () => {
    actPlot.destroy();
    gradPlot.destroy();
  };
}
