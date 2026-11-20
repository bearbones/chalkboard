// Byte Pair Encoding (BPE) subword tokenisation, softmax / log-sum-exp,
// cross-entropy, perplexity, and 2-D embedding cosine/unembedding helpers.
//
// Pure DOM-free module (node --test safe).
//
// Conventions & sources:
//   Byte-level BPE starts from the 256 raw UTF-8 byte tokens (Gage 1994;
//   Sennrich, Haddow & Birch 2016; Radford et al. 2019) so encodeBpe /
//   decodeBpe round-trip any UTF-8 string losslessly. Each token is stored as a
//   raw byte string (code units 0..255), and decodeBpe concatenates all bytes
//   before running TextDecoder('utf-8') once at the end.
//   Cross-entropy L_CE = logSumExp(z) - z_target and perplexity PPL = exp(L_CE)
//   follow Shannon (1948) and Jelinek et al. (1977).

const UTF8_ENC = new TextEncoder();
const UTF8_DEC = new TextDecoder('utf-8', { fatal: false });

// Exhaustive partition of UTF-8 text into pre-token chunks:
// separates CRLF/LF, repeated indentation whitespace (keeping one trailing
// space with a following letter word), letter words with optional leading
// space, digit runs, other whitespace, and punctuation/symbol runs.
const PRETOKEN_RE = /\r\n|\n|[ \t]+(?=[ \t])| ?[A-Za-z]+|[0-9]+|\s+|[^\sA-Za-z0-9]+/gu;

export const DEFAULT_BPE_CORPUS = [
  'The transformer predicts the next subword token from the previous context.',
  'The model computes the probability of the next token with softmax and cross-entropy loss.',
  'Gradient flow through the network depends on the residual connection and normalisation.',
  'Subword tokenisation merges frequent pairs of bytes into common words like the, and, with, from, that, token, model, predict.',
  'Language models learn distributed embeddings where similar contexts align in vector space.',
  'def predict_next(logits, target):',
  '    probs = softmax(logits)',
  '    return -log(probs[target])',
  'def train_step(model, batch):',
  '    loss = compute_loss(model, batch)',
  '    return backward(loss)',
  'def eval_step(model, batch):',
  '    return compute_loss(model, batch)',
  'Values: 10, 20, 25, 38, 38, 384, 384, 47, 84, 91, 91, 25, 25, 125, 2024, 3847, 9125.',
  'Counts: 384 and 91 and 25 appear often; 48 and 12 and 384 and 912 appear in tables.',
].join('\n');

export const CE_CANDIDATES = ['mat', 'floor', 'sofa', 'roof', 'orbit'];

export const TOY_EMBEDDINGS = [
  { token: 'mat', vec: [0.92, 0.39] },
  { token: 'floor', vec: [0.78, 0.62] },
  { token: 'sofa', vec: [0.64, 0.77] },
  { token: 'roof', vec: [0.22, 0.98] },
  { token: 'orbit', vec: [-0.85, 0.53] },
];

export function pretokenize(text) {
  if (!text) return [];
  return text.match(PRETOKEN_RE) || [];
}

function bytesToTokenStr(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

function strToByteSeq(chunk) {
  const bytes = UTF8_ENC.encode(chunk);
  const seq = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) seq[i] = String.fromCharCode(bytes[i]);
  return seq;
}

// Human-readable label for a byte-string token (for UI chips and readouts).
export function formatToken(tok) {
  const bytes = new Uint8Array(tok.length);
  for (let i = 0; i < tok.length; i++) bytes[i] = tok.charCodeAt(i);
  const text = UTF8_DEC.decode(bytes);
  if (text.includes('\uFFFD')) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      if (i > 0) hex += ' ';
      hex += bytes[i].toString(16).toUpperCase().padStart(2, '0');
    }
    return `‹0x${hex}›`;
  }
  return text
    .replace(/ /g, '·')
    .replace(/\t/g, '⇥')
    .replace(/\n/g, '↵')
    .replace(/\r/g, '␍');
}

function comparePairs(aLeft, aRight, bLeft, bRight) {
  if (aLeft !== bLeft) return aLeft < bLeft ? -1 : 1;
  if (aRight !== bRight) return aRight < bRight ? -1 : 1;
  return 0;
}

