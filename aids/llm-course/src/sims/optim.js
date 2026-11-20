// Optimization, normalization, SwiGLU, and parameter/FLOP accounting kernels
// for Chapter 5 ("Inside the block: norms, SwiGLU, and AdamW").
//
// Pure DOM-free ES module importing only from ./util.js so every claim in the
// chapter runs identically in the browser widgets and under `node --test`.
//
// References:
//   - Zhang & Sennrich (2019), "Root Mean Square Layer Normalization" (RMSNorm)
//   - Xiong et al. (2020), "On Layer Normalization in the Transformer Architecture"
//   - Shazeer (2020), "GLU Variants Improve Transformer" (SwiGLU)
//   - Kingma & Ba (2015), "Adam: A Method for Stochastic Optimization"
//   - Loshchilov & Hutter (2019), "Decoupled Weight Decay Regularization" (AdamW)
//   - Hoffmann et al. (2022), "Training Compute-Optimal Large Language Models" (6N FLOPs)

import { rng, gaussian, clamp } from './util.js';

// ---- Normalization primitives -----------------------------------------------

// Root-mean-square magnitude of a vector: sqrt((1/d) * sum_i x_i^2).
export function rms(x) {
  const n = x.length;
  if (n === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += x[i] * x[i];
  return Math.sqrt(sumSq / n);
}

// Arithmetic mean and population standard deviation of a vector.
export function meanStd(x, eps = 0) {
  const n = x.length;
  if (n === 0) return { mean: 0, variance: 0, std: 0 };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += x[i];
  const mean = sum / n;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = x[i] - mean;
    sumSq += d * d;
  }
  const variance = sumSq / n;
  return { mean, variance, std: Math.sqrt(variance + eps) };
}

// Exact RMSNorm: y_i = gamma_i * x_i / sqrt((1/d) * sum_j x_j^2 + eps).
export function rmsNorm(x, gamma = null, eps = 1e-6, out = null) {
  const n = x.length;
  const y = out || new Float64Array(n);
  if (n === 0) return y;
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += x[i] * x[i];
  const inv = 1 / Math.sqrt(sumSq / n + eps);
  if (gamma == null) {
    for (let i = 0; i < n; i++) y[i] = x[i] * inv;
  } else if (typeof gamma === 'number') {
    const scale = gamma * inv;
    for (let i = 0; i < n; i++) y[i] = x[i] * scale;
  } else {
    for (let i = 0; i < n; i++) y[i] = x[i] * inv * gamma[i];
  }
  return y;
}

// Exact LayerNorm: y_i = gamma_i * (x_i - mu) / sqrt(sigma^2 + eps) + beta_i.
export function layerNorm(x, gamma = null, beta = null, eps = 1e-5, out = null) {
  const n = x.length;
  const y = out || new Float64Array(n);
  if (n === 0) return y;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += x[i];
  const mu = sum / n;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = x[i] - mu;
    sumSq += d * d;
  }
  const inv = 1 / Math.sqrt(sumSq / n + eps);
  for (let i = 0; i < n; i++) {
    const g = gamma == null ? 1 : typeof gamma === 'number' ? gamma : gamma[i];
    const b = beta == null ? 0 : typeof beta === 'number' ? beta : beta[i];
    y[i] = g * (x[i] - mu) * inv + b;
  }
  return y;
}

// ---- SwiGLU activation & FFN evaluation -------------------------------------

// Numerically safe SiLU (Swish-1): z * sigmoid(z).
export function silu(z) {
  if (z >= 0) return z / (1 + Math.exp(-z));
  const ez = Math.exp(z);
  return (z * ez) / (1 + ez);
}

// Exact derivative d/dz [z * sigmoid(z)] = sigmoid(z) * (1 + z * (1 - sigmoid(z))).
export function dSilu(z) {
  let s;
  if (z >= 0) s = 1 / (1 + Math.exp(-z));
  else {
    const ez = Math.exp(z);
    s = ez / (1 + ez);
  }
  return s * (1 + z * (1 - s));
}

