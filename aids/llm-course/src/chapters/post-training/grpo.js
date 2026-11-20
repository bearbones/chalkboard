// rlvr-grpo: interactive GRPO group-relative advantage & PPO clipped surrogate lab.
// Reader edits group outcome rewards r_1..r_G (via preset, slider, or canvas drag)
// and inspects zero-mean unit-variance advantages A_i beside the asymmetric PPO-Clip curve.

import { frame, slider, select, readout, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette } from '../../kit/palette.js';
import { clamp } from '../../sims/util.js';
import { grpoAdvantages, ppoClippedObjective, ppoClipInfo } from '../../sims/posttrain.js';

const GROUP_PRESETS = {
  'sparse-pass': [1, 0, 0, 0, 0, 0],
  balanced: [1, 1, 1, 0, 0, 0],
  'easy-prompt': [1, 1, 1, 1, 1, 0],
  'all-fail': [0, 0, 0, 0, 0, 0],
  graded: [0, 0.2, 0.5, 0.8, 1.0, 1.0],
};

const PRESET_OPTIONS = [
  ['sparse-pass', 'Sparse pass [1,0,0,0,0,0]'],
  ['balanced', 'Balanced [1,1,1,0,0,0]'],
  ['easy-prompt', 'Easy prompt [1,1,1,1,1,0]'],
  ['all-fail', 'All fail [0,0,0,0,0,0]'],
  ['graded', 'Graded [0,0.2,0.5,0.8,1,1]'],
];

const G = 6;
const NPTS = 121;