function mergeSeqPair(seq, left, right, merged) {
  const out = [];
  let i = 0;
  while (i < seq.length) {
    if (i + 1 < seq.length && seq[i] === left && seq[i + 1] === right) {
      out.push(merged);
      i += 2;
    } else {
      out.push(seq[i]);
      i += 1;
    }
  }
  return out;
}

// Deterministic BPE merge trainer generator.
// Yields:
//   { t: 'enter', kind: 'bpe-train', label, maxMerges, baseVocabSize, vocabSize, totalTokens }
//   { t: 'op', op: 'merge', step, pair: [left, right], merged, count, vocabSize, totalTokens, topPairs }
//   { t: 'leave', kind: 'bpe-train', mergesCount, vocabSize }
// Returns { merges, vocab, baseVocabSize, totalMerges, totalTokens }.
export function* traceBpeMerges(corpus = DEFAULT_BPE_CORPUS, maxMerges = 64, { minFrequency = 2 } = {}) {
  const chunksRaw = pretokenize(corpus);
  const freqMap = new Map();
  for (const ch of chunksRaw) freqMap.set(ch, (freqMap.get(ch) || 0) + 1);

  const chunks = [];
  let totalTokens = 0;
  for (const [text, freq] of freqMap.entries()) {
    const seq = strToByteSeq(text);
    chunks.push({ seq, freq });
    totalTokens += seq.length * freq;
  }

  const baseVocabSize = 256;
  const vocab = [];
  for (let b = 0; b < 256; b++) vocab.push(bytesToTokenStr([b]));
  const merges = [];

  yield {
    t: 'enter',
    kind: 'bpe-train',
    label: 'BPE merge training',
    maxMerges,
    baseVocabSize,
    vocabSize: baseVocabSize,
    totalTokens,
  };

  for (let step = 1; step <= maxMerges; step++) {
    // Nested map left -> Map(right -> count) avoids separator collisions even for 0x00.
    const pairCounts = new Map();
    for (const chunk of chunks) {
      const { seq, freq } = chunk;
      for (let i = 0; i + 1 < seq.length; i++) {
        const l = seq[i];
        const r = seq[i + 1];
        let inner = pairCounts.get(l);
        if (!inner) {
          inner = new Map();
          pairCounts.set(l, inner);
        }
        inner.set(r, (inner.get(r) || 0) + freq);
      }
    }

    const candidates = [];
    for (const [left, inner] of pairCounts.entries()) {
      for (const [right, count] of inner.entries()) {
        if (count >= minFrequency) candidates.push({ left, right, count });
      }
    }
    if (!candidates.length) break;

    candidates.sort((a, b) => (b.count !== a.count ? b.count - a.count : comparePairs(a.left, a.right, b.left, b.right)));
    const best = candidates[0];
    const merged = best.left + best.right;

    let newTotal = 0;
    for (const chunk of chunks) {
      chunk.seq = mergeSeqPair(chunk.seq, best.left, best.right, merged);
      newTotal += chunk.seq.length * chunk.freq;
    }
    totalTokens = newTotal;

    const mergeRec = { step, left: best.left, right: best.right, merged, count: best.count };
    merges.push(mergeRec);
    vocab.push(merged);

    const topPairs = candidates.slice(0, 6).map((c) => ({
      left: c.left,
      right: c.right,
      merged: c.left + c.right,
      count: c.count,
    }));

    yield {
      t: 'op',
      op: 'merge',
      step,
      pair: [best.left, best.right],
      merged,
      count: best.count,
      vocabSize: baseVocabSize + merges.length,
      totalTokens,
      topPairs,
    };
  }

  yield {
    t: 'leave',
    kind: 'bpe-train',
    mergesCount: merges.length,
    vocabSize: baseVocabSize + merges.length,
  };

  return {
    merges,
    vocab,
    baseVocabSize,
    totalMerges: merges.length,
    totalTokens,
  };
}

function buildRankMap(merges) {
  const rankMap = new Map();
  for (let rank = 0; rank < merges.length; rank++) {
    const m = merges[rank];
    const left = Array.isArray(m) ? m[0] : m.left;
    const right = Array.isArray(m) ? m[1] : m.right;
    let inner = rankMap.get(left);
    if (!inner) {
      inner = new Map();
      rankMap.set(left, inner);
    }
    inner.set(right, rank);
  }
  return rankMap;
}

