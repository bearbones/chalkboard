// samp-dist: interactive sorted token probability distribution with sliders
// for temperature τ, top-k, nucleus top-p, and min-p, highlighting kept (s1)
// vs. truncated (muted) tokens alongside Shannon entropy and effective choices e^H.

import { fmt } from '../../kit/dom.js';
import { frame, slider, select, button, readout, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette } from '../../kit/palette.js';
import {
  DIST_PRESETS,
  NOISE_TOKEN_IDS,
  ROLLOUT_VOCAB,
  applySampling,
  createSamplingWorkspace,
} from '../../sims/sampling.js';

const PRESETS = {
  default: { context: 'ambiguous', temperature: 0.9, topK: 0, topP: 0.9, minP: 0.0 },
  'high-temp-noise': { context: 'ambiguous', temperature: 2.4, topK: 0, topP: 1.0, minP: 0.0 },
};

const V = ROLLOUT_VOCAB.length;
const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

export function mountSampDist(fig, _ctx) {
  const p = PRESETS[fig.dataset.preset] || PRESETS.default;
  const f = frame(fig, { title: 'Logit filtering: temperature, top-k, nucleus top-p, and min-p', wide: true });
  f.stage.classList.add('cols');

  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const box = canvasBox(left, {
    aspect: 0.95,
    minHeight: 270,
    label: 'Sorted token probabilities showing kept tokens (blue) vs. truncated tail tokens (muted)',
  });

  const plot = new Plot(right, {
    x: { label: 'token rank r', min: 1, max: V },
    y: { label: 'cumulative mass', min: 0, max: 1.05 },
    aspect: 0.95,
    label: 'Cumulative pre-truncation probability mass vs. token rank against the nucleus top-p threshold',
  });

  const ctxSel = select(f.controls, {
    label: 'context',
    options: [
      ['ambiguous', 'Ambiguous branch'],
      ['confident', 'Confident peak'],
      ['trap', 'Repetition branch'],
    ],
    value: p.context,
    onChange: () => update(),
  });

  const tempS = slider(f.controls, {
    label: 'temperature τ',
    min: 0.05,
    max: 3.0,
    step: 0.05,
    value: p.temperature,
    fmt: (v) => v.toFixed(2),
    onInput: () => update(),
  });

  const topKS = slider(f.controls, {
    label: 'top-k',
    min: 0,
    max: V,
    step: 1,
    value: p.topK,
    fmt: (v) => (Math.round(v) === 0 ? 'off' : String(Math.round(v))),
    onInput: () => update(),
  });

  const topPS = slider(f.controls, {
    label: 'top-p',
    min: 0.1,
    max: 1.0,
    step: 0.02,
    value: p.topP,
    fmt: (v) => (v >= 0.999 ? 'off (1.00)' : v.toFixed(2)),
    onInput: () => update(),
  });

  const minPS = slider(f.controls, {
    label: 'min-p',
    min: 0.0,
    max: 0.5,
    step: 0.02,
    value: p.minP,
    fmt: (v) => (v <= 0.001 ? 'off' : v.toFixed(2)),
    onInput: () => update(),
  });

  button(f.controls, {
    label: 'Calibrated (τ=0.85, p=0.9)',
    onClick: () => {
      tempS.set(0.85, { silent: true });
      topKS.set(0, { silent: true });
      topPS.set(0.9, { silent: true });
      minPS.set(0.0, { silent: true });
      update();
    },
  });

  button(f.controls, {
    label: 'Hot tail (τ=2.4)',
    onClick: () => {
      tempS.set(2.4, { silent: true });
      topKS.set(0, { silent: true });
      topPS.set(1.0, { silent: true });
      minPS.set(0.0, { silent: true });
      update();
    },
  });

  const rdEnt = readout(f.readouts, { label: 'entropy H' });
  const rdEff = readout(f.readouts, { label: 'effective choices eᴴ' });
  const rdKept = readout(f.readouts, { label: 'kept tokens' });
  const rdTrunc = readout(f.readouts, { label: 'truncated mass' });
  const rdNoise = readout(f.readouts, { label: 'tail noise mass' });

  // Preallocated buffers
  const ws = createSamplingWorkspace(V);
  const rankX = new Float64Array(V);
  const cumScaled = new Float64Array(V);
  const cumFinal = new Float64Array(V);
  for (let i = 0; i < V; i++) rankX[i] = i + 1;

  let cur = null;

  function update() {
    const logits = DIST_PRESETS[ctxSel.value] || DIST_PRESETS.ambiguous;
    cur = applySampling(
      {
        logits,
        temperature: tempS.value,
        topK: Math.round(topKS.value),
        topP: topPS.value,
        minP: minPS.value,
      },
      ws,
    );

    let accS = 0;
    let accF = 0;
    for (let r = 0; r < V; r++) {
      const idx = cur.order[r];
      accS += cur.scaledProbs[idx];
      accF += cur.probs[idx];
      cumScaled[r] = accS;
      cumFinal[r] = accF;
    }
    draw();
  }

  function drawBars() {
    if (!cur) return;
    const { ctx, width: W, height: H } = box;
    const pal = palette();
    box.clear();

    const padL = 62;
    const padR = 54;
    const padT = 22;
    const padB = 18;
    const barAreaW = Math.max(40, W - padL - padR);
    const rowH = Math.max(10, (H - padT - padB) / V);

    let maxBar = 0.25;
    for (let i = 0; i < V; i++) {
      if (cur.probs[i] > maxBar) maxBar = cur.probs[i];
      if (cur.scaledProbs[i] > maxBar) maxBar = cur.scaledProbs[i];
    }
    const xCeil = Math.min(1.0, maxBar * 1.12);

    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = pal.css('muted');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Sorted tokens: kept (blue) vs. truncated (muted)', padL, 4);

    // Min-p threshold vertical marker
    if (minPS.value > 0.001) {
      const pTop = cur.scaledProbs[cur.order[0]];
      const mpThresh = minPS.value * pTop;
      const mx = padL + (mpThresh / xCeil) * barAreaW;
      ctx.strokeStyle = pal.css('accent', 0.8);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(mx, padT);
      ctx.lineTo(mx, H - padB);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    for (let r = 0; r < V; r++) {
      const idx = cur.order[r];
      const tok = ROLLOUT_VOCAB[idx];
      const y = padT + r * rowH;
      const bh = Math.max(6, rowH - 3);
      const kept = cur.keptMask[idx] === 1;
      const isNoise = NOISE_TOKEN_IDS.has(idx);
      const pScaled = cur.scaledProbs[idx];
      const pFinal = cur.probs[idx];

      // Token label
      ctx.font = `11px ${MONO}`;
      ctx.fillStyle = isNoise ? pal.css(kept ? 'bad' : 'muted') : kept ? pal.css('ink') : pal.css('muted');
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(tok, padL - 8, y + bh / 2);

      // Pre-renorm outline bar
      const wScaled = (pScaled / xCeil) * barAreaW;
      ctx.fillStyle = pal.css('muted', kept ? 0.14 : 0.24);
      ctx.fillRect(padL, y, wScaled, bh);

      // Final renormalised kept bar (or muted bar if truncated)
      if (kept) {
        const wFinal = (pFinal / xCeil) * barAreaW;
        ctx.fillStyle = isNoise ? pal.css('bad', 0.78) : pal.css('s1', 0.88);
        ctx.fillRect(padL, y, wFinal, bh);
      } else {
        ctx.strokeStyle = pal.css('muted', 0.45);
        ctx.lineWidth = 1;
        ctx.strokeRect(padL + 0.5, y + 0.5, Math.max(0, wScaled - 1), bh - 1);
      }

      // Percentage label
      ctx.font = `10px ${MONO}`;
      ctx.fillStyle = kept ? pal.css('ink') : pal.css('muted');
      ctx.textAlign = 'left';
      const pctText = kept ? `${(pFinal * 100).toFixed(1)}%` : `× (${(pScaled * 100).toFixed(1)}%)`;
      ctx.fillText(pctText, padL + Math.max(wScaled, (pFinal / xCeil) * barAreaW) + 5, y + bh / 2);

      // Cutoff separator right after the last kept token
      if (r === cur.keptCount - 1 && cur.keptCount < V) {
        const cy = y + rowH - 1.5;
        ctx.strokeStyle = pal.css('write');
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(padL - 4, cy);
        ctx.lineTo(W - 8, cy);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  function drawPlot() {
    if (!cur) return;
    const tp = topPS.value;
    const keptN = cur.keptCount;
    plot.draw(
      [
        { x: rankX, y: cumScaled, color: 's1', width: 2.2, points: 3.5, label: 'cumulative scaled mass' },
        { x: rankX, y: cumFinal, color: 's3', dash: [4, 3], width: 1.8, label: 'renormalised mass' },
      ],
      {
        extra(ctx, tx, ty, area, pal) {
          if (tp < 0.999) {
            const py = ty(tp);
            ctx.strokeStyle = pal.css('write');
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 3]);
            ctx.beginPath();
            ctx.moveTo(area.x0, py);
            ctx.lineTo(area.x1, py);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = pal.css('write');
            ctx.font = `11px ${FONT}`;
            ctx.textAlign = 'right';
            ctx.textBaseline = 'bottom';
            ctx.fillText(`top-p = ${tp.toFixed(2)}`, area.x1 - 6, Math.max(area.y0 + 13, py - 3));
          }
          // Vertical cutoff at keptCount
          const kx = tx(keptN);
          ctx.strokeStyle = pal.css('muted', 0.7);
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(kx, area.y0);
          ctx.lineTo(kx, area.y1);
          ctx.stroke();
          ctx.setLineDash([]);
        },
      },
    );
  }

  function draw() {
    drawBars();
    drawPlot();

    let noiseProb = 0;
    for (const id of NOISE_TOKEN_IDS) noiseProb += cur.probs[id];

    rdEnt.set(`${fmt(cur.entropyBits, 3)} bits (${fmt(cur.entropyNats, 3)} nats)`);
    rdEff.set(`${fmt(cur.effectiveChoices, 3)} / ${V}`);
    rdKept.set(`${cur.keptCount} / ${V}`);
    rdTrunc.set(`${(cur.truncatedMass * 100).toFixed(1)}%`);
    rdNoise.set(`${(noiseProb * 100).toFixed(2)}%`, noiseProb > 0.03 ? 'bad' : noiseProb === 0 ? 'good' : '');

    let statusText;
    if (noiseProb > 0.03) {
      statusText = `Tail noise exposed: τ = ${tempS.value.toFixed(2)} lets junk tokens ("??", "mango", "999") carry ${(noiseProb * 100).toFixed(1)}% probability mass.`;
    } else if (cur.keptCount === 1) {
      statusText = `Deterministic argmax: only "${ROLLOUT_VOCAB[cur.order[0]]}" survives filtering (entropy = 0 bits).`;
    } else {
      statusText = `Kept ${cur.keptCount} of ${V} tokens (${(cur.truncatedMass * 100).toFixed(1)}% tail mass trimmed; ${(noiseProb * 100).toFixed(2)}% tail noise).`;
    }
    if (f.status.textContent !== statusText) f.status.textContent = statusText;
  }

  box.onResize(() => drawBars());
  update();

  return () => {
    box.destroy();
    plot.destroy();
  };
}
