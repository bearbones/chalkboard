// Reverse-mode automatic differentiation on scalar DAGs and deep-chain
// gradient-flow propagation across activations, residual skips, and RMSNorm.
//
// Pure DOM-free module (node --test safe).
//
// Conventions & sources:
//   Reverse-mode adjoint notation \bar{v} = dL/dv follows Linnainmaa (1970,
//   1976) and Griewank & Walther, Evaluating Derivatives, 2nd ed. (SIAM, 2008).
//   Deep-chain propagation models L layers x_l = F_l(x_{l-1}) in R^d (default
//   d = 8) with orthogonal weight projections Q_l scaled by weightScale:
//     xIn = rmsNorm ? RMSNorm(x) : x
//     f(xIn) = Q_l^T phi(weightScale * Q_l xIn)
//     x_next = residual ? x + f(xIn) : f(xIn)
//   Because Q_l is orthogonal, without residual each layer's Jacobian has
//   spectral norm weightScale * max |phi'|; with residual and rmsNorm = false,
//   J_l = I + weightScale * Q_l^T diag(phi') Q_l is symmetric with eigenvalues
//   >= 1 whenever phi' >= 0 (sigmoid, relu).

import { rng, gaussian } from './util.js';

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
const TWO_OVER_SQRT_PI = 2 / Math.sqrt(Math.PI);
const RMS_EPS = 1e-6;

export const AUTOGRAD_EXPRS = {
  neuron: {
    id: 'neuron',
    name: 'Sigmoid neuron',
    formula: 'y = σ(w·x + b)',
    defaults: { x: 1.5, w: 0.8, b: -0.3 },
    inputKeys: ['x', 'w', 'b'],
    outputId: 'y',
    nodes: [
      { id: 'x', op: 'input', label: 'x', inputs: [], col: 0, row: 0.2 },
      { id: 'w', op: 'input', label: 'w', inputs: [], col: 0, row: 0.5 },
      { id: 'b', op: 'input', label: 'b', inputs: [], col: 0, row: 0.8 },
      { id: 'p', op: 'mul', label: 'p = w·x', inputs: ['w', 'x'], col: 1, row: 0.35 },
      { id: 'z', op: 'add', label: 'z = p+b', inputs: ['p', 'b'], col: 2, row: 0.55 },
      { id: 'y', op: 'sigmoid', label: 'y = σ(z)', inputs: ['z'], col: 3, row: 0.55 },
    ],
  },
  residual: {
    id: 'residual',
    name: 'Residual skip block',
    formula: 'y = x + σ(w·x)',
    defaults: { x: 1.5, w: 0.8 },
    inputKeys: ['x', 'w'],
    outputId: 'y',
    nodes: [
      { id: 'x', op: 'input', label: 'x', inputs: [], col: 0, row: 0.25 },
      { id: 'w', op: 'input', label: 'w', inputs: [], col: 0, row: 0.75 },
      { id: 'z', op: 'mul', label: 'z = w·x', inputs: ['w', 'x'], col: 1, row: 0.72 },
      { id: 'h', op: 'sigmoid', label: 'h = σ(z)', inputs: ['z'], col: 2, row: 0.72 },
      { id: 'y', op: 'add', label: 'y = x+h', inputs: ['x', 'h'], col: 3, row: 0.35 },
    ],
  },
  gated: {
    id: 'gated',
    name: 'SwiGLU-like gate',
    formula: 'y = SiLU(w₁·x)·(w₂·x)',
    defaults: { x: 1.2, w1: 1.1, w2: 0.7 },
    inputKeys: ['x', 'w1', 'w2'],
    outputId: 'y',
    nodes: [
      { id: 'w1', op: 'input', label: 'w₁', inputs: [], col: 0, row: 0.18 },
      { id: 'x', op: 'input', label: 'x', inputs: [], col: 0, row: 0.5 },
      { id: 'w2', op: 'input', label: 'w₂', inputs: [], col: 0, row: 0.82 },
      { id: 'u', op: 'mul', label: 'u = w₁·x', inputs: ['w1', 'x'], col: 1, row: 0.3 },
      { id: 'v', op: 'mul', label: 'v = w₂·x', inputs: ['w2', 'x'], col: 1, row: 0.78 },
      { id: 's', op: 'sigmoid', label: 's = σ(u)', inputs: ['u'], col: 2, row: 0.18 },
      { id: 'g', op: 'mul', label: 'g = u·s', inputs: ['u', 's'], col: 3, row: 0.34 },
      { id: 'y', op: 'mul', label: 'y = g·v', inputs: ['g', 'v'], col: 4, row: 0.54 },
    ],
  },
};

