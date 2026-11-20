// Numerical kernels for Chapter 4: Multi-Head Attention (MHA), Causal Masking,
// and Rotary Position Embeddings (RoPE). Pure DOM-free ES module; both widgets
// and node --test execute this exact arithmetic.
//
// References:
//   - Vaswani et al. (2017), Attention Is All You Need, arXiv:1706.03762
//   - Su et al. (2021), RoFormer: Enhanced Transformer with Rotary Position Embedding, arXiv:2104.09864
//   - Olsson et al. (2022), In-context Learning and Induction Heads, arXiv:2209.11895

import { rng, gaussian } from './util.js';

function matrixView(M, name) {
  if (M && M.data && Number.isInteger(M.rows) && Number.isInteger(M.cols)) {
    return M;
  }
  if (!Array.isArray(M) || M.length === 0 || M[0]?.length == null) {
    throw new Error(`${name} must be a non-empty 2-D matrix`);
  }
  const rows = M.length;
  const cols = M[0].length;
  const data = new Float64Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    const r = M[i];
    if (r.length !== cols) throw new Error(`${name} row ${i} has length ${r.length}, expected ${cols}`);
    for (let j = 0; j < cols; j++) data[i * cols + j] = r[j];
  }
  return { data, rows, cols };
}

function matMul(A, B, out = null) {
  if (A.cols !== B.rows) throw new Error(`matMul dim mismatch ${A.cols} !== ${B.rows}`);
  const rows = A.rows;
  const cols = B.cols;
  const inner = A.cols;
  const data = out && out.length === rows * cols ? out : new Float64Array(rows * cols);
  for (let i = 0; i < rows; i++) {
    const aOff = i * inner;
    const oOff = i * cols;
    for (let j = 0; j < cols; j++) {
      let acc = 0;
      for (let k = 0; k < inner; k++) acc += A.data[aOff + k] * B.data[k * cols + j];
      data[oOff + j] = acc;
    }
  }
  return { data, rows, cols };
}

function identityMatrix(d) {
  const data = new Float64Array(d * d);
  for (let i = 0; i < d; i++) data[i * d + i] = 1;
  return { data, rows: d, cols: d };
}

// Multi-Head Scaled Dot-Product Attention:
//   Q = X Wq, K = X Wk, V = X Wv   (all [T, d] with d = H * d_h)
//   Head h operates on columns [h*d_h, (h+1)*d_h) with scale 1/sqrt(d_h).
//   Concatenated [O_0 | ... | O_{H-1}] has shape [T, d], projected by Wo.
export function multiHeadAttention({
  X,
  Wq = null,
  Wk = null,
  Wv = null,
  Wo = null,
  heads = 4,
  causal = true,
  scale = true,
  out = null,
} = {}) {
  const xv = matrixView(X, 'X');
  const T = xv.rows;
  const d = xv.cols;
  if (!Number.isInteger(heads) || heads < 1 || d % heads !== 0) {
    throw new Error(`d=${d} must be divisible by heads=${heads}`);
  }
  const dHead = d / heads;

  const wq = Wq ? matrixView(Wq, 'Wq') : identityMatrix(d);
  const wk = Wk ? matrixView(Wk, 'Wk') : identityMatrix(d);
  const wv = Wv ? matrixView(Wv, 'Wv') : identityMatrix(d);
  const wo = Wo ? matrixView(Wo, 'Wo') : identityMatrix(d);
  if (wq.rows !== d || wk.rows !== d || wv.rows !== d || wo.rows !== d) {
    throw new Error(`projection rows must equal d=${d}`);
  }
  if (wq.cols !== d || wk.cols !== d || wv.cols !== d) {
    throw new Error(`Q/K/V projection cols must equal d=${d}`);
  }

  const buf = out && out.Q?.data?.length === T * d && out.headWeights?.length === heads
    ? out
    : {
        Q: { data: new Float64Array(T * d), rows: T, cols: d },
        K: { data: new Float64Array(T * d), rows: T, cols: d },
        V: { data: new Float64Array(T * d), rows: T, cols: d },
        concat: { data: new Float64Array(T * d), rows: T, cols: d },
        output: { data: new Float64Array(T * wo.cols), rows: T, cols: wo.cols },
        headScores: Array.from({ length: heads }, () => new Float64Array(T * T)),
        headWeights: Array.from({ length: heads }, () => new Float64Array(T * T)),
        headFutureMass: new Float64Array(heads),
      };

  matMul(xv, wq, buf.Q.data);
  matMul(xv, wk, buf.K.data);
  matMul(xv, wv, buf.V.data);

  const invScale = scale ? 1 / Math.sqrt(dHead) : 1;
  let totalFutureMass = 0;

  for (let h = 0; h < heads; h++) {
    const col0 = h * dHead;
    const S = buf.headScores[h];
    const A = buf.headWeights[h];
    let headLeak = 0;

    for (let i = 0; i < T; i++) {
      const qiOff = i * d + col0;
      const rowOff = i * T;
      let rowMax = -Infinity;

      for (let j = 0; j < T; j++) {
        const kjOff = j * d + col0;
        let dot = 0;
        for (let r = 0; r < dHead; r++) dot += buf.Q.data[qiOff + r] * buf.K.data[kjOff + r];
        const logit = dot * invScale;
        S[rowOff + j] = logit;
        if (!causal || j <= i) {
          if (logit > rowMax) rowMax = logit;
        }
      }

      let sumExp = 0;
      for (let j = 0; j < T; j++) {
        if (causal && j > i) {
          A[rowOff + j] = 0;
          continue;
        }
        const e = Math.exp(S[rowOff + j] - rowMax);
        A[rowOff + j] = e;
        sumExp += e;
      }

      const invZ = sumExp > 0 ? 1 / sumExp : 0;
      const oiOff = i * d + col0;
      for (let r = 0; r < dHead; r++) buf.concat.data[oiOff + r] = 0;

      for (let j = 0; j < T; j++) {
        if (causal && j > i) continue;
        const p = A[rowOff + j] * invZ;
        A[rowOff + j] = p;
        if (j > i) headLeak += p;
        const vjOff = j * d + col0;
        for (let r = 0; r < dHead; r++) {
          buf.concat.data[oiOff + r] += p * buf.V.data[vjOff + r];
        }
      }
    }

    // Average upper-triangle leakage over rows i = 0 .. T - 2 that actually
    // have future tokens available (or T when T = 1).
    const leakDenom = T > 1 ? T - 1 : 1;
    buf.headFutureMass[h] = headLeak / leakDenom;
    totalFutureMass += buf.headFutureMass[h];
  }

  matMul(buf.concat, wo, buf.output.data);

  return {
    T,
    dModel: d,
    heads,
    dHead,
    causal,
    scale,
    ...buf,
    futureMass: totalFutureMass / heads,
  };
}

