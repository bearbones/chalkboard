// attn-iir: interactive z^-1 feedback-pole lab vs. O(1) attention skip path.
// Shows forward impulse propagation h_t and exact reverse-mode gradient
// |dh_T / dh_t| across t = 0 .. 32, with optional tanh nonlinearity.

import { fmt } from '../../kit/dom.js';
import { frame, slider, toggle, button, readout } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { simulateIirRecurrence } from '../../sims/attention.js';

const PRESETS = {
  default: { a: 0.85, nonlinear: false },
  'pole-blowup': { a: 1.2, nonlinear: false },
  'unit-pole': { a: 1.0, nonlinear: false },
  'tanh-sat': { a: 1.2, nonlinear: true },
};

const STEPS = 32;
const N = STEPS + 1;

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

export function mountIir(fig, { signal }) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'z⁻¹ feedback pole vs. O(1) attention skip path', wide: true });
  f.stage.classList.add('cols');
  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const fwdPlot = new Plot(left, {
    x: { label: 'time step t', min: 0, max: STEPS },
    y: { label: 'forward state h_t' },
    aspect: 1.38,
    label: 'Forward impulse response h_t of the z^-1 recurrent cell across 32 steps',
  });
  const gradPlot = new Plot(right, {
    x: { label: 'source step t (delay 32 − t)', min: 0, max: STEPS },
    y: { label: '|∂h_32 / ∂h_t| (log)', log: true, min: 1e-11, max: 1e4 },
    aspect: 1.38,
    label: 'Backward gradient magnitude from step 32 to step t on a log scale alongside O(1) attention skip path',
  });

  // Preallocated scratch buffers (zero allocation during slider drags)
  const simOut = {
    t: new Float64Array(N),
    lag: new Float64Array(N),
    x: new Float64Array(N),
    u: new Float64Array(N),
    h: new Float64Array(N),
    gradH: new Float64Array(N),
    gradX: new Float64Array(N),
    stepJac: new Float64Array(N),
    attnSkip: new Float64Array(N),
  };
  const unitRef = new Float64Array(N);
  const gradMag = new Float64Array(N);
  const linPoleRef = new Float64Array(N);
  unitRef.fill(1);

  const aS = slider(f.controls, {
    label: 'pole gain a',
    min: 0.5,
    max: 1.25,
    step: 0.01,
    value: p.a,
    fmt: (v) => v.toFixed(2),
    onInput: () => update(),
  });
  const nlT = toggle(f.controls, {
    label: 'tanh nonlinearity',
    checked: p.nonlinear,
    onChange: () => update(),
  });
  button(f.controls, {
    label: 'Reset',
    onClick: () => {
      aS.set(p.a, { silent: true });
      nlT.set(p.nonlinear, { silent: true });
      update();
    },
  });

  const rdA = readout(f.readouts, { label: 'pole gain a' });
  const rdH = readout(f.readouts, { label: 'forward h_32' });
  const rdG = readout(f.readouts, { label: 'backward ∂h_32/∂h_0' });
  const rdAttn = readout(f.readouts, { label: 'attention skip path' });

  fwdPlot.draw(
    [
      { x: simOut.t, y: simOut.h, color: 's1', width: 2.2, points: 2.4, label: 'RNN state h_t' },
      { x: simOut.t, y: unitRef, color: 'muted', width: 1.3, dash: [4, 4], label: 'unit pole h = 1' },
    ],
    { yExtent: [-0.05, 1.15] },
  );

  gradPlot.draw([
    { x: simOut.t, y: gradMag, color: 's1', width: 2.2, points: 2.4, label: 'RNN |∂h_32 / ∂h_t|' },
    { x: simOut.t, y: simOut.attnSkip, color: 's3', width: 2.1, dash: [6, 4], label: 'Attention O(1) skip' },
    { x: simOut.t, y: linPoleRef, color: 'muted', width: 1.4, dash: [2, 3], label: 'Linear pole |a|^(32−t)' },
  ]);

  function update() {
    const a = aS.value;
    const nonlinear = nlT.value;
    const res = simulateIirRecurrence({ a, steps: STEPS, nonlinear, injectStep: 0, out: simOut });

    for (let k = 0; k < N; k++) {
      gradMag[k] = Math.max(1e-11, Math.min(1e4, Math.abs(res.gradH[k])));
      linPoleRef[k] = Math.max(1e-11, Math.min(1e4, Math.pow(Math.abs(a), STEPS - k)));
    }

    fwdPlot.render();
    gradPlot.render();

    const g0 = res.finalGrad;
    const absG0 = Math.abs(g0);
    const gCls = absG0 < 0.01 || absG0 > 50 ? 'bad' : absG0 >= 0.25 && absG0 <= 4 ? 'good' : '';
    const hCls = !nonlinear && a > 1.05 ? 'bad' : Math.abs(res.finalState - 1) < 0.05 ? 'good' : '';

    rdA.set(a.toFixed(2));
    rdH.set(fmt(res.finalState, 3), hCls);
    rdG.set(fmt(g0, 3), gCls);
    rdAttn.set('1.0 (1 edge)', 'good');

    if (res.regime === 'exploding') {
      f.status.textContent = `Pole outside unit circle (a = ${a.toFixed(2)} > 1): forward state and backward gradient blow up as a^(32−t).`;
    } else if (res.regime === 'saturated') {
      f.status.textContent = `tanh caps |h_t| < 1, yet saturation shrinks f′(u_t) = 1 − h_t² and collapses ∂h_32/∂h_0 to ${fmt(g0, 2)}.`;
    } else if (res.regime === 'vanishing') {
      f.status.textContent = `Pole inside unit circle (a = ${a.toFixed(2)} < 1): gradient decays exponentially across 32 delay edges while attention skip stays 1.`;
    } else {
      f.status.textContent = `Unit-circle pole (a = 1.00): linear state preserves gradient 1.0 across 32 steps; tanh still damps via 1 − h_t².`;
    }
  }

  update();

  const onAbort = () => {
    fwdPlot.destroy();
    gradPlot.destroy();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  return onAbort;
}
