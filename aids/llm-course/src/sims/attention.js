// Numerical kernels for Chapter 3: From z^-1 recurrence to scaled dot-product
// attention. Pure DOM-free ES module; both figures and node --test run this
// exact arithmetic.
//
// References:
//   - Hochreiter (1991) & Hochreiter & Schmidhuber (1997), Neural Computation 9(8)
//   - Bahdanau, Cho & Bengio (2015), ICLR, arXiv:1409.0473
//   - Vaswani et al. (2017), NeurIPS, arXiv:1706.03762

import { rng, gaussian } from './util.js';

// Discrete z^-1 IIR / RNN cell:
//   u_t = a * h_{t-1} + x_t,   h_t = f(u_t)   for t = 0 .. steps
// where f(u) = u (linear) or tanh(u) (nonlinear), with h_{-1} = 0 and unit
// impulse x_t = impulse * delta_{t, injectStep}.
// Backward pass evaluates exact reverse-mode adjoint d(h_T) / d(h_t) and
// d(h_T) / d(x_t) back through all T = steps delay edges, alongside the O(1)
// content-addressed attention skip sensitivity of path length 1.
export function simulateIirRecurrence({
  a = 0.9,
  steps = 32,
  nonlinear = false,
  injectStep = 0,
  impulse = 1,
  attnWeight = 1,
  out = null,
} = {}) {
  const T = Math.max(1, Math.round(steps));
  const N = T + 1;
  const buf = out && out.t?.length === N
    ? out
    : {
        t: new Float64Array(N),
        lag: new Float64Array(N),
        x: new Float64Array(N),
        u: new Float64Array(N),
        h: new Float64Array(N),
        gradH: new Float64Array(N),
        gradX: new Float64Array(N),
        stepJac: new Float64Array(N),
        attnSkip: new Float64Array(N),
      };

  const { t, lag, x, u, h, gradH, gradX, stepJac, attnSkip } = buf;

  for (let k = 0; k < N; k++) {
    t[k] = k;
    lag[k] = T - k;
    const xk = k === injectStep ? impulse : 0;
    x[k] = xk;
    const prev = k > 0 ? h[k - 1] : 0;
    const pre = a * prev + xk;
    u[k] = pre;
    if (nonlinear) {
      const hk = Math.tanh(pre);
      h[k] = hk;
      stepJac[k] = k > 0 ? a * (1 - hk * hk) : 0;
    } else {
      h[k] = pre;
      stepJac[k] = k > 0 ? a : 0;
    }
    attnSkip[k] = attnWeight;
  }

  gradH[T] = 1;
  gradX[T] = nonlinear ? 1 - h[T] * h[T] : 1;
  for (let k = T - 1; k >= 0; k--) {
    const g = gradH[k + 1] * stepJac[k + 1];
    gradH[k] = g;
    gradX[k] = nonlinear ? g * (1 - h[k] * h[k]) : g;
  }

  let maxAbsH = 0;
  let maxAbsGrad = 0;
  for (let k = 0; k < N; k++) {
    const ah = Math.abs(h[k]);
    const ag = Math.abs(gradH[k]);
    if (ah > maxAbsH) maxAbsH = ah;
    if (ag > maxAbsGrad) maxAbsGrad = ag;
  }

  const inj = Math.min(Math.max(0, injectStep), T);
  const absA = Math.abs(a);
  let regime = 'marginal';
  if (nonlinear && absA > 1.001) regime = 'saturated';
  else if (absA < 0.999) regime = 'vanishing';
  else if (absA > 1.001) regime = 'exploding';

  return {
    steps: T,
    a,
    nonlinear,
    injectStep: inj,
    ...buf,
    finalState: h[T],
    finalGrad: gradH[inj],
    finalInputGrad: gradX[inj],
    maxAbsH,
    maxAbsGrad,
    regime,
  };
}

// Empirical variance of inner products q . k for independent unit-Gaussian
// vectors q, k in R^{d_k}, demonstrating Var(q . k) = d_k and restoration of
// unit variance by 1 / sqrt(d_k).
export function sampleDotProductStats({ dk = 64, trials = 400, scale = true, seed = 42 } = {}) {
  const rand = rng(seed);
  const invSqrt = 1 / Math.sqrt(dk);
  let sumU = 0;
  let sumSqU = 0;
  for (let n = 0; n < trials; n++) {
    let dot = 0;
    for (let r = 0; r < dk; r++) dot += gaussian(rand) * gaussian(rand);
    sumU += dot;
    sumSqU += dot * dot;
  }
  const unscaledMean = sumU / trials;
  const unscaledVariance = sumSqU / trials - unscaledMean * unscaledMean;
  const scaledMean = unscaledMean * invSqrt;
  const scaledVariance = unscaledVariance / dk;
  return {
    dk,
    trials,
    scale,
    mean: scale ? scaledMean : unscaledMean,
    variance: scale ? scaledVariance : unscaledVariance,
    std: Math.sqrt(Math.max(0, scale ? scaledVariance : unscaledVariance)),
    unscaledMean,
    unscaledVariance,
    scaledMean,
    scaledVariance,
  };
}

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

