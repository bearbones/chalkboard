// ce-perplexity: interactive 5-token logit bank + target selector plotting
// live softmax probabilities, cross-entropy (nats & bits), perplexity, and
// Shannon entropy against the uniform baseline ln(V).

import { frame, slider, select, button, readout, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette } from '../../kit/palette.js';
import { fmt } from '../../kit/dom.js';
import { CE_CANDIDATES, crossEntropySummary } from '../../sims/bpe.js';

const V = CE_CANDIDATES.length;
const CURVE_N = 120;
const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

const PRESETS = {
  default: { logits: [2.8, 1.4, 0.9, -0.4, -2.0], target: 0 },
  uniform: { logits: [0, 0, 0, 0, 0], target: 0 },
  'confident-wrong': { logits: [-2.0, 3.6, 0.5, -0.5, -1.5], target: 0 },
};

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

export function mountCePerplexity(fig) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'Logits, softmax probabilities, cross-entropy, and perplexity', wide: true });
  f.stage.classList.add('cols');
  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const barBox = canvasBox(left, {
    aspect: 1.45,
    minHeight: 205,
    maxHeight: 290,
    label: 'Softmax probabilities across 5 candidate next tokens compared with the uniform 1/V baseline',
  });
  const lossPlot = new Plot(right, {
    x: { label: 'target probability p_target', min: 0, max: 1 },
    y: { label: 'cross-entropy loss −ln p (nats)', min: 0, max: 6.5 },
    aspect: 1.45,
    legendAlways: true,
    label: 'Cross-entropy curve -ln(p) versus uniform baseline ln(5)',
  });

  // Preallocated typed buffers
  const logits = new Float64Array(V);
  const probs = new Float64Array(V);
  const curveP = new Float64Array(CURVE_N);
  const curveL = new Float64Array(CURVE_N);
  const unifP = new Float64Array([0.01, 1]);
  const unifL = new Float64Array([Math.log(V), Math.log(V)]);
  for (let i = 0; i < CURVE_N; i++) {
    const pv = 0.002 + (0.998 * i) / (CURVE_N - 1);
    curveP[i] = pv;
    curveL[i] = -Math.log(pv);
  }

  for (let i = 0; i < V; i++) logits[i] = p.logits[i];

  const targetSel = select(f.controls, {
    label: 'True next token',
    options: CE_CANDIDATES.map((tok, i) => [String(i), `“${tok}”`]),
    value: String(p.target),
    onChange: () => render(),
  });

  const logitSliders = CE_CANDIDATES.map((tok, i) =>
    slider(f.controls, {
      label: `z(“${tok}”)`,
      min: -5,
      max: 5,
      step: 0.1,
      value: logits[i],
      fmt: (v) => v.toFixed(1),
      onInput: (v) => {
        logits[i] = v;
        render();
      },
    }),
  );

  function applyValues(vals, tgtIdx) {
    for (let i = 0; i < V; i++) {
      logits[i] = vals[i];
      logitSliders[i].set(vals[i], { silent: true });
    }
    targetSel.set(String(tgtIdx), { silent: true });
    render();
  }

  button(f.controls, { label: 'Uniform (z = 0)', onClick: () => applyValues([0, 0, 0, 0, 0], Number(targetSel.value)) });
  button(f.controls, { label: 'Confident & right', onClick: () => applyValues([3.4, 1.0, 0.2, -1.0, -2.5], 0) });
  button(f.controls, { label: 'Confident & wrong', onClick: () => applyValues([-2.0, 3.6, 0.5, -0.5, -1.5], 0) });

  const rdProb = readout(f.readouts, { label: 'P(target)' });
  const rdLossNats = readout(f.readouts, { label: 'loss (nats)' });
  const rdLossBits = readout(f.readouts, { label: 'loss (bits)' });
  const rdPpl = readout(f.readouts, { label: 'perplexity e^L' });
  const rdEntropy = readout(f.readouts, { label: 'entropy H(p)' });
  const rdLse = readout(f.readouts, { label: 'log-sum-exp' });

  let curSummary = crossEntropySummary(logits, Number(targetSel.value), probs);

  lossPlot.draw(
    [
      { x: curveP, y: curveL, color: 's1', width: 2.2, label: '−ln p (nats)' },
      { x: unifP, y: unifL, color: 'muted', dash: [5, 4], width: 1.5, label: `uniform ln ${V} = ${Math.log(V).toFixed(2)}` },
    ],
    {
      extra(ctx, tx, ty, area, pal) {
        if (!curSummary) return;
        const pt = curSummary.targetProb;
        const loss = curSummary.lossNats;
        const px = tx(pt);
        const py = ty(Math.min(6.45, loss));
        ctx.save();
        ctx.strokeStyle = pal.css('write');
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(px, area.y1);
        ctx.lineTo(px, py);
        ctx.lineTo(area.x0, py);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = pal.css('write');
        ctx.strokeStyle = pal.css('ink');
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      },
    },
  );

  function drawBars(summary) {
    const { ctx, width: W, height: H } = barBox;
    const pal = palette();
    barBox.clear();

    const tgt = Number(targetSel.value);
    const padL = 72;
    const padR = 54;
    const padT = 26;
    const padB = 22;
    const plotW = Math.max(40, W - padL - padR);
    const rowH = (H - padT - padB) / V;
    const unifX = padL + (1 / V) * plotW;

    ctx.font = `11.5px ${FONT}`;
    ctx.fillStyle = pal.css('muted');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Candidate softmax probability p_i', 8, 12);

    // Uniform 1/V vertical reference line
    ctx.save();
    ctx.strokeStyle = pal.css('muted', 0.75);
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(unifX, padT);
    ctx.lineTo(unifX, H - padB);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = pal.css('muted');
    ctx.font = `10.5px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText(`1/V=${(1 / V).toFixed(2)}`, unifX, H - padB + 11);
    ctx.restore();

    for (let i = 0; i < V; i++) {
      const y = padT + i * rowH;
      const bh = Math.max(12, rowH * 0.62);
      const by = y + (rowH - bh) * 0.5;
      const pv = summary.probs[i];
      const bw = pv * plotW;
      const isTgt = i === tgt;

      ctx.font = `${isTgt ? '700 ' : ''}12px ${MONO}`;
      ctx.fillStyle = isTgt ? pal.css('ink') : pal.css('muted');
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(isTgt ? `★ ${CE_CANDIDATES[i]}` : CE_CANDIDATES[i], padL - 8, by + bh / 2);

      const barTok = isTgt ? (pv >= 1 / V ? 'write' : 'bad') : 's1';
      ctx.fillStyle = pal.css(barTok, isTgt ? 0.38 : 0.25);
      ctx.fillRect(padL, by, bw, bh);
      ctx.strokeStyle = pal.css(barTok);
      ctx.lineWidth = isTgt ? 2.2 : 1.3;
      ctx.strokeRect(padL, by, Math.max(1, bw), bh);

      ctx.textAlign = 'left';
      ctx.fillStyle = pal.css('ink');
      ctx.fillText(`${(pv * 100).toFixed(1)}%`, padL + bw + 6, by + bh / 2);
    }
  }

  function render() {
    const tgt = Number(targetSel.value);
    curSummary = crossEntropySummary(logits, tgt, probs);
    drawBars(curSummary);

    const maxY = Math.max(6.5, Math.ceil(curSummary.lossNats + 0.5));
    lossPlot.setAxes({ y: { min: 0, max: Math.min(12, maxY) } });
    lossPlot.render();

    const betterThanUnif = curSummary.lossNats < curSummary.uniformLossNats - 1e-6;
    const worseThanUnif = curSummary.lossNats > curSummary.uniformLossNats + 1e-6;
    const cls = betterThanUnif ? 'good' : worseThanUnif ? 'bad' : '';

    rdProb.set(fmt(curSummary.targetProb, 3), cls);
    rdLossNats.set(fmt(curSummary.lossNats, 3), cls);
    rdLossBits.set(fmt(curSummary.lossBits, 3), cls);
    rdPpl.set(fmt(curSummary.perplexity, 3), cls);
    rdEntropy.set(`${fmt(curSummary.entropyNats, 3)} nats`);
    rdLse.set(fmt(curSummary.lse, 3));

    const tokName = CE_CANDIDATES[tgt];
    let msg;
    if (!betterThanUnif && !worseThanUnif) {
      msg = `Uniform distribution: every token gets p = 1/5 = 0.200, cross-entropy = ln 5 = ${fmt(curSummary.uniformLossNats, 4)}, perplexity = 5.00.`;
    } else if (worseThanUnif) {
      msg = `Confidently wrong on “${tokName}”: P = ${fmt(curSummary.targetProb, 3)}, pushing loss to ${fmt(curSummary.lossNats, 3)} nats (PPL = ${fmt(curSummary.perplexity, 3)} > 5 uniform).`;
    } else {
      msg = `Target “${tokName}” gets P = ${fmt(curSummary.targetProb, 3)}: loss ${fmt(curSummary.lossNats, 3)} nats (${fmt(curSummary.lossBits, 3)} bits), perplexity ${fmt(curSummary.perplexity, 3)}.`;
    }
    if (f.status.textContent !== msg) f.status.textContent = msg;
  }

  barBox.onResize(() => drawBars(curSummary));
  render();
  return () => {
    barBox.destroy();
    lossPlot.destroy();
  };
}
