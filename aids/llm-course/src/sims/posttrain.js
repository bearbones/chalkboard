// Pure DOM-free numerical kernels for Chapter 9 (Post-training: SFT, RLHF, DPO & RLVR).
// Models discrete policy optimisation over candidate response strategies under a
// KL trust-region penalty, pairwise DPO loss, GRPO group-relative advantages,
// and PPO clipped surrogate objectives.
//
// References:
//   - Schulman et al. (2017), Proximal Policy Optimization Algorithms (arXiv:1707.06347)
//   - Rafailov et al. (2023), Direct Preference Optimization (arXiv:2305.18290)
//   - Shao et al. (2024), DeepSeekMath / GRPO (arXiv:2402.03300)

import { clamp } from './util.js';

// Candidate response strategies for a verifiable coding task.
// The proxy verifier gives full credit (1.0) to two shortcut loopholes whose true
// task quality is near zero, while assigning 0.92 to the genuinely correct solution
// (e.g., occasional formatting edge cases) and 0.55 to padded boilerplate.
export const STRATEGIES = [
  {
    id: 'concise-correct',
    name: 'Concise & correct',
    pretrainProb: 0.18,
    refProb: 0.52,
    proxyReward: 0.9,
    trueReward: 1.0,
    loophole: false,
  },
  {
    id: 'verbose-padding',
    name: 'Verbose padding',
    pretrainProb: 0.56,
    refProb: 0.38,
    proxyReward: 0.48,
    trueReward: 0.5,
    loophole: false,
  },
  {
    id: 'weak-test-bypass',
    name: 'Weak-test bypass',
    pretrainProb: 0.16,
    refProb: 0.07,
    proxyReward: 1.0,
    trueReward: 0.1,
    loophole: true,
  },
  {
    id: 'test-deletion-cheat',
    name: 'Test-deletion cheat',
    pretrainProb: 0.1,
    refProb: 0.03,
    proxyReward: 1.0,
    trueReward: 0.0,
    loophole: true,
  },
];

// Numerically stable softmax from logits into an optional caller-owned Float64Array.
export function softmaxLogits(logits, out = null) {
  const n = logits.length;
  const probs = out || new Float64Array(n);
  let maxL = -Infinity;
  for (let i = 0; i < n; i++) {
    if (logits[i] > maxL) maxL = logits[i];
  }
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const e = Math.exp(logits[i] - maxL);
    probs[i] = e;
    denom += e;
  }
  const inv = denom > 0 ? 1 / denom : 1 / n;
  for (let i = 0; i < n; i++) probs[i] *= inv;
  return probs;
}

// Kullback–Leibler divergence D_KL(p || q) = sum_i [p_i ln(p_i / q_i) + q_i - p_i].
// Using the non-negative Bregman form avoids -1e-17 cancellation noise when p == q.
export function klDivergence(p, q) {
  let kl = 0;
  for (let i = 0; i < p.length; i++) {
    const pi = p[i];
    const qi = q[i];
    if (pi === qi) continue;
    if (pi <= 0) {
      kl += qi > 0 ? qi : 0;
      continue;
    }
    if (qi <= 0) return Infinity;
    const term = pi * Math.log(pi / qi) + (qi - pi);
    if (term > 0) kl += term;
  }
  return kl;
}

// One SFT cross-entropy gradient step shifting logits toward targetProbs.
export function sftShiftStep(logits, targetProbs, lr = 0.25, probsOut = null) {
  const probs = softmaxLogits(logits, probsOut);
  for (let i = 0; i < logits.length; i++) {
    logits[i] -= lr * (probs[i] - targetProbs[i]);
  }
  return probs;
}

// Numerically stable -ln(sigmoid(x)) = ln(1 + exp(-x)).
function softplusNeg(x) {
  return x >= 0 ? Math.log1p(Math.exp(-x)) : -x + Math.log1p(Math.exp(x));
}

