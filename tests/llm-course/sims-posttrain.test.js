import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STRATEGIES,
  softmaxLogits,
  klDivergence,
  sftShiftStep,
  dpoLoss,
  dpoPairMetrics,
  gibbsOptimalPolicy,
  grpoAdvantages,
  ppoClippedObjective,
  ppoClipInfo,
  createRlWorkspace,
  simulateRlOptimization,
} from '../../aids/llm-course/src/sims/posttrain.js';

test('klDivergence is non-negative, vanishes identically when p = q, and detects support mismatch', () => {
  const cases = [
    [0.25, 0.25, 0.25, 0.25],
    [0.52, 0.38, 0.07, 0.03],
    [0.9, 0.1, 0, 0],
    [1, 0, 0, 0],
  ];
  for (const p of cases) {
    assert.equal(klDivergence(p, p), 0, `KL(p||p) must be 0 for ${p}`);
  }
  const qRef = [0.5, 0.5];
  const pOther = [0.9, 0.1];
  const kl1 = klDivergence(pOther, qRef);
  const kl2 = klDivergence(qRef, pOther);
  assert.ok(kl1 > 0 && kl2 > 0 && Math.abs(kl1 - kl2) > 0.05, `KL is positive and asymmetric (${kl1} vs ${kl2})`);
  assert.ok(klDivergence([0, 1], [0.5, 0.5]) - Math.LN2 < 1e-14);
  assert.equal(klDivergence([0.5, 0.5], [1, 0]), Infinity);
});

test('softmaxLogits is shift-invariant and sums to 1 without overflow', () => {
  const a = softmaxLogits([1, 2, -1, 0.5]);
  const b = softmaxLogits([1001, 1002, 999, 1000.5]);
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i];
    assert.ok(Math.abs(a[i] - b[i]) < 1e-14);
  }
  assert.ok(Math.abs(sum - 1) < 1e-14);
});

test('sftShiftStep reduces cross-entropy distance from pretraining prior to SFT reference', () => {
  const target = STRATEGIES.map((s) => s.refProb);
  const logits = STRATEGIES.map((s) => Math.log(s.pretrainProb));
  const klStart = klDivergence(target, softmaxLogits(logits));
  for (let k = 0; k < 25; k++) sftShiftStep(logits, target, 0.3);
  const klEnd = klDivergence(target, softmaxLogits(logits));
  assert.ok(klEnd < klStart * 0.05, `expected KL to fall sharply (${klStart} -> ${klEnd})`);
});

test('dpoLoss matches -ln sigma(margin) and remains numerically stable for extreme margins', () => {
  // When pi == pi_ref, margin = 0 and loss = ln(2)
  assert.ok(Math.abs(dpoLoss(-1.2, -2.5, -1.2, -2.5, 0.1) - Math.LN2) < 1e-15);
  // Preferred winning probability ratio lowers loss and shrinks gradient weight
  const m1 = dpoPairMetrics(-0.5, -3.0, -1.0, -1.0, 0.2);
  const m2 = dpoPairMetrics(-0.1, -6.0, -1.0, -1.0, 0.2);
  assert.ok(m2.margin > m1.margin);
  assert.ok(m2.loss < m1.loss);
  assert.ok(m2.gradWeight < m1.gradWeight);
  // Extreme negative and positive margins never produce NaN/Infinity
  const hugeLoss = dpoLoss(-5000, 0, 0, 0, 1.0);
  const tinyLoss = dpoLoss(0, -5000, 0, 0, 1.0);
  assert.ok(Number.isFinite(hugeLoss) && Math.abs(hugeLoss - 5000) < 1e-9);
  assert.ok(Number.isFinite(tinyLoss) && tinyLoss >= 0 && tinyLoss < 1e-12);
});