// Exact Scaled Dot-Product Attention:
//   S = (Q K^T) / (scale ? sqrt(d_k) : 1)
//   A = softmax(S + M)     (M_{ij} = -Inf for j > i when causal)
//   O = A V
// Also computes row-wise Shannon entropy H_i = -sum_j A_{ij} ln A_{ij} (nats)
// and the exact Frobenius norm of the output-to-score Jacobian:
//   dO_{i,:} / dS_{ij} = A_{ij} (V_j - O_i)   (for unmasked j)
//   ||dO / dS||_F = sqrt(sum_{i, j unmasked} A_{ij}^2 ||V_j - O_i||_2^2).
export function scaledAttention({ Q, K, V = null, scale = true, causal = true, out = null } = {}) {
  const qv = matrixView(Q, 'Q');
  const kv = matrixView(K, 'K');
  const vv = V ? matrixView(V, 'V') : kv;
  const Tq = qv.rows;
  const Tk = kv.rows;
  const dk = qv.cols;
  if (kv.cols !== dk) throw new Error(`K col dim ${kv.cols} !== Q col dim ${dk}`);
  if (vv.rows !== Tk) throw new Error(`V row count ${vv.rows} !== K row count ${Tk}`);
  const dv = vv.cols;

  const buf = out && out.S?.length === Tq * Tk && out.O?.length === Tq * dv
    ? out
    : {
        S: new Float64Array(Tq * Tk),
        maskedS: new Float64Array(Tq * Tk),
        A: new Float64Array(Tq * Tk),
        O: new Float64Array(Tq * dv),
        entropy: new Float64Array(Tq),
        rowGradNorm: new Float64Array(Tq),
        rowSoftmaxJacNorm: new Float64Array(Tq),
      };

  const { S, maskedS, A, O, entropy, rowGradNorm, rowSoftmaxJacNorm } = buf;
  const qd = qv.data;
  const kd = kv.data;
  const vd = vv.data;
  const invScale = scale ? 1 / Math.sqrt(dk) : 1;

  let maxAbsLogit = 0;
  let totalGradSq = 0;
  let totalSoftmaxJacSq = 0;
  let entropySum = 0;
  let nonTrivialEntropySum = 0;
  let nonTrivialGradSum = 0;
  let nonTrivialCount = 0;

  for (let i = 0; i < Tq; i++) {
    const qBase = i * dk;
    const rowBase = i * Tk;
    const oBase = i * dv;
    let rowMax = -Infinity;
    let activeCount = 0;

    for (let j = 0; j < Tk; j++) {
      const kBase = j * dk;
      let dot = 0;
      for (let r = 0; r < dk; r++) dot += qd[qBase + r] * kd[kBase + r];
      const logit = dot * invScale;
      S[rowBase + j] = logit;
      const active = !causal || j <= i;
      if (active) {
        maskedS[rowBase + j] = logit;
        if (logit > rowMax) rowMax = logit;
        const absL = Math.abs(logit);
        if (absL > maxAbsLogit) maxAbsLogit = absL;
        activeCount++;
      } else {
        maskedS[rowBase + j] = -Infinity;
      }
    }

    let sumExp = 0;
    for (let j = 0; j < Tk; j++) {
      if (causal && j > i) {
        A[rowBase + j] = 0;
        continue;
      }
      const w = Math.exp(S[rowBase + j] - rowMax);
      A[rowBase + j] = w;
      sumExp += w;
    }

    const invZ = sumExp > 0 ? 1 / sumExp : 0;
    let hi = 0;
    let sumA2 = 0;
    let sumA3 = 0;
    for (let c = 0; c < dv; c++) O[oBase + c] = 0;

    for (let j = 0; j < Tk; j++) {
      if (causal && j > i) continue;
      const p = A[rowBase + j] * invZ;
      A[rowBase + j] = p;
      if (p > 0) hi -= p * Math.log(p);
      const p2 = p * p;
      sumA2 += p2;
      sumA3 += p2 * p;
      const vBase = j * dv;
      for (let c = 0; c < dv; c++) O[oBase + c] += p * vd[vBase + c];
    }

    let rowJacSq = 0;
    for (let j = 0; j < Tk; j++) {
      if (causal && j > i) continue;
      const p = A[rowBase + j];
      const vBase = j * dv;
      let diffSq = 0;
      for (let c = 0; c < dv; c++) {
        const d = vd[vBase + c] - O[oBase + c];
        diffSq += d * d;
      }
      rowJacSq += p * p * diffSq;
    }

    const smJacSq = Math.max(0, sumA2 - 2 * sumA3 + sumA2 * sumA2);
    entropy[i] = hi;
    rowGradNorm[i] = Math.sqrt(rowJacSq);
    rowSoftmaxJacNorm[i] = Math.sqrt(smJacSq);

    totalGradSq += rowJacSq;
    totalSoftmaxJacSq += smJacSq;
    entropySum += hi;
    if (activeCount > 1) {
      nonTrivialEntropySum += hi;
      nonTrivialGradSum += rowGradNorm[i];
      nonTrivialCount++;
    }
  }

  const gradNormF = Math.sqrt(totalGradSq);
  const softmaxJacNormF = Math.sqrt(totalSoftmaxJacSq);
  return {
    Tq,
    Tk,
    dk,
    dv,
    scale,
    causal,
    ...buf,
    meanEntropy: entropySum / Tq,
    meanNonTrivialEntropy: nonTrivialCount > 0 ? nonTrivialEntropySum / nonTrivialCount : 0,
    meanRowGradNorm: nonTrivialCount > 0 ? nonTrivialGradSum / nonTrivialCount : gradNormF / Tq,
    gradNormF,
    softmaxJacNormF,
    maxAbsLogit,
  };
}

