// Tests for Chapter 6 KV cache, hardware roofline, and speculative decoding kernels (src/sims/inference.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countEvents } from '../../aids/llm-course/src/sims/util.js';
import {
  kvCacheBytes,
  kvCacheCompare,
  rooflineMetrics,
  decodeBatchSweep,
  speculativeExpectedTokens,
  traceKvSteps,
} from '../../aids/llm-course/src/sims/inference.js';

test('kvCacheBytes matches exact 2*L*nKv*dHead*T*B*bytesPerElem formula and GQA/MQA scaling', () => {
  const L = 32;
  const H = 32;
  const dHead = 128;
  const T = 8192;
  const B = 4;
  const bytesPerElem = 2;

  const mha = kvCacheBytes({ L, nKv: H, dHead, T, B, bytesPerElem });
  assert.equal(mha, 2 * L * H * dHead * T * B * bytesPerElem);

  const gqa8 = kvCacheBytes({ L, nKv: H / 8, dHead, T, B, bytesPerElem });
  assert.equal(gqa8 * 8, mha);

  const cmp = kvCacheCompare({ L, H, nKv: H / 8, dHead, T, B, bytesPerElem });
  assert.equal(cmp.mhaBytes, mha);
  assert.equal(cmp.gqaBytes, gqa8);
  assert.equal(cmp.mqaBytes * H, mha);
  assert.equal(cmp.gqaRatio, 8);

  const fp8 = kvCacheBytes({ L, nKv: H, dHead, T, B, bytesPerElem: 1 });
  assert.equal(fp8 * 2, mha);
});

test('B=1 decode sits strictly below H100/A100 ridge point (memory-bound), while large-T prefill is compute-bound', () => {
  for (const gpu of ['h100-sxm', 'a100-80gb']) {
    for (const precision of ['bf16', 'fp8']) {
      const m = rooflineMetrics({ gpu, precision, B: 1, T: 2048, nKv: 32, H: 32 });
      assert.ok(m.decode.intensity < m.ridgePoint, `${gpu}/${precision}: decode intensity ${m.decode.intensity} should be < ridge ${m.ridgePoint}`);
      assert.equal(m.decode.bottleneck, 'memory-bound');
      assert.ok(m.decode.utilisation < 0.05, `${gpu}/${precision}: B=1 decode should be deeply bandwidth-starved`);

      assert.ok(m.prefill.intensity > m.ridgePoint, `${gpu}/${precision}: prefill intensity ${m.prefill.intensity} should exceed ridge ${m.ridgePoint}`);
      assert.equal(m.prefill.bottleneck, 'compute-bound');
      assert.ok(m.prefill.tokensPerSec > m.decode.tokensPerSec * 10);
    }
  }

  // Increasing GQA ratio raises the asymptotic KV attention intensity ceiling proportionally.
  const mha = rooflineMetrics({ gpu: 'h100-sxm', precision: 'bf16', B: 128, T: 16384, nKv: 32, H: 32 });
  const gqa = rooflineMetrics({ gpu: 'h100-sxm', precision: 'bf16', B: 128, T: 16384, nKv: 4, H: 32 });
  assert.equal(mha.attnKvAsymptote, 1);
  assert.equal(gqa.attnKvAsymptote, 8);
  assert.ok(gqa.decode.intensity > mha.decode.intensity);
  assert.ok(gqa.decode.tokensPerSec > mha.decode.tokensPerSec);

  const sweep = decodeBatchSweep({ gpu: 'h100-sxm', precision: 'bf16', T: 4096, nKv: 8, H: 32 }, [1, 8, 64]);
  assert.ok(sweep.intensities[0] < sweep.intensities[1] && sweep.intensities[1] < sweep.intensities[2]);
});

test('speculativeExpectedTokens matches exact geometric series and alpha = 1 -> K + 1', () => {
  for (const K of [1, 4, 8, 12]) {
    assert.equal(speculativeExpectedTokens(0, K), 1);
    assert.equal(speculativeExpectedTokens(1, K), K + 1);

    for (const alpha of [0.25, 0.5, 0.75, 0.9, 0.999999]) {
      let sum = 0;
      for (let j = 0; j <= K; j++) sum += Math.pow(alpha, j);
      const got = speculativeExpectedTokens(alpha, K);
      assert.ok(Math.abs(got - sum) < 1e-10, `alpha=${alpha}, K=${K}: got ${got}, expected ${sum}`);
    }
  }
});

test('traceKvSteps yields 1 prefill pass followed by decodeSteps sequential kv-append reads', () => {
  const ops = [];
  const res = countEvents(
    (() => {
      const g = traceKvSteps({ promptLen: 8, decodeSteps: 10, nKv: 8, H: 32 });
      return {
        next() {
          const r = g.next();
          if (!r.done && r.value.t === 'op') ops.push(r.value);
          return r;
        },
      };
    })(),
  );

  assert.equal(res.counts['op:prefill-pass'], 1);
  assert.equal(res.counts['op:kv-append'], 10);
  assert.equal(res.value.finalLen, 18);

  assert.equal(ops[0].phase, 'prefill');
  assert.equal(ops[0].cacheLen, 8);
  assert.equal(ops[0].kvBytesRead, 0);

  for (let s = 1; s <= 10; s++) {
    const ev = ops[s];
    assert.equal(ev.phase, 'decode');
    assert.equal(ev.cacheLen, 8 + s);
    assert.ok(ev.kvBytesRead > ops[s - 1].kvBytesRead);
  }
});
