import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DIST_PRESETS,
  ROLLOUT_VOCAB,
  applySampling,
  simulateRollout,
} from '../../aids/llm-course/src/sims/sampling.js';
import { drain, sum } from '../../aids/llm-course/src/sims/util.js';

test('applySampling: low temperature concentrates mass on argmax; high temperature increases entropy monotonically toward ln V', () => {
  const logits = DIST_PRESETS.ambiguous;
  const V = logits.length;
  let argmax = 0;
  for (let i = 1; i < V; i++) {
    if (logits[i] > logits[argmax]) argmax = i;
  }

  const cold = applySampling({ logits, temperature: 0.05 });
  assert.ok(cold.probs[argmax] > 0.999, `expected p[argmax] > 0.999 at τ=0.05, got ${cold.probs[argmax]}`);
  assert.ok(Math.abs(sum(cold.probs) - 1) < 1e-12);

  const temps = [0.05, 0.25, 0.6, 1.0, 1.8, 4.0, 20.0];
  let prevEnt = -1;
  for (const temperature of temps) {
    const res = applySampling({ logits, temperature });
    assert.ok(res.entropyNats > prevEnt, `entropy should increase strictly with temperature (τ=${temperature})`);
    prevEnt = res.entropyNats;
  }
  const veryHot = applySampling({ logits, temperature: 500 });
  assert.ok(Math.abs(veryHot.entropyNats - Math.log(V)) < 1e-3, 'high τ approaches ln V');
  assert.ok(Math.abs(veryHot.effectiveChoices - V) < 1e-2);
});

test('applySampling: topK leaves at most k nonzero entries summing to 1', () => {
  const logits = DIST_PRESETS.ambiguous;
  for (const k of [1, 3, 5, 10]) {
    const res = applySampling({ logits, temperature: 1.0, topK: k });
    let nz = 0;
    for (let i = 0; i < res.probs.length; i++) {
      if (res.probs[i] > 0) nz++;
    }
    assert.ok(nz <= k && nz >= 1, `expected 1 <= nonzero (${nz}) <= ${k}`);
    assert.equal(res.keptCount, nz);
    assert.ok(Math.abs(sum(res.probs) - 1) < 1e-12);
    assert.ok(Math.abs(res.keptMass + res.truncatedMass - 1) < 1e-12);
  }
});

test('applySampling: topP keeps minimal prefix summing to >= p before renormalisation and sums to 1', () => {
  for (const logits of [DIST_PRESETS.ambiguous, DIST_PRESETS.confident, DIST_PRESETS.trap]) {
    for (const topP of [0.3, 0.6, 0.85, 0.95]) {
      const res = applySampling({ logits, temperature: 1.0, topP });
      assert.ok(Math.abs(sum(res.probs) - 1) < 1e-12, `final output sums to 1 (topP=${topP})`);

      // Verify minimal prefix invariant on sorted pre-renorm probabilities
      let prefixMass = 0;
      for (let r = 0; r < res.keptCount; r++) {
        prefixMass += res.scaledProbs[res.order[r]];
        if (r + 1 < res.keptCount) {
          assert.ok(
            prefixMass < topP - 1e-12,
            `prefix of length ${r + 1} already summed to ${prefixMass} >= ${topP}`,
          );
        }
      }
      assert.ok(
        prefixMass >= topP - 1e-12,
        `kept prefix summed to ${prefixMass} < ${topP}`,
      );
      assert.ok(Math.abs(res.keptMass - prefixMass) < 1e-12);
    }
  }
});

test('applySampling: minP keeps tokens >= minP * p_max and adapts to confidence', () => {
  const minP = 0.1;
  const conf = applySampling({ logits: DIST_PRESETS.confident, temperature: 1.0, minP });
  const amb = applySampling({ logits: DIST_PRESETS.ambiguous, temperature: 1.0, minP });
  assert.ok(conf.keptCount < amb.keptCount, 'confident context keeps fewer tokens under min-p');
  assert.ok(Math.abs(sum(conf.probs) - 1) < 1e-12);
  assert.ok(Math.abs(sum(amb.probs) - 1) < 1e-12);
});

test('simulateRollout: greedy traps in deterministic repeat-3 cycle while top-p escapes without tail noise', () => {
  const greedy = drain(simulateRollout({ seed: 1, mode: 'greedy', steps: 24 }));
  assert.equal(greedy.cyclePeriod, 3, `expected greedy 3-cycle, got period=${greedy.cyclePeriod} (${greedy.tokens.join(' ')})`);
  assert.ok(greedy.rep3 > 0.5, `expected high rep3 in greedy mode, got ${greedy.rep3}`);
  assert.equal(greedy.noiseCount, 0);

  // Top-p should be deterministic per seed and escape the 3-cycle trap
  const tpA = drain(simulateRollout({ seed: 7, mode: 'top-p', steps: 24 }));
  const tpB = drain(simulateRollout({ seed: 7, mode: 'top-p', steps: 24 }));
  assert.deepEqual(tpA.tokens, tpB.tokens);
  assert.equal(tpA.noiseCount, 0, 'top-p=0.9 trims tail noise tokens');
  assert.ok(tpA.cyclePeriod !== 3 || tpA.rep3 < greedy.rep3, 'top-p escapes greedy repetition loop');

  let escapedCount = 0;
  for (let s = 1; s <= 10; s++) {
    const r = drain(simulateRollout({ seed: s, mode: 'top-p', steps: 24 }));
    assert.equal(r.noiseCount, 0);
    if (r.cyclePeriod === 0 && r.rep3 < greedy.rep3) escapedCount++;
  }
  assert.ok(escapedCount >= 8, `expected most top-p seeds to escape cycles cleanly (got ${escapedCount}/10)`);
});

test('simulateRollout: beam prefers short generic cliché while hot-tail injects tail noise', () => {
  const beam = drain(simulateRollout({ seed: 1, mode: 'beam', steps: 24 }));
  const tp = drain(simulateRollout({ seed: 3, mode: 'top-p', steps: 24 }));
  assert.ok(beam.finalPerplexity < tp.finalPerplexity, 'beam hugs lower-perplexity generic path');
  assert.ok(beam.tokens.includes('keeps'), 'beam discovers the generic keeps-it-. path');

  let totalNoise = 0;
  for (let s = 1; s <= 8; s++) {
    const hot = drain(simulateRollout({ seed: s, mode: 'hot-tail', steps: 24 }));
    totalNoise += hot.noiseCount;
    assert.ok(hot.meanEntropyBits > tp.meanEntropyBits, 'hot-tail raises entropy above calibrated top-p');
  }
  assert.ok(totalNoise > 0, `expected hot-tail (τ=2.2) to emit noise tokens from ${ROLLOUT_VOCAB.slice(13).join(', ')}`);
});
