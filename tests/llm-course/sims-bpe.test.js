// Tests for Chapter 2 kernels (src/sims/bpe.js):
//   - deterministic BPE training generator traceBpeMerges
//   - lossless UTF-8 round-trip decodeBpe(encodeBpe(s, merges)) === s across
//     prose, Python code with spaces/tabs, numbers, and multi-byte Unicode
//   - split-trap uneven digit boundaries on 3847 / 9125 / 9126
//   - logSumExp overflow/underflow safety, softmax, crossEntropy, entropy, PPL
//   - 2-D semantic embedding cosine similarity & unembedding projection

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drain } from '../../aids/llm-course/src/sims/util.js';
import {
  DEFAULT_BPE_CORPUS,
  TOY_EMBEDDINGS,
  pretokenize,
  traceBpeMerges,
  encodeBpe,
  decodeBpe,
  formatToken,
  logSumExp,
  softmax,
  crossEntropy,
  shannonEntropy,
  perplexity,
  crossEntropySummary,
  cosineSimilarity,
  projectUnembedding,
} from '../../aids/llm-course/src/sims/bpe.js';

test('traceBpeMerges yields deterministic steps and monotonically compresses corpus', () => {
  const eventsA = [];
  const resA = drain(traceBpeMerges(DEFAULT_BPE_CORPUS, 64), (e) => eventsA.push(e));
  const resB = drain(traceBpeMerges(DEFAULT_BPE_CORPUS, 64));

  assert.equal(eventsA[0].t, 'enter');
  assert.equal(eventsA[0].kind, 'bpe-train');
  assert.equal(eventsA[eventsA.length - 1].t, 'leave');
  assert.equal(resA.totalMerges, 64);
  assert.deepEqual(resA.merges, resB.merges);

  const ops = eventsA.filter((e) => e.t === 'op');
  assert.equal(ops.length, 64);
  let prevTokens = eventsA[0].totalTokens;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    assert.equal(op.step, i + 1);
    assert.equal(op.vocabSize, 256 + i + 1);
    assert.ok(op.totalTokens < prevTokens, 'each merge must strictly reduce token count');
    assert.ok(Array.isArray(op.topPairs) && op.topPairs.length >= 1);
    prevTokens = op.totalTokens;
  }
});

test('BPE round-trips losslessly across prose, code with spaces/tabs, numbers, and UTF-8', () => {
  const trained = drain(traceBpeMerges(DEFAULT_BPE_CORPUS, 64));
  const cases = [
    '',
    'The transformer predicts the next subword token from context.',
    'def check_sum():\n    # 3847 + 9125 vs 3848 + 9126\n    return 3847 + 9125',
    '        if x > 0:\n\t\treturn x * 2\r\n',
    '0 1 2 3847 9125 9126 00042 -1.25e-8',
    'café — κ = 0.85, ∂L/∂x ∈ ℝ, rocket 🚀',
    '   leading and trailing spaces   ',
    '\t\t\n\n',
  ];

  for (const s of cases) {
    assert.equal(pretokenize(s).join(''), s, `pretokenize partition failed for ${JSON.stringify(s)}`);
    for (const k of [0, 16, 64]) {
      const merges = trained.merges.slice(0, k);
      const toks = encodeBpe(s, merges);
      const back = decodeBpe(toks);
      assert.equal(back, s, `round-trip failed at k=${k} for ${JSON.stringify(s)}`);
    }
  }

  // Partial multi-byte UTF-8 fragments render safely as hex byte tags
  const euroToks = encodeBpe('é', []);
  assert.equal(euroToks.length, 2);
  assert.match(formatToken(euroToks[0]), /^‹0x[0-9A-F]{2}›$/);
});

test('split-trap exhibits inconsistent digit tokenisation on 3847, 9125, and 9126', () => {
  const trained = drain(traceBpeMerges(DEFAULT_BPE_CORPUS, 64));
  const t3847 = encodeBpe('3847', trained.merges);
  const t9125 = encodeBpe('9125', trained.merges);
  const t9126 = encodeBpe('9126', trained.merges);
  assert.equal(decodeBpe(t3847), '3847');
  assert.equal(decodeBpe(t9125), '9125');
  assert.equal(decodeBpe(t9126), '9126');
  // 3847 splits [384, 7] (lengths 3,1), 9125 splits [91, 25] (2,2), 9126 splits [91, 2, 6] (2,1,1)
  assert.deepEqual(t3847.map((t) => t.length), [3, 1]);
  assert.deepEqual(t9125.map((t) => t.length), [2, 2]);
  assert.deepEqual(t9126.map((t) => t.length), [2, 1, 1]);
});