// Exact SwiGLU FFN: (SiLU(x W1^T) * (x W3^T)) W2^T.
// W1, W3 have row-major shape [dFfn, dModel]; W2 has shape [dModel, dFfn].
// Accepts either (x, { W1, W3, W2, dModel, dFfn, scratch }, out) or (x, W1, W3, W2, out).
export function swiglu(x, w1OrSpec, w3OrOut = null, w2Arg = null, outArg = null) {
  let W1, W3, W2, dModel, dFfn, scratch, out;
  if (w1OrSpec && typeof w1OrSpec === 'object' && 'W1' in w1OrSpec) {
    W1 = w1OrSpec.W1;
    W3 = w1OrSpec.W3;
    W2 = w1OrSpec.W2;
    dModel = w1OrSpec.dModel ?? x.length;
    dFfn = w1OrSpec.dFfn ?? Math.floor(W1.length / dModel);
    scratch = w1OrSpec.scratch || new Float64Array(dFfn);
    out = w3OrOut || new Float64Array(dModel);
  } else {
    W1 = w1OrSpec;
    W3 = w3OrOut;
    W2 = w2Arg;
    dModel = x.length;
    dFfn = Math.floor(W1.length / dModel);
    scratch = new Float64Array(dFfn);
    out = outArg || new Float64Array(dModel);
  }
  for (let i = 0; i < dFfn; i++) {
    const off = i * dModel;
    let s1 = 0;
    let s3 = 0;
    for (let j = 0; j < dModel; j++) {
      const xj = x[j];
      s1 += W1[off + j] * xj;
      s3 += W3[off + j] * xj;
    }
    scratch[i] = silu(s1) * s3;
  }
  for (let i = 0; i < dModel; i++) {
    const off = i * dFfn;
    let s = 0;
    for (let j = 0; j < dFfn; j++) s += W2[off + j] * scratch[j];
    out[i] = s;
  }
  return out;
}

// ---- Parameter & FLOP accounting --------------------------------------------

export const LLAMA3_8B_CONFIG = {
  L: 32,
  dModel: 4096,
  dFfn: 14336,
  H: 32,
  nKv: 8,
  vocab: 128256,
  tieEmbeddings: false,
  swiglu: true,
};

// Compute exact Transformer parameter counts and 2N / 6N FLOPs per token.
export function modelAccounting({
  L = 32,
  dModel = 4096,
  dFfn = 14336,
  H = 32,
  nKv = H,
  vocab = 128256,
  tieEmbeddings = false,
  swiglu: useSwiglu = true,
} = {}) {
  const dHead = dModel / H;
  const qParamsPerLayer = dModel * dModel;
  const kvParamsPerLayer = 2 * dModel * (nKv * dHead);
  const oParamsPerLayer = dModel * dModel;
  const attnParamsPerLayer = qParamsPerLayer + kvParamsPerLayer + oParamsPerLayer;
  const ffnMatrices = useSwiglu ? 3 : 2;
  const ffnParamsPerLayer = ffnMatrices * dModel * dFfn;
  const normParamsPerLayer = 2 * dModel;

  const embeddingTableParams = vocab * dModel;
  const lmHeadParams = tieEmbeddings ? 0 : vocab * dModel;
  const embeddingParams = embeddingTableParams + lmHeadParams;

  const attentionParams = L * attnParamsPerLayer;
  const ffnParams = L * ffnParamsPerLayer;
  const normParams = L * normParamsPerLayer + dModel;
  const nonEmbeddingParams = attentionParams + ffnParams + normParams;
  const totalParams = embeddingParams + nonEmbeddingParams;

  // Forward linear matmul FLOPs: 2 FLOPs per MAC (multiply + add), including lm_head projection.
  const linearParamsWithHead = attentionParams + ffnParams + vocab * dModel;
  const forwardLinearFlopsPerToken = 2 * linearParamsWithHead;
  const forwardFlops2N = 2 * nonEmbeddingParams;
  const trainFlops6N = 6 * nonEmbeddingParams;

  return {
    L,
    dModel,
    dFfn,
    H,
    nKv,
    dHead,
    vocab,
    tieEmbeddings,
    swiglu: useSwiglu,
    attnParamsPerLayer,
    ffnParamsPerLayer,
    normParamsPerLayer,
    embeddingTableParams,
    lmHeadParams,
    embeddingParams,
    attentionParams,
    ffnParams,
    normParams,
    nonEmbeddingParams,
    totalParams,
    forwardLinearFlopsPerToken,
    forwardFlops2N,
    trainFlops6N,
    // Causal self-attention QK^T + AV dot-product FLOPs per token at context length T.
    attnSeqFlopsPerToken(T) {
      return 2 * L * H * dHead * T;
    },
    forwardFlopsAtSeqLen(T) {
      return forwardLinearFlopsPerToken + 2 * L * H * dHead * T;
    },
  };
}

