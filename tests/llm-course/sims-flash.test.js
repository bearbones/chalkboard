import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FP16_MAX,
  FP16_OVERFLOW_LOGIT,
  toFp16,
  fp16OverflowCompare,
  sampleOverflowLogits,
  makeSampleQKV,
  naiveAttention,
  traceFlashAttention,
  hbmTrafficBytes,
} from '../../aids/llm-course/src/sims/flash.js';
import { drain, normInf, sum } from '../../aids/llm-course/src/sims/util.js';

test('fp16OverflowCompare: naive float16 overflows to NaN past 11.1 while safe & online stay exact up to scale 1000', () => {
  // Below threshold (~11.09): naive float16 remains finite
  const safeInput = sampleOverflowLogits(6.0, { n: 8, seed: 11 });
  const rSafe = fp16OverflowCompare(safeInput);
  assert.equal(rSafe.naive.overflowed, false);
  assert.equal(rSafe.naive.hasNaN, false);
  assert.ok(Math.abs(rSafe.safe.probSum - 1) < 1e-12);
  assert.ok(Math.abs(rSafe.online.probSum - 1) < 1e-12);
  assert.ok(rSafe.online.maxAbsDiffFromSafe < 1e-14);

  // Just past ln(65504) ≈ 11.09 and far above (up to 1000)
  for (const scale of [11.15, 12.5, 50, 200, 1000]) {
    const logits = sampleOverflowLogits(scale, { n: 8, seed: 11 });
    const res = fp16OverflowCompare(logits);
    assert.equal(res.naive.overflowed, true, `scale=${scale} should overflow fp16`);
    assert.equal(res.naive.hasNaN, true, `scale=${scale} naive softmax should produce NaN`);
    assert.ok(Number.isNaN(res.naive.probSum), `scale=${scale} naive prob sum should be NaN`);

    assert.ok(Math.abs(res.safe.probSum - 1) < 1e-12, `scale=${scale} safe softmax sums to 1`);
    assert.ok(Math.abs(res.online.probSum - 1) < 1e-12, `scale=${scale} online softmax sums to 1`);
    assert.ok(res.online.maxAbsDiffFromSafe < 1e-13, `scale=${scale} online matches safe`);
    for (let i = 0; i < logits.length; i++) {
      assert.ok(Number.isFinite(res.online.probs[i]) && res.online.probs[i] >= 0);
    }
  }

  // Also test boundary constants
  assert.equal(toFp16(FP16_MAX), 65504);
  assert.equal(toFp16(65505), Infinity);
  assert.ok(FP16_OVERFLOW_LOGIT > 11.08 && FP16_OVERFLOW_LOGIT < 11.1);
});

test('fp16OverflowCompare: all-negative logits underflow naive fp16 to NaN while online stays exact', () => {
  const logits = sampleOverflowLogits(22, { n: 8, seed: 5, mode: 'negative' });
  const res = fp16OverflowCompare(logits);
  assert.equal(res.naive.underflowed, true);
  assert.equal(res.naive.hasNaN, true);
  assert.ok(Math.abs(res.online.probSum - 1) < 1e-12);
  assert.ok(res.online.maxAbsDiffFromSafe < 1e-14);
});

