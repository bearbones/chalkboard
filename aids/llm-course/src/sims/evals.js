// Pure DOM-free numerical kernels for Chapter 10 (Evaluation & long-horizon agents).
// Implements numerically stable unbiased pass@k estimation, flaky/weak-harness
// distortion modelling, Cohen's kappa for imbalanced raters, and multi-step agent
// compounding error decay with deterministic verifier recovery loops.
//
// References:
//   - Chen et al. (2021), Evaluating Large Language Models Trained on Code (arXiv:2107.03374)
//   - Cohen (1960), A Coefficient of Agreement for Nominal Scales, Educ. Psychol. Meas. 20(1)
//   - Feinstein & Cicchetti (1990), High agreement but low kappa, J. Clin. Epidemiol. 43(6)

import { clamp } from './util.js';

// Numerically stable unbiased pass@k estimator (Chen et al., 2021):
//   pass@k = 1 - C(n - c, k) / C(n, k) = 1 - prod_{i=0}^{k-1} (n - c - i) / (n - i).
// Evaluates factor-by-factor inside [0, 1] so large n never overflows float64.
export function passAtK(n, c, k) {
  if (n <= 0 || c <= 0 || k <= 0) return 0;
  const kk = k > n ? n : k;
  if (c >= n || n - c < kk) return 1;
  if (kk === 1) return c / n;
  let failProb = 1;
  for (let i = 0; i < kk; i++) {
    failProb *= (n - c - i) / (n - i);
  }
  return clamp(1 - failProb, 0, 1);
}

// Naive plug-in estimator 1 - (1 - c/n)^k (treats finite draws as sampling with replacement).
export function naivePassAtK(n, c, k) {
  if (n <= 0 || c <= 0 || k <= 0) return 0;
  if (c >= n) return 1;
  const p = clamp(c / n, 0, 1);
  return k === 1 ? p : clamp(1 - Math.pow(1 - p, k), 0, 1);
}

// Flaky-harness and weak-test distortion model.
//   pTrue:      true probability that a sample genuinely solves the task
//   flakeFn:    false-negative flake rate f (rejects a valid solution)
//   weakTestFp: false-positive weak-test rate g (accepts an invalid solution)
// Single-sample harness pass probability: pObs = pTrue * (1 - f) + (1 - pTrue) * g.
export function observedPassAtK({ pTrue = 0.5, flakeFn = 0, weakTestFp = 0, n = 20, k = 1 } = {}) {
  const p = clamp(pTrue, 0, 1);
  const f = clamp(flakeFn, 0, 1);
  const g = clamp(weakTestFp, 0, 1);
  const kk = Math.max(1, Math.round(k));
  const pObs = p * (1 - f) + (1 - p) * g;
  const pVerified = p * (1 - f);
  const observed = kk === 1 ? pObs : clamp(1 - Math.pow(1 - pObs, kk), 0, 1);
  const truePass = kk === 1 ? p : clamp(1 - Math.pow(1 - p, kk), 0, 1);
  const effectivePass = kk === 1 ? pVerified : clamp(1 - Math.pow(1 - pVerified, kk), 0, 1);
  return {
    pObs,
    pVerified,
    observed,
    truePass,
    effectivePass,
    expectedPassingCount: n * pObs,
    gap: observed - truePass,
    flakeDrop: truePass - effectivePass,
  };
}

// Fill caller-owned curve buffers for the eval-passk widget with zero allocations.
export function fillPassKCurves(n, c, flakeFn, weakTestFp, out) {
  const N = Math.max(1, Math.round(n));
  const C = clamp(Math.round(c), 0, N);
  const pTrue = C / N;
  const f = clamp(flakeFn, 0, 1);
  const g = clamp(weakTestFp, 0, 1);
  const pObs = pTrue * (1 - f) + (1 - pTrue) * g;
  const pVer = pTrue * (1 - f);
  const cap = out.ks.length;
  for (let idx = 0; idx < cap; idx++) {
    const k = idx + 1;
    if (k <= N) {
      out.ks[idx] = k;
      out.unbiased[idx] = passAtK(N, C, k);
      out.naive[idx] = naivePassAtK(N, C, k);
      out.trueCap[idx] = k === 1 ? pTrue : 1 - Math.pow(1 - pTrue, k);
      out.observed[idx] = k === 1 ? pObs : 1 - Math.pow(1 - pObs, k);
      out.verified[idx] = k === 1 ? pVer : 1 - Math.pow(1 - pVer, k);
    } else {
      out.ks[idx] = NaN;
      out.unbiased[idx] = NaN;
      out.naive[idx] = NaN;
      out.trueCap[idx] = NaN;
      out.observed[idx] = NaN;
      out.verified[idx] = NaN;
    }
  }
  return out;
}