// Lossless byte-level BPE encoder applying learned merges in exact training rank order.
export function encodeBpe(text, merges = []) {
  if (!text) return [];
  const rankMap = buildRankMap(merges);
  const chunks = pretokenize(text);
  const out = [];
  for (const ch of chunks) {
    let seq = strToByteSeq(ch);
    while (seq.length >= 2 && merges.length > 0) {
      let bestRank = Infinity;
      let bestLeft = '';
      let bestRight = '';
      for (let i = 0; i + 1 < seq.length; i++) {
        const rank = rankMap.get(seq[i])?.get(seq[i + 1]);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestLeft = seq[i];
          bestRight = seq[i + 1];
        }
      }
      if (!Number.isFinite(bestRank)) break;
      seq = mergeSeqPair(seq, bestLeft, bestRight, bestLeft + bestRight);
    }
    for (let i = 0; i < seq.length; i++) out.push(seq[i]);
  }
  return out;
}

// Lossless byte-level BPE decoder from token array back to UTF-8 string.
export function decodeBpe(tokens) {
  if (!tokens || !tokens.length) return '';
  let totalBytes = 0;
  for (let i = 0; i < tokens.length; i++) totalBytes += tokens[i].length;
  const bytes = new Uint8Array(totalBytes);
  let pos = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    for (let j = 0; j < tok.length; j++) bytes[pos++] = tok.charCodeAt(j);
  }
  return UTF8_DEC.decode(bytes);
}

// ---- Softmax, log-sum-exp, cross-entropy, entropy & perplexity --------------

export function logSumExp(logits) {
  const n = logits.length;
  if (n === 0) return -Infinity;
  let m = -Infinity;
  for (let i = 0; i < n; i++) if (logits[i] > m) m = logits[i];
  if (!Number.isFinite(m)) return m;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.exp(logits[i] - m);
  return m + Math.log(sum);
}

export function softmax(logits, out = null) {
  const n = logits.length;
  const probs = out && out.length === n ? out : new Float64Array(n);
  if (n === 0) return probs;
  let m = -Infinity;
  for (let i = 0; i < n; i++) if (logits[i] > m) m = logits[i];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.exp(logits[i] - m);
    probs[i] = w;
    sum += w;
  }
  const inv = 1 / sum;
  for (let i = 0; i < n; i++) probs[i] *= inv;
  return probs;
}

export function crossEntropy(logits, targetIndex) {
  if (targetIndex < 0 || targetIndex >= logits.length) throw new RangeError(`targetIndex ${targetIndex} out of bounds`);
  return logSumExp(logits) - logits[targetIndex];
}

export function shannonEntropy(probs) {
  let h = 0;
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i];
    if (p > 0) h -= p * Math.log(p);
  }
  return h;
}

export function perplexity(lossNats) {
  return Math.exp(lossNats);
}

export function crossEntropySummary(logits, targetIndex, outProbs = null) {
  const V = logits.length;
  const lse = logSumExp(logits);
  const probs = softmax(logits, outProbs);
  const lossNats = lse - logits[targetIndex];
  const lossBits = lossNats / Math.LN2;
  const ppl = Math.exp(lossNats);
  const entropyNats = shannonEntropy(probs);
  const entropyBits = entropyNats / Math.LN2;
  const targetProb = probs[targetIndex];
  const uniformLossNats = Math.log(V);
  return {
    probs,
    lse,
    lossNats,
    lossBits,
    perplexity: ppl,
    entropyNats,
    entropyBits,
    targetProb,
    uniformLossNats,
    uniformPerplexity: V,
  };
}

// ---- 2-D embedding cosine similarity & unembedding logit projection ---------

export function cosineSimilarity(a, b) {
  if (a.length !== b.length) throw new Error('vector length mismatch');
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

export function projectUnembedding(hidden, embeddings = TOY_EMBEDDINGS) {
  const n = embeddings.length;
  const logits = new Float64Array(n);
  const cosines = new Float64Array(n);
  const tokens = new Array(n);
  for (let i = 0; i < n; i++) {
    const e = embeddings[i];
    const vec = Array.isArray(e) ? e : e.vec;
    tokens[i] = Array.isArray(e) ? String(i) : e.token;
    let dot = 0;
    for (let j = 0; j < hidden.length; j++) dot += hidden[j] * vec[j];
    logits[i] = dot;
    cosines[i] = cosineSimilarity(hidden, vec);
  }
  const probs = softmax(logits);
  return { tokens, logits, cosines, probs };
}