// ---- Pre-Norm vs Post-Norm deep residual stack simulator --------------------

function lnFwdAlloc(x, y, eps = 1e-5) {
  const d = x.length;
  let m = 0;
  for (let i = 0; i < d; i++) m += x[i];
  m /= d;
  let v = 0;
  for (let i = 0; i < d; i++) {
    const z = x[i] - m;
    v += z * z;
  }
  const inv = 1 / Math.sqrt(v / d + eps);
  for (let i = 0; i < d; i++) y[i] = (x[i] - m) * inv;
  return inv;
}

function lnBwdInto(dy, y, inv, dx) {
  const d = dy.length;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < d; i++) {
    s1 += dy[i];
    s2 += dy[i] * y[i];
  }
  const m1 = s1 / d;
  const m2 = s2 / d;
  for (let i = 0; i < d; i++) dx[i] = inv * (dy[i] - m1 - y[i] * m2);
}

function rnFwdInto(x, y, eps = 1e-6) {
  const d = x.length;
  let v = 0;
  for (let i = 0; i < d; i++) v += x[i] * x[i];
  const inv = 1 / Math.sqrt(v / d + eps);
  for (let i = 0; i < d; i++) y[i] = x[i] * inv;
  return inv;
}

function rnBwdInto(dy, y, inv, dx) {
  const d = dy.length;
  let s2 = 0;
  for (let i = 0; i < d; i++) s2 += dy[i] * y[i];
  const m2 = s2 / d;
  for (let i = 0; i < d; i++) dx[i] = inv * (dy[i] - y[i] * m2);
}

function matvecScaled(M, v, rows, cols, scale, out) {
  for (let i = 0; i < rows; i++) {
    let q = 0;
    const off = i * cols;
    for (let j = 0; j < cols; j++) q += M[off + j] * v[j];
    out[i] = q * scale;
  }
}

function matTvecScaled(M, v, rows, cols, scale, out) {
  out.fill(0);
  for (let i = 0; i < rows; i++) {
    const vi = v[i] * scale;
    const off = i * cols;
    for (let j = 0; j < cols; j++) out[j] += M[off + j] * vi;
  }
}

function vecNorm(v) {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  return Math.sqrt(s);
}

const STACK_WORKSPACES = new Map();

