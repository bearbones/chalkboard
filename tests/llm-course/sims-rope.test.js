import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  multiHeadAttention,
  evaluateCausalLeak,
  createMhaSnippet,
  applyRope,
  ropeDotProduct,
  ropeSpectrum,
  ropeLagCurve,
} from '../../aids/llm-course/src/sims/rope.js';
import { rng, gaussian, norm2 } from '../../aids/llm-course/src/sims/util.js';

test('RoPE preserves exact Euclidean norm ||R_m x||_2 = ||x||_2 to < 1e-12', () => {
  const rand = rng(123);
  for (const dHead of [2, 8, 64, 128]) {
    const x = new Float64Array(dHead);
    for (let i = 0; i < dHead; i++) x[i] = gaussian(rand);
    const nx = norm2(x);
    for (const pos of [0, 1, 17, 513, 4096]) {
      for (const base of [10000, 500000]) {
        const rx = applyRope(x, pos, base);
        const nrx = norm2(rx);
        assert.ok(
          Math.abs(nrx - nx) < 1e-12,
          `dHead=${dHead} pos=${pos} base=${base}: ||R_m x||=${nrx} !== ||x||=${nx}`,
        );
      }
    }
  }
});

test('RoPE dot product depends strictly on relative offset m - n and is shift-invariant to < 1e-12', () => {
  const rand = rng(456);
  for (const dHead of [4, 32, 64]) {
    const q = new Float64Array(dHead);
    const k = new Float64Array(dHead);
    for (let i = 0; i < dHead; i++) {
      q[i] = gaussian(rand);
      k[i] = gaussian(rand);
    }
    for (const base of [10000, 500000]) {
      for (const [m, n, delta] of [
        [18, 6, 42],
        [5, 19, 100],
        [312, 27, 511],
      ]) {
        const dMN = ropeDotProduct(q, k, m, n, base);
        const dRel = ropeDotProduct(q, k, m - n, 0, base);
        const dShift = ropeDotProduct(q, k, m + delta, n + delta, base);
        assert.ok(
          Math.abs(dMN - dRel) < 1e-12,
          `<R_${m} q, R_${n} k>=${dMN} !== <R_${m - n} q, k>=${dRel}`,
        );
        assert.ok(
          Math.abs(dMN - dShift) < 1e-12,
          `<R_${m} q, R_${n} k>=${dMN} !== <R_${m + delta} q, R_${n + delta} k>=${dShift}`,
        );
      }
    }
  }
});

test('MHA concatenates H heads of width d_h to output width d = H * d_h and causal mask strictly zeros j > i', () => {
  const rand = rng(789);
  const T = 7;
  const heads = 4;
  const dHead = 8;
  const d = heads * dHead;
  const X = Array.from({ length: T }, () => Array.from({ length: d }, () => gaussian(rand)));
  const mkW = () => Array.from({ length: d }, () => Array.from({ length: d }, () => gaussian(rand) / Math.sqrt(d)));
  const Wq = mkW();
  const Wk = mkW();
  const Wv = mkW();
  const Wo = mkW();

  const res = multiHeadAttention({ X, Wq, Wk, Wv, Wo, heads, causal: true });
  assert.equal(res.dModel, d);
  assert.equal(res.dHead, dHead);
  assert.equal(res.concat.rows, T);
  assert.equal(res.concat.cols, d);
  assert.equal(res.output.rows, T);
  assert.equal(res.output.cols, d);
  assert.equal(res.futureMass, 0);

  for (let h = 0; h < heads; h++) {
    const A = res.headWeights[h];
    assert.equal(res.headFutureMass[h], 0);
    for (let i = 0; i < T; i++) {
      let rowSum = 0;
      for (let j = 0; j < T; j++) {
        const w = A[i * T + j];
        if (j > i) assert.equal(w, 0, `head ${h} causal weight (${i},${j}) must be 0`);
        rowSum += w;
      }
      assert.ok(Math.abs(rowSum - 1) < 1e-12, `head ${h} row ${i} sum=${rowSum}`);
    }
  }
});

test('causal masking gives exact prefix invariance while unmasked attention leaks future tokens', () => {
  const snippet = createMhaSnippet();
  const leak = evaluateCausalLeak(snippet);
  assert.ok(leak.causalPrefixDrift < 1e-12, `causal prefix drift ${leak.causalPrefixDrift} must be ~0`);
  assert.ok(leak.unmaskedPrefixDrift > 1.0, `unmasked prefix drift too small: ${leak.unmaskedPrefixDrift}`);
  assert.ok(leak.meanFutureMass > 0.25, `unmasked future mass too small: ${leak.meanFutureMass}`);
  for (let h = 0; h < snippet.heads; h++) {
    assert.ok(leak.headFutureMass[h] > 0.1, `head ${h} future leak too small: ${leak.headFutureMass[h]}`);
  }
});

test('ropeSpectrum and ropeLagCurve match exact rotary geometry and base scaling', () => {
  const s10k = ropeSpectrum(64, 10000, 4096);
  const s500k = ropeSpectrum(64, 500000, 4096);
  assert.equal(s10k.nPairs, 32);
  assert.equal(s10k.thetas[0], 1);
  assert.ok(Math.abs(s10k.wavelengths[0] - 2 * Math.PI) < 1e-12);
  assert.ok(s500k.wavelengths[31] > s10k.wavelengths[31] * 20);
  assert.ok(s500k.undertrainedPairs > s10k.undertrainedPairs);

  const curve = ropeLagCurve({ dHead: 64, base: 10000, maxLag: 100, nPoints: 101 });
  assert.ok(Math.abs(curve.dots[0] - 1) < 1e-12, 'lag 0 normalised inner product equals 1');

  // Verify ropeLagCurve agrees with ropeDotProduct on aligned probe vectors
  const probe = new Float64Array(64);
  for (let i = 0; i < 32; i++) probe[2 * i] = 1 / Math.sqrt(32);
  const lag50 = ropeDotProduct(probe, probe, 50, 0, 10000);
  assert.ok(Math.abs(curve.dots[50] - lag50) < 1e-12);
});
