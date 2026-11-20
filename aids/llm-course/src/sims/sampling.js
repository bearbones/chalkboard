// Numerical kernels for Chapter 8: Decoding & sampling.
// Pure, DOM-free ES module tested directly under node --test.
//
// Models:
//   1. Exact logit decoding pipeline (applySampling):
//      raw softmax -> temperature scaling -> top-k -> nucleus top-p -> min-p ->
//      renormalisation, reporting truncated mass, Shannon entropy (bits & nats),
//      and effective choice count e^H.
//   2. Deterministic seeded rollout generator (simulateRollout) over a compact
//      16-token bigram-context transition graph demonstrating:
//        - greedy repetition loops (repeat-3 cycle)
//        - beam search short/generic cliché bias
//        - high-temperature off-distribution tail noise
//        - calibrated top-p nucleus sampling escaping traps without tail noise

import { rng } from './util.js';

export const ROLLOUT_VOCAB = [
  'The',     // 0
  'solver',  // 1
  'reads',   // 2
  'the',     // 3
  'tile',    // 4
  'and',     // 5
  'updates', // 6
  'it',      // 7
  'cleanly', // 8
  '.',       // 9
  'then',    // 10
  'keeps',   // 11
  'going',   // 12
  '??',      // 13 (tail noise)
  'mango',   // 14 (tail noise)
  '999',     // 15 (tail noise)
];

export const NOISE_TOKEN_IDS = new Set([13, 14, 15]);

const V = ROLLOUT_VOCAB.length;
const LN2 = Math.LN2;

// Preset logit vectors (over ROLLOUT_VOCAB) for the interactive distribution lab.
export const DIST_PRESETS = {
  // Ambiguous continuation with a genuine multimodal head plus flat tail noise
  ambiguous: new Float64Array([
    0.4,  // The
    1.1,  // solver
    2.95, // reads
    1.4,  // the
    0.8,  // tile
    0.6,  // and
    2.55, // updates
    0.3,  // it
    1.9,  // cleanly
    -0.5, // .
    2.1,  // then
    2.35, // keeps
    0.1,  // going
    -2.5, // ??
    -2.7, // mango
    -2.9, // 999
  ]),
  // Confident continuation: one clear favourite, where fixed top-k admits tail junk
  confident: new Float64Array([
    -1.2, // The
    -0.8, // solver
    0.3,  // reads
    0.5,  // the
    4.1,  // tile (p ≈ 0.86 at τ=1)
    -0.2, // and
    0.1,  // updates
    1.6,  // it
    0.7,  // cleanly
    -1.0, // .
    -0.4, // then
    -0.7, // keeps
    -1.4, // going
    -2.4, // ??
    -2.6, // mango
    -2.8, // 999
  ]),
  // Trapping branch point: 'and' narrowly edges out 'cleanly' and '.'
  trap: new Float64Array([
    -0.8, // The
    0.2,  // solver
    0.7,  // reads
    0.4,  // the
    0.3,  // tile
    3.05, // and
    1.6,  // updates
    0.9,  // it
    2.8,  // cleanly
    2.4,  // .
    2.1,  // then
    0.5,  // keeps
    -0.6, // going
    -2.4, // ??
    -2.6, // mango
    -2.8, // 999
  ]),
};

