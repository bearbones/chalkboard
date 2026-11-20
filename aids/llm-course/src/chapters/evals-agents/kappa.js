// eval-kappa: Cohen's kappa class-imbalance paradox beside agent-horizon decay.
// Left canvas: 2x2 confusion matrix + raw agreement p_o vs chance p_e vs kappa.
// Right plot: multi-step compounding reliability (1 - eps)^S vs deterministic verifier recovery.

import { frame, slider, button, readout, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette } from '../../kit/palette.js';
import {
  kappaStats,
  confusionFromPrevalenceAccuracy,
  agentHorizonSuccess,
  fillAgentHorizonCurves,
} from '../../sims/evals.js';

const PRESETS = {
  default: { prevalence: 0.5, accuracy: 0.9, stepErr: 0.05, verifierRecovery: 0.85, stepsMark: 20 },
  'skewed-paradox': { prevalence: 0.05, accuracy: 0.9, stepErr: 0.05, verifierRecovery: 0.85, stepsMark: 20 },
};

const MAX_STEPS = 30;

export function mountEvalKappa(fig, { signal }) {
  const key = fig.dataset.preset;
  const p = { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
  const f = frame(fig, { title: 'Cohen’s κ under class skew & agent horizon reliability', wide: true });
  f.stage.classList.add('cols');

  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const matrixBox = canvasBox(left, {
    aspect: 1.35,
    minHeight: 230,
    label: '2x2 confusion matrix and comparison of raw agreement, chance agreement, and Cohen kappa',
  });

  const horizonPlot = new Plot(right, {
    x: { label: 'trajectory horizon S (steps)', min: 1, max: MAX_STEPS },
    y: { label: 'end-to-end success probability', min: 0, max: 1.05 },
    aspect: 1.35,
    label: 'Agent horizon reliability without verifier vs with deterministic verifier recovery',
  });

  const horizonCurves = {
    steps: new Float64Array(MAX_STEPS),
    raw: new Float64Array(MAX_STEPS),
    recovered: new Float64Array(MAX_STEPS),
  };

  let curCounts = { tp: 450, fp: 70, fn: 30, tn: 450 };
  let curStats = kappaStats(450, 70, 30, 450);

  const prevS = slider(f.controls, {
    label: 'positive prevalence',
    min: 0.02,
    max: 0.5,
    step: 0.01,
    value: p.prevalence,
    fmt: (v) => `${Math.round(v * 100)}%`,
    onInput: update,
  });

  const accS = slider(f.controls, {
    label: 'raw agreement p_o',
    min: 0.6,
    max: 0.98,
    step: 0.01,
    value: p.accuracy,
    fmt: (v) => v.toFixed(2),
    onInput: update,
  });

  const errS = slider(f.controls, {
    label: 'step error ε',
    min: 0.005,
    max: 0.15,
    step: 0.005,
    value: p.stepErr,
    fmt: (v) => v.toFixed(3),
    onInput: update,
  });

  const recS = slider(f.controls, {
    label: 'verifier recovery ρ',
    min: 0,
    max: 1,
    step: 0.02,
    value: p.verifierRecovery,
    fmt: (v) => v.toFixed(2),
    onInput: update,
  });

  const horizonS = slider(f.controls, {
    label: 'horizon S',
    min: 1,
    max: MAX_STEPS,
    step: 1,
    value: p.stepsMark,
    fmt: (v) => String(Math.round(v)),
    onInput: update,
  });

  button(f.controls, {
    label: 'Balanced (50%)',
    onClick: () => {
      prevS.set(0.5, { silent: true });
      accS.set(0.9, { silent: true });
      update();
    },
  });
  button(f.controls, {
    label: 'Skewed (5% rare)',
    onClick: () => {
      prevS.set(0.05, { silent: true });
      accS.set(0.9, { silent: true });
      update();
    },
  });
  button(f.controls, {
    label: 'No verifier (ρ = 0)',
    onClick: () => {
      recS.set(0, { silent: true });
      update();
    },
  });

  const rdPo = readout(f.readouts, { label: 'raw agreement p_o' });
  const rdPe = readout(f.readouts, { label: 'chance p_e' });
  const rdKappa = readout(f.readouts, { label: 'Cohen’s κ' });
  const rdRaw = readout(f.readouts, { label: 'unverified S-step' });
  const rdVer = readout(f.readouts, { label: 'verified S-step' });

  function drawConfusion() {
    const { ctx, width: W, height: H } = matrixBox;
    const pal = palette();
    matrixBox.clear(pal.css('board'));

    const { tp, fp, fn, tn } = curCounts;
    const { po, pe, kappa } = curStats;
    const compact = W < 340;
    const padX = 14;

    // Top section: 2x2 confusion matrix (N = 1000)
    const matY = 26;
    const matH = Math.round(H * 0.44);
    const labelW = compact ? 58 : 74;
    const cellW = (W - padX * 2 - labelW) / 2;
    const cellH = matH / 2;
    const x0 = padX + labelW;

    ctx.font = '600 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.fillStyle = pal.css('muted');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Judge +', x0 + cellW * 0.5, matY - 4);
    ctx.fillText('Judge −', x0 + cellW * 1.5, matY - 4);

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('True +', x0 - 8, matY + cellH * 0.5);
    ctx.fillText('True −', x0 - 8, matY + cellH * 1.5);

    const cells = [
      { r: 0, c: 0, label: 'TP', val: tp, good: true },
      { r: 0, c: 1, label: 'FN', val: fn, good: false },
      { r: 1, c: 0, label: 'FP', val: fp, good: false },
      { r: 1, c: 1, label: 'TN', val: tn, good: true },
    ];
    for (const cell of cells) {
      const cx = x0 + cell.c * cellW;
      const cy = matY + cell.r * cellH;
      const intensity = 0.08 + 0.24 * (cell.val / 1000);
      ctx.fillStyle = cell.good ? pal.css('good', intensity) : pal.css('bad', Math.min(0.32, intensity * 2.2));
      ctx.fillRect(cx + 2, cy + 2, cellW - 4, cellH - 4);
      ctx.strokeStyle = pal.css('line');
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 2.5, cy + 2.5, cellW - 5, cellH - 5);

      ctx.font = '700 13px "JetBrains Mono", monospace';
      ctx.fillStyle = pal.css('ink');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${cell.label}: ${cell.val}`, cx + cellW * 0.5, cy + cellH * 0.5);
    }

    // Bottom section: gauge bars for p_o, p_e, and kappa on [-0.2, 1.0]
    const barTop = matY + matH + 18;
    const barAreaH = H - barTop - 10;
    const rowH = barAreaH / 3;
    const nameW = compact ? 74 : 96;
    const valW = 48;
    const trackX = padX + nameW;
    const trackW = Math.max(60, W - trackX - padX - valW);
    const minV = -0.2;
    const maxV = 1.0;
    const toX = (v) => trackX + ((Math.max(minV, Math.min(maxV, v)) - minV) / (maxV - minV)) * trackW;
    const zeroX = toX(0);

    const bars = [
      { label: 'Raw p_o', v: po, color: 's1' },
      { label: 'Chance p_e', v: pe, color: 'muted' },
      { label: 'Cohen κ', v: kappa, color: kappa < 0.4 ? 'bad' : kappa >= 0.75 ? 'good' : 's3' },
    ];
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const cy = barTop + (i + 0.5) * rowH;
      const bh = Math.max(10, Math.min(16, rowH - 8));

      ctx.font = '600 12px "Atkinson Hyperlegible", system-ui, sans-serif';
      ctx.fillStyle = pal.css('ink');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, padX, cy);

      ctx.fillStyle = pal.css('grid', 0.75);
      ctx.fillRect(trackX, cy - bh / 2, trackW, bh);

      const vx = toX(b.v);
      ctx.fillStyle = pal.css(b.color);
      ctx.fillRect(Math.min(zeroX, vx), cy - bh / 2, Math.max(2, Math.abs(vx - zeroX)), bh);

      ctx.strokeStyle = pal.css('line');
      ctx.beginPath();
      ctx.moveTo(Math.round(zeroX) + 0.5, cy - bh / 2 - 2);
      ctx.lineTo(Math.round(zeroX) + 0.5, cy + bh / 2 + 2);
      ctx.stroke();

      ctx.font = '600 11.5px "JetBrains Mono", monospace';
      ctx.fillStyle = b.color === 'bad' ? pal.css('bad') : pal.css('ink');
      ctx.textAlign = 'right';
      ctx.fillText(b.v.toFixed(3), W - padX, cy);
    }
  }

  matrixBox.onResize(drawConfusion);

  function drawHorizonMarker(ctx, tx, ty, area, pal) {
    const s = Math.round(horizonS.value);
    const px = tx(s);
    const res = agentHorizonSuccess({ stepErr: errS.value, steps: s, verifierRecovery: recS.value });
    ctx.strokeStyle = pal.css('muted', 0.65);
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(px) + 0.5, area.y0);
    ctx.lineTo(Math.round(px) + 0.5, area.y1);
    ctx.stroke();
    ctx.setLineDash([]);

    for (const [val, color] of [
      [res.rawSuccess, 's2'],
      [res.recoveredSuccess, 's1'],
    ]) {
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
    const prev = prevS.value;
    const acc = accS.value;
    const eps = errS.value;
    const rho = recS.value;
    const S = Math.round(horizonS.value);

    curCounts = confusionFromPrevalenceAccuracy(prev, acc, 1000, 0.3);
    curStats = kappaStats(curCounts.tp, curCounts.fp, curCounts.fn, curCounts.tn);
    fillAgentHorizonCurves(eps, rho, MAX_STEPS, horizonCurves);
    const agent = agentHorizonSuccess({ stepErr: eps, steps: S, verifierRecovery: rho });

    if (!horizonPlot.series.length) {
      horizonPlot.draw(
        [
          { x: horizonCurves.steps, y: horizonCurves.recovered, color: 's1', width: 2.4, label: 'with verifier recovery' },
          { x: horizonCurves.steps, y: horizonCurves.raw, color: 's2', dash: [6, 3], width: 2, label: 'no verifier: (1 − ε)^S' },
        ],
        { extra: drawHorizonMarker },
      );
    } else {
      horizonPlot.render();
    }
    drawConfusion();

    rdPo.set(curStats.po.toFixed(3));
    rdPe.set(curStats.pe.toFixed(3));
    rdKappa.set(curStats.kappa.toFixed(3), curStats.kappa < 0.4 ? 'bad' : curStats.kappa >= 0.75 ? 'good' : '');
    rdRaw.set(`${(agent.rawSuccess * 100).toFixed(1)}%`, agent.rawSuccess < 0.5 ? 'bad' : '');
    rdVer.set(`${(agent.recoveredSuccess * 100).toFixed(1)}%`, agent.recoveredSuccess >= 0.8 ? 'good' : '');

    if (curStats.kappa < 0.4) {
      f.status.textContent = `Imbalance paradox: ${Math.round(prev * 100)}% prevalence yields p_e = ${curStats.pe.toFixed(3)}, dragging κ down to ${curStats.kappa.toFixed(3)} despite ${(curStats.po * 100).toFixed(0)}% raw agreement.`;
    } else {
      f.status.textContent = `At ${S} steps (ε = ${eps.toFixed(3)}), unverified success is ${(agent.rawSuccess * 100).toFixed(1)}% vs. ${(agent.recoveredSuccess * 100).toFixed(1)}% with verifier recovery ρ = ${rho.toFixed(2)}.`;
    }
  }

  update();

  const onAbort = () => {
    horizonPlot.destroy();
    matrixBox.destroy();
  };
  signal?.addEventListener('abort', onAbort);
  return onAbort;
}
