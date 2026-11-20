import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  simulateIirRecurrence,
  sampleDotProductStats,
  scaledAttention,
  createSnippetArena,
  runSnippetAttention,
} from '../../aids/llm-course/src/sims/attention.js';
import { rng, gaussian, norm2 } from '../../aids/llm-course/src/sims/util.js';

test('linear IIR backward gradient matches a^(T - t) exactly across regimes', () => {
  for (const a of [0.5, 0.85, 1.0, 1.15, 1.25]) {
    const steps = 32;
    const res = simulateIirRecurrence({ a, steps, nonlinear: false, injectStep: 0 });
    assert.equal(res.t.length, steps + 1);
    for (let t = 0; t <= steps; t++) {
      const expectedGrad = Math.pow(a, steps - t);
      const tol = Math.max(1e-12, Math.abs(expectedGrad) * 1e-12);
      assert.ok(
        Math.abs(res.gradH[t] - expectedGrad) <= tol,
        `a=${a} t=${t}: got ${res.gradH[t]}, expected ${expectedGrad}`,
      );
      const expectedForward = Math.pow(a, t);
      assert.ok(
        Math.abs(res.h[t] - expectedForward) <= Math.max(1e-12, Math.abs(expectedForward) * 1e-12),
        `a=${a} t=${t}: h[t]=${res.h[t]} !== ${expectedForward}`,
      );
      assert.equal(res.attnSkip[t], 1);
    }
  }
});

test('tanh nonlinearity bounds forward state inside (-1, 1) while crushing gradient even for a > 1', () => {
  const lin = simulateIirRecurrence({ a: 1.2, steps: 32, nonlinear: false });
  const nl = simulateIirRecurrence({ a: 1.2, steps: 32, nonlinear: true });
  assert.ok(lin.finalState > 300, 'linear pole a=1.2 blows up');
  assert.ok(nl.maxAbsH < 1, 'tanh bounds all states inside (-1, 1)');
  assert.ok(nl.finalGrad < 1e-4, `tanh saturation crushes backward gradient: ${nl.finalGrad}`);
  assert.equal(nl.regime, 'saturated');
});

test('sample dot-product variance scales as d_k and 1/sqrt(d_k) restores variance near 1', () => {
  const dims = [2, 16, 64, 128, 256];
  for (const dk of dims) {
    const stats = sampleDotProductStats({ dk, trials: 3000, scale: false, seed: 100 + dk });
    assert.ok(
      Math.abs(stats.unscaledVariance - dk) / dk < 0.12,
      `d_k=${dk}: unscaled variance ${stats.unscaledVariance} too far from ${dk}`,
    );
    assert.ok(
      Math.abs(stats.scaledVariance - 1) < 0.12,
      `d_k=${dk}: scaled variance ${stats.scaledVariance} too far from 1`,
    );
  }
});

test('softmax rows sum to 1 and causal mask strictly zeros j > i', () => {
  const rand = rng(9);
  const T = 8;
  const dk = 32;
  const dv = 16;
  const Q = Array.from({ length: T }, () => Array.from({ length: dk }, () => gaussian(rand)));
  const K = Array.from({ length: T }, () => Array.from({ length: dk }, () => gaussian(rand)));
  const V = Array.from({ length: T }, () => Array.from({ length: dv }, () => gaussian(rand)));

  const res = scaledAttention({ Q, K, V, scale: true, causal: true });
  for (let i = 0; i < T; i++) {
    let rowSum = 0;
    for (let j = 0; j < T; j++) {
      const w = res.A[i * T + j];
      assert.ok(w >= 0 && Number.isFinite(w));
      if (j > i) assert.equal(w, 0, `causal entry (${i},${j}) must be strictly 0`);
      rowSum += w;
    }
    assert.ok(Math.abs(rowSum - 1) < 1e-12, `row ${i} sum ${rowSum} !== 1`);
  }
});

