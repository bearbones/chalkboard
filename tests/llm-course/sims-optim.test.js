// Tests for Chapter 5 optimization and normalization kernels (src/sims/optim.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rng, gaussian, drain, countEvents } from '../../aids/llm-course/src/sims/util.js';
import {
  rms,
  meanStd,
  rmsNorm,
  layerNorm,
  silu,
  swiglu,
  modelAccounting,
  LLAMA3_8B_CONFIG,
  simulateBlockStack,
  lrSchedule,
  traceOptimizer,
} from '../../aids/llm-course/src/sims/optim.js';

test('rmsNorm with gamma = 1 yields RMS(y) -> 1 as eps -> 0, and scales with gamma', () => {
  const rand = rng(101);
  const x = Float64Array.from({ length: 64 }, () => 3.5 * gaussian(rand) + 2.0);
  const yTight = rmsNorm(x, null, 1e-12);
  assert.ok(Math.abs(rms(yTight) - 1) < 1e-10, `expected RMS near 1, got ${rms(yTight)}`);

  const yLooser = rmsNorm(x, null, 1e-2);
  const yTighter = rmsNorm(x, null, 1e-8);
  assert.ok(Math.abs(rms(yTighter) - 1) < Math.abs(rms(yLooser) - 1));

  const gamma = Float64Array.from({ length: 64 }, (_, i) => 0.5 + i * 0.02);
  const yScaled = rmsNorm(x, gamma, 1e-12);
  for (let i = 0; i < x.length; i++) {
    assert.ok(Math.abs(yScaled[i] - gamma[i] * yTight[i]) < 1e-12);
  }
});

test('layerNorm produces zero mean and unit std as eps -> 0', () => {
  const rand = rng(202);
  const x = Float64Array.from({ length: 48 }, () => 5.0 * gaussian(rand) - 7.2);
  const y = layerNorm(x, null, null, 1e-12);
  const { mean, variance } = meanStd(y);
  assert.ok(Math.abs(mean) < 1e-12, `expected zero mean, got ${mean}`);
  assert.ok(Math.abs(variance - 1) < 1e-9, `expected unit variance, got ${variance}`);

  const gamma = Float64Array.from({ length: 48 }, () => 2.0);
  const beta = Float64Array.from({ length: 48 }, () => -3.0);
  const yAff = layerNorm(x, gamma, beta, 1e-12);
  const affStats = meanStd(yAff);
  assert.ok(Math.abs(affStats.mean - (-3.0)) < 1e-11);
  assert.ok(Math.abs(affStats.variance - 4.0) < 1e-8);
});

test('swiglu matches explicit matrix definition and modelAccounting checks 2N vs 6N', () => {
  const rand = rng(303);
  const dModel = 6;
  const dFfn = 10;
  const x = Float64Array.from({ length: dModel }, () => gaussian(rand));
  const W1 = Float64Array.from({ length: dFfn * dModel }, () => gaussian(rand));
  const W3 = Float64Array.from({ length: dFfn * dModel }, () => gaussian(rand));
  const W2 = Float64Array.from({ length: dModel * dFfn }, () => gaussian(rand));
  const got = swiglu(x, W1, W3, W2);

  for (let i = 0; i < dModel; i++) {
    let ref = 0;
    for (let j = 0; j < dFfn; j++) {
      let a1 = 0;
      let a3 = 0;
      for (let k = 0; k < dModel; k++) {
        a1 += W1[j * dModel + k] * x[k];
        a3 += W3[j * dModel + k] * x[k];
      }
      ref += W2[i * dFfn + j] * (silu(a1) * a3);
    }
    assert.ok(Math.abs(got[i] - ref) < 1e-12);
  }

  const acc = modelAccounting(LLAMA3_8B_CONFIG);
  // Per layer: Q (4096^2) + K/V (2*4096*1024) + O (4096^2) + SwiGLU (3*4096*14336)
  const expectedAttnPerLayer = 2 * 4096 * 4096 + 2 * 4096 * (8 * 128);
  const expectedFfnPerLayer = 3 * 4096 * 14336;
  assert.equal(acc.attnParamsPerLayer, expectedAttnPerLayer);
  assert.equal(acc.ffnParamsPerLayer, expectedFfnPerLayer);
  assert.equal(acc.embeddingParams, 2 * 128256 * 4096);
  assert.equal(acc.forwardFlops2N, 2 * acc.nonEmbeddingParams);
  assert.equal(acc.trainFlops6N, 6 * acc.nonEmbeddingParams);
  assert.equal(acc.trainFlops6N, 3 * acc.forwardFlops2N);

  const tied = modelAccounting({ ...LLAMA3_8B_CONFIG, tieEmbeddings: true });
  assert.equal(tied.embeddingParams, 128256 * 4096);
});