// Build dense 16x16 bigram transition logit table for simulateRollout.
function buildTransitions() {
  const mat = Array.from({ length: V }, () => {
    const row = new Float64Array(V).fill(-4.4);
    row[13] = -2.4;
    row[14] = -2.6;
    row[15] = -2.8;
    return row;
  });
  const set = (from, pairs) => {
    for (const [to, val] of pairs) mat[from][to] = val;
  };
  // 0: 'The' -> 'solver' (3.2) dominates, 'tile' (2.3) secondary
  set(0, [[1, 3.2], [4, 2.3], [6, 1.6], [2, 1.0]]);
  // 1: 'solver' -> 'reads' (3.0) narrowly beats 'keeps' (2.8) and 'updates' (2.65)
  set(1, [[2, 3.0], [11, 2.8], [6, 2.65], [10, 1.8], [8, 1.2]]);
  // 2: 'reads' -> 'the' (3.1) into greedy cycle
  set(2, [[3, 3.1], [7, 2.6], [4, 2.1], [8, 1.4]]);
  // 3: 'the' -> 'tile' (3.15)
  set(3, [[4, 3.15], [1, 2.4], [6, 1.9], [11, 1.1]]);
  // 4: 'tile' -> 'and' (3.05) triggers repeat-3 loop, but 'cleanly' (2.8), '.' (2.4), 'then' (2.1) escape
  set(4, [[5, 3.05], [8, 2.8], [9, 2.4], [10, 2.1], [6, 1.5]]);
  // 5: 'and' -> 'the' (3.0) closes repeat-3 ('the' -> 'tile' -> 'and')
  set(5, [[3, 3.0], [6, 2.8], [2, 2.3], [11, 2.1], [10, 1.8]]);
  // 6: 'updates' -> 'it', 'the', 'tile'
  set(6, [[7, 3.2], [3, 2.8], [4, 2.3], [8, 1.9]]);
  // 7: 'it' -> '.' (3.8) high prob generic finish; 'cleanly' / 'then' alternative
  set(7, [[9, 3.8], [8, 2.5], [10, 2.2], [5, 1.8]]);
  // 8: 'cleanly' -> '.' (3.1), 'and' (2.7), 'then' (2.3)
  set(8, [[9, 3.1], [5, 2.7], [10, 2.3], [11, 1.4]]);
  // 9: '.' -> 'The' (3.6) new sentence, 'then' (2.3), 'solver' (1.8)
  set(9, [[0, 3.6], [10, 2.3], [1, 1.8], [5, 1.4]]);
  // 10: 'then' -> 'updates' (3.0), 'reads' (2.8), 'keeps' (2.5)
  set(10, [[6, 3.0], [2, 2.8], [11, 2.5], [8, 1.7]]);
  // 11: 'keeps' -> 'it' (3.9) high-prob generic path for beam search; 'going' (2.6)
  set(11, [[7, 3.9], [12, 2.6], [8, 1.9], [3, 1.3]]);
  // 12: 'going' -> '.' (3.1), 'cleanly' (2.6), 'and' (2.3)
  set(12, [[9, 3.1], [8, 2.6], [5, 2.3], [10, 1.8]]);
  // Noise tokens recover back into syntax
  set(13, [[0, 2.5], [3, 2.2], [5, 1.9], [9, 1.8]]);
  set(14, [[5, 2.4], [9, 2.2], [3, 2.0], [0, 1.8]]);
  set(15, [[9, 2.5], [5, 2.2], [3, 2.0], [0, 1.8]]);
  return mat;
}

export const TRANSITION_LOGITS = buildTransitions();

function maxShiftedSoftmax(logits, temperature, out) {
  const n = logits.length;
  if (temperature <= 0) {
    let best = 0;
    for (let i = 1; i < n; i++) {
      if (logits[i] > logits[best]) best = i;
    }
    out.fill(0);
    out[best] = 1;
    return out;
  }
  const invT = 1 / temperature;
  let m = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = logits[i] * invT;
    if (v > m) m = v;
  }
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const e = Math.exp(logits[i] * invT - m);
    out[i] = e;
    sum += e;
  }
  const invSum = 1 / sum;
  for (let i = 0; i < n; i++) out[i] *= invSum;
  return out;
}

function shannonEntropy(probs) {
  let nats = 0;
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i];
    if (p > 0) nats -= p * Math.log(p);
  }
  const bits = nats / LN2;
  return { nats, bits, effectiveChoices: Math.exp(nats) };
}

