// Numerical kernels for Chapter 7: FlashAttention & online softmax.
// Pure, DOM-free ES module tested directly under node --test.
//
// Models:
//   1. IEEE 754 binary16 (float16) rounding + exponential overflow at ln(65504) ≈ 11.09,
//      contrasting naive unshifted softmax, 2-pass max-shifted safe softmax, and
//      single-pass online softmax (Milakov & Gimelshein 2018).
//   2. Exact tiled FlashAttention forward pass generator (Dao et al. 2022 / FA-2 loop
//      order: outer Q-tiles Br, inner K/V-tiles Bc) yielding trace events for the
//      stepper widget and returning exact output O within ~1e-14 of full attention.
//   3. HBM IO-complexity model contrasting O(N^2 + Nd) materialised attention
//      against O(N^2 d^2 / M) SRAM-tiled traffic.

import { rng } from './util.js';

export const FP16_MAX = 65504;
export const FP16_OVERFLOW_LOGIT = Math.log(FP16_MAX);

const FP16_MIN_NORMAL = 6.103515625e-5; // 2^-14
const FP16_SUBNORMAL_STEP = 5.960464477539063e-8; // 2^-24

// Round a number to IEEE 754 binary16 (round-to-nearest-even) and clamp
// anything exceeding FP16_MAX (65504) to +/-Infinity.
export function toFp16(x) {
  if (Number.isNaN(x)) return NaN;
  if (!Number.isFinite(x)) return x;
  if (x === 0) return 0;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  if (ax > FP16_MAX) return sign * Infinity;
  if (ax < FP16_MIN_NORMAL) {
    const scaled = ax / FP16_SUBNORMAL_STEP;
    const fl = Math.floor(scaled);
    const diff = scaled - fl;
    let rounded = fl;
    if (diff > 0.5 || (diff === 0.5 && (fl & 1) === 1)) rounded += 1;
    const val = rounded * FP16_SUBNORMAL_STEP;
    return sign * val;
  }
  const exp = Math.floor(Math.log2(ax));
  const step = 2 ** (exp - 10);
  const scaled = ax / step;
  const fl = Math.floor(scaled);
  const diff = scaled - fl;
  let rounded = fl;
  if (diff > 0.5 || (diff === 0.5 && (fl & 1) === 1)) rounded += 1;
  const val = rounded * step;
  return val > FP16_MAX ? sign * Infinity : sign * val;
}

