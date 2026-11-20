// samp-rollout: live generation trajectory stepper comparing greedy repetition
// loops, beam search generic cliché bias, calibrated top-p sampling, and
// high-temperature tail noise.

import { h, fmt } from '../../kit/dom.js';
import { frame, slider, segmented, button, readout, playButton, animate } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { NOISE_TOKEN_IDS, ROLLOUT_VOCAB, measureRepetition, simulateRollout } from '../../sims/sampling.js';

const STEPS = 24;

export function mountSampRollout(fig, { signal }) {
  const f = frame(fig, { title: 'Decoding trajectories: greedy, beam, top-p, and hot tail', wide: true });

  const tokenBox = h('div.samp-tokens', { role: 'region', 'aria-label': 'Generated token sequence' });
  const plotHost = h('div.samp-plot');
  f.stage.append(tokenBox, plotHost);

  const plot = new Plot(plotHost, {
    x: { label: 'generation step t', min: 1, max: STEPS },
    y: { label: 'entropy / choices', min: 0 },
    aspect: 2.3,
    minHeight: 170,
    label: 'Step-by-step Shannon entropy (bits) and effective choices e^H across the generation trajectory',
  });

  const modeSeg = segmented(f.controls, {
    label: 'mode',
    options: [
      ['greedy', 'Greedy'],
      ['beam', 'Beam (w=3)'],
      ['top-p', 'Top-p (0.9)'],
      ['hot-tail', 'Hot tail (τ=2.2)'],
    ],
    value: 'greedy',
    onChange: () => (loop.pause(), reset()),
  });

  const seedS = slider(f.controls, {
    label: 'seed',
    min: 1,
    max: 20,
    step: 1,
    value: 3,
    fmt: (v) => String(Math.round(v)),
    onInput: () => (loop.pause(), reset()),
  });

  const loop = animate(fig, tick, { autoplay: false, signal });
  playButton(f.controls, loop);
  button(f.controls, { label: 'Step', onClick: () => (loop.pause(), stepOne(), draw()) });
  button(f.controls, { label: 'Finish', onClick: () => (loop.pause(), finishAll(), draw()) });
  button(f.controls, { label: 'Reset', onClick: () => (loop.pause(), reset()) });

  const rdStep = readout(f.readouts, { label: 'step' });
  const rdLast = readout(f.readouts, { label: 'last token' });
  const rdEnt = readout(f.readouts, { label: 'mean entropy' });
  const rdPpl = readout(f.readouts, { label: 'perplexity' });
  const rdRep = readout(f.readouts, { label: 'rep-3 / cycle' });
  const rdNoise = readout(f.readouts, { label: 'tail noise hits' });

  // Preallocated plot buffers
  const stepX = new Float64Array(STEPS);
  const entY = new Float64Array(STEPS);
  const effY = new Float64Array(STEPS);
  for (let i = 0; i < STEPS; i++) stepX[i] = i + 1;

  let gen = null;
  let tokenIds = [0];
  let curStep = 0;
  let done = false;
  let lastEnt = 0;
  let sumEnt = 0;
  let curPpl = 1;
  let noiseCount = 0;
  let acc = 0;

  function reset() {
    const mode = modeSeg.value;
    const seed = Math.round(seedS.value);
    gen = simulateRollout({ seed, mode, steps: STEPS });
    tokenIds = [0];
    curStep = 0;
    done = false;
    lastEnt = 0;
    sumEnt = 0;
    curPpl = 1;
    noiseCount = 0;
    entY.fill(NaN);
    effY.fill(NaN);
    draw();
  }

  function stepOne() {
    if (!gen) reset();
    const r = gen.next();
    if (r.done) {
      done = true;
      gen = null;
      return;
    }
    const ev = r.value;
    curStep = ev.step;
    tokenIds = ev.tokens.map((tok) => ROLLOUT_VOCAB.indexOf(tok));
    lastEnt = ev.entropyBits;
    sumEnt += ev.entropyBits;
    curPpl = ev.perplexity;
    entY[ev.step - 1] = ev.entropyBits;
    effY[ev.step - 1] = ev.effectiveChoices;
    noiseCount = tokenIds.filter((id) => NOISE_TOKEN_IDS.has(id)).length;
  }

  function finishAll() {
    if (!gen) reset();
    while (gen && !done) stepOne();
  }

  function tick(dt) {
    acc += dt * 4.5;
    while (acc >= 1) {
      acc -= 1;
      stepOne();
      if (done) {
        loop.pause();
        acc = 0;
        break;
      }
    }
    draw();
  }

  function renderTokens(rep) {
    const L = tokenIds.length;
    const cycLen = rep.cyclePeriod > 0 ? rep.cyclePeriod * 2 : 0;
    const pills = [];
    for (let i = 0; i < L; i++) {
      const id = tokenIds[i];
      const tok = ROLLOUT_VOCAB[id] ?? '?';
      const isNoise = NOISE_TOKEN_IDS.has(id);
      const inCycle = cycLen > 0 && i >= L - cycLen;
      const cls = isNoise ? 'samp-tok is-noise' : inCycle ? 'samp-tok is-cycle' : 'samp-tok';
      pills.push(h('span', { class: cls }, tok));
    }
    tokenBox.replaceChildren(...pills);
  }

  function draw() {
    const rep = measureRepetition(tokenIds);
    renderTokens(rep);

    plot.draw([
      { x: stepX, y: entY, color: 's1', width: 2, points: 3, label: 'step entropy (bits)' },
      { x: stepX, y: effY, color: 's2', dash: [5, 4], width: 2, label: 'effective choices eᴴ' },
    ]);

    const lastTok = ROLLOUT_VOCAB[tokenIds[tokenIds.length - 1]];
    const meanEnt = curStep > 0 ? sumEnt / curStep : 0;
    rdStep.set(`${curStep} / ${STEPS}`);
    rdLast.set(lastTok, NOISE_TOKEN_IDS.has(tokenIds[tokenIds.length - 1]) ? 'bad' : '');
    rdEnt.set(`${fmt(meanEnt, 3)} bits`);
    rdPpl.set(fmt(curPpl, 3));

    const repPct = `${(rep.rep3 * 100).toFixed(0)}%`;
    if (rep.cyclePeriod > 0) {
      rdRep.set(`${repPct} (${rep.cyclePeriod}-cycle!)`, 'bad');
    } else {
      rdRep.set(repPct, rep.rep3 > 0.4 ? 'bad' : 'good');
    }
    rdNoise.set(String(noiseCount), noiseCount > 0 ? 'bad' : 'good');

    const mode = modeSeg.value;
    let statusText;
    if (curStep === 0) {
      statusText = `Prompt token "The". Press Play or Step to decode 24 tokens under ${mode} mode.`;
    } else if (mode === 'greedy' && rep.cyclePeriod > 0) {
      statusText = `Greedy trapped in a ${rep.cyclePeriod}-token repetition loop ("the tile and …"): argmax has zero branching.`;
    } else if (mode === 'beam' && curStep >= 5) {
      statusText = `Beam search (width 3) bypassed the 3-cycle trap only to lock onto the lower-perplexity cliché "The solver keeps it .".`;
    } else if (mode === 'hot-tail' && noiseCount > 0) {
      statusText = `Hot tail (τ = 2.2) pushed ${noiseCount} off-distribution noise token(s) into the sequence.`;
    } else if (mode === 'top-p' && done && rep.cyclePeriod === 0 && noiseCount === 0) {
      statusText = `Calibrated top-p (0.9) escaped the repetition cycle with 0 tail-noise tokens across 24 steps.`;
    } else {
      statusText = `Step ${curStep}: emitted "${lastTok}" (step entropy ${fmt(lastEnt, 2)} bits).`;
    }
    if (f.status.textContent !== statusText) f.status.textContent = statusText;
  }

  reset();

  return () => {
    plot.destroy();
  };
}