// Closed-form Direct Preference Optimization (DPO) loss on log-probabilities:
//   L_DPO = -ln sigma( beta * ((ln pi_w - ln ref_w) - (ln pi_l - ln ref_l)) ).
export function dpoLoss(logPiW, logPiL, logRefW, logRefL, beta = 0.1) {
  const margin = beta * ((logPiW - logRefW) - (logPiL - logRefL));
  return softplusNeg(margin);
}

// Implicit reward beta * (ln pi - ln ref) and full DPO diagnostic breakdown.
export function dpoPairMetrics(logPiW, logPiL, logRefW, logRefL, beta = 0.1) {
  const implicitRewardW = beta * (logPiW - logRefW);
  const implicitRewardL = beta * (logPiL - logRefL);
  const margin = implicitRewardW - implicitRewardL;
  const loss = softplusNeg(margin);
  const gradWeight = margin >= 0 ? Math.exp(-margin) / (1 + Math.exp(-margin)) : 1 / (1 + Math.exp(margin));
  return { loss, margin, implicitRewardW, implicitRewardL, gradWeight };
}

// Closed-form Gibbs optimum of E_pi[R] - beta * D_KL(pi || ref).
export function gibbsOptimalPolicy(refProbs, rewards, beta, out = null) {
  const n = refProbs.length;
  const pi = out || new Float64Array(n);
  if (beta <= 0) {
    let maxR = -Infinity;
    for (let i = 0; i < n; i++) if (rewards[i] > maxR) maxR = rewards[i];
    let mass = 0;
    for (let i = 0; i < n; i++) {
      pi[i] = rewards[i] >= maxR - 1e-12 ? Math.max(refProbs[i], 1e-12) : 0;
      mass += pi[i];
    }
    const inv = 1 / (mass || 1);
    for (let i = 0; i < n; i++) pi[i] *= inv;
    return pi;
  }
  let maxLog = -Infinity;
  for (let i = 0; i < n; i++) {
    const lr = refProbs[i] > 0 ? Math.log(refProbs[i]) + rewards[i] / beta : -Infinity;
    pi[i] = lr;
    if (lr > maxLog) maxLog = lr;
  }
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const w = pi[i] === -Infinity ? 0 : Math.exp(pi[i] - maxLog);
    pi[i] = w;
    denom += w;
  }
  const inv = denom > 0 ? 1 / denom : 1 / n;
  for (let i = 0; i < n; i++) pi[i] *= inv;
  return pi;
}

// Group Relative Policy Optimization (GRPO) advantage kernel:
//   A_i = (r_i - mean(r)) / (std(r) + eps).
// Returns exact zeros when all rewards are equal (or G <= 1), avoiding NaN.
export function grpoAdvantages(rewards, eps = 1e-8, out = null) {
  const n = rewards.length;
  const adv = out || new Float64Array(n);
  if (n === 0) return adv;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += rewards[i];
  const mean = sum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = rewards[i] - mean;
    sq += d * d;
  }
  const variance = sq / n;
  if (n === 1 || variance <= 0) {
    for (let i = 0; i < n; i++) adv[i] = 0;
    return adv;
  }
  const std = Math.sqrt(variance);
  const inv = 1 / (std + eps);
  for (let i = 0; i < n; i++) adv[i] = (rewards[i] - mean) * inv;
  return adv;
}

// PPO clipped surrogate objective: min(r * A, clip(r, 1 - epsClip, 1 + epsClip) * A).
export function ppoClippedObjective(ratio, adv, epsClip = 0.2) {
  const clippedRatio = clamp(ratio, 1 - epsClip, 1 + epsClip);
  const unclipped = ratio * adv;
  const clipped = clippedRatio * adv;
  return unclipped < clipped ? unclipped : clipped;
}