// Compare naive unshifted float16 softmax against 2-pass max-shifted safe
// softmax and single-pass online softmax on the same logit vector.
export function fp16OverflowCompare(logits, workspace = null) {
  const n = logits.length;
  if (n === 0) throw new Error('fp16OverflowCompare: empty logits');

  const raw = workspace?.raw?.length === n ? workspace.raw : new Float64Array(n);
  const naiveExps = workspace?.naiveExps?.length === n ? workspace.naiveExps : new Float64Array(n);
  const naiveProbs = workspace?.naiveProbs?.length === n ? workspace.naiveProbs : new Float64Array(n);
  const safeExps = workspace?.safeExps?.length === n ? workspace.safeExps : new Float64Array(n);
  const safeProbs = workspace?.safeProbs?.length === n ? workspace.safeProbs : new Float64Array(n);
  const safeFp16Probs = workspace?.safeFp16Probs?.length === n ? workspace.safeFp16Probs : new Float64Array(n);
  const onlineProbs = workspace?.onlineProbs?.length === n ? workspace.onlineProbs : new Float64Array(n);
  const onlineScratch = workspace?.onlineScratch?.length === n ? workspace.onlineScratch : new Float64Array(n);

  for (let i = 0; i < n; i++) raw[i] = logits[i];

  // 1) Naive unshifted softmax in float16
  let naiveSum = 0;
  let overflowed = false;
  let allZero = true;
  for (let i = 0; i < n; i++) {
    const lx = toFp16(raw[i]);
    const ex = toFp16(Math.exp(lx));
    naiveExps[i] = ex;
    if (!Number.isFinite(ex)) overflowed = true;
    if (ex !== 0) allZero = false;
    naiveSum = toFp16(naiveSum + ex);
  }
  let naiveHasNaN = false;
  for (let i = 0; i < n; i++) {
    const p = toFp16(naiveExps[i] / naiveSum);
    naiveProbs[i] = p;
    if (Number.isNaN(p)) naiveHasNaN = true;
  }

  // 2) Two-pass max-shifted safe softmax (exact float64 + float16 variant)
  let mSafe = -Infinity;
  for (let i = 0; i < n; i++) {
    if (raw[i] > mSafe) mSafe = raw[i];
  }
  let safeSum = 0;
  let safeFp16Sum = 0;
  for (let i = 0; i < n; i++) {
    const e = Math.exp(raw[i] - mSafe);
    safeExps[i] = e;
    safeSum += e;
    const e16 = toFp16(Math.exp(toFp16(toFp16(raw[i]) - toFp16(mSafe))));
    safeFp16Sum = toFp16(safeFp16Sum + e16);
  }
  const invSafeSum = 1 / safeSum;
  for (let i = 0; i < n; i++) {
    safeProbs[i] = safeExps[i] * invSafeSum;
    const e16 = toFp16(Math.exp(toFp16(toFp16(raw[i]) - toFp16(mSafe))));
    safeFp16Probs[i] = toFp16(e16 / safeFp16Sum);
  }

  // 3) Single-pass online softmax maintaining running (m, l)
  let mOnline = -Infinity;
  let lOnline = 0;
  for (let i = 0; i < n; i++) {
    const x = raw[i];
    const mNew = x > mOnline ? x : mOnline;
    const scale = mOnline === -Infinity ? 0 : Math.exp(mOnline - mNew);
    const term = Math.exp(x - mNew);
    lOnline = lOnline * scale + term;
    mOnline = mNew;
    onlineScratch[i] = x;
  }
  const invLOnline = 1 / lOnline;
  for (let i = 0; i < n; i++) {
    onlineProbs[i] = Math.exp(onlineScratch[i] - mOnline) * invLOnline;
  }

  let maxDiffSafeOnline = 0;
  let maxDiffNaive = 0;
  let safeSumCheck = 0;
  let onlineSumCheck = 0;
  let naiveSumCheck = 0;
  for (let i = 0; i < n; i++) {
    safeSumCheck += safeProbs[i];
    onlineSumCheck += onlineProbs[i];
    naiveSumCheck += naiveProbs[i];
    const dso = Math.abs(safeProbs[i] - onlineProbs[i]);
    if (dso > maxDiffSafeOnline) maxDiffSafeOnline = dso;
    const dn = Math.abs(naiveProbs[i] - safeProbs[i]);
    if (Number.isNaN(dn)) maxDiffNaive = NaN;
    else if (!Number.isNaN(maxDiffNaive) && dn > maxDiffNaive) maxDiffNaive = dn;
  }

  return {
    logits: raw,
    maxLogit: mSafe,
    naive: {
      exps: naiveExps,
      sum: naiveSum,
      probs: naiveProbs,
      probSum: naiveSumCheck,
      overflowed,
      underflowed: allZero,
      hasNaN: naiveHasNaN,
      maxAbsError: maxDiffNaive,
    },
    safe: {
      max: mSafe,
      exps: safeExps,
      sum: safeSum,
      probs: safeProbs,
      fp16Probs: safeFp16Probs,
      probSum: safeSumCheck,
    },
    online: {
      m: mOnline,
      l: lOnline,
      probs: onlineProbs,
      probSum: onlineSumCheck,
      maxAbsDiffFromSafe: maxDiffSafeOnline,
    },
  };
}

// Create a small deterministic logit vector for overflow demonstrations.
export function sampleOverflowLogits(scale = 6.0, { n = 8, seed = 11, mode = 'peaked' } = {}, out = null) {
  const rand = rng(seed);
  const dst = out?.length === n ? out : new Float64Array(n);
  if (mode === 'spike') {
    for (let i = 0; i < n; i++) dst[i] = (rand() - 0.5) * 1.4;
    dst[2] = scale;
  } else if (mode === 'negative') {
    for (let i = 0; i < n; i++) dst[i] = -scale - i * 0.7 - rand() * 0.4;
  } else {
    // 'peaked': range centred positively so top logit equals `scale`
    let maxBase = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = Math.cos(i * 1.15 + seed) * 0.45 + (rand() - 0.5) * 0.25;
      dst[i] = v;
      if (v > maxBase) maxBase = v;
    }
    const shift = scale - maxBase;
    for (let i = 0; i < n; i++) dst[i] += shift;
  }
  return dst;
}