test('uniform logits over V yield L_CE = ln(V) and PPL = V within 1e-10', () => {
  for (const V of [2, 5, 16, 100]) {
    for (const shift of [0, 1000, -1000]) {
      const logits = new Float64Array(V).fill(shift);
      for (const tgt of [0, Math.floor(V / 2), V - 1]) {
        const s = crossEntropySummary(logits, tgt);
        assert.ok(Math.abs(s.lossNats - Math.log(V)) < 1e-10);
        assert.ok(Math.abs(s.perplexity - V) < 1e-10);
        assert.ok(Math.abs(s.entropyNats - Math.log(V)) < 1e-10);
        assert.ok(Math.abs(s.targetProb - 1 / V) < 1e-12);
      }
    }
  }
});

test('crossEntropy equals -ln(p) and perplexity equals 1/p within 1e-10', () => {
  const logits = [2.8, 1.4, 0.9, -0.4, -2.0];
  const probs = softmax(logits);
  let probSum = 0;
  for (let i = 0; i < probs.length; i++) probSum += probs[i];
  assert.ok(Math.abs(probSum - 1) < 1e-12);

  for (let tgt = 0; tgt < logits.length; tgt++) {
    const loss = crossEntropy(logits, tgt);
    const p = probs[tgt];
    assert.ok(Math.abs(loss - -Math.log(p)) < 1e-10);
    assert.ok(Math.abs(perplexity(loss) - 1 / p) < 1e-10);
  }

  // Exact bit check from quiz q4: p = 1/8 => 3 bits, PPL = 8
  const q4Logits = [Math.log(1), Math.log(7)];
  const q4 = crossEntropySummary(q4Logits, 0);
  assert.ok(Math.abs(q4.targetProb - 0.125) < 1e-12);
  assert.ok(Math.abs(q4.lossBits - 3) < 1e-10);
  assert.ok(Math.abs(q4.perplexity - 8) < 1e-10);
});

test('logSumExp and softmax are shift-invariant and overflow-safe', () => {
  const base = [1.2, -0.4, 3.1, 0.0, -2.5];
  const shift = 750;
  const shifted = base.map((v) => v + shift);
  assert.ok(Number.isFinite(logSumExp(shifted)));
  assert.ok(Math.abs(logSumExp(shifted) - (logSumExp(base) + shift)) < 1e-11);

  const pBase = softmax(base);
  const pShifted = softmax(shifted);
  for (let i = 0; i < base.length; i++) {
    assert.ok(Math.abs(pBase[i] - pShifted[i]) < 1e-12);
  }
  assert.ok(shannonEntropy([1, 0, 0]) === 0);
  assert.ok(Math.abs(shannonEntropy([0.5, 0.5]) - Math.LN2) < 1e-12);
});

test('2-D embedding cosine similarity and unembedding logit projection', () => {
  assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-12);
  assert.ok(Math.abs(cosineSimilarity([2, 3], [4, 6]) - 1) < 1e-12);
  assert.ok(Math.abs(cosineSimilarity([1, 2], [-2, -4]) + 1) < 1e-12);
  assert.equal(cosineSimilarity([0, 0], [1, 1]), 0);

  const h1 = [3.0, 1.3];
  const h3 = [9.0, 3.9];
  const p1 = projectUnembedding(h1, TOY_EMBEDDINGS);
  const p3 = projectUnembedding(h3, TOY_EMBEDDINGS);
  assert.equal(p1.tokens[0], 'mat');
  assert.ok(Math.abs(p1.logits[0] - 3.267) < 1e-12);
  assert.ok(Math.abs(p1.cosines[0] - 1.0) < 1e-3);
  for (let i = 0; i < p1.tokens.length; i++) {
    assert.ok(Math.abs(p1.cosines[i] - p3.cosines[i]) < 1e-12, 'cosine invariant to scaling h');
    assert.ok(Math.abs(p3.logits[i] - 3 * p1.logits[i]) < 1e-11, 'logits scale linearly with ||h||');
  }
  assert.ok(p3.probs[0] > p1.probs[0], 'scaling hidden vector sharpens softmax toward top token');
});