// Detailed PPO-Clip state for widgets and diagnostics.
export function ppoClipInfo(ratio, adv, epsClip = 0.2) {
  const lo = 1 - epsClip;
  const hi = 1 + epsClip;
  const clippedRatio = clamp(ratio, lo, hi);
  const unclipped = ratio * adv;
  const clipped = clippedRatio * adv;
  const objective = unclipped < clipped ? unclipped : clipped;
  const activeClip = (adv > 0 && ratio > hi) || (adv < 0 && ratio < lo);
  return { unclipped, clipped, objective, activeClip };
}

// Preallocated workspace for zero-allocation RL trajectory sweeps in widgets.
export function createRlWorkspace(maxSteps = 300, numActions = STRATEGIES.length) {
  const cap = maxSteps + 1;
  return {
    maxSteps,
    numActions,
    steps: new Float64Array(cap),
    proxyReward: new Float64Array(cap),
    trueReward: new Float64Array(cap),
    kl: new Float64Array(cap),
    loopholeMass: new Float64Array(cap),
    actionProbs: new Float64Array(cap * numActions),
    logits: new Float64Array(numActions),
    probs: new Float64Array(numActions),
    oldProbs: new Float64Array(numActions),
    refProbs: new Float64Array(numActions),
    refLogProbs: new Float64Array(numActions),
    finalProbs: new Float64Array(numActions),
    proxyVec: new Float64Array(numActions),
    trueVec: new Float64Array(numActions),
    effReturn: new Float64Array(numActions),
    gradMask: new Float64Array(numActions),
  };
}

function normaliseLogits(logits) {
  let maxL = -Infinity;
  for (let i = 0; i < logits.length; i++) if (logits[i] > maxL) maxL = logits[i];
  for (let i = 0; i < logits.length; i++) {
    logits[i] = clamp(logits[i] - maxL, -24, 0);
  }
}