// Normalise Q, K, V inputs (accepts 2D arrays [N][d] or flat Float64Array with N, d).
function unpackMatrix(M, Nopt, dopt, label) {
  if (Array.isArray(M) && (Array.isArray(M[0]) || ArrayBuffer.isView(M[0]))) {
    const N = M.length;
    const d = M[0].length;
    const flat = new Float64Array(N * d);
    for (let r = 0; r < N; r++) {
      const row = M[r];
      if (row.length !== d) throw new Error(`${label}: ragged row ${r}`);
      for (let c = 0; c < d; c++) flat[r * d + c] = row[c];
    }
    return { N, d, flat };
  }
  if (!Nopt || !dopt) throw new Error(`${label}: flat matrix requires N and d`);
  const flat = M instanceof Float64Array ? M : Float64Array.from(M);
  if (flat.length !== Nopt * dopt) throw new Error(`${label}: expected ${Nopt * dopt} entries, got ${flat.length}`);
  return { N: Nopt, d: dopt, flat };
}

// Deterministic Q, K, V generator for demos and tests.
export function makeSampleQKV({ N = 8, d = 4, seed = 7, spread = 1.6 } = {}) {
  const rand = rng(seed);
  const Q = new Float64Array(N * d);
  const K = new Float64Array(N * d);
  const V = new Float64Array(N * d);
  for (let i = 0; i < N * d; i++) {
    Q[i] = (rand() - 0.5) * 2 * spread;
    K[i] = (rand() - 0.5) * 2 * spread;
    V[i] = (rand() - 0.5) * 2;
  }
  return { N, d, Q, K, V };
}

// Full-matrix naive attention reference (materialises N x N score and prob matrices).
export function naiveAttention({ Q, K, V, N: Nopt, d: dopt, scale, causal = false }) {
  const qm = unpackMatrix(Q, Nopt, dopt, 'Q');
  const km = unpackMatrix(K, qm.N, qm.d, 'K');
  const vm = unpackMatrix(V, qm.N, qm.d, 'V');
  const N = qm.N;
  const d = qm.d;
  const sc = scale ?? 1 / Math.sqrt(d);

  const S = new Float64Array(N * N);
  const P = new Float64Array(N * N);
  const O = new Float64Array(N * d);

  for (let r = 0; r < N; r++) {
    const rOff = r * d;
    let mRow = -Infinity;
    for (let c = 0; c < N; c++) {
      if (causal && c > r) {
        S[r * N + c] = -Infinity;
        continue;
      }
      const cOff = c * d;
      let dot = 0;
      for (let k = 0; k < d; k++) dot += qm.flat[rOff + k] * km.flat[cOff + k];
      const v = dot * sc;
      S[r * N + c] = v;
      if (v > mRow) mRow = v;
    }
    let lRow = 0;
    for (let c = 0; c < N; c++) {
      const s = S[r * N + c];
      const e = s === -Infinity ? 0 : Math.exp(s - mRow);
      P[r * N + c] = e;
      lRow += e;
    }
    const invL = 1 / lRow;
    for (let c = 0; c < N; c++) P[r * N + c] *= invL;

    for (let k = 0; k < d; k++) {
      let acc = 0;
      for (let c = 0; c < N; c++) acc += P[r * N + c] * vm.flat[c * d + k];
      O[rOff + k] = acc;
    }
  }

  return { O, S, P, N, d };
}

