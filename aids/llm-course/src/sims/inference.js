// KV cache memory, hardware roofline, and speculative decoding kernels for
// Chapter 6 ("The KV cache and the roofline wall").
//
// Pure DOM-free ES module importing only from ./util.js so every formula and
// trace generator runs identically in widgets and under `node --test`.
//
// References:
//   - Williams, Waterman & Patterson (2009), "Roofline: An Insightful Visual Performance Model"
//   - Shazeer (2019), "Fast Transformer Decoding: One Write-Head is All You Need" (MQA)
//   - Ainslie et al. (2023), "GQA: Training Generalized Multi-Query Transformer Models"
//   - Pope et al. (2023), "Efficiently Scaling Transformer Inference"
//   - Leviathan, Kalman & Matias (2023), "Fast Inference from Transformers via Speculative Decoding"
//   - Dao et al. (2022), "FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness"

import { clamp } from './util.js';

// ---- Reference hardware & model specs ---------------------------------------

export const GPU_PROFILES = {
  'h100-sxm': {
    id: 'h100-sxm',
    name: 'NVIDIA H100 SXM',
    peakFlopsBf16: 989e12,
    peakFlopsFp8: 1979e12,
    bandwidthBytesPerSec: 3.35e12,
    vramBytes: 80e9,
  },
  'a100-80gb': {
    id: 'a100-80gb',
    name: 'NVIDIA A100 SXM 80 GB',
    peakFlopsBf16: 312e12,
    peakFlopsFp8: 624e12,
    bandwidthBytesPerSec: 2.039e12,
    vramBytes: 80e9,
  },
};

export const DEFAULT_INFERENCE_MODEL = {
  L: 32,
  dModel: 4096,
  dFfn: 14336,
  H: 32,
  nKv: 8,
  dHead: 128,
  vocab: 128256,
};

// ---- Exact KV cache memory accounting ---------------------------------------

// Exact KV cache footprint in bytes: 2 * L * nKv * dHead * T * B * bytesPerElem.
export function kvCacheBytes({ L = 32, nKv = 8, dHead = 128, T = 4096, B = 1, bytesPerElem = 2 } = {}) {
  return 2 * L * nKv * dHead * T * B * bytesPerElem;
}

// Compare MHA (nKv = H), GQA (nKv), and MQA (nKv = 1) KV cache footprints.
export function kvCacheCompare({ L = 32, H = 32, nKv = 8, dHead = 128, T = 4096, B = 1, bytesPerElem = 2 } = {}) {
  const mhaBytes = kvCacheBytes({ L, nKv: H, dHead, T, B, bytesPerElem });
  const gqaBytes = kvCacheBytes({ L, nKv, dHead, T, B, bytesPerElem });
  const mqaBytes = kvCacheBytes({ L, nKv: 1, dHead, T, B, bytesPerElem });
  const gqaRatio = H / nKv;
  return {
    mhaBytes,
    gqaBytes,
    mqaBytes,
    gqaRatio,
    mqaRatio: H,
    savedBytes: mhaBytes - gqaBytes,
  };
}

// Dense active parameters per forward pass (SwiGLU blocks + unembedding head).
export function modelActiveParams({
  L = 32,
  dModel = 4096,
  dFfn = 14336,
  H = 32,
  nKv = 8,
  dHead = dModel / H,
  vocab = 128256,
} = {}) {
  const qProj = dModel * (H * dHead);
  const kvProj = 2 * dModel * (nKv * dHead);
  const oProj = (H * dHead) * dModel;
  const ffnProj = 3 * dModel * dFfn;
  const layerParams = qProj + kvProj + oProj + ffnProj;
  const transformerParams = L * layerParams;
  const lmHeadParams = vocab * dModel;
  const activeParams = transformerParams + lmHeadParams;
  return {
    layerParams,
    transformerParams,
    lmHeadParams,
    activeParams,
  };
}

// ---- Roofline performance model (Prefill vs Decode) -------------------------