// Cohen's kappa from 2x2 confusion matrix counts (tp, fp, fn, tn):
//   kappa = (p_o - p_e) / (1 - p_e).
export function cohensKappa(tp, fp, fn, tn) {
  const total = tp + fp + fn + tn;
  if (total <= 0) return 0;
  const po = (tp + tn) / total;
  const p1 = (tp + fp) / total;
  const p2 = (tp + fn) / total;
  const pe = p1 * p2 + (1 - p1) * (1 - p2);
  const denom = 1 - pe;
  if (Math.abs(denom) < 1e-15) return 0;
  return (po - pe) / denom;
}

// Full agreement breakdown for confusion matrices.
export function kappaStats(tp, fp, fn, tn) {
  const total = tp + fp + fn + tn;
  if (total <= 0) return { kappa: 0, po: 0, pe: 0, total: 0, prevalence1: 0, prevalence2: 0 };
  const po = (tp + tn) / total;
  const p1 = (tp + fp) / total;
  const p2 = (tp + fn) / total;
  const pe = p1 * p2 + (1 - p1) * (1 - p2);
  const denom = 1 - pe;
  const kappa = Math.abs(denom) < 1e-15 ? 0 : (po - pe) / denom;
  return { kappa, po, pe, total, prevalence1: p1, prevalence2: p2 };
}

// Generate confusion matrix counts of size `total` with controlled class prevalence
// and raw agreement `accuracy`, preserving exact (tp + tn) / total = round(total * accuracy) / total.
export function confusionFromPrevalenceAccuracy(prevalence, accuracy, total = 1000, fnShare = 0.3) {
  const N = Math.max(10, Math.round(total));
  const P = clamp(Math.round(N * prevalence), 1, N - 1);
  const Q = N - P;
  const E = clamp(Math.round(N * (1 - accuracy)), 0, N);
  let fn = Math.min(P, Math.round(E * clamp(fnShare, 0, 1)));
  let fp = E - fn;
  if (fp > Q) {
    fp = Q;
    fn = E - fp;
  }
  const tp = P - fn;
  const tn = Q - fp;
  return { tp, fp, fn, tn };
}

// Long-horizon agent compounding failure vs deterministic verifier/static-analysis recovery.
// Without a verifier: P(success) = (1 - stepErr)^steps.
// With a verifier catching fraction `verifierRecovery` of errors for local retry:
//   effectiveStepErr = stepErr * ((1 - verifierRecovery) + verifierRecovery * stepErr^retries).
export function agentHorizonSuccess({ stepErr = 0.05, steps = 20, verifierRecovery = 0, retries = 1 } = {}) {
  const eps = clamp(stepErr, 0, 1);
  const rho = clamp(verifierRecovery, 0, 1);
  const S = Math.max(0, Math.round(steps));
  const r = Math.max(1, Math.round(retries));
  const rawSuccess = Math.pow(1 - eps, S);
  const effectiveStepErr = eps * ((1 - rho) + rho * Math.pow(eps, r));
  const recoveredSuccess = Math.pow(1 - effectiveStepErr, S);
  const halfLifeRaw = eps > 0 && eps < 1 ? Math.log(0.5) / Math.log(1 - eps) : eps === 0 ? Infinity : 0;
  const halfLifeRecovered =
    effectiveStepErr > 0 && effectiveStepErr < 1
      ? Math.log(0.5) / Math.log(1 - effectiveStepErr)
      : effectiveStepErr === 0
        ? Infinity
        : 0;
  return {
    rawSuccess,
    recoveredSuccess,
    effectiveStepErr,
    halfLifeRaw,
    halfLifeRecovered,
  };
}

// Fill caller-owned buffers for the agent horizon reliability plot (S = 1..maxSteps).
export function fillAgentHorizonCurves(stepErr, verifierRecovery, maxSteps, out, retries = 1) {
  const eps = clamp(stepErr, 0, 1);
  const rho = clamp(verifierRecovery, 0, 1);
  const eff = eps * ((1 - rho) + rho * Math.pow(eps, Math.max(1, Math.round(retries))));
  const n = Math.min(maxSteps, out.steps.length);
  let raw = 1;
  let rec = 1;
  for (let i = 0; i < n; i++) {
    raw *= 1 - eps;
    rec *= 1 - eff;
    out.steps[i] = i + 1;
    out.raw[i] = raw;
    out.recovered[i] = rec;
  }
  return out;
}