// Allocate reusable scratch buffers for applySampling when called repeatedly.
export function createSamplingWorkspace(n) {
  return {
    rawProbs: new Float64Array(n),
    scaledProbs: new Float64Array(n),
    probs: new Float64Array(n),
    keptMask: new Uint8Array(n),
    order: new Int32Array(n),
  };
}

// Exact logit decoding pipeline:
//   raw softmax -> temperature scaling -> top-k -> top-p (nucleus) -> min-p -> renormalise.
export function applySampling({ logits, temperature = 1, topK = 0, topP = 1, minP = 0 }, workspace = null) {
  const n = logits?.length ?? 0;
  if (n === 0) throw new Error('applySampling: empty logits');

  const ws = workspace && workspace.rawProbs.length === n ? workspace : createSamplingWorkspace(n);
  const { rawProbs, scaledProbs, probs, keptMask, order } = ws;

  maxShiftedSoftmax(logits, 1, rawProbs);
  maxShiftedSoftmax(logits, temperature, scaledProbs);

  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => {
    const diff = scaledProbs[b] - scaledProbs[a];
    return diff !== 0 ? diff : a - b;
  });

  keptMask.fill(0);

  if (temperature <= 0) {
    keptMask[order[0]] = 1;
  } else {
    const kLim = topK > 0 ? Math.min(n, Math.max(1, Math.floor(topK))) : n;
    const pMax = scaledProbs[order[0]];
    const minThresh = minP > 0 ? minP * pMax : 0;
    const useTopP = topP > 0 && topP < 1;

    let cum = 0;
    for (let r = 0; r < kLim; r++) {
      const idx = order[r];
      const p = scaledProbs[idx];
      // Always keep at least the top-1 ranked token so distribution stays valid
      if (r > 0 && minP > 0 && p < minThresh) break;
      keptMask[idx] = 1;
      cum += p;
      if (useTopP && cum >= topP - 1e-12) break;
    }
  }

  let keptMass = 0;
  let keptCount = 0;
  for (let i = 0; i < n; i++) {
    if (keptMask[i]) {
      keptMass += scaledProbs[i];
      keptCount++;
    }
  }
  const invKept = keptMass > 0 ? 1 / keptMass : 0;
  for (let i = 0; i < n; i++) {
    probs[i] = keptMask[i] ? scaledProbs[i] * invKept : 0;
  }
  const truncatedMass = Math.max(0, 1 - keptMass);

  const scaledEnt = shannonEntropy(scaledProbs);
  const finalEnt = shannonEntropy(probs);

  return {
    rawProbs,
    scaledProbs,
    probs,
    keptMask,
    order,
    keptCount,
    keptMass,
    truncatedMass,
    entropyNats: finalEnt.nats,
    entropyBits: finalEnt.bits,
    effectiveChoices: finalEnt.effectiveChoices,
    scaledEntropyNats: scaledEnt.nats,
    scaledEntropyBits: scaledEnt.bits,
    scaledEffectiveChoices: scaledEnt.effectiveChoices,
  };
}

// Compute n-gram repetition metrics and exact suffix cycle period on token IDs.
export function measureRepetition(tokenIds) {
  const L = tokenIds.length;
  const repRate = (n) => {
    if (L < n) return 0;
    const seen = new Set();
    const total = L - n + 1;
    for (let i = 0; i < total; i++) {
      let key = '';
      for (let j = 0; j < n; j++) key += (j ? ',' : '') + tokenIds[i + j];
      seen.add(key);
    }
    return 1 - seen.size / total;
  };

  // Detect exact repeating suffix cycle of period 1..6 occurring at least twice
  let cyclePeriod = 0;
  for (let p = 1; p <= 6; p++) {
    if (L < 2 * p) continue;
    let match = true;
    for (let k = 0; k < p; k++) {
      if (tokenIds[L - 1 - k] !== tokenIds[L - 1 - p - k]) {
        match = false;
        break;
      }
    }
    if (match) {
      cyclePeriod = p;
      break;
    }
  }

  return {
    rep2: repRate(2),
    rep3: repRate(3),
    cyclePeriod,
  };
}