export function rooflineMetrics({
  gpu = 'h100-sxm',
  precision = 'bf16',
  B = 1,
  T = 4096,
  L = 32,
  dModel = 4096,
  dFfn = 14336,
  H = 32,
  nKv = 8,
  dHead = dModel / H,
  vocab = 128256,
  bytesPerElem = null,
  weightBytesPerElem = null,
  kvBytesPerElem = null,
  peakFlops = null,
  bandwidthBytesPerSec = null,
} = {}) {
  const profile = GPU_PROFILES[gpu] || GPU_PROFILES['h100-sxm'];
  const lowPrec = precision === 'fp8' || precision === 'int8';
  const defaultElemBytes = lowPrec ? 1 : 2;
  const bW = weightBytesPerElem ?? bytesPerElem ?? defaultElemBytes;
  const bKv = kvBytesPerElem ?? bytesPerElem ?? defaultElemBytes;

  const peak = peakFlops ?? (lowPrec || bW === 1 ? profile.peakFlopsFp8 : profile.peakFlopsBf16);
  const bandwidth = bandwidthBytesPerSec ?? profile.bandwidthBytesPerSec;
  const ridgePoint = peak / bandwidth;

  const { activeParams } = modelActiveParams({ L, dModel, dFfn, H, nKv, dHead, vocab });
  const weightBytes = activeParams * bW;
  const kvBytes = kvCacheBytes({ L, nKv, dHead, T, B, bytesPerElem: bKv });
  const totalVramBytes = weightBytes + kvBytes;

  // Prefill: process B * T tokens in parallel through linear projections and causal attention.
  const prefillLinearFlops = 2 * B * T * activeParams;
  const prefillAttnFlops = 2 * B * L * H * dHead * T * T;
  const prefillFlops = prefillLinearFlops + prefillAttnFlops;
  const prefillActBytes = 2 * B * T * dModel * bW;
  const prefillBytes = weightBytes + kvBytes + prefillActBytes;
  const prefillIntensity = prefillFlops / prefillBytes;
  const prefillAttainedFlops = Math.min(peak, prefillIntensity * bandwidth);
  const prefillBottleneck = prefillIntensity < ridgePoint ? 'memory-bound' : 'compute-bound';
  const prefillStepSec = prefillFlops / prefillAttainedFlops;
  const prefillTokensPerSec = (B * T) / prefillStepSec;
  const prefillUtil = prefillAttainedFlops / peak;

  // Decode: process 1 new token per sequence across batch B, reading weights + full KV cache.
  const decodeLinearFlops = 2 * B * activeParams;
  const decodeAttnFlops = 4 * B * L * H * dHead * T;
  const decodeFlops = decodeLinearFlops + decodeAttnFlops;
  const decodeKvWriteBytes = kvCacheBytes({ L, nKv, dHead, T: 1, B, bytesPerElem: bKv });
  const decodeBytes = weightBytes + kvBytes + decodeKvWriteBytes;
  const decodeIntensity = decodeFlops / decodeBytes;
  const decodeAttainedFlops = Math.min(peak, decodeIntensity * bandwidth);
  const decodeBottleneck = decodeIntensity < ridgePoint ? 'memory-bound' : 'compute-bound';
  const decodeStepSec = decodeFlops / decodeAttainedFlops;
  const decodeTokensPerSec = B / decodeStepSec;
  const decodeUtil = decodeAttainedFlops / peak;

  const gqaRatio = H / nKv;
  const attnKvAsymptote = (2 * gqaRatio) / bKv;

  return {
    gpu: profile.id,
    gpuName: profile.name,
    precision,
    B,
    T,
    L,
    H,
    nKv,
    gqaRatio,
    bW,
    bKv,
    peakFlops: peak,
    bandwidthBytesPerSec: bandwidth,
    vramBytes: profile.vramBytes,
    ridgePoint,
    activeParams,
    weightBytes,
    kvBytes,
    totalVramBytes,
    exceedsVram: totalVramBytes > profile.vramBytes,
    attnKvAsymptote,
    prefill: {
      flops: prefillFlops,
      bytes: prefillBytes,
      intensity: prefillIntensity,
      attainedFlops: prefillAttainedFlops,
      attainedTflops: prefillAttainedFlops / 1e12,
      bottleneck: prefillBottleneck,
      stepSec: prefillStepSec,
      tokensPerSec: prefillTokensPerSec,
      utilisation: prefillUtil,
    },
    decode: {
      flops: decodeFlops,
      bytes: decodeBytes,
      intensity: decodeIntensity,
      attainedFlops: decodeAttainedFlops,
      attainedTflops: decodeAttainedFlops / 1e12,
      bottleneck: decodeBottleneck,
      stepSec: decodeStepSec,
      tokensPerSec: decodeTokensPerSec,
      utilisation: decodeUtil,
    },
  };
}