// Sample sentence and deterministic Q, K, V generator for the attention-heatmap
// figure: unit-variance Gaussian background across all d_k dimensions plus
// semantic pronoun/adjective couplings ("it" -> "trophy", "big" -> "trophy")
// whose signal scales as sqrt(d_k) so 1/sqrt(d_k) keeps weights calibrated.
export const SNIPPET_TOKENS = ['The', 'trophy', "didn't", 'fit', 'because', 'it', 'was', 'big'];
const SNIPPET_PAIRS = [
  [5, 1, 2.7], // it -> trophy
  [7, 1, 2.5], // big -> trophy
  [7, 5, 1.9], // big -> it
  [3, 1, 2.0], // fit -> trophy
  [6, 5, 2.1], // was -> it
  [4, 2, 1.8], // because -> didn't
  [1, 0, 1.6], // trophy -> The
  [2, 1, 1.4], // didn't -> trophy
];

export function createSnippetArena(maxDk = 256, dv = 16, seed = 29) {
  const T = SNIPPET_TOKENS.length;
  const rand = rng(seed);
  const baseQ = new Float64Array(T * maxDk);
  const baseK = new Float64Array(T * maxDk);
  const baseV = new Float64Array(T * dv);

  for (let i = 0; i < baseQ.length; i++) baseQ[i] = gaussian(rand);
  for (let i = 0; i < baseK.length; i++) baseK[i] = gaussian(rand);
  for (let i = 0; i < baseV.length; i++) baseV[i] = gaussian(rand) / Math.sqrt(dv);

  // Pair-wise boost matrix to overlay on the semantic subspace without
  // distorting the unit-variance Gaussian background.
  const boost = new Float64Array(T * T);
  for (const [qi, kj, w] of SNIPPET_PAIRS) boost[qi * T + kj] = w;

  const qWork = new Float64Array(T * maxDk);
  const kWork = new Float64Array(T * maxDk);
  const attnOut = {
    S: new Float64Array(T * T),
    maskedS: new Float64Array(T * T),
    A: new Float64Array(T * T),
    O: new Float64Array(T * dv),
    entropy: new Float64Array(T),
    rowGradNorm: new Float64Array(T),
    rowSoftmaxJacNorm: new Float64Array(T),
  };

  return { T, maxDk, dv, baseQ, baseK, baseV, boost, qWork, kWork, attnOut };
}