// Create a pre-allocated deterministic workspace for an L-block Transformer stack.
// Unit-scale weight matrices are sampled once so initScale and normMode sweeps run
// with zero heap allocations.
export function createBlockStackWorkspace({ layers = 48, dModel = 24, dFfn = 48, seed = 7 } = {}) {
  const rand = rng(seed);
  const invSqrtD = 1 / Math.sqrt(dModel);
  const invSqrtDf = 1 / Math.sqrt(dFfn);
  const weights = new Array(layers);
  const cache = new Array(layers);
  const states = new Array(layers + 1);

  for (let l = 0; l < layers; l++) {
    const Wo = new Float64Array(dModel * dModel);
    const W1 = new Float64Array(dFfn * dModel);
    const W3 = new Float64Array(dFfn * dModel);
    const W2 = new Float64Array(dModel * dFfn);
    for (let i = 0; i < Wo.length; i++) Wo[i] = gaussian(rand) * invSqrtD;
    for (let i = 0; i < W1.length; i++) {
      W1[i] = gaussian(rand) * invSqrtD;
      W3[i] = gaussian(rand) * invSqrtD;
    }
    for (let i = 0; i < W2.length; i++) W2[i] = gaussian(rand) * invSqrtDf;
    weights[l] = { Wo, W1, W3, W2 };
    cache[l] = {
      h1: new Float64Array(dModel),
      inv1: 1,
      invp1: 1,
      xa: new Float64Array(dModel),
      h2: new Float64Array(dModel),
      inv2: 1,
      a1: new Float64Array(dFfn),
      a3: new Float64Array(dFfn),
      z1: new Float64Array(dFfn),
      sg: new Float64Array(dFfn),
      invp2: 1,
    };
    states[l] = new Float64Array(dModel);
  }
  states[layers] = new Float64Array(dModel);

  const x0 = new Float64Array(dModel);
  for (let i = 0; i < dModel; i++) x0[i] = gaussian(rand);
  const r0 = rms(x0) || 1;
  for (let i = 0; i < dModel; i++) x0[i] /= r0;

  const dy0 = new Float64Array(dModel);
  for (let i = 0; i < dModel; i++) dy0[i] = gaussian(rand);
  const g0 = vecNorm(dy0) || 1;
  for (let i = 0; i < dModel; i++) dy0[i] /= g0;

  const layerIndices = new Float64Array(layers + 1);
  for (let l = 0; l <= layers; l++) layerIndices[l] = l;

  return {
    layers,
    dModel,
    dFfn,
    seed,
    weights,
    cache,
    states,
    x0,
    dy0,
    layerIndices,
    actRms: new Float64Array(layers + 1),
    actVar: new Float64Array(layers + 1),
    gradNorm: new Float64Array(layers + 1),
    paramGradNorm: new Float64Array(layers),
    scratch: {
      f1: new Float64Array(dModel),
      u1: new Float64Array(dModel),
      f2: new Float64Array(dModel),
      u2: new Float64Array(dModel),
      dy: new Float64Array(dModel),
      du2: new Float64Array(dModel),
      dsg: new Float64Array(dFfn),
      da1: new Float64Array(dFfn),
      da3: new Float64Array(dFfn),
      dh2a: new Float64Array(dModel),
      dh2b: new Float64Array(dModel),
      dh2: new Float64Array(dModel),
      dxaSub: new Float64Array(dModel),
      dxa: new Float64Array(dModel),
      du1: new Float64Array(dModel),
      dh1: new Float64Array(dModel),
      dxSub: new Float64Array(dModel),
      dx: new Float64Array(dModel),
    },
  };
}

function getStackWorkspace(layers, dModel, dFfn, seed) {
  const key = `${layers}:${dModel}:${dFfn}:${seed}`;
  let ws = STACK_WORKSPACES.get(key);
  if (!ws) {
    if (STACK_WORKSPACES.size > 12) STACK_WORKSPACES.clear();
    ws = createBlockStackWorkspace({ layers, dModel, dFfn, seed });
    STACK_WORKSPACES.set(key, ws);
  }
  return ws;
}