test('lrSchedule computes linear warmup and cosine decay exactly', () => {
  assert.equal(lrSchedule(0, 100, 10, 1e-3, 1e-4), 0);
  assert.ok(Math.abs(lrSchedule(5, 100, 10, 1e-3, 1e-4) - 5e-4) < 1e-12);
  assert.ok(Math.abs(lrSchedule(10, 100, 10, 1e-3, 1e-4) - 1e-3) < 1e-12);
  assert.ok(Math.abs(lrSchedule(55, 100, 10, 1e-3, 1e-4) - 5.5e-4) < 1e-12);
  assert.ok(Math.abs(lrSchedule(100, 100, 10, 1e-3, 1e-4) - 1e-4) < 1e-12);
  assert.equal(lrSchedule(150, 100, 10, 1e-3, 1e-4), 1e-4);
});

test('adam coupled L2 diverges from adamw decoupled decay by 1/sqrt(v_hat) curvature scaling, and adamw beats sgd on ravine', () => {
  // Single-step exact check with beta1 = 0:
  // Adam coupled L2 scales decay force by 1 / (sqrt(vHat) + eps) per coordinate,
  // whereas AdamW applies uniform lr * weightDecay.
  const lr = 0.04;
  const wd = 0.25;
  const eps = 1e-8;
  const kappa = 100;
  const x0 = [1.2, 1.2];
  const adamStep1 = drain(traceOptimizer({ method: 'adam', lr, beta1: 0, beta2: 0.999, eps, weightDecay: wd, steps: 1, kappa, x0 }));
  const adamwStep1 = drain(traceOptimizer({ method: 'adamw', lr, beta1: 0, beta2: 0.999, eps, weightDecay: wd, steps: 1, kappa, x0 }));

  // At step 1 with beta1 = 0, g_L2 = [kappa*x + wd*x, y + wd*y], and sqrt(vHat) = |g_L2|,
  // so coupled decay scaling is 1 / (|g_L2| + eps) vs 1 in AdamW.
  const gxL2 = kappa * x0[0] + wd * x0[0];
  const gyL2 = x0[1] + wd * x0[1];
  assert.ok(Math.abs(adamStep1.effDecayX - 1 / (Math.abs(gxL2) + eps)) < 1e-12);
  assert.ok(Math.abs(adamStep1.effDecayY - 1 / (Math.abs(gyL2) + eps)) < 1e-12);
  assert.equal(adamwStep1.effDecayX, 1);
  assert.equal(adamwStep1.effDecayY, 1);

  // Over multi-step trajectory, Adam's coupled decay differs sharply across steep vs flat axes.
  const eventsAdam = [];
  const adamRes = drain(
    traceOptimizer({ method: 'adam', lr: 0.03, weightDecay: 0.2, steps: 60, kappa: 120, x0: [0.35, 1.25] }),
    (e) => eventsAdam.push(e),
  );
  const adamwEvents = countEvents(
    traceOptimizer({ method: 'adamw', lr: 0.03, weightDecay: 0.2, steps: 60, kappa: 120, x0: [0.35, 1.25] }),
  );
  assert.equal(adamwEvents.counts.iter, 60);
  const mid = eventsAdam[29];
  assert.ok(Math.abs(mid.effDecayX - 1 / (Math.sqrt(mid.vHatX) + 1e-8)) < 1e-12);
  assert.ok(Math.abs(mid.effDecayY - 1 / (Math.sqrt(mid.vHatY) + 1e-8)) < 1e-12);
  assert.ok(adamRes.effDecayY / adamRes.effDecayX > 10, `expected strong curvature skew, got ${adamRes.effDecayY / adamRes.effDecayX}`);

  // Equal steps & equal learning rate on ill-conditioned ravine:
  // (a) Stable SGD lr = 0.015 < 2/120: AdamW still beats plain SGD by >5x in loss.
  const sgdStable = drain(traceOptimizer({ method: 'sgd', lr: 0.015, weightDecay: 0.05, steps: 120, kappa: 120, x0: [0.3, 1.2] }));
  const adamwStable = drain(traceOptimizer({ method: 'adamw', lr: 0.015, weightDecay: 0.05, steps: 120, kappa: 120, x0: [0.3, 1.2] }));
  assert.ok(adamwStable.loss < sgdStable.loss * 0.2, `expected adamw (${adamwStable.loss}) << sgd (${sgdStable.loss})`);

  // (b) Aggressive lr = 0.03 > 2/120: SGD explodes while AdamW converges cleanly.
  const sgdFast = drain(traceOptimizer({ method: 'sgd', lr: 0.03, weightDecay: 0.05, steps: 120, kappa: 120, x0: [0.3, 1.2] }));
  const adamwFast = drain(traceOptimizer({ method: 'adamw', lr: 0.03, weightDecay: 0.05, steps: 120, kappa: 120, x0: [0.3, 1.2] }));
  assert.equal(sgdFast.diverged, true);
  assert.equal(adamwFast.diverged, false);
  assert.ok(adamwFast.loss < 1e-4, `expected adamw convergence, got ${adamwFast.loss}`);
});

