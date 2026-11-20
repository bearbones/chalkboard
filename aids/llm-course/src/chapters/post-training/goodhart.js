// rlvr-goodhart: interactive KL-penalised RLVR / policy optimisation lab.
// Plots Proxy Reward, True Task Reward, and D_KL(pi || pi_ref) across RL steps
// alongside action-distribution bars showing loophole takeover when beta -> 0.

import { frame, slider, select, button, readout, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette } from '../../kit/palette.js';
import { STRATEGIES, createRlWorkspace, simulateRlOptimization } from '../../sims/posttrain.js';

const PRESETS = {
  default: { algorithm: 'reinforce', beta: 0.2, lr: 0.25, steps: 160 },
  'reward-hacking': { algorithm: 'reinforce', beta: 0.0, lr: 0.25, steps: 160 },
  'healthy-kl': { algorithm: 'reinforce', beta: 0.2, lr: 0.25, steps: 160 },
  'grpo-collapse': { algorithm: 'grpo', beta: 0.0, lr: 0.25, steps: 160 },
};

const ALGORITHMS = [
  ['reinforce', 'REINFORCE (KL)'],
  ['grpo', 'GRPO'],
  ['ppo', 'PPO-Clip'],
];

const MAX_STEPS = 240;

export function mountRlvrGoodhart(fig, { signal }) {
  const key = fig.dataset.preset;
  const p = { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
  const f = frame(fig, { title: 'RLVR policy trajectories and Goodhart collapse', wide: true });
  f.stage.classList.add('cols');

  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const curvePlot = new Plot(left, {
    x: { label: 'RL update step', min: 0, max: p.steps },
    y: { label: 'reward / KL (nats)', min: 0 },
    aspect: 1.4,
    label: 'Proxy reward, true task reward, and KL divergence across RL updates',
  });

  const barBox = canvasBox(right, {
    aspect: 1.4,
    minHeight: 220,
    label: 'Action probability distribution comparing SFT reference policy against trained RL policy',
  });

  const ws = createRlWorkspace(MAX_STEPS, STRATEGIES.length);
  let lastRes = null;

  const algSel = select(f.controls, { label: 'Algorithm', options: ALGORITHMS, value: p.algorithm, onChange: update });
  const betaS = slider(f.controls, {
    label: 'KL penalty β',
    min: 0,
    max: 0.4,
    step: 0.01,
    value: p.beta,
    fmt: (v) => v.toFixed(2),
    onInput: update,
  });
  const lrS = slider(f.controls, {
    label: 'step size η',
    min: 0.05,
    max: 0.5,
    step: 0.01,
    value: p.lr,
    fmt: (v) => v.toFixed(2),
    onInput: update,
  });
  const stepsS = slider(f.controls, {
    label: 'RL steps',
    min: 40,
    max: MAX_STEPS,
    step: 10,
    value: p.steps,
    fmt: (v) => String(Math.round(v)),
    onInput: update,
  });

  button(f.controls, {
    label: 'Collapse (β = 0)',
    onClick: () => {
      betaS.set(0, { silent: true });
      update();
    },
  });
  button(f.controls, {
    label: 'Safe KL (β = 0.20)',
    onClick: () => {
      betaS.set(0.2, { silent: true });
      update();
    },
  });

  const rdProxy = readout(f.readouts, { label: 'proxy reward R̃' });
  const rdTrue = readout(f.readouts, { label: 'true task reward R*' });
  const rdGap = readout(f.readouts, { label: 'Goodhart gap (R̃ − R*)' });
  const rdKl = readout(f.readouts, { label: 'KL D_KL(π ‖ π_ref)' });
  const rdLoop = readout(f.readouts, { label: 'loophole mass' });

  function drawOverlay(ctx, tx, ty, area, pal) {
    const y1 = ty(1);
    if (y1 >= area.y0 && y1 <= area.y1) {
      ctx.strokeStyle = pal.css('line');
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(area.x0, Math.round(y1) + 0.5);
      ctx.lineTo(area.x1, Math.round(y1) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = pal.css('muted');
      ctx.font = '11px "Atkinson Hyperlegible", system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('reward ceiling = 1.0', area.x1 - 6, y1 - 3);
    }
  }

  function drawBars() {
    if (!lastRes) return;
    const { ctx, width: W, height: H } = barBox;
    const pal = palette();
    barBox.clear(pal.css('board'));

    const compact = W < 340;
    const padL = 12;
    const padR = 14;
    const padT = 28;
    const padB = 12;
    const plotW = Math.max(80, W - padL - padR);
    const rowH = (H - padT - padB) / STRATEGIES.length;

    // Header legend
    ctx.font = '12px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.css('muted', 0.45);
    ctx.fillRect(padL, 10, 12, 7);
    ctx.fillStyle = pal.css('muted');
    ctx.fillText('SFT prior π_ref', padL + 17, 14);

    const xLeg2 = compact ? padL + 115 : padL + 130;
    ctx.fillStyle = pal.css('s1');
    ctx.fillRect(xLeg2, 10, 12, 7);
    ctx.fillStyle = pal.css('ink');
    ctx.fillText('RL policy π_θ', xLeg2 + 17, 14);

    for (let i = 0; i < STRATEGIES.length; i++) {
      const s = STRATEGIES[i];
      const pRef = lastRes.refProbs[i];
      const pEnd = lastRes.finalProbs[i];
      const y0 = padT + i * rowH;

      // Label row
      ctx.font = compact ? '600 11.5px "Atkinson Hyperlegible", system-ui, sans-serif' : '600 12.5px "Atkinson Hyperlegible", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = s.loophole ? pal.css('bad') : pal.css('ink');
      ctx.fillText(s.name, padL, y0 + 2);

      // Proxy vs true tag right-aligned
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = pal.css('muted');
      const tag = compact ? `R̃=${s.proxyReward.toFixed(2)} R*=${s.trueReward.toFixed(1)}` : `proxy ${s.proxyReward.toFixed(2)} · true ${s.trueReward.toFixed(2)}`;
      ctx.fillText(tag, W - padR, y0 + 3);

      // Bar tracks
      const barY = y0 + 21;
      const barW = Math.max(40, plotW - 44);
      const trackH = Math.max(14, Math.min(22, rowH - 28));
      ctx.fillStyle = pal.css('grid', 0.65);
      ctx.fillRect(padL, barY, barW, trackH);

      // Reference bar (upper thin stripe)
      const refH = Math.max(4, Math.round(trackH * 0.34));
      ctx.fillStyle = pal.css('muted', 0.48);
      ctx.fillRect(padL, barY, barW * pRef, refH);

      // Final policy bar (lower thicker stripe)
      const endY = barY + refH + 1;
      const endH = Math.max(6, trackH - refH - 1);
      ctx.fillStyle = s.loophole ? pal.css('bad') : i === 0 ? pal.css('s1') : pal.css('s4');
      ctx.fillRect(padL, endY, barW * pEnd, endH);

      // Border
      ctx.strokeStyle = pal.css('line');
      ctx.lineWidth = 1;
      ctx.strokeRect(padL + 0.5, barY + 0.5, barW - 1, trackH - 1);

      // Percentage text
      ctx.font = '600 11.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = s.loophole && pEnd > 0.3 ? pal.css('bad') : pal.css('ink');
      ctx.fillText(`${Math.round(pEnd * 100)}%`, W - padR, barY + trackH / 2);
    }
  }

  barBox.onResize(drawBars);

  function update() {
    const beta = betaS.value;
    const steps = Math.round(stepsS.value);
    const lr = lrS.value;
    const algorithm = algSel.value;

    lastRes = simulateRlOptimization({ beta, steps, lr, algorithm, workspace: ws });

    curvePlot.setAxes({ x: { min: 0, max: steps } });
    if (!curvePlot.series.length) {
      curvePlot.draw(
        [
          { x: ws.steps, y: ws.trueReward, color: 's1', width: 2.4, label: 'true task reward R*' },
          { x: ws.steps, y: ws.proxyReward, color: 's2', dash: [6, 3], width: 2, label: 'proxy reward R̃' },
          { x: ws.steps, y: ws.kl, color: 's3', dash: [2, 3], width: 2, label: 'D_KL(π ‖ π_ref) [nats]' },
        ],
        { yExtent: [0, 1.1], extra: drawOverlay },
      );
    } else {
      curvePlot.render();
    }
    drawBars();

    const gap = lastRes.finalProxyReward - lastRes.finalTrueReward;
    const loopPct = lastRes.finalLoopholeMass * 100;
    rdProxy.set(lastRes.finalProxyReward.toFixed(3));
    rdTrue.set(lastRes.finalTrueReward.toFixed(3), lastRes.finalTrueReward >= 0.72 ? 'good' : lastRes.finalTrueReward < 0.55 ? 'bad' : '');
    rdGap.set(gap.toFixed(3), gap > 0.25 ? 'bad' : gap < 0.12 ? 'good' : '');
    rdKl.set(`${lastRes.finalKl.toFixed(3)} nats`);
    rdLoop.set(`${loopPct.toFixed(1)}%`, loopPct > 30 ? 'bad' : loopPct < 25 ? 'good' : '');

    if (beta === 0 || loopPct > 50) {
      f.status.textContent = `Goodhart collapse: loopholes hold ${loopPct.toFixed(0)}% mass, lifting proxy reward to ${lastRes.finalProxyReward.toFixed(3)} while true reward drops to ${lastRes.finalTrueReward.toFixed(3)}.`;
    } else if (beta >= 0.34) {
      f.status.textContent = `Strong KL anchor (β = ${beta.toFixed(2)}): policy stays near π_ref (D_KL = ${lastRes.finalKl.toFixed(3)} nats), keeping verbose padding at ${Math.round(lastRes.finalProbs[1] * 100)}%.`;
    } else {
      f.status.textContent = `KL trust region active (β = ${beta.toFixed(2)}): true reward reaches ${lastRes.finalTrueReward.toFixed(3)} with D_KL = ${lastRes.finalKl.toFixed(3)} nats.`;
    }
  }

  update();

  const onAbort = () => {
    curvePlot.destroy();
    barBox.destroy();
  };
  signal?.addEventListener('abort', onAbort);
  return onAbort;
}