// Simulate forward activation RMS/variance and exact reverse-mode gradient norms
// across L Transformer blocks (linear attention mixing + SwiGLU FFN) comparing:
//   - 'pre-rmsnorm': x + F(RMSNorm(x))
//   - 'post-ln':     LayerNorm(x + F(x))
//   - 'no-norm':     x + F(x)
export function simulateBlockStack({
  layers = 48,
  normMode = 'pre-rmsnorm',
  initScale = 1.0,
  dModel = 24,
  dFfn = 48,
  seed = 7,
  residualScale = false,
  workspace = null,
} = {}) {
  const mode = normMode === 'post' ? 'post-ln' : normMode === 'pre' ? 'pre-rmsnorm' : normMode;
  const ws = workspace || getStackWorkspace(layers, dModel, dFfn, seed);
  const { weights, cache, states, x0, dy0, layerIndices, actRms, actVar, gradNorm, paramGradNorm, scratch } = ws;
  const branchScale = residualScale ? initScale / Math.sqrt(2 * layers) : initScale;

  states[0].set(x0);
  const rInit = rms(x0);
  actRms[0] = rInit;
  actVar[0] = rInit * rInit;

  let overflowed = false;
  let overflowLayer = -1;

  for (let l = 0; l < layers; l++) {
    if (overflowed) {
      actRms[l + 1] = Infinity;
      actVar[l + 1] = Infinity;
      continue;
    }
    const x = states[l];
    const xb = states[l + 1];
    const w = weights[l];
    const c = cache[l];

    if (mode === 'pre-rmsnorm') c.inv1 = rnFwdInto(x, c.h1);
    else c.h1.set(x);

    matvecScaled(w.Wo, c.h1, dModel, dModel, branchScale, scratch.f1);
    for (let i = 0; i < dModel; i++) scratch.u1[i] = x[i] + scratch.f1[i];

    if (mode === 'post-ln') c.invp1 = lnFwdAlloc(scratch.u1, c.xa);
    else c.xa.set(scratch.u1);

    if (mode === 'pre-rmsnorm') c.inv2 = rnFwdInto(c.xa, c.h2);
    else c.h2.set(c.xa);

    matvecScaled(w.W1, c.h2, dFfn, dModel, 1, c.a1);
    matvecScaled(w.W3, c.h2, dFfn, dModel, 1, c.a3);
    for (let i = 0; i < dFfn; i++) {
      const z = silu(c.a1[i]);
      c.z1[i] = z;
      c.sg[i] = z * c.a3[i];
    }
    matvecScaled(w.W2, c.sg, dModel, dFfn, branchScale, scratch.f2);
    for (let i = 0; i < dModel; i++) scratch.u2[i] = c.xa[i] + scratch.f2[i];

    if (mode === 'post-ln') c.invp2 = lnFwdAlloc(scratch.u2, xb);
    else xb.set(scratch.u2);

    const r = rms(xb);
    if (!Number.isFinite(r) || r > 1e120) {
      overflowed = true;
      overflowLayer = l + 1;
      actRms[l + 1] = Infinity;
      actVar[l + 1] = Infinity;
    } else {
      actRms[l + 1] = r;
      actVar[l + 1] = r * r;
    }
  }

  // Exact reverse-mode backpropagation from unit gradient at output layer L.
  scratch.dy.set(dy0);
  gradNorm[layers] = overflowed ? Infinity : vecNorm(scratch.dy);
  let bwdOverflow = overflowed;

  for (let l = layers - 1; l >= 0; l--) {
    if (bwdOverflow) {
      gradNorm[l] = Infinity;
      paramGradNorm[l] = Infinity;
      continue;
    }
    const w = weights[l];
    const c = cache[l];

    if (mode === 'post-ln') lnBwdInto(scratch.dy, states[l + 1], c.invp2, scratch.du2);
    else scratch.du2.set(scratch.dy);

    paramGradNorm[l] = vecNorm(scratch.du2) * vecNorm(c.sg);
    matTvecScaled(w.W2, scratch.du2, dModel, dFfn, branchScale, scratch.dsg);

    for (let i = 0; i < dFfn; i++) {
      const ds = scratch.dsg[i];
      scratch.da1[i] = ds * c.a3[i] * dSilu(c.a1[i]);
      scratch.da3[i] = ds * c.z1[i];
    }
    matTvecScaled(w.W1, scratch.da1, dFfn, dModel, 1, scratch.dh2a);
    matTvecScaled(w.W3, scratch.da3, dFfn, dModel, 1, scratch.dh2b);
    for (let i = 0; i < dModel; i++) scratch.dh2[i] = scratch.dh2a[i] + scratch.dh2b[i];

    if (mode === 'pre-rmsnorm') rnBwdInto(scratch.dh2, c.h2, c.inv2, scratch.dxaSub);
    else scratch.dxaSub.set(scratch.dh2);
    for (let i = 0; i < dModel; i++) scratch.dxa[i] = scratch.du2[i] + scratch.dxaSub[i];

    if (mode === 'post-ln') lnBwdInto(scratch.dxa, c.xa, c.invp1, scratch.du1);
    else scratch.du1.set(scratch.dxa);

    matTvecScaled(w.Wo, scratch.du1, dModel, dModel, branchScale, scratch.dh1);
    if (mode === 'pre-rmsnorm') rnBwdInto(scratch.dh1, c.h1, c.inv1, scratch.dxSub);
    else scratch.dxSub.set(scratch.dh1);

    for (let i = 0; i < dModel; i++) scratch.dx[i] = scratch.du1[i] + scratch.dxSub[i];
    const gn = vecNorm(scratch.dx);
    if (!Number.isFinite(gn) || gn > 1e120) {
      bwdOverflow = true;
      gradNorm[l] = Infinity;
    } else {
      scratch.dy.set(scratch.dx);
      gradNorm[l] = gn;
    }
  }

  let minGradNorm = Infinity;
  let maxGradNorm = 0;
  let maxActRms = 0;
  for (let l = 0; l <= layers; l++) {
    const g = gradNorm[l];
    if (Number.isFinite(g)) {
      if (g < minGradNorm) minGradNorm = g;
      if (g > maxGradNorm) maxGradNorm = g;
    } else {
      maxGradNorm = Infinity;
    }
    const a = actRms[l];
    if (!Number.isFinite(a)) maxActRms = Infinity;
    else if (a > maxActRms) maxActRms = a;
  }

  let minParamGrad = Infinity;
  let maxParamGrad = 0;
  for (let l = 0; l < layers; l++) {
    const p = paramGradNorm[l];
    if (Number.isFinite(p)) {
      if (p < minParamGrad) minParamGrad = p;
      if (p > maxParamGrad) maxParamGrad = p;
    } else maxParamGrad = Infinity;
  }

  const gradRatio = !Number.isFinite(maxGradNorm)
    ? Infinity
    : maxGradNorm / Math.max(minGradNorm, 1e-30);
  const paramGradRatio = !Number.isFinite(maxParamGrad)
    ? Infinity
    : maxParamGrad / Math.max(minParamGrad, 1e-30);

  return {
    layers,
    normMode: mode,
    initScale,
    residualScale,
    dModel,
    layerIndices,
    actRms,
    actVar,
    gradNorm,
    paramGradNorm,
    minGradNorm,
    maxGradNorm,
    gradRatio,
    paramGradRatio,
    maxActRms,
    finalActRms: actRms[layers],
    overflowed: overflowed || bwdOverflow,
    overflowLayer,
  };
}