test('RLVR Goodhart collapse at beta = 0 vs KL trust-region preservation at moderate beta', () => {
  const ws = createRlWorkspace(300, STRATEGIES.length);
  for (const algorithm of ['reinforce', 'grpo', 'ppo']) {
    const collapsed = simulateRlOptimization({ beta: 0.0, steps: 180, lr: 0.3, algorithm, workspace: ws });
    assert.equal(collapsed.kl[0], 0);
    // Loophole mass climbs sharply from 0.10 to > 0.75, driving true reward far below proxy reward
    assert.ok(
      collapsed.finalLoopholeMass > 0.75,
      `${algorithm} beta=0 loophole mass ${collapsed.finalLoopholeMass}`,
    );
    assert.ok(
      collapsed.finalProxyReward > 0.96 && collapsed.finalTrueReward < 0.35,
      `${algorithm} beta=0 proxy=${collapsed.finalProxyReward} true=${collapsed.finalTrueReward}`,
    );
    assert.ok(collapsed.finalProxyReward - collapsed.finalTrueReward > 0.6);

    const regularised = simulateRlOptimization({ beta: 0.2, steps: 180, lr: 0.3, algorithm, workspace: ws });
    assert.ok(
      regularised.finalTrueReward > collapsed.finalTrueReward + 0.35,
      `${algorithm} moderate beta true=${regularised.finalTrueReward} vs collapsed=${collapsed.finalTrueReward}`,
    );
    assert.ok(
      Number.isFinite(regularised.finalKl) && regularised.finalKl < collapsed.finalKl * 0.4 && regularised.finalKl < 0.7,
      `${algorithm} moderate beta kl=${regularised.finalKl} vs collapsed=${collapsed.finalKl}`,
    );
    // Probabilities remain a valid simplex at every step
    let sum = 0;
    for (let i = 0; i < STRATEGIES.length; i++) sum += regularised.finalProbs[i];
    assert.ok(Math.abs(sum - 1) < 1e-12);
  }
});

test('reinforce with KL penalty converges to the exact closed-form Gibbs policy', () => {
  const ref = STRATEGIES.map((s) => s.refProb);
  const rew = STRATEGIES.map((s) => s.proxyReward);
  const beta = 0.2;
  const exact = gibbsOptimalPolicy(ref, rew, beta);
  const sim = simulateRlOptimization({ beta, steps: 240, lr: 0.3, algorithm: 'reinforce' });
  let maxErr = 0;
  for (let i = 0; i < ref.length; i++) maxErr = Math.max(maxErr, Math.abs(sim.finalProbs[i] - exact[i]));
  assert.ok(maxErr < 1e-4, `converged to Gibbs optimum within ${maxErr}`);
  // And at beta=0.20 the true task reward even beats the initial SFT baseline (0.717)
  assert.ok(sim.finalTrueReward > 0.75);
});

test('grpoAdvantages has zero mean, unit variance, and handles all-equal rewards without NaN', () => {
  const groups = [
    [1, 0, 0, 0, 0, 0],
    [1, 1, 1, 0, 0, 0],
    [0, 0.2, 0.5, 0.8, 1.0, 1.0],
    [-2.5, 0.5, 1.5, 4.5],
  ];
  for (const r of groups) {
    const a = grpoAdvantages(r, 1e-8);
    const mean = a.reduce((s, v) => s + v, 0) / a.length;
    const varPop = a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length;
    assert.ok(Math.abs(mean) < 1e-12, `mean ${mean} for ${r}`);
    assert.ok(Math.abs(varPop - 1) < 1e-6, `pop variance ${varPop} for ${r}`);

    // With eps -> 0, variance is unit to 1e-12
    const aExact = grpoAdvantages(r, 0);
    const varExact = aExact.reduce((s, v) => s + v * v, 0) / aExact.length;
    assert.ok(Math.abs(varExact - 1) < 1e-12, `exact variance ${varExact}`);
  }

  for (const degenerate of [[0, 0, 0, 0], [1, 1, 1, 1], [0.42, 0.42], [0.7], []]) {
    const a = grpoAdvantages(degenerate, 1e-8);
    assert.equal(a.length, degenerate.length);
    for (const v of a) {
      assert.equal(v, 0);
      assert.ok(!Number.isNaN(v));
    }
  }
});

test('ppoClippedObjective enforces pessimistic clipping asymmetry for positive and negative advantages', () => {
  const eps = 0.2;
  // Positive advantage: clipped above 1 + eps, unclipped below 1 - eps
  assert.ok(Math.abs(ppoClippedObjective(1.5, 2.0, eps) - 1.2 * 2.0) < 1e-14);
  assert.ok(Math.abs(ppoClippedObjective(0.5, 2.0, eps) - 0.5 * 2.0) < 1e-14);
  assert.equal(ppoClipInfo(1.5, 2.0, eps).activeClip, true);
  assert.equal(ppoClipInfo(0.5, 2.0, eps).activeClip, false);

  // Negative advantage: clipped below 1 - eps, unclipped above 1 + eps
  assert.ok(Math.abs(ppoClippedObjective(0.5, -2.0, eps) - 0.8 * -2.0) < 1e-14);
  assert.ok(Math.abs(ppoClippedObjective(1.5, -2.0, eps) - 1.5 * -2.0) < 1e-14);
  assert.equal(ppoClipInfo(0.5, -2.0, eps).activeClip, true);
  assert.equal(ppoClipInfo(1.5, -2.0, eps).activeClip, false);

  // Inside trust region [0.8, 1.2], equals r * A
  assert.ok(Math.abs(ppoClippedObjective(1.1, 1.5, eps) - 1.65) < 1e-14);
});