export function sigmoid(z) {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

// Double-precision error function erf(x) via power series for |x| < 3.5 and
// continued fraction for erfc(|x|) at larger |x| (~1e-15 accuracy).
export function erf(x) {
  if (x === 0) return 0;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  if (ax < 3.5) {
    const x2 = ax * ax;
    let term = ax;
    let sum = term;
    for (let k = 1; k < 60; k++) {
      term *= (2 * x2) / (2 * k + 1);
      sum += term;
      if (Math.abs(term) <= 1e-16 * Math.abs(sum)) break;
    }
    return sign * TWO_OVER_SQRT_PI * Math.exp(-x2) * sum;
  }
  // Lentz continued fraction for erfc(ax) = (exp(-ax^2)/sqrt(pi)) * 1/(ax + 1/2 / (ax + 1 / ...))
  const tiny = 1e-30;
  let f = ax;
  let c = f;
  let d = 0;
  for (let k = 1; k < 40; k++) {
    const a = k * 0.5;
    d = ax + a * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = ax + a / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = c * d;
    f *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  const erfc = Math.exp(-ax * ax) / (Math.sqrt(Math.PI) * f);
  return sign * (1 - erfc);
}

export const ACTIVATIONS = {
  sigmoid: { id: 'sigmoid', name: 'Sigmoid' },
  relu: { id: 'relu', name: 'ReLU' },
  gelu: { id: 'gelu', name: 'GELU' },
  silu: { id: 'silu', name: 'SiLU' },
};

export function activationAndDeriv(kind, z) {
  switch (kind) {
    case 'sigmoid': {
      const s = sigmoid(z);
      return [s, s * (1 - s)];
    }
    case 'relu':
      return z > 0 ? [z, 1] : [0, 0];
    case 'silu': {
      const s = sigmoid(z);
      return [z * s, s + z * s * (1 - s)];
    }
    case 'gelu': {
      const cdf = 0.5 * (1 + erf(z * Math.SQRT1_2));
      const pdf = Math.exp(-0.5 * z * z) * INV_SQRT_2PI;
      return [z * cdf, cdf + z * pdf];
    }
    default:
      throw new Error(`unknown activation ${kind}`);
  }
}

function fmtN(v) {
  if (!Number.isFinite(v)) return String(v);
  if (Math.abs(v) < 1e-12) return '0';
  return Number(v.toPrecision(4)).toString();
}

// Step-by-step reverse-mode autograd generator on a concrete scalar DAG.
// Yields:
//   { t: 'enter', kind: 'forward' | 'backward', label, exprId }
//   { t: 'op', phase, op, nodeId, reads, writes, val, grad, ... }
//   { t: 'leave', kind: 'forward' | 'backward' }
// Returns { exprId, val, grad, output, inputGrads }.
export function* traceAutograd(exprId = 'neuron', inputs = {}) {
  const expr = AUTOGRAD_EXPRS[exprId];
  if (!expr) throw new Error(`unknown autograd expression ${exprId}`);
  const merged = { ...expr.defaults, ...inputs };
  const val = {};
  const grad = {};
  for (const n of expr.nodes) {
    val[n.id] = NaN;
    grad[n.id] = 0;
  }

  yield { t: 'enter', kind: 'forward', label: 'Forward evaluation', exprId };
  for (const n of expr.nodes) {
    if (n.op === 'input') {
      val[n.id] = merged[n.id];
      yield {
        t: 'op',
        phase: 'forward',
        op: 'input',
        nodeId: n.id,
        reads: [],
        writes: [n.id],
        val: val[n.id],
        grad: 0,
        vals: { ...val },
        grads: { ...grad },
        note: `Load input ${n.label} = ${fmtN(val[n.id])}.`,
      };
    } else if (n.op === 'mul') {
      const [a, b] = n.inputs;
      val[n.id] = val[a] * val[b];
      yield {
        t: 'op',
        phase: 'forward',
        op: 'mul',
        nodeId: n.id,
        reads: [a, b],
        writes: [n.id],
        val: val[n.id],
        grad: 0,
        vals: { ...val },
        grads: { ...grad },
        note: `Forward: ${n.label} = ${fmtN(val[a])} × ${fmtN(val[b])} = ${fmtN(val[n.id])}.`,
      };
    } else if (n.op === 'add') {
      const [a, b] = n.inputs;
      val[n.id] = val[a] + val[b];
      yield {
        t: 'op',
        phase: 'forward',
        op: 'add',
        nodeId: n.id,
        reads: [a, b],
        writes: [n.id],
        val: val[n.id],
        grad: 0,
        vals: { ...val },
        grads: { ...grad },
        note: `Forward: ${n.label} = ${fmtN(val[a])} + ${fmtN(val[b])} = ${fmtN(val[n.id])}.`,
      };
    } else if (n.op === 'sigmoid') {
      const [a] = n.inputs;
      val[n.id] = sigmoid(val[a]);
      yield {
        t: 'op',
        phase: 'forward',
        op: 'sigmoid',
        nodeId: n.id,
        reads: [a],
        writes: [n.id],
        val: val[n.id],
        grad: 0,
        vals: { ...val },
        grads: { ...grad },
        note: `Forward: ${n.label} = σ(${fmtN(val[a])}) = ${fmtN(val[n.id])}.`,
      };
    }
  }
  yield { t: 'leave', kind: 'forward' };

  yield { t: 'enter', kind: 'backward', label: 'Backward adjoint accumulation', exprId };
  const outId = expr.outputId;
  grad[outId] = 1;
  yield {
    t: 'op',
    phase: 'backward',
    op: 'seed',
    nodeId: outId,
    reads: [],
    writes: [outId],
    val: val[outId],
    grad: 1,
    delta: 1,
    fromNode: null,
    vals: { ...val },
    grads: { ...grad },
    note: `Seed output adjoint ∂${outId}/∂${outId} = 1.`,
  };

  for (let i = expr.nodes.length - 1; i >= 0; i--) {
    const n = expr.nodes[i];
    if (n.op === 'input') continue;
    const gOut = grad[n.id];
    if (n.op === 'add') {
      for (const p of n.inputs) {
        const delta = gOut;
        grad[p] += delta;
        yield {
          t: 'op',
          phase: 'backward',
          op: 'accum',
          nodeId: p,
          reads: [n.id],
          writes: [p],
          val: val[p],
          grad: grad[p],
          delta,
          fromNode: n.id,
          vals: { ...val },
          grads: { ...grad },
          note: `Backward from ${n.id} (${n.label}): ∂${n.id}/∂${p} = 1, so ${p}̄ += ${fmtN(delta)} → ${fmtN(grad[p])}.`,
        };
      }
    } else if (n.op === 'mul') {
      const [a, b] = n.inputs;
      const pairs = [
        [a, b],
        [b, a],
      ];
      for (const [p, other] of pairs) {
        const delta = val[other] * gOut;
        grad[p] += delta;
        yield {
          t: 'op',
          phase: 'backward',
          op: 'accum',
          nodeId: p,
          reads: [n.id, other],
          writes: [p],
          val: val[p],
          grad: grad[p],
          delta,
          fromNode: n.id,
          vals: { ...val },
          grads: { ...grad },
          note: `Backward from ${n.id} (${n.label}): ${p}̄ += ${other}·${n.id}̄ = ${fmtN(val[other])}·${fmtN(gOut)} → ${fmtN(grad[p])}.`,
        };
      }
    } else if (n.op === 'sigmoid') {
      const [a] = n.inputs;
      const s = val[n.id];
      const local = s * (1 - s);
      const delta = local * gOut;
      grad[a] += delta;
      yield {
        t: 'op',
        phase: 'backward',
        op: 'accum',
        nodeId: a,
        reads: [n.id],
        writes: [a],
        val: val[a],
        grad: grad[a],
        delta,
        fromNode: n.id,
        vals: { ...val },
        grads: { ...grad },
        note: `Backward from ${n.id} (σ' = ${fmtN(local)}): ${a}̄ += ${fmtN(local)}·${fmtN(gOut)} → ${fmtN(grad[a])}.`,
      };
    }
  }
  yield { t: 'leave', kind: 'backward' };

  const inputGrads = {};
  for (const k of expr.inputKeys) inputGrads[k] = grad[k];
  return { exprId, val, grad, output: val[outId], inputGrads };
}

export function evalAutograd(exprId = 'neuron', inputs = {}) {
  const expr = AUTOGRAD_EXPRS[exprId];
  if (!expr) throw new Error(`unknown autograd expression ${exprId}`);
  const merged = { ...expr.defaults, ...inputs };
  const val = {};
  for (const n of expr.nodes) {
    if (n.op === 'input') val[n.id] = merged[n.id];
    else if (n.op === 'mul') val[n.id] = val[n.inputs[0]] * val[n.inputs[1]];
    else if (n.op === 'add') val[n.id] = val[n.inputs[0]] + val[n.inputs[1]];
    else if (n.op === 'sigmoid') val[n.id] = sigmoid(val[n.inputs[0]]);
  }
  return val[expr.outputId];
}

// ---- Deep-chain gradient flow -----------------------------------------------

function orthoMatrix(d, rand) {
  const Q = new Float64Array(d * d);
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < d; j++) Q[i * d + j] = gaussian(rand);
    for (let k = 0; k < i; k++) {
      let dot = 0;
      for (let j = 0; j < d; j++) dot += Q[i * d + j] * Q[k * d + j];
      for (let j = 0; j < d; j++) Q[i * d + j] -= dot * Q[k * d + j];
    }
    let norm = 0;
    for (let j = 0; j < d; j++) norm += Q[i * d + j] * Q[i * d + j];
    norm = Math.sqrt(norm);
    for (let j = 0; j < d; j++) Q[i * d + j] /= norm;
  }
  return Q;
}