export function mountRlvrGrpo(fig, { signal }) {
  const f = frame(fig, { title: 'GRPO group-relative advantages & PPO clipped surrogate', wide: true });
  f.stage.classList.add('cols');

  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const barBox = canvasBox(left, {
    aspect: 1.38,
    minHeight: 220,
    label: 'Group rollout outcome rewards r_i and group-relative advantages A_i',
  });
  barBox.canvas.style.touchAction = 'none';
  barBox.canvas.style.cursor = 'pointer';

  const ppoPlot = new Plot(right, {
    x: { label: 'probability ratio r = π / π_old', min: 0.4, max: 1.6 },
    y: { label: 'surrogate objective L', min: -3.2, max: 3.2 },
    aspect: 1.38,
    label: 'PPO clipped surrogate objective vs unclipped ratio objective',
  });

  const rewards = Float64Array.from(GROUP_PRESETS['sparse-pass']);
  const advs = new Float64Array(G);
  const rx = new Float64Array(NPTS);
  const yUnclipped = new Float64Array(NPTS);
  const yClipped = new Float64Array(NPTS);
  for (let i = 0; i < NPTS; i++) rx[i] = 0.4 + (1.2 * i) / (NPTS - 1);

  let selectedIdx = 0;

  const presetSel = select(f.controls, {
    label: 'Group preset',
    options: PRESET_OPTIONS,
    value: 'sparse-pass',
    onChange: (v) => {
      const arr = GROUP_PRESETS[v] || GROUP_PRESETS['sparse-pass'];
      for (let i = 0; i < G; i++) rewards[i] = arr[i];
      rewardS.set(rewards[selectedIdx], { silent: true });
      update();
    },
  });

  const rolloutSel = select(f.controls, {
    label: 'Selected rollout',
    options: Array.from({ length: G }, (_, i) => [String(i), `Rollout #${i + 1}`]),
    value: '0',
    onChange: (v) => {
      selectedIdx = Number(v) || 0;
      rewardS.set(rewards[selectedIdx], { silent: true });
      update();
    },
  });

  const rewardS = slider(f.controls, {
    label: 'reward r_k',
    min: 0,
    max: 1,
    step: 0.05,
    value: rewards[selectedIdx],
    fmt: (v) => v.toFixed(2),
    onInput: (v) => {
      rewards[selectedIdx] = v;
      update();
    },
  });

  const epsS = slider(f.controls, {
    label: 'clip ε',
    min: 0.05,
    max: 0.4,
    step: 0.01,
    value: 0.2,
    fmt: (v) => v.toFixed(2),
    onInput: update,
  });

  const ratioS = slider(f.controls, {
    label: 'ratio π / π_old',
    min: 0.5,
    max: 1.5,
    step: 0.02,
    value: 1.25,
    fmt: (v) => v.toFixed(2),
    onInput: update,
  });

  const rdMean = readout(f.readouts, { label: 'group mean r̄' });
  const rdStd = readout(f.readouts, { label: 'group std s_r' });
  const rdAdv = readout(f.readouts, { label: 'selected A_k' });
  const rdObj = readout(f.readouts, { label: 'PPO-Clip L' });
  const rdGrad = readout(f.readouts, { label: 'gradient status' });

  function drawBars() {
    const { ctx, width: W, height: H } = barBox;
    const pal = palette();
    barBox.clear(pal.css('board'));

    const padL = 36;
    const padR = 12;
    const padT = 26;
    const padB = 34;
    const plotW = Math.max(80, W - padL - padR);
    const plotH = Math.max(80, H - padT - padB);
    const midY = padT + plotH * 0.5;
    const maxA = 2.6;
    const colW = plotW / G;

    // Header hint
    ctx.font = '11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = pal.css('muted');
    ctx.fillText('Click or drag any bar to edit r_i (zero line = group mean r̄)', 10, 6);

    // Grid & zero axis
    ctx.strokeStyle = pal.css('grid');
    ctx.lineWidth = 1;
    for (const tick of [-2, -1, 1, 2]) {
      const y = midY - (tick / maxA) * (plotH * 0.46);
      ctx.beginPath();
      ctx.moveTo(padL, Math.round(y) + 0.5);
      ctx.lineTo(W - padR, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillStyle = pal.css('muted');
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(tick > 0 ? `+${tick}` : `${tick}`, padL - 5, y);
    }

    ctx.strokeStyle = pal.css('line');
    ctx.beginPath();
    ctx.moveTo(padL, Math.round(midY) + 0.5);
    ctx.lineTo(W - padR, Math.round(midY) + 0.5);
    ctx.stroke();
    ctx.fillStyle = pal.css('muted');
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('0', padL - 5, midY);

    for (let i = 0; i < G; i++) {
      const a = advs[i];
      const r = rewards[i];
      const cx = padL + (i + 0.5) * colW;
      const bw = Math.min(34, colW * 0.58);
      const hBar = clamp((Math.abs(a) / maxA) * (plotH * 0.46), 0, plotH * 0.46);
      const isSel = i === selectedIdx;

      if (isSel) {
        ctx.fillStyle = pal.css('write', 0.14);
        ctx.fillRect(padL + i * colW + 2, padT, colW - 4, plotH);
        ctx.strokeStyle = pal.css('write', 0.85);
        ctx.lineWidth = 1.5;
        ctx.strokeRect(padL + i * colW + 2.5, padT + 0.5, colW - 5, plotH - 1);
      }

      const barColor = a > 1e-6 ? pal.css('good') : a < -1e-6 ? pal.css('bad') : pal.css('muted');
      ctx.fillStyle = barColor;
      if (a >= 0) {
        ctx.fillRect(cx - bw / 2, midY - hBar, bw, Math.max(2, hBar));
      } else {
        ctx.fillRect(cx - bw / 2, midY, bw, Math.max(2, hBar));
      }

      // Value label above/below bar
      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = a >= 0 ? 'bottom' : 'top';
      ctx.fillStyle = barColor;
      const ly = a >= 0 ? Math.max(padT + 11, midY - hBar - 3) : Math.min(padT + plotH - 11, midY + hBar + 3);
      ctx.fillText(a >= 0 ? `+${a.toFixed(2)}` : a.toFixed(2), cx, ly);

      // Footer label: #i and reward
      ctx.font = isSel ? '700 11px "Atkinson Hyperlegible", system-ui, sans-serif' : '11px "Atkinson Hyperlegible", system-ui, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillStyle = isSel ? pal.css('ink') : pal.css('muted');
      ctx.fillText(`#${i + 1} (${r.toFixed(1)})`, cx, H - padB + 7);
    }
  }

  // Pointer interaction on bar chart to pick rollout and scrub reward
  let dragging = false;
  function handlePointer(e) {
    const pt = barBox.pointer(e);
    const padL = 36;
    const padR = 12;
    const padT = 26;
    const padB = 34;
    const plotW = Math.max(80, barBox.width - padL - padR);
    const plotH = Math.max(80, barBox.height - padT - padB);
    const idx = clamp(Math.floor(((pt.x - padL) / plotW) * G), 0, G - 1);
    const frac = clamp(1 - (pt.y - padT) / plotH, 0, 1);
    selectedIdx = idx;
    rewards[idx] = Math.round(frac * 20) / 20;
    rolloutSel.set(String(idx), { silent: true });
    rewardS.set(rewards[idx], { silent: true });
    update();
  }
  barBox.canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    barBox.canvas.setPointerCapture?.(e.pointerId);
    handlePointer(e);
  });
  barBox.canvas.addEventListener('pointermove', (e) => {
    if (dragging) handlePointer(e);
  });
  const endDrag = () => {
    dragging = false;
  };
  barBox.canvas.addEventListener('pointerup', endDrag);
  barBox.canvas.addEventListener('pointercancel', endDrag);

  function drawTrustBand(ctx, tx, ty, area, pal) {
    const eps = epsS.value;
    const xLo = tx(1 - eps);
    const xHi = tx(1 + eps);
    ctx.fillStyle = pal.css('s3', 0.08);
    ctx.fillRect(xLo, area.y0, xHi - xLo, area.y1 - area.y0);
    ctx.strokeStyle = pal.css('s3', 0.65);
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    for (const x of [xLo, xHi]) {
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, area.y0);
      ctx.lineTo(Math.round(x) + 0.5, area.y1);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  function drawMarker(ctx, tx, ty, area, pal) {
    const r = ratioS.value;
    const a = advs[selectedIdx];
    const eps = epsS.value;
    const info = ppoClipInfo(r, a, eps);
    const px = tx(r);
    const py = ty(info.objective);
    ctx.fillStyle = info.activeClip ? pal.css('bad') : pal.css('accent');
    ctx.strokeStyle = pal.css('board');
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = '600 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.fillStyle = info.activeClip ? pal.css('bad') : pal.css('ink');
    ctx.textAlign = px > (area.x0 + area.x1) / 2 ? 'right' : 'left';
    ctx.textBaseline = 'bottom';
    const label = info.activeClip ? 'clipped (0 grad)' : 'active gradient';
    ctx.fillText(label, px + (px > (area.x0 + area.x1) / 2 ? -8 : 8), Math.max(area.y0 + 16, py - 6));
  }

  barBox.onResize(drawBars);

  function update() {
    let sum = 0;
    for (let i = 0; i < G; i++) sum += rewards[i];
    const mean = sum / G;
    let sq = 0;
    for (let i = 0; i < G; i++) {
      const d = rewards[i] - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / G);
    grpoAdvantages(rewards, 1e-8, advs);

    const aSel = advs[selectedIdx];
    const eps = epsS.value;
    const ratio = ratioS.value;
    let maxAbsY = 1.2;
    for (let i = 0; i < NPTS; i++) {
      const r = rx[i];
      yUnclipped[i] = r * aSel;
      yClipped[i] = ppoClippedObjective(r, aSel, eps);
      maxAbsY = Math.max(maxAbsY, Math.abs(yUnclipped[i]) * 1.08);
    }

    ppoPlot.setAxes({ y: { min: -maxAbsY, max: maxAbsY } });
    if (!ppoPlot.series.length) {
      ppoPlot.draw(
        [
          { x: rx, y: yUnclipped, color: 'muted', dash: [5, 4], width: 1.8, label: 'unclipped r · A_k' },
          { x: rx, y: yClipped, color: 's1', width: 2.4, label: 'PPO-Clip objective' },
        ],
        { under: drawTrustBand, extra: drawMarker },
      );
    } else {
      ppoPlot.render();
    }
    drawBars();

    const info = ppoClipInfo(ratio, aSel, eps);
    rdMean.set(mean.toFixed(3));
    rdStd.set(std.toFixed(3), std === 0 ? 'bad' : '');
    rdAdv.set((aSel >= 0 ? '+' : '') + aSel.toFixed(3), aSel > 0.05 ? 'good' : aSel < -0.05 ? 'bad' : '');
    rdObj.set(info.objective.toFixed(3));
    if (std === 0) {
      rdGrad.set('zero variance (0 grad)', 'bad');
      f.status.textContent = `All ${G} rollouts scored ${mean.toFixed(2)}: s_r = 0, so every advantage A_i vanishes and GRPO produces zero gradient signal.`;
    } else if (info.activeClip) {
      rdGrad.set('clipped (0 grad)', 'bad');
      f.status.textContent = `Rollout #${selectedIdx + 1} has A = ${aSel.toFixed(2)} and ratio r = ${ratio.toFixed(2)}: outside [1 − ε, 1 + ε] in the advantageous direction, PPO-Clip flattens the gradient to zero.`;
    } else {
      rdGrad.set('active gradient', 'good');
      f.status.textContent = `Rollout #${selectedIdx + 1} has A = ${aSel.toFixed(2)} and ratio r = ${ratio.toFixed(2)}: surrogate gradient is active (preset: ${presetSel.value}).`;
    }
  }

  update();

  const onAbort = () => {
    ppoPlot.destroy();
    barBox.destroy();
  };
  signal?.addEventListener('abort', onAbort);
  return onAbort;
}
