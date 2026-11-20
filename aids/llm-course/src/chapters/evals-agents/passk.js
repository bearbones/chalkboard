// eval-passk: interactive unbiased pass@k vs naive plug-in & flaky/weak-harness distortion.
// Left plot: finite-sample unbiased pass@k vs naive 1 - (1 - c/n)^k.
// Right plot: true capability vs harness-observed pass@k under flakiness f and false-pass g.

import { frame, slider, button, readout } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { passAtK, naivePassAtK, observedPassAtK, fillPassKCurves } from '../../sims/evals.js';

const PRESETS = {
  default: { n: 20, c: 12, k: 5, flakeFn: 0.0, weakTestFp: 0.0 },
  'flaky-ceiling': { n: 20, c: 12, k: 1, flakeFn: 0.35, weakTestFp: 0.0 },
  'weak-mirage': { n: 20, c: 3, k: 10, flakeFn: 0.0, weakTestFp: 0.25 },
  'small-sample': { n: 10, c: 1, k: 10, flakeFn: 0.0, weakTestFp: 0.0 },
};

const MAX_N = 60;

export function mountEvalPassk(fig, { signal }) {
  const key = fig.dataset.preset;
  const p = { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
  const f = frame(fig, { title: 'Unbiased pass@k vs. finite-sample bias and harness noise', wide: true });
  f.stage.classList.add('cols');

  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const estPlot = new Plot(left, {
    x: { label: 'samples k', min: 1, max: p.n },
    y: { label: 'probability', min: 0, max: 1.05 },
    aspect: 1.4,
    label: 'Unbiased pass@k estimator against naive with-replacement plug-in',
  });

  const noisePlot = new Plot(right, {
    x: { label: 'samples k', min: 1, max: p.n },
    y: { label: 'probability', min: 0, max: 1.05 },
    aspect: 1.4,
    label: 'True capability against flaky and weak-harness observed pass@k',
  });

  const curves = {
    ks: new Float64Array(MAX_N),
    unbiased: new Float64Array(MAX_N),
    naive: new Float64Array(MAX_N),
    trueCap: new Float64Array(MAX_N),
    observed: new Float64Array(MAX_N),
    verified: new Float64Array(MAX_N),
  };

  const nS = slider(f.controls, {
    label: 'pool n',
    min: 5,
    max: MAX_N,
    step: 1,
    value: p.n,
    fmt: (v) => String(Math.round(v)),
    onInput: () => {
      const n = Math.round(nS.value);
      cS.input.max = String(n);
      kS.input.max = String(n);
      if (cS.value > n) cS.set(n, { silent: true });
      if (kS.value > n) kS.set(n, { silent: true });
      update();
    },
  });

  const cS = slider(f.controls, {
    label: 'passing c',
    min: 0,
    max: p.n,
    step: 1,
    value: p.c,
    fmt: (v) => String(Math.round(v)),
    onInput: update,
  });

  const kS = slider(f.controls, {
    label: 'target k',
    min: 1,
    max: p.n,
    step: 1,
    value: p.k,
    fmt: (v) => String(Math.round(v)),
    onInput: update,
  });

  const flakeS = slider(f.controls, {
    label: 'flake false-neg f',
    min: 0,
    max: 0.5,
    step: 0.01,
    value: p.flakeFn,
    fmt: (v) => v.toFixed(2),
    onInput: update,
  });

  const fpS = slider(f.controls, {
    label: 'weak-test false-pos g',
    min: 0,
    max: 0.4,
    step: 0.01,
    value: p.weakTestFp,
    fmt: (v) => v.toFixed(2),
    onInput: update,
  });

  function applyPreset(pr) {
    nS.set(pr.n, { silent: true });
    cS.input.max = String(pr.n);
    kS.input.max = String(pr.n);
    cS.set(pr.c, { silent: true });
    kS.set(pr.k, { silent: true });
    flakeS.set(pr.flakeFn, { silent: true });
    fpS.set(pr.weakTestFp, { silent: true });
    update();
  }

  button(f.controls, { label: 'Flaky ceiling', onClick: () => applyPreset(PRESETS['flaky-ceiling']) });
  button(f.controls, { label: 'Weak-test mirage', onClick: () => applyPreset(PRESETS['weak-mirage']) });
  button(f.controls, { label: 'Clean small-n', onClick: () => applyPreset(PRESETS['small-sample']) });

  const rdTrue = readout(f.readouts, { label: 'p_true (c / n)' });
  const rdUnb = readout(f.readouts, { label: 'unbiased pass@k' });
  const rdNaive = readout(f.readouts, { label: 'naive pass@k' });
  const rdObs1 = readout(f.readouts, { label: 'observed pass@1' });
  const rdObsK = readout(f.readouts, { label: 'observed pass@k' });
  const rdBias = readout(f.readouts, { label: 'single-shot bias' });

  function drawKMarker(ctx, tx, ty, area, pal, vals) {
    const k = Math.round(kS.value);
    const px = tx(k);
    ctx.strokeStyle = pal.css('muted', 0.6);
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(px) + 0.5, area.y0);
    ctx.lineTo(Math.round(px) + 0.5, area.y1);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [val, color] of vals) {
      ctx.fillStyle = pal.css(color);
      ctx.strokeStyle = pal.css('board');
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, ty(val), 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  function update() {
    const n = Math.round(nS.value);
    const c = Math.min(n, Math.round(cS.value));
    const k = Math.min(n, Math.round(kS.value));
    const fVal = flakeS.value;
    const gVal = fpS.value;

    fillPassKCurves(n, c, fVal, gVal, curves);

    const pTrue = c / n;
    const unbK = passAtK(n, c, k);
    const naiveK = naivePassAtK(n, c, k);
    const obs1 = observedPassAtK({ pTrue, flakeFn: fVal, weakTestFp: gVal, n, k: 1 });
    const obsK = observedPassAtK({ pTrue, flakeFn: fVal, weakTestFp: gVal, n, k });

    estPlot.setAxes({ x: { min: 1, max: n } });
    if (!estPlot.series.length) {
      estPlot.draw(
        [
          { x: curves.ks, y: curves.unbiased, color: 's1', width: 2.4, label: 'unbiased pass@k' },
          { x: curves.ks, y: curves.naive, color: 's2', dash: [6, 3], width: 2, label: 'naive 1 − (1 − c/n)^k' },
        ],
        {
          extra: (ctx, tx, ty, area, pal) => {
            const kk = Math.min(Math.round(kS.value), Math.round(nS.value));
            const nn = Math.round(nS.value);
            const cc = Math.min(nn, Math.round(cS.value));
            drawKMarker(ctx, tx, ty, area, pal, [
              [passAtK(nn, cc, kk), 's1'],
              [naivePassAtK(nn, cc, kk), 's2'],
            ]);
          },
        },
      );
    } else {
      estPlot.render();
    }

    noisePlot.setAxes({ x: { min: 1, max: n } });
    if (!noisePlot.series.length) {
      noisePlot.draw(
        [
          { x: curves.ks, y: curves.trueCap, color: 'ink', dash: [5, 4], width: 1.8, label: 'true capability' },
          { x: curves.ks, y: curves.observed, color: 's3', width: 2.4, label: 'harness observed (f, g)' },
          { x: curves.ks, y: curves.verified, color: 's4', dash: [2, 3], width: 2, label: 'solved & verified' },
        ],
        {
          extra: (ctx, tx, ty, area, pal) => {
            const nn = Math.round(nS.value);
            const cc = Math.min(nn, Math.round(cS.value));
            const kk = Math.min(nn, Math.round(kS.value));
            const o = observedPassAtK({ pTrue: cc / nn, flakeFn: flakeS.value, weakTestFp: fpS.value, n: nn, k: kk });
            drawKMarker(ctx, tx, ty, area, pal, [
              [o.truePass, 'ink'],
              [o.observed, 's3'],
              [o.effectivePass, 's4'],
            ]);
          },
        },
      );
    } else {
      noisePlot.render();
    }

    const bias = obs1.pObs - pTrue;
    rdTrue.set(pTrue.toFixed(3));
    rdUnb.set(unbK.toFixed(3));
    rdNaive.set(naiveK.toFixed(3), Math.abs(unbK - naiveK) > 0.1 ? 'bad' : '');
    rdObs1.set(obs1.observed.toFixed(3));
    rdObsK.set(obsK.observed.toFixed(3));
    rdBias.set((bias >= 0 ? '+' : '') + bias.toFixed(3), Math.abs(bias) > 0.05 ? 'bad' : Math.abs(bias) < 0.01 ? 'good' : '');

    if (fVal > 0.1 && gVal < 0.05) {
      f.status.textContent = `Flaky ceiling (f = ${fVal.toFixed(2)}): single-sample pass@1 drops from ${pTrue.toFixed(3)} to ${obs1.observed.toFixed(3)}, while retrying k = ${k} samples masks the flake rate at ${obsK.observed.toFixed(3)}.`;
    } else if (gVal > 0.05) {
      f.status.textContent = `Weak-test inflation (g = ${gVal.toFixed(2)}): observed pass@${k} reads ${obsK.observed.toFixed(3)} when true capability is ${obsK.truePass.toFixed(3)}.`;
    } else if (Math.abs(unbK - naiveK) > 0.05) {
      f.status.textContent = `Finite-sample bias at n = ${n}, k = ${k}: unbiased pass@k = ${unbK.toFixed(3)} vs. naive replacement plug-in ${naiveK.toFixed(3)}.`;
    } else {
      f.status.textContent = `Clean harness (f = ${fVal.toFixed(2)}, g = ${gVal.toFixed(2)}): observed pass@1 matches true capability ${pTrue.toFixed(3)}.`;
    }
  }

  update();

  const onAbort = () => {
    estPlot.destroy();
    noisePlot.destroy();
  };
  signal?.addEventListener('abort', onAbort);
  return onAbort;
}