// Compare full-sequence forward pass (causal vs unmasked) against true
// autoregressive prefix-by-prefix decoding (evaluating step i using only
// tokens 0..i). Causal masking guarantees exact prefix invariance (drift = 0);
// omitting the mask causes future-token leakage and test-time drift.
export function evaluateCausalLeak({ X, Wq = null, Wk = null, Wv = null, Wo = null, heads = 4 } = {}) {
  const xv = matrixView(X, 'X');
  const T = xv.rows;
  const d = xv.cols;

  const causalPass = multiHeadAttention({ X: xv, Wq, Wk, Wv, Wo, heads, causal: true });
  const unmaskedPass = multiHeadAttention({ X: xv, Wq, Wk, Wv, Wo, heads, causal: false });
  const outCols = causalPass.output.cols;
  const prefixOut = new Float64Array(T * outCols);

  for (let i = 0; i < T; i++) {
    const prefixView = { data: xv.data.subarray(0, (i + 1) * d), rows: i + 1, cols: d };
    const stepPass = multiHeadAttention({ X: prefixView, Wq, Wk, Wv, Wo, heads, causal: false });
    const srcOff = i * outCols;
    const dstOff = i * outCols;
    for (let c = 0; c < outCols; c++) prefixOut[dstOff + c] = stepPass.output.data[srcOff + c];
  }

  let causalDriftSq = 0;
  let unmaskedDriftSq = 0;
  for (let k = 0; k < prefixOut.length; k++) {
    const dc = causalPass.output.data[k] - prefixOut[k];
    const du = unmaskedPass.output.data[k] - prefixOut[k];
    causalDriftSq += dc * dc;
    unmaskedDriftSq += du * du;
  }

  return {
    T,
    heads,
    causalPass,
    unmaskedPass,
    prefixOutput: { data: prefixOut, rows: T, cols: outCols },
    causalPrefixDrift: Math.sqrt(causalDriftSq),
    unmaskedPrefixDrift: Math.sqrt(unmaskedDriftSq),
    headFutureMass: unmaskedPass.headFutureMass,
    meanFutureMass: unmaskedPass.futureMass,
  };
}

// Build a deterministic 8-token code snippet with 4 specialised attention heads
// (H=4, d_h=8, d=32):
//   H0: Previous-token (matches pos i-1; leaks i+1 when unmasked)
//   H1: Syntax-anchor  (links identifiers/args to def/(/:; leaks later )/:)
//   H2: Induction      (second "f" matches "(" after first "f"; leaks next "(")
//   H3: Delimiter      (tracks open/close brackets; leaks closing delimiters)
export const MHA_TOKENS = ['def', 'f', '(', 'x', ')', ':', 'f', '('];
export const MHA_HEAD_NAMES = ['Prev token', 'Syntax anchor', 'Induction', 'Delimiters'];