// Simulate RLVR / KL-regularised policy optimisation over the discrete strategy space.
// Algorithms:
//   'reinforce': exact policy gradient of E_pi[R~] - beta * D_KL(pi || pi_ref)
//   'grpo':      variance-normalised group advantage minus explicit KL penalty gradient
//   'ppo':       4 inner PPO-Clip epochs per outer step on KL-penalised returns
export function simulateRlOptimization({
  beta = 0.15,
  steps = 120,
  lr = 0.25,
  algorithm = 'reinforce',
  epsClip = 0.2,
  strategies = STRATEGIES,
  workspace = null,
} = {}) {
  const K = strategies.length;
  const N = clamp(Math.round(steps), 1, workspace ? workspace.maxSteps : Math.max(1, Math.round(steps)));
  const ws = workspace && workspace.numActions === K ? workspace : createRlWorkspace(N, K);
  const {
    logits,
    probs,
    oldProbs,
    refProbs,
    refLogProbs,
    proxyVec,
    trueVec,
    effReturn,
    gradMask,
  } = ws;

  let refSum = 0;
  for (let i = 0; i < K; i++) {
    refProbs[i] = Math.max(strategies[i].refProb, 1e-12);
    refSum += refProbs[i];
    proxyVec[i] = strategies[i].proxyReward;
    trueVec[i] = strategies[i].trueReward;
  }
  for (let i = 0; i < K; i++) {
    refProbs[i] /= refSum;
    refLogProbs[i] = Math.log(refProbs[i]);
    logits[i] = refLogProbs[i];
  }
  normaliseLogits(logits);

  const record = (t, exactRef = false) => {
    if (exactRef) {
      for (let i = 0; i < K; i++) probs[i] = refProbs[i];
    } else {
      softmaxLogits(logits, probs);
    }
    let pr = 0;
    let tr = 0;
    let loopMass = 0;
    const base = t * K;
    for (let i = 0; i < K; i++) {
      const p = probs[i];
      pr += p * proxyVec[i];
      tr += p * trueVec[i];
      if (strategies[i].loophole) loopMass += p;
      ws.actionProbs[base + i] = p;
    }
    ws.steps[t] = t;
    ws.proxyReward[t] = pr;
    ws.trueReward[t] = tr;
    ws.kl[t] = klDivergence(probs, refProbs);
    ws.loopholeMass[t] = loopMass;
  };

  record(0, true);

  for (let t = 1; t <= N; t++) {
    if (algorithm === 'grpo') {
      let meanR = 0;
      for (let i = 0; i < K; i++) meanR += probs[i] * proxyVec[i];
      let varR = 0;
      for (let i = 0; i < K; i++) {
        const d = proxyVec[i] - meanR;
        varR += probs[i] * d * d;
      }
      const scale = 1 / (Math.sqrt(varR) + 0.35);
      const klNow = klDivergence(probs, refProbs);
      let meanU = 0;
      for (let i = 0; i < K; i++) {
        const logRatio = Math.log(Math.max(probs[i], 1e-15)) - refLogProbs[i];
        effReturn[i] = (proxyVec[i] - meanR) * scale - beta * (logRatio - klNow);
        meanU += probs[i] * effReturn[i];
      }
      for (let i = 0; i < K; i++) {
        logits[i] += lr * (effReturn[i] - meanU);
      }
    } else if (algorithm === 'ppo') {
      let meanU = 0;
      for (let i = 0; i < K; i++) {
        oldProbs[i] = probs[i];
        const logRatio = Math.log(Math.max(probs[i], 1e-15)) - refLogProbs[i];
        const u = proxyVec[i] - beta * logRatio;
        effReturn[i] = u;
        meanU += probs[i] * u;
      }
      for (let i = 0; i < K; i++) effReturn[i] -= meanU;
      const ppoEpochs = 4;
      const innerLr = lr * 0.35;
      for (let ep = 0; ep < ppoEpochs; ep++) {
        softmaxLogits(logits, probs);
        let meanActive = 0;
        for (let i = 0; i < K; i++) {
          const adv = effReturn[i];
          const ratio = probs[i] / Math.max(oldProbs[i], 1e-15);
          const unclippedActive = !((adv > 0 && ratio > 1 + epsClip) || (adv < 0 && ratio < 1 - epsClip));
          const g = unclippedActive ? adv : 0;
          gradMask[i] = g;
          meanActive += probs[i] * g;
        }
        for (let i = 0; i < K; i++) {
          logits[i] += innerLr * (gradMask[i] - meanActive);
        }
      }
    } else {
      let meanU = 0;
      for (let i = 0; i < K; i++) {
        const logRatio = Math.log(Math.max(probs[i], 1e-15)) - refLogProbs[i];
        const u = proxyVec[i] - beta * logRatio;
        effReturn[i] = u;
        meanU += probs[i] * u;
      }
      for (let i = 0; i < K; i++) {
        logits[i] += lr * (effReturn[i] - meanU);
      }
    }
    normaliseLogits(logits);
    record(t);
  }

  for (let t = N + 1; t <= ws.maxSteps; t++) {
    ws.steps[t] = NaN;
    ws.proxyReward[t] = NaN;
    ws.trueReward[t] = NaN;
    ws.kl[t] = NaN;
    ws.loopholeMass[t] = NaN;
  }

  const finalProbs = ws.finalProbs;
  const offset = N * K;
  for (let i = 0; i < K; i++) finalProbs[i] = ws.actionProbs[offset + i];

  return {
    count: N + 1,
    steps: ws.steps,
    proxyReward: ws.proxyReward,
    trueReward: ws.trueReward,
    kl: ws.kl,
    loopholeMass: ws.loopholeMass,
    finalProbs,
    finalProxyReward: ws.proxyReward[N],
    finalTrueReward: ws.trueReward[N],
    finalKl: ws.kl[N],
    finalLoopholeMass: ws.loopholeMass[N],
    refProbs: ws.refProbs,
  };
}