function sampleCategorical(probs, rand) {
  const u = rand();
  let acc = 0;
  let lastNonZero = 0;
  for (let i = 0; i < probs.length; i++) {
    if (probs[i] > 0) {
      lastNonZero = i;
      acc += probs[i];
      if (u <= acc) return i;
    }
  }
  return lastNonZero;
}

// Deterministic seeded rollout generator across four decoding modes:
//   'greedy' | 'beam' | 'top-p' | 'hot-tail'
// Yields step events { t: 'op', op: 'step', step, tokenId, token, prob, ... }
// and returns summary { mode, tokens, tokenIds, rep2, rep3, cyclePeriod, ... }.
export function* simulateRollout({
  seed = 1,
  mode = 'top-p',
  temperature,
  topK,
  topP,
  minP,
  steps = 24,
  beamWidth = 3,
  startTokenId = 0,
} = {}) {
  const rand = rng(seed);
  const ws = createSamplingWorkspace(V);

  const effTemp =
    temperature !== undefined
      ? temperature
      : mode === 'greedy'
        ? 0
        : mode === 'hot-tail'
          ? 2.2
          : mode === 'beam'
            ? 1.0
            : 0.85;
  const effTopK = topK !== undefined ? topK : mode === 'greedy' ? 1 : 0;
  const effTopP = topP !== undefined ? topP : mode === 'top-p' ? 0.9 : 1.0;
  const effMinP = minP !== undefined ? minP : 0;

  const tokenIds = [startTokenId];
  const tokens = [ROLLOUT_VOCAB[startTokenId]];
  const stepEntropiesBits = [];
  const stepEffectiveChoices = [];
  const stepPerplexities = [];

  let sumNll = 0;
  let noiseCount = NOISE_TOKEN_IDS.has(startTokenId) ? 1 : 0;

  if (mode === 'beam') {
    let beams = [{ ids: [startTokenId], score: 0, nlls: [] }];
    for (let s = 1; s <= steps; s++) {
      const candidates = [];
      for (const b of beams) {
        const prev = b.ids[b.ids.length - 1];
        const res = applySampling({ logits: TRANSITION_LOGITS[prev], temperature: effTemp, topK: 0, topP: 1, minP: 0 }, ws);
        for (let tok = 0; tok < V; tok++) {
          const p = res.probs[tok];
          if (p <= 0) continue;
          const nll = -Math.log(p);
          candidates.push({
            ids: b.ids.concat(tok),
            score: b.score - nll,
            nlls: b.nlls.concat(nll),
            lastProb: p,
            lastEntBits: res.entropyBits,
            lastEffChoices: res.effectiveChoices,
            lastTruncatedMass: res.truncatedMass,
            lastKeptCount: res.keptCount,
          });
        }
      }
      candidates.sort((a, b) => b.score - a.score);
      beams = candidates.slice(0, Math.max(1, beamWidth));
      const best = beams[0];
      const nextId = best.ids[best.ids.length - 1];
      const nextTok = ROLLOUT_VOCAB[nextId];
      tokenIds.push(nextId);
      tokens.push(nextTok);
      if (NOISE_TOKEN_IDS.has(nextId)) noiseCount++;

      let cumNll = 0;
      for (let i = 0; i < best.nlls.length; i++) cumNll += best.nlls[i];
      const cumPpl = Math.exp(cumNll / s);
      stepEntropiesBits.push(best.lastEntBits);
      stepEffectiveChoices.push(best.lastEffChoices);
      stepPerplexities.push(cumPpl);

      const rep = measureRepetition(best.ids);
      yield {
        t: 'op',
        op: 'step',
        step: s,
        mode,
        tokenId: nextId,
        token: nextTok,
        prob: best.lastProb,
        entropyBits: best.lastEntBits,
        effectiveChoices: best.lastEffChoices,
        perplexity: cumPpl,
        keptCount: best.lastKeptCount,
        truncatedMass: best.lastTruncatedMass,
        isNoise: NOISE_TOKEN_IDS.has(nextId),
        rep2: rep.rep2,
        rep3: rep.rep3,
        cyclePeriod: rep.cyclePeriod,
        beamScores: beams.map((b) => ({ text: b.ids.map((id) => ROLLOUT_VOCAB[id]).join(' '), score: b.score })),
        tokens: best.ids.map((id) => ROLLOUT_VOCAB[id]),
      };
    }

    const bestIds = beams[0].ids;
    const bestTokens = bestIds.map((id) => ROLLOUT_VOCAB[id]);
    const rep = measureRepetition(bestIds);
    let bestNll = 0;
    for (const v of beams[0].nlls) bestNll += v;
    let sumEnt = 0;
    for (const e of stepEntropiesBits) sumEnt += e;
    const bestNoise = bestIds.filter((id) => NOISE_TOKEN_IDS.has(id)).length;

    return {
      mode,
      seed,
      tokens: bestTokens,
      tokenIds: bestIds,
      steps,
      rep2: rep.rep2,
      rep3: rep.rep3,
      cyclePeriod: rep.cyclePeriod,
      noiseCount: bestNoise,
      meanEntropyBits: steps > 0 ? sumEnt / steps : 0,
      finalPerplexity: steps > 0 ? Math.exp(bestNll / steps) : 1,
      stepEntropiesBits,
      stepEffectiveChoices,
      stepPerplexities,
    };
  }

  for (let s = 1; s <= steps; s++) {
    const prev = tokenIds[tokenIds.length - 1];
    const res = applySampling(
      {
        logits: TRANSITION_LOGITS[prev],
        temperature: effTemp,
        topK: effTopK,
        topP: effTopP,
        minP: effMinP,
      },
      ws,
    );

    const nextId = mode === 'greedy' ? res.order[0] : sampleCategorical(res.probs, rand);
    const nextTok = ROLLOUT_VOCAB[nextId];
    const p = res.probs[nextId];
    const isNoise = NOISE_TOKEN_IDS.has(nextId);
    if (isNoise) noiseCount++;

    sumNll += -Math.log(Math.max(1e-15, p));
    const cumPpl = Math.exp(sumNll / s);

    tokenIds.push(nextId);
    tokens.push(nextTok);
    stepEntropiesBits.push(res.entropyBits);
    stepEffectiveChoices.push(res.effectiveChoices);
    stepPerplexities.push(cumPpl);

    const rep = measureRepetition(tokenIds);
    yield {
      t: 'op',
      op: 'step',
      step: s,
      mode,
      tokenId: nextId,
      token: nextTok,
      prob: p,
      entropyBits: res.entropyBits,
      effectiveChoices: res.effectiveChoices,
      perplexity: cumPpl,
      keptCount: res.keptCount,
      truncatedMass: res.truncatedMass,
      isNoise,
      rep2: rep.rep2,
      rep3: rep.rep3,
      cyclePeriod: rep.cyclePeriod,
      tokens: tokens.slice(),
    };
  }

  const rep = measureRepetition(tokenIds);
  let sumEnt = 0;
  for (const e of stepEntropiesBits) sumEnt += e;

  return {
    mode,
    seed,
    tokens,
    tokenIds,
    steps,
    rep2: rep.rep2,
    rep3: rep.rep3,
    cyclePeriod: rep.cyclePeriod,
    noiseCount,
    meanEntropyBits: steps > 0 ? sumEnt / steps : 0,
    finalPerplexity: steps > 0 ? Math.exp(sumNll / steps) : 1,
    stepEntropiesBits,
    stepEffectiveChoices,
    stepPerplexities,
  };
}