const CHAIN_CACHE = new Map();
function getChainFixtures(depth, width, seed) {
  const key = `${depth}|${width}|${seed}`;
  let cached = CHAIN_CACHE.get(key);
  if (cached) return cached;
  const rand = rng(seed);
  const Qs = Array.from({ length: depth }, () => orthoMatrix(width, rand));
  const x0 = new Float64Array(width);
  for (let j = 0; j < width; j++) x0[j] = gaussian(rand) * 0.5;
  const uLoss = new Float64Array(width);
  const invRootD = 1 / Math.sqrt(width);
  for (let j = 0; j < width; j++) uLoss[j] = invRootD;
  cached = { Qs, x0, uLoss };
  CHAIN_CACHE.set(key, cached);
  return cached;
}

export function createChainBuffers(depth = 64) {
  return {
    layers: new Float64Array(depth),
    depthFromLoss: new Float64Array(depth),
    actNorm: new Float64Array(depth),
    actRms: new Float64Array(depth),
    gradNorm: new Float64Array(depth),
  };
}

// Propagate forward activations and exact backward gradients across `depth`
// layers. Layer l (1..depth) maps x_{l-1} -> x_l; gradNorm[l-1] stores
// ||dL/dx_{l-1}||_2 (the gradient entering layer l, which is depth - l + 1
// layers back from the loss L = uLoss . x_depth).
export function chainGradients({
  depth = 64,
  activation = 'sigmoid',
  residual = false,
  rmsNorm = false,
  weightScale = 1.0,
  width = 8,
  seed = 1337,
  out = null,
  x0Override = null,
} = {}) {
  const D = Math.max(1, Math.min(256, Math.round(depth)));
  const d = width;
  const { Qs, x0, uLoss } = getChainFixtures(D, d, seed);
  const bufs = out && out.layers.length >= D ? out : createChainBuffers(D);

  const xs = new Array(D + 1);
  xs[0] = new Float64Array(x0Override || x0);
  const xIns = new Array(D);
  const rmsVals = new Float64Array(D);
  const daCache = new Array(D);

  for (let l = 0; l < D; l++) {
    const x = xs[l];
    const Q = Qs[l];
    let xIn = x;
    let rms = 1;
    if (rmsNorm) {
      let s2 = 0;
      for (let j = 0; j < d; j++) s2 += x[j] * x[j];
      rms = Math.sqrt(s2 / d + RMS_EPS);
      xIn = new Float64Array(d);
      for (let j = 0; j < d; j++) xIn[j] = x[j] / rms;
    }
    xIns[l] = xIn;
    rmsVals[l] = rms;

    const a = new Float64Array(d);
    const da = new Float64Array(d);
    for (let i = 0; i < d; i++) {
      let acc = 0;
      const row = i * d;
      for (let j = 0; j < d; j++) acc += Q[row + j] * xIn[j];
      const [fv, df] = activationAndDeriv(activation, weightScale * acc);
      a[i] = fv;
      da[i] = df;
    }
    daCache[l] = da;

    const xNext = new Float64Array(d);
    let n2 = 0;
    for (let j = 0; j < d; j++) {
      let fAcc = 0;
      for (let i = 0; i < d; i++) fAcc += Q[i * d + j] * a[i];
      const v = residual ? x[j] + fAcc : fAcc;
      xNext[j] = v;
      n2 += v * v;
    }
    xs[l + 1] = xNext;
    bufs.layers[l] = l + 1;
    bufs.depthFromLoss[l] = D - l;
    bufs.actNorm[l] = Math.sqrt(n2);
    bufs.actRms[l] = Math.sqrt(n2 / d);
  }

  let loss = 0;
  for (let j = 0; j < d; j++) loss += uLoss[j] * xs[D][j];

  const grads = new Array(D + 1);
  grads[D] = new Float64Array(uLoss);
  const tmp = new Float64Array(d);
  const gBranch = new Float64Array(d);

  let minGrad = Infinity;
  let maxGrad = 0;
  for (let l = D - 1; l >= 0; l--) {
    const gCur = grads[l + 1];
    const Q = Qs[l];
    const da = daCache[l];
    const xIn = xIns[l];
    const rms = rmsVals[l];

    for (let i = 0; i < d; i++) {
      let acc = 0;
      const row = i * d;
      for (let j = 0; j < d; j++) acc += Q[row + j] * gCur[j];
      tmp[i] = weightScale * da[i] * acc;
    }
    for (let j = 0; j < d; j++) {
      let acc = 0;
      for (let i = 0; i < d; i++) acc += Q[i * d + j] * tmp[i];
      gBranch[j] = acc;
    }

    const gPrev = new Float64Array(d);
    if (rmsNorm) {
      let dot = 0;
      for (let j = 0; j < d; j++) dot += gBranch[j] * xIn[j];
      const invRms = 1 / rms;
      const coeff = dot / d;
      for (let j = 0; j < d; j++) {
        const gIn = (gBranch[j] - xIn[j] * coeff) * invRms;
        gPrev[j] = (residual ? gCur[j] : 0) + gIn;
      }
    } else {
      for (let j = 0; j < d; j++) gPrev[j] = (residual ? gCur[j] : 0) + gBranch[j];
    }

    let gn2 = 0;
    for (let j = 0; j < d; j++) gn2 += gPrev[j] * gPrev[j];
    const gn = Math.sqrt(gn2);
    grads[l] = gPrev;
    bufs.gradNorm[l] = gn;
    if (gn < minGrad) minGrad = gn;
    if (gn > maxGrad) maxGrad = gn;
  }

  return {
    depth: D,
    width: d,
    activation,
    residual,
    rmsNorm,
    weightScale,
    layers: bufs.layers,
    depthFromLoss: bufs.depthFromLoss,
    actNorm: bufs.actNorm,
    actRms: bufs.actRms,
    gradNorm: bufs.gradNorm,
    gradInput: bufs.gradNorm[0],
    minGrad,
    maxGrad,
    loss,
    xs,
    grads,
  };
}