export function createMhaSnippet(seed = 2024) {
  const tokens = MHA_TOKENS;
  const T = tokens.length;
  const heads = 4;
  const dHead = 8;
  const d = heads * dHead;
  const rand = rng(seed);

  // Encode clean orthogonal role/position features in X (T x 32):
  //   slot 0..7   (H0): smooth shift basis for previous/adjacent token match
  //   slot 8..15  (H1): syntax role tags (kw="def", fn="f", open="(", arg="x", close=")")
  //   slot 16..23 (H2): induction cue (post-fn token & repeated "f" signature)
  //   slot 24..31 (H3): delimiter/punctuation tags
  const X = new Float64Array(T * d);
  const Wq = new Float64Array(d * d);
  const Wk = new Float64Array(d * d);
  const Wv = new Float64Array(d * d);
  const Wo = new Float64Array(d * d);

  for (let i = 0; i < T; i++) {
    for (let r = 0; r < d; r++) X[i * d + r] = 0.08 * gaussian(rand);
  }

  // Fill identity-aligned V and O with small mixing so head concat stays clean
  for (let i = 0; i < d; i++) {
    Wv[i * d + i] = 1;
    Wo[i * d + i] = 1;
  }

  // Head 0 (cols 0..7): Previous-token head on the 8-position subspace.
  //   With causal mask ON, row i (>0) attends sharply to j = i - 1 (subdiagonal).
  //   With causal mask OFF, unmasked forward affinity leaks onto j = i + 1 (next token).
  for (let i = 0; i < T; i++) {
    X[i * d + i] += 2.2;
  }
  for (let j = 0; j < T; j++) {
    Wk[j * d + j] = 2.0;
  }
  for (let i = 0; i < T; i++) {
    if (i > 0) Wq[i * d + (i - 1)] = 2.4;
    else Wq[i * d + 0] = 2.4;
    if (i + 1 < T) Wq[i * d + (i + 1)] = 2.15;
  }

  // Head 1 (cols 8..15): Syntax anchors:
  //   8: header ("def", ":"), 9: function name ("f"), 10: opener ("("), 11: closer (")")
  const tag1 = [8, 9, 10, 9, 11, 8, 9, 10];
  for (let i = 0; i < T; i++) {
    X[i * d + tag1[i]] += 2.2;
    X[i * d + 12] += i >= 5 ? 1.6 : 0; // later return/colon anchor
  }
  Wq[8 * d + 8] = 1.6;
  Wq[9 * d + 8] = 1.5;
  Wq[10 * d + 9] = 1.6;
  Wq[11 * d + 10] = 1.8;
  Wq[9 * d + 12] = 1.9;
  Wk[8 * d + 8] = 1.8;
  Wk[9 * d + 9] = 1.8;
  Wk[10 * d + 10] = 1.8;
  Wk[12 * d + 12] = 2.1;

  // Head 2 (cols 16..23): Induction head on ["def", "f", "(", "x", ")", ":", "f", "("]:
  //   At second "f" (i=6), query looks for what followed first "f" -> "(" at i=2!
  //   Without causal mask, first "f" (i=1) and "x" peek directly at later "f"/"(" (i=6,7).
  for (let i = 0; i < T; i++) {
    if (tokens[i] === 'f') X[i * d + 16] += 2.2;
    if (tokens[i] === '(') X[i * d + 17] += 2.3;
    if (i === 2) X[i * d + 18] += 2.4;
    if (i >= 6) X[i * d + 19] += 2.1;
  }
  Wq[16 * d + 17] = 1.8;
  Wq[16 * d + 18] = 2.0;
  Wq[16 * d + 19] = 2.1;
  Wq[17 * d + 16] = 1.6;
  Wq[18 * d + 17] = 1.6;
  Wk[17 * d + 17] = 1.8;
  Wk[18 * d + 18] = 2.1;
  Wk[19 * d + 19] = 2.2;
  Wk[16 * d + 16] = 1.5;

  // Head 3 (cols 24..31): Delimiters "(", ")", ":"
  for (let i = 0; i < T; i++) {
    if (tokens[i] === '(' || tokens[i] === ')' || tokens[i] === ':') X[i * d + 24] += 2.8;
    if (tokens[i] === ')' || tokens[i] === ':') X[i * d + 25] += 2.5;
  }
  Wq[24 * d + 24] = 2.2;
  Wq[24 * d + 25] = 2.2;
  Wk[24 * d + 24] = 2.3;
  Wk[25 * d + 25] = 2.3;
  for (let c = 0; c < 4; c++) Wq[c * d + 24] = 1.4;
  // Query dims 8..11 (any non-delimiter token role) also look for delimiter keys
  for (let c = 8; c < 12; c++) Wq[c * d + 24] = 1.5;

  return {
    tokens,
    headNames: MHA_HEAD_NAMES,
    T,
    heads,
    dHead,
    d,
    X: { data: X, rows: T, cols: d },
    Wq: { data: Wq, rows: d, cols: d },
    Wk: { data: Wk, rows: d, cols: d },
    Wv: { data: Wv, rows: d, cols: d },
    Wo: { data: Wo, rows: d, cols: d },
  };
}