// Exact FlashAttention tiled forward pass generator (outer Q-tiles Br, inner K/V-tiles Bc).
// Yields trace events:
//   { t: 'enter', kind: 'q-tile', qTile, r0, r1 }
//   { t: 'op', op: 'load-kv' | 'scores' | 'update-stats' | 'rescale-o' | 'write-o', ... }
//   { t: 'leave', kind: 'q-tile', qTile }
// Returns { O, m, l, N, d, Br, Bc, hbmReads, hbmWrites, hbmTotalFloats }.
export function* traceFlashAttention({ Q, K, V, N: Nopt, d: dopt, Br = 2, Bc = 2, scale, causal = false }) {
  const qm = unpackMatrix(Q, Nopt, dopt, 'Q');
  const km = unpackMatrix(K, qm.N, qm.d, 'K');
  const vm = unpackMatrix(V, qm.N, qm.d, 'V');
  const N = qm.N;
  const d = qm.d;
  const brMax = Math.max(1, Math.min(N, Math.floor(Br)));
  const bcMax = Math.max(1, Math.min(N, Math.floor(Bc)));
  const sc = scale ?? 1 / Math.sqrt(d);

  const O = new Float64Array(N * d);
  const m = new Float64Array(N).fill(-Infinity);
  const l = new Float64Array(N);

  // Preallocated SRAM tile workspace (reused across every block)
  const S_tile = new Float64Array(brMax * bcMax);
  const P_tile = new Float64Array(brMax * bcMax);
  const mOld = new Float64Array(brMax);
  const mNew = new Float64Array(brMax);
  const lOld = new Float64Array(brMax);
  const lNew = new Float64Array(brMax);
  const alpha = new Float64Array(brMax);
  const O_acc = new Float64Array(brMax * d);
  const O_norm = new Float64Array(brMax * d);

  const Tr = Math.ceil(N / brMax);
  const Tc = Math.ceil(N / bcMax);
  let hbmReads = 0;
  let hbmWrites = 0;

  for (let i = 0; i < Tr; i++) {
    const r0 = i * brMax;
    const r1 = Math.min(N, r0 + brMax);
    const br = r1 - r0;

    // Load Q_i block into SRAM once
    hbmReads += br * d;
    O_acc.fill(0);

    yield { t: 'enter', kind: 'q-tile', qTile: i, r0, r1, br, Tr, Tc };

    for (let j = 0; j < Tc; j++) {
      const c0 = j * bcMax;
      const c1 = Math.min(N, c0 + bcMax);
      const bc = c1 - c0;

      // 1) Load K_j, V_j tile from HBM into SRAM
      const kvFloats = 2 * bc * d;
      hbmReads += kvFloats;
      yield {
        t: 'op',
        op: 'load-kv',
        qTile: i,
        kvTile: j,
        r0,
        r1,
        c0,
        c1,
        br,
        bc,
        hbmReadDelta: kvFloats,
        hbmReads,
        hbmWrites,
      };

      // 2) Compute tile scores S_ij = scale * Q_i K_j^T in SRAM
      for (let a = 0; a < br; a++) {
        const r = r0 + a;
        const qOff = r * d;
        for (let b = 0; b < bc; b++) {
          const c = c0 + b;
          if (causal && c > r) {
            S_tile[a * bc + b] = -Infinity;
            continue;
          }
          const kOff = c * d;
          let dot = 0;
          for (let k = 0; k < d; k++) dot += qm.flat[qOff + k] * km.flat[kOff + k];
          S_tile[a * bc + b] = dot * sc;
        }
      }
      yield {
        t: 'op',
        op: 'scores',
        qTile: i,
        kvTile: j,
        r0,
        r1,
        c0,
        c1,
        br,
        bc,
        S: S_tile.slice(0, br * bc),
        hbmReads,
        hbmWrites,
      };

      // 3) Update running row statistics (m_i^new, l_i^new)
      for (let a = 0; a < br; a++) {
        const r = r0 + a;
        let tileMax = -Infinity;
        for (let b = 0; b < bc; b++) {
          const s = S_tile[a * bc + b];
          if (s > tileMax) tileMax = s;
        }
        const mPrev = m[r];
        const mn = tileMax > mPrev ? tileMax : mPrev;
        const al = mPrev === -Infinity ? 0 : Math.exp(mPrev - mn);
        let tileSum = 0;
        for (let b = 0; b < bc; b++) {
          const s = S_tile[a * bc + b];
          const p = s === -Infinity ? 0 : Math.exp(s - mn);
          P_tile[a * bc + b] = p;
          tileSum += p;
        }
        const lPrev = l[r];
        const ln = al * lPrev + tileSum;
        mOld[a] = mPrev;
        mNew[a] = mn;
        lOld[a] = lPrev;
        lNew[a] = ln;
        alpha[a] = al;
        m[r] = mn;
        l[r] = ln;
      }
      yield {
        t: 'op',
        op: 'update-stats',
        qTile: i,
        kvTile: j,
        r0,
        r1,
        c0,
        c1,
        br,
        bc,
        mOld: mOld.slice(0, br),
        mNew: mNew.slice(0, br),
        lOld: lOld.slice(0, br),
        lNew: lNew.slice(0, br),
        alpha: alpha.slice(0, br),
        P: P_tile.slice(0, br * bc),
        hbmReads,
        hbmWrites,
      };

      // 4) Rescale unnormalised accumulator O_i and add P_ij V_j
      for (let a = 0; a < br; a++) {
        const al = alpha[a];
        const oOff = a * d;
        const ln = lNew[a];
        for (let k = 0; k < d; k++) {
          let pv = 0;
          for (let b = 0; b < bc; b++) pv += P_tile[a * bc + b] * vm.flat[(c0 + b) * d + k];
          const updated = al * O_acc[oOff + k] + pv;
          O_acc[oOff + k] = updated;
          O_norm[oOff + k] = ln > 0 ? updated / ln : 0;
        }
      }
      yield {
        t: 'op',
        op: 'rescale-o',
        qTile: i,
        kvTile: j,
        r0,
        r1,
        c0,
        c1,
        br,
        bc,
        O_norm: O_norm.slice(0, br * d),
        hbmReads,
        hbmWrites,
      };
    }

    // 5) Final normalisation O_i = O_acc / l_i and single write back to HBM
    for (let a = 0; a < br; a++) {
      const r = r0 + a;
      const invL = l[r] > 0 ? 1 / l[r] : 0;
      for (let k = 0; k < d; k++) {
        const val = O_acc[a * d + k] * invL;
        O[r * d + k] = val;
        O_norm[a * d + k] = val;
      }
    }
    const writeFloats = br * d;
    hbmWrites += writeFloats;
    yield {
      t: 'op',
      op: 'write-o',
      qTile: i,
      r0,
      r1,
      br,
      hbmWriteDelta: writeFloats,
      hbmReads,
      hbmWrites,
      O_tile: O_norm.slice(0, br * d),
    };

    yield { t: 'leave', kind: 'q-tile', qTile: i };
  }

  return {
    O,
    m,
    l,
    N,
    d,
    Br: brMax,
    Bc: bcMax,
    hbmReads,
    hbmWrites,
    hbmTotalFloats: hbmReads + hbmWrites,
  };
}