// ---- Learning-rate schedule & 2-D ravine optimizers -------------------------

// Linear warmup followed by cosine annealing from maxLr down to minLr.
export function lrSchedule(step, total, warmup, maxLr, minLr = 0) {
  if (total <= 0) return minLr;
  if (step >= total) return minLr;
  if (step <= 0) return warmup > 0 ? 0 : maxLr;
  if (warmup > 0 && step < warmup) return maxLr * (step / warmup);
  const denom = Math.max(1, total - Math.max(0, warmup));
  const progress = clamp((step - Math.max(0, warmup)) / denom, 0, 1);
  return minLr + 0.5 * (maxLr - minLr) * (1 + Math.cos(Math.PI * progress));
}

// Evaluate the ill-conditioned 2-D quadratic ravine f(x, y) = 0.5 * (kappa * (x - cx)^2 + (y - cy)^2).
export function ravineLoss(x, y, kappa = 100, target = [0, 0]) {
  const dx = x - target[0];
  const dy = y - target[1];
  return 0.5 * (kappa * dx * dx + dy * dy);
}

// Step-by-step generator comparing 'sgd', 'momentum', 'adam' (L2 coupled), and
// 'adamw' (decoupled weight decay) on the 2-D quadratic ravine.
export function* traceOptimizer({
  method = 'adamw',
  lr = 0.03,
  beta1 = 0.9,
  beta2 = 0.999,
  eps = 1e-8,
  weightDecay = 0.1,
  steps = 120,
  kappa = 100,
  x0 = [0.35, 1.25],
  target = [0, 0],
  warmup = 0,
  minLr = lr,
  useSchedule = false,
} = {}) {
  let x = x0[0];
  let y = x0[1];
  let mx = 0;
  let my = 0;
  let vx = 0;
  let vy = 0;
  let b1Pow = 1;
  let b2Pow = 1;

  const pathX = new Float64Array(steps + 1);
  const pathY = new Float64Array(steps + 1);
  const losses = new Float64Array(steps + 1);
  pathX[0] = x;
  pathY[0] = y;
  losses[0] = ravineLoss(x, y, kappa, target);

  let diverged = false;
  let lastEffDecayX = 1;
  let lastEffDecayY = 1;

  for (let k = 1; k <= steps; k++) {
    const eta = useSchedule ? lrSchedule(k, steps, warmup, lr, minLr) : lr;
    const gx = kappa * (x - target[0]);
    const gy = y - target[1];
    const xPrev = x;
    const yPrev = y;

    let effDecayX = 1;
    let effDecayY = 1;
    let mHatX = gx;
    let mHatY = gy;
    let vHatX = 0;
    let vHatY = 0;
    let wdStepX = -eta * weightDecay * xPrev;
    let wdStepY = -eta * weightDecay * yPrev;

    if (method === 'sgd') {
      const gxL2 = gx + weightDecay * xPrev;
      const gyL2 = gy + weightDecay * yPrev;
      x = xPrev - eta * gxL2;
      y = yPrev - eta * gyL2;
      mHatX = gxL2;
      mHatY = gyL2;
    } else if (method === 'momentum') {
      const gxL2 = gx + weightDecay * xPrev;
      const gyL2 = gy + weightDecay * yPrev;
      mx = beta1 * mx + gxL2;
      my = beta1 * my + gyL2;
      x = xPrev - eta * mx;
      y = yPrev - eta * my;
      mHatX = mx;
      mHatY = my;
    } else if (method === 'adam') {
      // Coupled L2: weightDecay * x enters gradient and second-moment denominator.
      const gxL2 = gx + weightDecay * xPrev;
      const gyL2 = gy + weightDecay * yPrev;
      mx = beta1 * mx + (1 - beta1) * gxL2;
      my = beta1 * my + (1 - beta1) * gyL2;
      vx = beta2 * vx + (1 - beta2) * gxL2 * gxL2;
      vy = beta2 * vy + (1 - beta2) * gyL2 * gyL2;
      b1Pow *= beta1;
      b2Pow *= beta2;
      mHatX = mx / (1 - b1Pow);
      mHatY = my / (1 - b1Pow);
      vHatX = vx / (1 - b2Pow);
      vHatY = vy / (1 - b2Pow);
      const denomX = Math.sqrt(vHatX) + eps;
      const denomY = Math.sqrt(vHatY) + eps;
      effDecayX = 1 / denomX;
      effDecayY = 1 / denomY;
      wdStepX = -eta * weightDecay * xPrev * effDecayX;
      wdStepY = -eta * weightDecay * yPrev * effDecayY;
      x = xPrev - eta * (mHatX / denomX);
      y = yPrev - eta * (mHatY / denomY);
    } else {
      // Decoupled AdamW: moments track task gradient only; decay multiplies weights directly.
      mx = beta1 * mx + (1 - beta1) * gx;
      my = beta1 * my + (1 - beta1) * gy;
      vx = beta2 * vx + (1 - beta2) * gx * gx;
      vy = beta2 * vy + (1 - beta2) * gy * gy;
      b1Pow *= beta1;
      b2Pow *= beta2;
      mHatX = mx / (1 - b1Pow);
      mHatY = my / (1 - b1Pow);
      vHatX = vx / (1 - b2Pow);
      vHatY = vy / (1 - b2Pow);
      const denomX = Math.sqrt(vHatX) + eps;
      const denomY = Math.sqrt(vHatY) + eps;
      effDecayX = 1;
      effDecayY = 1;
      wdStepX = -eta * weightDecay * xPrev;
      wdStepY = -eta * weightDecay * yPrev;
      x = xPrev * (1 - eta * weightDecay) - eta * (mHatX / denomX);
      y = yPrev * (1 - eta * weightDecay) - eta * (mHatY / denomY);
    }

    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e12 || Math.abs(y) > 1e12) {
      diverged = true;
      x = clamp(Number.isFinite(x) ? x : xPrev, -1e12, 1e12);
      y = clamp(Number.isFinite(y) ? y : yPrev, -1e12, 1e12);
    }

    const loss = ravineLoss(x, y, kappa, target);
    pathX[k] = x;
    pathY[k] = y;
    losses[k] = loss;
    lastEffDecayX = effDecayX;
    lastEffDecayY = effDecayY;

    yield {
      t: 'iter',
      k,
      method,
      x,
      y,
      loss,
      lr: eta,
      gx,
      gy,
      mHatX,
      mHatY,
      vHatX,
      vHatY,
      effDecayX,
      effDecayY,
      wdStepX,
      wdStepY,
      diverged,
    };
  }

  return {
    method,
    steps,
    final: [x, y],
    loss: losses[steps],
    pathX,
    pathY,
    losses,
    effDecayX: lastEffDecayX,
    effDecayY: lastEffDecayY,
    diverged,
  };
}