// ---- Rotary Position Embedding (RoPE) ----------------------------------------
// Su et al. (2021): rotate each 2-D pair (x_{2i}, x_{2i+1}) by m * theta_i,
// where theta_i = base^(-2i / d_h). Orthogonal block-diagonal transform:
// preserves L2 norm identically and guarantees <R_m q, R_n k> = <R_{m-n} q, k>.
export function applyRope(vec, pos, base = 10000, out = null) {
  const d = vec.length;
  if (d === 0 || d % 2 !== 0) throw new Error(`RoPE requires even positive dimension, got ${d}`);
  const dst = out && out.length === d ? out : new Float64Array(d);
  const half = d >> 1;
  for (let i = 0; i < half; i++) {
    const theta = Math.pow(base, (-2 * i) / d);
    const phi = pos * theta;
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const x0 = vec[2 * i];
    const x1 = vec[2 * i + 1];
    dst[2 * i] = x0 * c - x1 * s;
    dst[2 * i + 1] = x0 * s + x1 * c;
  }
  return dst;
}

// Compute <R_m q, R_n k> by rotating q at position m and k at position n and
// taking their inner product (so tests verify trigonometric shift invariance).
export function ropeDotProduct(q, k, m, n, base = 10000) {
  const d = q.length;
  if (d === 0 || d % 2 !== 0) throw new Error(`RoPE requires even positive dimension, got ${d}`);
  if (k.length !== d) throw new Error(`q length ${d} !== k length ${k.length}`);
  const half = d >> 1;
  let sum = 0;
  for (let i = 0; i < half; i++) {
    const theta = Math.pow(base, (-2 * i) / d);
    const pm = m * theta;
    const pn = n * theta;
    const cm = Math.cos(pm);
    const sm = Math.sin(pm);
    const cn = Math.cos(pn);
    const sn = Math.sin(pn);
    const q0 = q[2 * i];
    const q1 = q[2 * i + 1];
    const k0 = k[2 * i];
    const k1 = k[2 * i + 1];
    const rq0 = q0 * cm - q1 * sm;
    const rq1 = q0 * sm + q1 * cm;
    const rk0 = k0 * cn - k1 * sn;
    const rk1 = k0 * sn + k1 * cn;
    sum += rq0 * rk0 + rq1 * rk1;
  }
  return sum;
}

export function ropeSpectrum(dHead = 64, base = 10000, maxPos = 4096) {
  if (dHead <= 0 || dHead % 2 !== 0) throw new Error(`dHead must be positive even integer, got ${dHead}`);
  const nPairs = dHead >> 1;
  const thetas = new Float64Array(nPairs);
  const wavelengths = new Float64Array(nPairs);
  const cyclesAtMaxPos = new Float64Array(nPairs);
  let undertrainedPairs = 0;
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < nPairs; i++) {
    const th = Math.pow(base, (-2 * i) / dHead);
    const lam = twoPi / th;
    thetas[i] = th;
    wavelengths[i] = lam;
    cyclesAtMaxPos[i] = maxPos / lam;
    if (lam > maxPos) undertrainedPairs++;
  }
  return {
    dHead,
    nPairs,
    base,
    maxPos,
    thetas,
    wavelengths,
    cyclesAtMaxPos,
    undertrainedPairs,
  };
}

// Compute normalised inner product <R_lag q, k> / (nPairs) for aligned
// probe vectors q = k = [1, 0, 1, 0, ...] / sqrt(nPairs) across lag values.
export function ropeLagCurve({ dHead = 64, base = 10000, maxLag = 256, nPoints = 201, out = null } = {}) {
  const nPairs = dHead >> 1;
  const thetas = new Float64Array(nPairs);
  for (let i = 0; i < nPairs; i++) thetas[i] = Math.pow(base, (-2 * i) / dHead);

  const lags = out?.lags?.length === nPoints ? out.lags : new Float64Array(nPoints);
  const dots = out?.dots?.length === nPoints ? out.dots : new Float64Array(nPoints);

  for (let p = 0; p < nPoints; p++) {
    const lag = nPoints === 1 ? 0 : (maxLag * p) / (nPoints - 1);
    lags[p] = lag;
    let acc = 0;
    for (let i = 0; i < nPairs; i++) acc += Math.cos(lag * thetas[i]);
    dots[p] = acc / nPairs;
  }
  return { lags, dots, thetas, dHead, base, maxLag };
}