// Compute exact HBM traffic in elements and bytes for naive materialised attention
// versus SRAM-tiled FlashAttention for sequence length N, head width d, and
// on-chip SRAM capacity sramFloats (M).
export function hbmTrafficBytes({ N, d, sramFloats, bytesPerElem = 2 }) {
  if (N <= 0 || d <= 0 || sramFloats <= 0) throw new Error('hbmTrafficBytes: N, d, sramFloats must be positive');

  // Block sizes fitting Q_i (Br x d), O_i (Br x d), K_j (Bc x d), V_j (Bc x d)
  // inside SRAM capacity M = sramFloats (Dao et al. 2022, Alg. 1/2).
  const Bc = Math.max(1, Math.floor(sramFloats / (4 * d)));
  const Br = Bc;
  const Tr = Math.ceil(N / Br);
  const Tc = Math.ceil(N / Bc);

  // Standard unfused attention:
  //   S = Q K^T: read Q, K (2Nd), write S (N^2)
  //   P = softmax(S): read S (N^2), write P (N^2)
  //   O = P V: read P, V (N^2 + Nd), write O (Nd)
  const naiveFloats = 4 * N * d + 4 * N * N;
  const naivePeakFloats = 2 * N * N + 4 * N * d;

  // FlashAttention (outer Q, inner K/V):
  //   Read Q once (Nd), write O once (Nd), stream K and V once per Q-tile (2 * Tr * Nd).
  const flashFloats = 2 * N * d + 2 * Tr * N * d;
  const flashPeakFloats = 4 * N * d + 2 * N; // Q, K, V, O + (m, l) only

  return {
    N,
    d,
    sramFloats,
    bytesPerElem,
    Br,
    Bc,
    Tr,
    Tc,
    naiveFloats,
    naiveBytes: naiveFloats * bytesPerElem,
    naivePeakFloats,
    naivePeakBytes: naivePeakFloats * bytesPerElem,
    flashFloats,
    flashBytes: flashFloats * bytesPerElem,
    flashPeakFloats,
    flashPeakBytes: flashPeakFloats * bytesPerElem,
    ratio: naiveFloats / flashFloats,
  };
}