test('Pre-RMSNorm keeps layer gradient ratios bounded compared to un-warmed Post-Norm at depth 48', () => {
  const preDefault = simulateBlockStack({ layers: 48, normMode: 'pre-rmsnorm', initScale: 1.0 });
  const postDefault = simulateBlockStack({ layers: 48, normMode: 'post-ln', initScale: 1.0 });
  assert.equal(preDefault.overflowed, false);
  assert.ok(preDefault.gradRatio < postDefault.gradRatio, `expected pre (${preDefault.gradRatio}) < post (${postDefault.gradRatio})`);
  assert.ok(preDefault.gradRatio < 20, `expected bounded Pre-RMSNorm gradRatio, got ${preDefault.gradRatio}`);

  // High init scale without warmup: Post-LN blows up backward gradients by orders of magnitude,
  // while forward activation RMS stays hidden at 1.0 and Pre-RMSNorm stays bounded.
  const preBlowup = simulateBlockStack({ layers: 48, normMode: 'pre-rmsnorm', initScale: 1.5 });
  const postBlowup = simulateBlockStack({ layers: 48, normMode: 'post-ln', initScale: 1.5 });
  assert.ok(Math.abs(postBlowup.finalActRms - 1.0) < 1e-4, 'Post-LN masks explosion in forward RMS');
  assert.ok(postBlowup.gradRatio > 1000, `expected Post-LN blow-up ratio > 1000, got ${postBlowup.gradRatio}`);
  assert.ok(preBlowup.gradRatio < 30, `expected Pre-RMSNorm bounded ratio < 30, got ${preBlowup.gradRatio}`);
  assert.ok(preBlowup.gradRatio * 50 < postBlowup.gradRatio);

  // Unnormalised stack overflows completely at depth 48.
  const noNorm = simulateBlockStack({ layers: 48, normMode: 'no-norm', initScale: 1.0 });
  assert.equal(noNorm.overflowed, true);
});
