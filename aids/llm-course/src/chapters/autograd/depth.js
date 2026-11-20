// autograd-depth: backward gradient magnitude ||dL/dx_l|| and forward
// activation RMS across layers l = 1..64, comparing activations, residual
// skip connections, RMSNorm, and weight scale.

import { frame, slider, segmented, toggle, readout } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { fmt } from '../../kit/dom.js';
import { ACTIVATIONS, createChainBuffers, chainGradients } from '../../sims/autograd.js';

const DEPTH = 64;

const PRESETS = {
  default: { activation: 'sigmoid', residual: false, rmsNorm: false, weightScale: 1.0 },
  vanishing: { activation: 'sigmoid', residual: false, rmsNorm: false, weightScale: 1.0 },
  residual: { activation: 'sigmoid', residual: true, rmsNorm: false, weightScale: 1.0 },
  exploding: { activation: 'relu', residual: true, rmsNorm: false, weightScale: 1.5 },
  prenorm: { activation: 'silu', residual: true, rmsNorm: true, weightScale: 1.2 },
};

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

export function mountAutogradDepth(fig) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'Gradient flow across 64 layers', wide: true });
  f.stage.classList.add('cols');
  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const gradPlot = new Plot(left, {
    x: { label: 'layer ℓ (1 = input, 64 = loss)', min: 1, max: DEPTH },
    y: { label: '‖∂L/∂x_ℓ‖₂', log: true, min: 1e-12, max: 1e4 },
    aspect: 1.45,
    label: 'Backward gradient norm across layers 1 to 64 on a log scale',
  });
  const actPlot = new Plot(right, {
    x: { label: 'layer ℓ (1 = input, 64 = loss)', min: 1, max: DEPTH },
    y: { label: 'activation RMS', log: true, min: 1e-6, max: 1e4 },
    aspect: 1.45,
    label: 'Forward activation RMS magnitude across layers 1 to 64 on a log scale',
  });

  const activeBuf = createChainBuffers(DEPTH);
  const refBuf = createChainBuffers(DEPTH);
  const refRes = chainGradients({
    depth: DEPTH,
    activation: 'silu',
    residual: true,
    rmsNorm: true,
    weightScale: 1.0,
    out: refBuf,
  });

  const actCtrl = segmented(f.controls, {
    label: 'Activation',
    options: [
      ['sigmoid', 'Sigmoid'],
      ['relu', 'ReLU'],
      ['gelu', 'GELU'],
      ['silu', 'SiLU'],
    ],
    value: p.activation,
    onChange: () => update(),
  });
  const resCtrl = toggle(f.controls, {
    label: 'Residual skip x + f(x)',
    checked: p.residual,
    onChange: () => update(),
  });
  const rmsCtrl = toggle(f.controls, {
    label: 'Pre-RMSNorm',
    checked: p.rmsNorm,
    onChange: () => update(),
  });
  const scaleCtrl = slider(f.controls, {
    label: 'weight scale',
    min: 0.5,
    max: 2.2,
    step: 0.05,
    value: p.weightScale,
    fmt: (v) => v.toFixed(2),
    onInput: () => update(),
  });

  const rdIn = readout(f.readouts, { label: 'input grad (ℓ=1)' });
  const rdD20 = readout(f.readouts, { label: '20 layers back' });
  const rdRms = readout(f.readouts, { label: 'output RMS (ℓ=64)' });
  const rdReg = readout(f.readouts, { label: 'regime' });

  gradPlot.draw(
    [
      { x: refRes.layers, y: refRes.gradNorm, color: 'muted', dash: [5, 4], width: 1.5, label: 'SiLU + residual + RMSNorm (ref)' },
      { x: activeBuf.layers, y: activeBuf.gradNorm, color: 's1', width: 2.5, label: 'current' },
    ],
    {
      extra(ctx, tx, ty, area, pal) {
        ctx.save();
        ctx.strokeStyle = pal.css('line');
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        const y1 = ty(1);
        if (y1 >= area.y0 && y1 <= area.y1) {
          ctx.beginPath();
          ctx.moveTo(area.x0, y1);
          ctx.lineTo(area.x1, y1);
          ctx.stroke();
        }
        const yVan = ty(1e-8);
        if (yVan >= area.y0 && yVan <= area.y1) {
          ctx.strokeStyle = pal.css('bad', 0.55);
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(area.x0, yVan);
          ctx.lineTo(area.x1, yVan);
          ctx.stroke();
          ctx.fillStyle = pal.css('bad');
          ctx.font = '11px "Atkinson Hyperlegible", system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText('10⁻⁸ vanishing', area.x0 + 6, yVan - 3);
        }
        ctx.restore();
      },
    },
  );

  actPlot.draw([
    { x: refRes.layers, y: refRes.actRms, color: 'muted', dash: [5, 4], width: 1.5, label: 'SiLU + residual + RMSNorm (ref)' },
    { x: activeBuf.layers, y: activeBuf.actRms, color: 's2', width: 2.5, label: 'current' },
  ]);

  function update() {
    const activation = actCtrl.value;
    const residual = resCtrl.value;
    const rmsNorm = rmsCtrl.value;
    const weightScale = scaleCtrl.value;

    const res = chainGradients({
      depth: DEPTH,
      activation,
      residual,
      rmsNorm,
      weightScale,
      out: activeBuf,
    });

    const gPeak = Math.max(10, res.maxGrad);
    const gMaxAxis = Math.min(1e24, 10 ** Math.ceil(Math.log10(gPeak) + 0.1));
    gradPlot.setAxes({ y: { min: 1e-12, max: Math.max(1e2, gMaxAxis) } });

    let aMax = 10;
    for (let k = 0; k < DEPTH; k++) {
      if (Number.isFinite(res.actRms[k]) && res.actRms[k] > aMax) aMax = res.actRms[k];
    }
    const aMaxAxis = Math.min(1e24, 10 ** Math.ceil(Math.log10(aMax) + 0.1));
    actPlot.setAxes({ y: { min: 1e-6, max: Math.max(100, aMaxAxis) } });

    const name = ACTIVATIONS[activation].name;
    gradPlot.series[1].label = name;
    actPlot.series[1].label = `${name} RMS`;
    gradPlot.render();
    gradPlot.renderLegend();
    actPlot.render();
    actPlot.renderLegend();

    const gIn = res.gradInput;
    const g20 = res.gradNorm[DEPTH - 20];
    const outRms = res.actRms[DEPTH - 1];

    const dead = gIn === 0;
    const vanishing = gIn < 1e-6;
    const exploding = gIn > 1e3 || !Number.isFinite(gIn);
    const healthy = !vanishing && !exploding;

    rdIn.set(dead ? '0 (dead)' : fmt(gIn), vanishing || exploding ? 'bad' : 'good');
    rdD20.set(g20 === 0 ? '0' : fmt(g20), g20 < 1e-6 || g20 > 1e3 ? 'bad' : '');
    rdRms.set(fmt(outRms), outRms > 1e3 || outRms < 1e-4 ? 'bad' : '');

    let regime = 'attenuated';
    let cls = '';
    let msg = '';
    if (dead) {
      regime = 'dead ReLU';
      cls = 'bad';
      msg = `${name} chain without residual zeroed out all components before layer 1: gradient is identically 0.`;
    } else if (vanishing) {
      regime = 'vanishing';
      cls = 'bad';
      msg = `Vanishing gradients: ${name} (${residual ? 'with' : 'without'} residual) attenuates 20-layer gradient to ${fmt(g20)} and layer-1 gradient to ${fmt(gIn)}.`;
    } else if (exploding) {
      regime = 'exploding';
      cls = 'bad';
      msg = `Exploding gradients: ${name} without Pre-RMSNorm compounds across 64 layers to ${fmt(gIn)} at layer 1.`;
    } else if (healthy && residual && rmsNorm) {
      regime = 'bounded flow';
      cls = 'good';
      msg = `Pre-RMSNorm + residual keeps gradient flow bounded (${fmt(gIn)} at layer 1) and tames forward RMS (${fmt(outRms)}).`;
    } else {
      regime = residual ? 'skip preserved' : 'balanced';
      cls = 'good';
      msg = `Gradient reaches layer 1 at magnitude ${fmt(gIn)} (20 layers back: ${fmt(g20)}).`;
    }
    rdReg.set(regime, cls);
    if (f.status.textContent !== msg) f.status.textContent = msg;
  }

  update();
  return () => {
    gradPlot.destroy();
    actPlot.destroy();
  };
}