// Compute a batch-scaling sweep of Decode operating points (for Roofline trajectory plotting).
export function decodeBatchSweep(opts = {}, batches = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512]) {
  const intensities = new Float64Array(batches.length);
  const attainedTflops = new Float64Array(batches.length);
  const tokensPerSec = new Float64Array(batches.length);
  for (let i = 0; i < batches.length; i++) {
    const m = rooflineMetrics({ ...opts, B: batches[i] });
    intensities[i] = m.decode.intensity;
    attainedTflops[i] = m.decode.attainedTflops;
    tokensPerSec[i] = m.decode.tokensPerSec;
  }
  return { batches, intensities, attainedTflops, tokensPerSec };
}

// ---- Speculative decoding expected accepted tokens --------------------------

// Exact geometric-series expectation: (1 - alpha^(K + 1)) / (1 - alpha),
// returning K + 1 smoothly when alpha -> 1.
export function speculativeExpectedTokens(alpha, draftLen) {
  const K = Math.max(0, Math.round(draftLen));
  const a = clamp(alpha, 0, 1);
  if (K === 0) return 1;
  if (Math.abs(1 - a) < 1e-8) {
    let total = 0;
    let term = 1;
    for (let j = 0; j <= K; j++) {
      total += term;
      term *= a;
    }
    return total;
  }
  return (1 - Math.pow(a, K + 1)) / (1 - a);
}

// ---- Step-by-step Prefill vs Decode KV trace generator ----------------------

// Yields prefill matrix pass followed by sequential decode KV-append + full-cache-read ops.
export function* traceKvSteps({
  promptLen = 6,
  decodeSteps = 12,
  L = 32,
  H = 32,
  nKv = 8,
  dHead = 128,
  dModel = 4096,
  dFfn = 14336,
  vocab = 128256,
  B = 1,
  bytesPerElem = 2,
} = {}) {
  const { activeParams } = modelActiveParams({ L, dModel, dFfn, H, nKv, dHead, vocab });
  const weightBytesRead = activeParams * bytesPerElem;

  yield { t: 'enter', kind: 'prefill', label: `Prefill ${promptLen} prompt tokens` };

  const prefillKvWritten = kvCacheBytes({ L, nKv, dHead, T: promptLen, B, bytesPerElem });
  const prefillFlops = 2 * B * promptLen * activeParams + 2 * B * L * H * dHead * promptLen * promptLen;
  const prefillHbmBytes = weightBytesRead + prefillKvWritten + 2 * B * promptLen * dModel * bytesPerElem;

  yield {
    t: 'op',
    op: 'prefill-pass',
    phase: 'prefill',
    step: 0,
    tokensProcessed: promptLen,
    cacheLen: promptLen,
    kvBytesWritten: prefillKvWritten,
    kvBytesRead: 0,
    totalKvBytes: prefillKvWritten,
    weightBytesRead,
    hbmBytes: prefillHbmBytes,
    flops: prefillFlops,
    arithmeticIntensity: prefillFlops / prefillHbmBytes,
  };

  yield { t: 'leave', kind: 'prefill' };
  yield { t: 'enter', kind: 'decode', label: `Autoregressive decode (${decodeSteps} steps)` };

  const perTokenKvBytes = kvCacheBytes({ L, nKv, dHead, T: 1, B, bytesPerElem });
  let cumulativeKvRead = 0;

  for (let s = 1; s <= decodeSteps; s++) {
    const prevLen = promptLen + s - 1;
    const curLen = promptLen + s;
    const kvBytesRead = prevLen * perTokenKvBytes;
    const kvBytesWritten = perTokenKvBytes;
    const totalKvBytes = curLen * perTokenKvBytes;
    cumulativeKvRead += kvBytesRead;

    const decodeFlops = 2 * B * activeParams + 4 * B * L * H * dHead * curLen;
    const hbmBytes = weightBytesRead + kvBytesRead + kvBytesWritten;

    yield {
      t: 'op',
      op: 'kv-append',
      phase: 'decode',
      step: s,
      pos: curLen - 1,
      cacheLen: curLen,
      kvBytesRead,
      kvBytesWritten,
      totalKvBytes,
      weightBytesRead,
      hbmBytes,
      flops: decodeFlops,
      arithmeticIntensity: decodeFlops / hbmBytes,
    };
  }

  yield { t: 'leave', kind: 'decode' };

  const finalLen = promptLen + decodeSteps;
  const totalKvBytes = finalLen * perTokenKvBytes;
  return {
    promptLen,
    decodeSteps,
    finalLen,
    totalKvBytes,
    totalDecodeKvBytesRead: cumulativeKvRead,
    prefillBytes: prefillHbmBytes,
    kvCompare: kvCacheCompare({ L, H, nKv, dHead, T: finalLen, B, bytesPerElem }),
  };
}