test('analytic Jacobian norm ||dO/dS||_F matches finite differences w.r.t. unmasked logits', () => {
  const rand = rng(31);
  const T = 5;
  const dk = 6;
  const dv = 4;
  const Q = Array.from({ length: T }, () => Array.from({ length: dk }, () => gaussian(rand)));
  const K = Array.from({ length: T }, () => Array.from({ length: dk }, () => gaussian(rand)));
  const V = Array.from({ length: T }, () => Array.from({ length: dv }, () => gaussian(rand)));

  const res = scaledAttention({ Q, K, V, scale: true, causal: true });
  // Compute Frobenius norm via central finite differences directly on S -> A -> O.
  const evalOFromS = (Smat) => {
    const O = new Float64Array(T * dv);
    for (let i = 0; i < T; i++) {
      let m = -Infinity;
      for (let j = 0; j <= i; j++) if (Smat[i * T + j] > m) m = Smat[i * T + j];
      let z = 0;
      const w = new Float64Array(i + 1);
      for (let j = 0; j <= i; j++) {
        w[j] = Math.exp(Smat[i * T + j] - m);
        z += w[j];
      }
      for (let j = 0; j <= i; j++) {
        const a = w[j] / z;
        for (let c = 0; c < dv; c++) O[i * dv + c] += a * V[j][c];
      }
    }
    return O;
  };

  const eps = 1e-6;
  let fdNormSq = 0;
  for (let i = 0; i < T; i++) {
    for (let j = 0; j <= i; j++) {
      const Sp = new Float64Array(res.S);
      const Sm = new Float64Array(res.S);
      Sp[i * T + j] += eps;
      Sm[i * T + j] -= eps;
      const Op = evalOFromS(Sp);
      const Om = evalOFromS(Sm);
      for (let k = 0; k < Op.length; k++) {
        const d = (Op[k] - Om[k]) / (2 * eps);
        fdNormSq += d * d;
      }
    }
  }
  const fdNormF = Math.sqrt(fdNormSq);
  assert.ok(
    Math.abs(res.gradNormF - fdNormF) < 1e-7,
    `analytic gradNormF=${res.gradNormF} vs FD=${fdNormF}`,
  );
});

test('disabling 1/sqrt(d_k) at d_k = 256 collapses softmax entropy and gradient norm sharply', () => {
  const arena = createSnippetArena(256, 16, 29);
  const scaled = runSnippetAttention(arena, { dk: 256, scale: true, causal: true });
  const unscaled = runSnippetAttention(arena, { dk: 256, scale: false, causal: true });

  assert.ok(scaled.meanNonTrivialEntropy > 0.7, `scaled entropy too low: ${scaled.meanNonTrivialEntropy}`);
  assert.ok(unscaled.meanNonTrivialEntropy < 0.05, `unscaled entropy did not collapse: ${unscaled.meanNonTrivialEntropy}`);
  assert.ok(scaled.gradNormF > 0.5, `scaled grad norm too small: ${scaled.gradNormF}`);
  assert.ok(
    unscaled.gradNormF < scaled.gradNormF * 0.02,
    `unscaled gradNormF (${unscaled.gradNormF}) did not collapse sharply below scaled (${scaled.gradNormF})`,
  );

  // Also test ensemble average over pure unit-Gaussian Q, K, V at d_k = 256
  let sumHS = 0;
  let sumHU = 0;
  let sumGS = 0;
  let sumGU = 0;
  const trials = 20;
  for (let s = 1; s <= trials; s++) {
    const rand = rng(s);
    const T = 8;
    const dk = 256;
    const Q = Array.from({ length: T }, () => Array.from({ length: dk }, () => gaussian(rand)));
    const K = Array.from({ length: T }, () => Array.from({ length: dk }, () => gaussian(rand)));
    const V = Array.from({ length: T }, () => Array.from({ length: 16 }, () => gaussian(rand) / 4));
    const rawScaled = scaledAttention({ Q, K, V, scale: true, causal: true });
    const rawUnscaled = scaledAttention({ Q, K, V, scale: false, causal: true });
    sumHS += rawScaled.meanNonTrivialEntropy;
    sumHU += rawUnscaled.meanNonTrivialEntropy;
    sumGS += rawScaled.meanRowGradNorm;
    sumGU += rawUnscaled.meanRowGradNorm;
    assert.ok(norm2(rawScaled.O) > 0);
  }
  assert.ok(sumHU < sumHS * 0.15, `ensemble entropy collapse failed: ${sumHU / trials} vs ${sumHS / trials}`);
  assert.ok(sumGU < sumGS * 0.25, `ensemble grad norm collapse failed: ${sumGU / trials} vs ${sumGS / trials}`);
});