export function runSnippetAttention(arena, { dk = 64, scale = true, causal = true } = {}) {
  const { T, maxDk, dv, baseQ, baseK, baseV, boost, qWork, kWork, attnOut } = arena;
  const d = Number.isFinite(dk) ? Math.max(2, Math.min(maxDk, Math.round(dk))) : 64;
  const qView = { data: qWork.subarray(0, T * d), rows: T, cols: d };
  const kView = { data: kWork.subarray(0, T * d), rows: T, cols: d };
  const vView = { data: baseV, rows: T, cols: dv };

  const sqrtD = Math.sqrt(d);
  for (let i = 0; i < T; i++) {
    for (let r = 0; r < d; r++) {
      qView.data[i * d + r] = baseQ[i * maxDk + r];
      kView.data[i * d + r] = baseK[i * maxDk + r];
    }
  }

  // Run raw dot products and add the d_k-scaled semantic alignment term so
  // semantic preference remains O(1) after 1/sqrt(d_k) while growing with d_k
  // when scaling is disabled.
  const res = scaledAttention({ Q: qView, K: kView, V: vView, scale, causal, out: attnOut });
  // Re-evaluate with semantic bias added cleanly in pre-scale score space
  // when boost > 0, using the same exact softmax + Jacobian equations.
  const invScale = scale ? 1 / sqrtD : 1;
  let maxAbsLogit = 0;
  let totalGradSq = 0;
  let totalSoftmaxJacSq = 0;
  let entropySum = 0;
  let nonTrivialEntropySum = 0;
  let nonTrivialGradSum = 0;
  let nonTrivialCount = 0;

  for (let i = 0; i < T; i++) {
    const rowBase = i * T;
    const oBase = i * dv;
    let rowMax = -Infinity;
    let activeCount = 0;
    for (let j = 0; j < T; j++) {
      const b = boost[rowBase + j] * sqrtD;
      const logit = res.S[rowBase + j] + b * invScale;
      res.S[rowBase + j] = logit;
      if (!causal || j <= i) {
        res.maskedS[rowBase + j] = logit;
        if (logit > rowMax) rowMax = logit;
        const absL = Math.abs(logit);
        if (absL > maxAbsLogit) maxAbsLogit = absL;
        activeCount++;
      } else {
        res.maskedS[rowBase + j] = -Infinity;
      }
    }

    let sumExp = 0;
    for (let j = 0; j < T; j++) {
      if (causal && j > i) {
        res.A[rowBase + j] = 0;
        continue;
      }
      const w = Math.exp(res.S[rowBase + j] - rowMax);
      res.A[rowBase + j] = w;
      sumExp += w;
    }

    const invZ = sumExp > 0 ? 1 / sumExp : 0;
    let hi = 0;
    let sumA2 = 0;
    let sumA3 = 0;
    for (let c = 0; c < dv; c++) res.O[oBase + c] = 0;

    for (let j = 0; j < T; j++) {
      if (causal && j > i) continue;
      const p = res.A[rowBase + j] * invZ;
      res.A[rowBase + j] = p;
      if (p > 0) hi -= p * Math.log(p);
      const p2 = p * p;
      sumA2 += p2;
      sumA3 += p2 * p;
      const vBase = j * dv;
      for (let c = 0; c < dv; c++) res.O[oBase + c] += p * baseV[vBase + c];
    }

    let rowJacSq = 0;
    for (let j = 0; j < T; j++) {
      if (causal && j > i) continue;
      const p = res.A[rowBase + j];
      const vBase = j * dv;
      let diffSq = 0;
      for (let c = 0; c < dv; c++) {
        const dVal = baseV[vBase + c] - res.O[oBase + c];
        diffSq += dVal * dVal;
      }
      rowJacSq += p * p * diffSq;
    }

    const smJacSq = Math.max(0, sumA2 - 2 * sumA3 + sumA2 * sumA2);
    res.entropy[i] = hi;
    res.rowGradNorm[i] = Math.sqrt(rowJacSq);
    res.rowSoftmaxJacNorm[i] = Math.sqrt(smJacSq);

    totalGradSq += rowJacSq;
    totalSoftmaxJacSq += smJacSq;
    entropySum += hi;
    if (activeCount > 1) {
      nonTrivialEntropySum += hi;
      nonTrivialGradSum += res.rowGradNorm[i];
      nonTrivialCount++;
    }
  }

  return {
    ...res,
    tokens: SNIPPET_TOKENS,
    meanEntropy: entropySum / T,
    meanNonTrivialEntropy: nonTrivialCount > 0 ? nonTrivialEntropySum / nonTrivialCount : 0,
    meanRowGradNorm: nonTrivialCount > 0 ? nonTrivialGradSum / nonTrivialCount : Math.sqrt(totalGradSq) / T,
    gradNormF: Math.sqrt(totalGradSq),
    softmaxJacNormF: Math.sqrt(totalSoftmaxJacSq),
    maxAbsLogit,
  };
}