test('traceFlashAttention matches naiveAttention within 1e-11 across divisible and non-divisible (N, Br, Bc)', () => {
  const cases = [
    { N: 8, d: 4, Br: 2, Bc: 2, causal: false },
    { N: 8, d: 4, Br: 4, Bc: 4, causal: false },
    { N: 7, d: 5, Br: 3, Bc: 2, causal: false },
    { N: 11, d: 6, Br: 4, Bc: 5, causal: false },
    { N: 5, d: 3, Br: 7, Bc: 6, causal: false },
    { N: 6, d: 4, Br: 1, Bc: 1, causal: false },
    { N: 9, d: 4, Br: 4, Bc: 3, causal: true },
  ];

  for (const c of cases) {
    const { Q, K, V } = makeSampleQKV({ N: c.N, d: c.d, seed: 100 + c.N });
    const ref = naiveAttention({ Q, K, V, N: c.N, d: c.d, causal: c.causal });

    const events = [];
    const flash = drain(
      traceFlashAttention({ Q, K, V, N: c.N, d: c.d, Br: c.Br, Bc: c.Bc, causal: c.causal }),
      (e) => events.push(e),
    );

    const err = normInf(flash.O, ref.O);
    assert.ok(err < 1e-11, `(${c.N}, ${c.d}, Br=${c.Br}, Bc=${c.Bc}, causal=${c.causal}) max error ${err} >= 1e-11`);

    const Tr = Math.ceil(c.N / c.Br);
    const Tc = Math.ceil(c.N / c.Bc);
    assert.equal(events.filter((e) => e.t === 'enter').length, Tr);
    assert.equal(events.filter((e) => e.t === 'leave').length, Tr);
    assert.equal(events.filter((e) => e.t === 'op' && e.op === 'write-o').length, Tr);
    assert.equal(events.filter((e) => e.t === 'op' && e.op === 'load-kv').length, Tr * Tc);
    assert.equal(events.filter((e) => e.t === 'op' && e.op === 'scores').length, Tr * Tc);
    assert.equal(events.filter((e) => e.t === 'op' && e.op === 'update-stats').length, Tr * Tc);
    assert.equal(events.filter((e) => e.t === 'op' && e.op === 'rescale-o').length, Tr * Tc);
  }
});

test('traceFlashAttention accepts 2D JS arrays for Q, K, V', () => {
  const Q = [
    [1.2, -0.4, 0.8],
    [-0.7, 1.5, 0.2],
    [0.3, 0.9, -1.1],
    [1.0, 0.1, 0.5],
    [-0.2, -0.8, 1.3],
  ];
  const K = [
    [0.5, 1.1, -0.3],
    [-1.0, 0.4, 0.9],
    [0.8, -0.6, 0.2],
    [0.1, 0.7, 1.2],
    [-0.4, 0.3, -0.9],
  ];
  const V = [
    [0.2, 0.7, -0.5],
    [1.1, -0.3, 0.4],
    [-0.6, 0.8, 0.9],
    [0.3, -0.2, 1.0],
    [0.9, 0.5, -0.1],
  ];
  const ref = naiveAttention({ Q, K, V });
  const flash = drain(traceFlashAttention({ Q, K, V, Br: 2, Bc: 3 }));
  assert.ok(normInf(flash.O, ref.O) < 1e-13);
  assert.ok(Math.abs(sum(flash.O) - sum(ref.O)) < 1e-13);
});

test('hbmTrafficBytes: FlashAttention beats naive O(N^2) traffic once N > Bc', () => {
  const configs = [
    { d: 64, sramFloats: 32768 }, // Bc = 128
    { d: 64, sramFloats: 16384 }, // Bc = 64
    { d: 16, sramFloats: 1024 },  // Bc = 16
  ];
  for (const { d, sramFloats } of configs) {
    const sample = hbmTrafficBytes({ N: 1, d, sramFloats });
    const Bc = sample.Bc;
    for (const N of [Bc + 1, 2 * Bc, 4 * Bc, 16 * Bc]) {
      const stats = hbmTrafficBytes({ N, d, sramFloats });
      assert.ok(
        stats.flashBytes < stats.naiveBytes,
        `expected flashBytes (${stats.flashBytes}) < naiveBytes (${stats.naiveBytes}) for N=${N} > Bc=${Bc}, d=${d}, M=${sramFloats}`,
      );
      assert.ok(stats.flashPeakBytes < stats.naivePeakBytes);
    }
  }

  // Doubling SRAM roughly halves the FlashAttention HBM traffic at large N
  const smallM = hbmTrafficBytes({ N: 4096, d: 64, sramFloats: 16384 });
  const largeM = hbmTrafficBytes({ N: 4096, d: 64, sramFloats: 32768 });
  assert.ok(largeM.flashBytes < smallM.flashBytes * 0.6);
});
