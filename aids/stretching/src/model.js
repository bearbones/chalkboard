// Physiological, viscoelastic, neuromuscular, microvascular, and kinetic-chain
// kernels for the stretching aid.
//
// Pure ES module (no DOM). Every simulation runs in preallocated Float64Arrays
// and exposes a generator trace (`simulateHoldTrace`) so the visualiser and the
// `node --test` suite execute the exact same code.
//
// Citations:
// - Taylor et al. (1990) Am J Sports Med 18(3):300-309 (viscoelastic relaxation & 4-set curve)
// - Bandy & Irion (1994) Phys Ther 74(9):845-850 (15 s vs 30 s vs 60 s hold response)
// - Magnusson et al. (1996) J Physiol 497(1):291-298 (passive torque & stretch tolerance)
// - Guissard et al. (2001) Exp Brain Res 137(2):163-169 (Ia spindle adaptation & H-reflex)
// - Stecco et al. (2011) Surg Radiol Anat 33:891-896 (fascial hyaluronan shear-thinning)
// - Kruse & Scheuermann (2017) Sports Med 47:2507-2526 (eNOS NO & reactive hyperemia)
// - Thomas et al. (2018) Int J Sports Med 39(4):243-254 (weekly dose meta-analysis)
// - Wisdom, Delp & Kuhl (2015) Biomech Model Mechanobiol 14:195-215 (sarcomerogenesis)

import { STRETCHES, STRETCH_BY_ID } from './anatomy.js';

export const HOLD_MODES = {
  static: 'Static hold (slow 3 s entry)',
  pnf: 'PNF contract–relax (6 s isometric at t = 8 s)',
  ballistic: 'Ballistic bounce (rapid oscillation — what to avoid)',
};

export function drain(gen) {
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (u) => {
  const t = clamp(u, 0, 1);
  return t * t * (3 - 2 * t);
};

// Collagen toe-region uncrimping: wavy perimysial fibrils straighten over
// 0 <= strain <= crimpStrain before full elastic stiffness engages.
export function crimpUncoilFraction(strain, crimpStrain = 0.026) {
  if (strain <= 0) return 0;
  return 1 - Math.exp(-strain / Math.max(1e-4, crimpStrain));
}

// Effective elastic strain after accounting for toe-region crimp compliance.
export function effectiveFiberStrain(strain, crimpStrain = 0.026) {
  if (strain <= 0) return 0;
  const c = crimpStrain * (1 - Math.exp(-strain / crimpStrain));
  return Math.max(0, strain - 0.45 * c);
}

// Strain trajectory eps(t) and strain rate d(eps)/dt for a hold of duration
// `holdSec` in mode ('static' | 'pnf' | 'ballistic').
export function strainAtTime(t, holdSec, targetStrain, mode = 'static') {
  if (t <= 0) return { strain: 0, rate: 0, phase: 'pre', isomActive: 0 };
  const rampIn = mode === 'ballistic' ? 0.45 : 3.0;
  const rampOut = 1.5;
  if (t < rampIn) {
    const u = t / rampIn;
    const du = (6 * u * (1 - u)) / rampIn;
    return {
      strain: targetStrain * smoothstep(u),
      rate: targetStrain * du,
      phase: 'ramp-in',
      isomActive: 0,
    };
  }
  if (t <= holdSec) {
    if (mode === 'ballistic') {
      const omega = 2.4 * Math.PI;
      const amp = 0.22 * targetStrain;
      const s = targetStrain + amp * Math.sin(omega * (t - rampIn));
      const r = amp * omega * Math.cos(omega * (t - rampIn));
      return { strain: Math.max(0, s), rate: r, phase: 'hold-bounce', isomActive: 0 };
    }
    if (mode === 'pnf') {
      // 6 s submaximal isometric contraction at t in [8, 14] s, followed by
      // a 12% deeper creep-in once Ib autogenic inhibition opens the threshold.
      const isomStart = Math.min(8, holdSec * 0.3);
      const isomEnd = Math.min(holdSec - 2, isomStart + 6);
      const isom = t >= isomStart && t <= isomEnd ? Math.sin(((t - isomStart) / Math.max(0.1, isomEnd - isomStart)) * Math.PI) : 0;
      const postGain = t > isomEnd ? 0.12 * smoothstep((t - isomEnd) / 2.5) : 0;
      const dGain = t > isomEnd && t < isomEnd + 2.5 ? (0.12 / 2.5) * 6 * ((t - isomEnd) / 2.5) * (1 - (t - isomEnd) / 2.5) : 0;
      return {
        strain: targetStrain * (1 + postGain),
        rate: targetStrain * dGain,
        phase: isom > 0.05 ? 'pnf-isometric' : t > isomEnd ? 'pnf-deepened-hold' : 'hold',
        isomActive: isom,
      };
    }
    return { strain: targetStrain, rate: 0, phase: 'hold', isomActive: 0 };
  }
  if (t <= holdSec + rampOut) {
    const u = (t - holdSec) / rampOut;
    const peakStrain = mode === 'pnf' && holdSec > 10 ? targetStrain * 1.12 : targetStrain;
    const du = (-6 * u * (1 - u)) / rampOut;
    return {
      strain: peakStrain * (1 - smoothstep(u)),
      rate: peakStrain * du,
      phase: 'release',
      isomActive: 0,
    };
  }
  return { strain: 0, rate: 0, phase: 'post-release', isomActive: 0 };
}

// Preallocate state buffers for the single-hold physiological simulation.
export function createHoldWorkspace(nSteps = 451) {
  return {
    n: nSteps,
    t: new Float64Array(nSteps),
    strain: new Float64Array(nSteps),
    crimpUncoiled: new Float64Array(nSteps),
    stressTotal: new Float64Array(nSteps),
    stressElastic: new Float64Array(nSteps),
    stressViscoFast: new Float64Array(nSteps),
    stressViscoSlow: new Float64Array(nSteps),
    haViscosity: new Float64Array(nSteps),
    haLubrication: new Float64Array(nSteps),
    spindleIa: new Float64Array(nSteps),
    gtoIb: new Float64Array(nSteps),
    hReflex: new Float64Array(nSteps),
    toleranceGainDeg: new Float64Array(nSteps),
    capillaryFlow: new Float64Array(nSteps),
    nitricOxide: new Float64Array(nSteps),
    metaboliteLoad: new Float64Array(nSteps),
    sarcomereUm: new Float64Array(nSteps),
  };
}

// Generator that steps through a single stretch hold + post-release window
// (0 .. totalSec), yielding trace events at each physiological stage and
// milestone, and filling the preallocated workspace `ws`.
export function* simulateHoldTrace(stretchOrId, { holdSec = 30, postSec = 30, dt = 0.2, mode = 'static', ws = null } = {}) {
  const stretch = typeof stretchOrId === 'string' ? STRETCH_BY_ID[stretchOrId] || STRETCHES[0] : stretchOrId;
  const m = stretch.mechanics;
  const totalSec = holdSec + postSec;
  const n = Math.floor(totalSec / dt) + 1;
  const out = ws && ws.n === n ? ws : createHoldWorkspace(n);

  yield { t: 'enter', kind: 'simulation', stretchId: stretch.id, holdSec, mode };

  let q1 = 0; // fast Prony dashpot stress (kPa)
  let q2 = 0; // medium Prony dashpot stress (kPa)
  let epsEffPrev = 0;
  let haVisc = 1.0; // 1.0 = desk-stiff entangled hyaluronan gel
  const haMin = 0.26;
  let spindleAdapt = 0;
  let ibInhib = 0;
  let noPool = 0; // endothelial nitric oxide bioavailability
  let metab = m.ischemiaIndex; // accumulated stagnant H+ / bradykinin (0..1)
  const baseFlow = 1.0 - 0.38 * m.ischemiaIndex; // depressed postural baseline flow
  const sRest = stretch.primaryMuscles[0].restingSarcomereUm;
  const sMax = stretch.primaryMuscles[0].stretchedSarcomereUm;

  let peakStress = 0;
  let endHoldStress = 0;
  let peakHyperemia = baseFlow;
  const milestonesFired = new Set();

  for (let i = 0; i < n; i++) {
    const time = i * dt;
    const { strain, rate, phase, isomActive } = strainAtTime(time, holdSec, m.targetStrain, mode);
    const crimp = crimpUncoilFraction(strain, m.crimpStrain);
    const epsEff = effectiveFiberStrain(strain, m.crimpStrain);
    const dEpsEff = i === 0 ? 0 : (epsEff - epsEffPrev) / dt;
    epsEffPrev = epsEff;

    // Exact exponential integration for the two Prony viscoelastic elements:
    // dq_k/dt + q_k/tau_k = E_k * d(epsEff)/dt
    const a1 = Math.exp(-dt / m.tauFast);
    const a2 = Math.exp(-dt / m.tauSlow);
    q1 = q1 * a1 + m.E1_kPa * dEpsEff * m.tauFast * (1 - a1);
    q2 = q2 * a2 + m.E2_kPa * dEpsEff * m.tauSlow * (1 - a2);
    if (strain <= 1e-5) {
      q1 *= 0.85;
      q2 *= 0.85;
    }
    const sigmaElastic = m.E0_kPa * epsEff;
    const sigmaTotal = Math.max(0, sigmaElastic + Math.max(0, q1) + Math.max(0, q2));

    // Fascial hyaluronan (HA) shear-thinning (Stecco et al. 2011; Cowman et al. 2015)
    const shearRate = Math.abs(rate) * 14 + (strain / Math.max(0.01, m.targetStrain)) * 0.11;
    haVisc += dt * (-shearRate * (haVisc - haMin) + 0.0004 * (1.0 - haVisc));
    haVisc = clamp(haVisc, haMin, 1.0);
    const haLub = (1.0 - haVisc) / (1.0 - haMin);

    // Neuromuscular: Ia spindle burst on velocity + unadapted length, Ib GTO on active/passive tension
    if (strain > 0.01) {
      spindleAdapt += dt * ((1 - spindleAdapt) / 4.2);
    } else {
      spindleAdapt *= Math.exp(-dt / 6.0);
    }
    if (isomActive > 0) {
      ibInhib = clamp(ibInhib + dt * 0.18 * isomActive, 0, 0.55);
    } else {
      ibInhib *= Math.exp(-dt / 35.0);
    }
    const velBurst = Math.max(0, rate / Math.max(0.01, m.targetStrain)) * 1.35;
    const staticIa = (strain / Math.max(0.01, m.targetStrain)) * (1 - 0.68 * spindleAdapt);
    const iaActivity = clamp(m.spindleGain * (velBurst + staticIa) * (1 - 0.45 * ibInhib), 0, 1.8);
    const gtoActivity = clamp((sigmaTotal / 120) * 0.55 + 0.75 * isomActive, 0, 1.2);
    // Spinal H-reflex excitability (normalized to 1.0 at rest)
    const hReflex = clamp(1.0 + 0.35 * velBurst - 0.34 * spindleAdapt * (strain > 0.01 ? 1 : 0.4) - 0.28 * ibInhib, 0.35, 1.45);

    // Sensory stretch tolerance & ROM gain (deg)
    const viscoRelaxFrac = peakStress > 1e-3 && time <= holdSec ? clamp((peakStress - sigmaTotal) / Math.max(1e-3, peakStress - sigmaElastic), 0, 1) : time > holdSec ? clamp(1 - Math.exp(-holdSec / 16), 0, 1) : 0;
    const neuralGateFrac = clamp(0.65 * spindleAdapt + 0.55 * ibInhib + 0.3 * haLub, 0, 1.15);
    const romGain = m.romMaxGainDeg * clamp(0.55 * (1 - Math.exp(-Math.min(time, holdSec) / 14)) + 0.32 * haLub + 0.18 * ibInhib, 0, 1.12);

    // Microvascular perfusion & eNOS nitric oxide (Kruse & Scheuermann 2017; Hotta et al. 2018)
    const stretchRatio = strain / Math.max(0.01, m.targetStrain);
    // During hold, longitudinal tension compresses capillary lumen while endothelial shear/strain builds NO:
    const compressionFactor = clamp(1 - 0.52 * stretchRatio - 0.25 * isomActive, 0.22, 1.0);
    const noProduction = (0.055 * stretchRatio + 0.04 * isomActive) * (1 - noPool / 1.35);
    const noDecay = time > holdSec ? 0.042 * noPool : 0.008 * noPool;
    noPool = clamp(noPool + dt * (noProduction - noDecay), 0, 1.35);

    // Capillary flow Q/Q_ideal: pinched during stretch, then surges via NO vasodilation on release
    const releaseFactor = clamp(1 - stretchRatio, 0, 1);
    const hyperemiaBoost = releaseFactor * noPool * (m.hyperemiaPeak - 1.0) * 1.18;
    const restoredBaseline = baseFlow + (1.0 - baseFlow) * clamp(haLub * 0.85, 0, 1);
    const flow = compressionFactor * restoredBaseline + hyperemiaBoost;

    // Nociceptive metabolite washout (H+, lactate, bradykinin) driven by perfusion > 0.85
    const washRate = flow > 0.75 ? 0.048 * (flow - 0.55) : -0.004 * (0.75 - flow);
    metab = clamp(metab - dt * washRate * metab, 0.06, 1.0);

    out.t[i] = time;
    out.strain[i] = strain;
    out.crimpUncoiled[i] = crimp;
    out.stressTotal[i] = sigmaTotal;
    out.stressElastic[i] = sigmaElastic;
    out.stressViscoFast[i] = Math.max(0, q1);
    out.stressViscoSlow[i] = Math.max(0, q2);
    out.haViscosity[i] = haVisc;
    out.haLubrication[i] = haLub;
    out.spindleIa[i] = iaActivity;
    out.gtoIb[i] = gtoActivity;
    out.hReflex[i] = hReflex;
    out.toleranceGainDeg[i] = romGain;
    out.capillaryFlow[i] = flow;
    out.nitricOxide[i] = noPool;
    out.metaboliteLoad[i] = metab;
    out.sarcomereUm[i] = sRest + (sMax - sRest) * clamp(stretchRatio, 0, 1.15);

    if (sigmaTotal > peakStress && time <= holdSec) peakStress = sigmaTotal;
    if (Math.abs(time - holdSec) < dt * 0.6) endHoldStress = sigmaTotal;
    if (flow > peakHyperemia) peakHyperemia = flow;

    // Emit trace milestones at key physiological transitions
    if (!milestonesFired.has('crimp') && crimp >= 0.6) {
      milestonesFired.add('crimp');
      yield {
        t: 'milestone',
        id: 'crimp',
        step: i,
        time,
        title: 'Collagen crimp straighten (toe region)',
        detail: `Wavy perimysial collagen fibrils uncoil (${(crimp * 100).toFixed(0)}% straightened) before the stiff collagen backbone takes load.`,
      };
    }
    if (!milestonesFired.has('spindle-peak') && time >= 2.6) {
      milestonesFired.add('spindle-peak');
      yield {
        t: 'milestone',
        id: 'spindle-peak',
        step: i,
        time,
        title: 'Ia muscle-spindle burst peaks, then begins adapting',
        detail: `Dynamic Ia afferents fire on entry (Ia = ${iaActivity.toFixed(2)}); holding steady lets intrafusal endings adapt and presynaptic inhibition quiet the spinal H-reflex.`,
      };
    }
    if (!milestonesFired.has('fast-relax') && time >= Math.min(12, holdSec * 0.45)) {
      milestonesFired.add('fast-relax');
      const dropPct = peakStress > 0 ? ((peakStress - sigmaTotal) / peakStress) * 100 : 0;
      yield {
        t: 'milestone',
        id: 'fast-relax',
        step: i,
        time,
        title: 'Fast viscoelastic stress relaxation (titin & fluid shift)',
        detail: `Passive tension has already dropped ${dropPct.toFixed(0)}% from its entry peak as the fast Prony mode (τ₁ = ${m.tauFast} s) relaxes and fascial hyaluronan shear-thins.`,
      };
    }
    if (!milestonesFired.has('sweet-spot') && time >= Math.min(28, holdSec - 0.5)) {
      milestonesFired.add('sweet-spot');
      const dropPct = peakStress > 0 ? ((peakStress - sigmaTotal) / peakStress) * 100 : 0;
      yield {
        t: 'milestone',
        id: 'sweet-spot',
        step: i,
        time,
        title: '30-second sweet spot (Bandy & Irion knee)',
        detail: `At t = ${time.toFixed(0)} s, passive tension is down ${dropPct.toFixed(0)}%, H-reflex tone is suppressed to ${(hReflex * 100).toFixed(0)}%, and endothelial eNOS has primed the capillary bed with nitric oxide.`,
      };
    }
    if (!milestonesFired.has('hyperemia') && time >= holdSec + 2.2) {
      milestonesFired.add('hyperemia');
      yield {
        t: 'milestone',
        id: 'hyperemia',
        step: i,
        time,
        title: 'Post-stretch reactive hyperemia surge',
        detail: `Releasing mechanical capillary compression while eNOS nitric oxide holds arterioles open drives blood flow to ${flow.toFixed(2)}× ideal (${(flow / baseFlow).toFixed(2)}× pre-stretch), flushing stagnant H⁺ and bradykinin.`,
      };
    }

    yield { t: 'op', step: i, time, phase, viscoRelaxFrac, neuralGateFrac };
  }

  const summary = {
    stretchId: stretch.id,
    holdSec,
    mode,
    peakStressKPa: peakStress,
    endHoldStressKPa: endHoldStress,
    stressDropPct: peakStress > 0 ? ((peakStress - endHoldStress) / peakStress) * 100 : 0,
    peakHyperemiaRatio: peakHyperemia / baseFlow,
    metaboliteClearedPct: ((m.ischemiaIndex - out.metaboliteLoad[n - 1]) / m.ischemiaIndex) * 100,
    finalHaLubricationPct: out.haLubrication[n - 1] * 100,
    romGainDeg: out.toleranceGainDeg[Math.min(n - 1, Math.round(holdSec / dt))],
    ws: out,
  };
  yield { t: 'leave', kind: 'simulation', summary };
  return summary;
}

// Dose-response as a function of single-hold duration (0..90 s), grounded in
// two-mode viscoelastic relaxation (Taylor 1990) and the Bandy & Irion (1994)
// 15 s vs 30 s vs 60 s flexibility curve.
export function holdDurationResponse(holdSec, stretchOrId = 'iliopsoas') {
  const stretch = typeof stretchOrId === 'string' ? STRETCH_BY_ID[stretchOrId] || STRETCHES[0] : stretchOrId;
  const m = stretch.mechanics;
  const t = Math.max(0, holdSec);
  // Two-mode viscoelastic relaxation normalized to a 60 s reference hold
  const relaxRaw = (sec) => {
    const w1 = m.E1_kPa / (m.E1_kPa + m.E2_kPa);
    const w2 = m.E2_kPa / (m.E1_kPa + m.E2_kPa);
    return w1 * (1 - Math.exp(-sec / m.tauFast)) + w2 * (1 - Math.exp(-sec / m.tauSlow));
  };
  const ref60 = relaxRaw(60);
  const viscoFracOf60 = ref60 > 0 ? relaxRaw(t) / ref60 : 0;

  // Bandy & Irion (1994) sigmoidal/saturating ROM gain curve:
  // 15 s -> ~58%, 30 s -> ~90%, 60 s -> 100%
  const romRaw = (sec) => 1 - Math.exp(-((sec / 16.5) ** 1.25));
  const romFracOf60 = romRaw(t) / romRaw(60);

  // Fascial hyaluronan shear-thinning fraction
  const haLubFrac = 1 - Math.exp(-t / 13.0);

  // Endothelial NO priming for reactive hyperemia on release
  const hyperemiaPrimeFrac = 1 - Math.exp(-t / 15.0);

  return {
    holdSec: t,
    viscoFracOf60,
    romFracOf60,
    haLubFrac,
    hyperemiaPrimeFrac,
    romGainDeg: m.romMaxGainDeg * romFracOf60,
  };
}

// Taylor et al. (1990) repetitive stretching curve across sets 1..maxSets:
// Set 1 delivers ~68% of the 4-set cumulative stress relaxation, Set 2 ~84%,
// Set 3 ~93%, Set 4 ~98-100%.
export function repetitiveSetsResponse(numSets = 4, holdSec = 30, stretchOrId = 'iliopsoas') {
  const stretch = typeof stretchOrId === 'string' ? STRETCH_BY_ID[stretchOrId] || STRETCHES[0] : stretchOrId;
  const single = holdDurationResponse(holdSec, stretch);
  const sets = [];
  const lambda = 0.88; // decay rate per set (Taylor et al. 1990 Fig. 4)
  const asymp = 1 - Math.exp(-4 * lambda);
  for (let k = 1; k <= Math.max(1, numSets); k++) {
    const cumFracOf4 = Math.min(1.04, (1 - Math.exp(-k * lambda)) / asymp) * Math.min(1.05, single.viscoFracOf60 / 0.88);
    const prev = k === 1 ? 0 : sets[k - 2].cumBenefitPct;
    const cumBenefitPct = clamp(cumFracOf4 * 100, 0, 100);
    sets.push({
      set: k,
      cumBenefitPct,
      marginalGainPct: cumBenefitPct - prev,
      peakTensionRemainingPct: 100 - 42 * (cumBenefitPct / 100),
      romGainDeg: stretch.mechanics.romMaxGainDeg * (cumBenefitPct / 100),
    });
  }
  return sets;
}

// Compute the tangible whole-body & anatomical payoff of a micro-session of
// 1, 2, or N chosen stretches.
export function evaluateMicroSession(selectedIds, { holdSec = 30, sets = 1 } = {}) {
  const uniqueIds = [...new Set((selectedIds || []).filter((id) => STRETCH_BY_ID[id]))];
  const stretches = uniqueIds.map((id) => STRETCH_BY_ID[id]);
  const totalTimeSec = stretches.length * holdSec * sets;

  // Individual stretch responses
  const perStretch = stretches.map((s) => {
    const dur = holdDurationResponse(holdSec, s);
    const setCurve = repetitiveSetsResponse(sets, holdSec, s);
    const setFactor = setCurve[setCurve.length - 1].cumBenefitPct / 100;
    const eff = clamp(0.55 * dur.romFracOf60 + 0.45 * setFactor, 0, 1.05);
    return {
      id: s.id,
      name: s.name,
      short: s.short,
      region: s.region,
      effectiveness: eff,
      romGainDeg: s.mechanics.romMaxGainDeg * eff,
      stressDropPct: 38 * eff,
      hyperemiaPeak: 1 + (s.mechanics.hyperemiaPeak - 1) * dur.hyperemiaPrimeFrac,
      haLubPct: dur.haLubFrac * 100,
      pelvicTiltDeltaDeg: s.mechanics.pelvicTiltDeltaDeg * eff,
      lumbarLoadDeltaN: s.mechanics.lumbarLoadDeltaN * eff,
      cervicalMomentDeltaNm: s.mechanics.cervicalMomentDeltaNm * eff,
      scapularTiltDeltaDeg: s.mechanics.scapularTiltDeltaDeg * eff,
      ankleDorsiflexDeltaDeg: s.mechanics.ankleDorsiflexDeltaDeg * eff,
      downstreamRelief: s.downstreamRelief.map((d) => ({
        ...d,
        effectiveDropPct: Math.round(d.loadDropPct * eff),
      })),
    };
  });

  // Whole-body postural bottleneck relief (Pareto diminishing returns across kinetic hubs)
  const rawLeverageSum = perStretch.reduce((acc, p) => acc + STRETCH_BY_ID[p.id].leverageScore * p.effectiveness, 0);
  // Concave saturation: 1 top stretch -> ~42%, 2 top stretches -> ~64%, 3 stretches -> ~78%
  const wholeBodyReliefPct = stretches.length === 0 ? 0 : Math.min(98, 100 * (1 - Math.exp(-2.05 * rawLeverageSum)));

  const posture = solvePostureChain(uniqueIds, { holdSec, sets });

  return {
    count: stretches.length,
    totalTimeSec,
    holdSec,
    sets,
    wholeBodyReliefPct,
    perStretch,
    posture,
  };
}

// Segmental 2-D sagittal posture & joint-torque equilibrium solver
// (Ankle -> Knee -> Pelvis -> Lumbar L4-L5 -> Thorax -> Scapula -> Cervical C7 -> Head).
// Compares a stiff desk-bound baseline against the state after performing `selectedIds`.
export function solvePostureChain(selectedIds = [], { holdSec = 30, sets = 1 } = {}) {
  // Stiff desk-posture baseline:
  // - Anterior pelvic tilt: 14.5 deg (neutral is ~9 deg)
  // - L4-L5 compressive/shear disc & facet load: 620 N
  // - Thoracic kyphotic offset & scapular anterior tilt: 15.0 deg
  // - Cervical C7 forward-head flexion moment: 14.2 N*m
  // - Ankle dorsiflexion range: 9.5 deg
  const base = {
    pelvicTiltDeg: 14.5,
    lumbarLoadN: 620,
    scapularTiltDeg: 15.0,
    cervicalMomentNm: 14.2,
    ankleDorsiflexDeg: 9.5,
  };

  let dPelvis = 0;
  let dLumbar = 0;
  let dScapula = 0;
  let dCervical = 0;
  let dAnkle = 0;

  const uniqueIds = [...new Set((selectedIds || []).filter((id) => STRETCH_BY_ID[id]))];
  for (const id of uniqueIds) {
    const s = STRETCH_BY_ID[id];
    const dur = holdDurationResponse(holdSec, s);
    const setCurve = repetitiveSetsResponse(sets, holdSec, s);
    const eff = clamp(0.55 * dur.romFracOf60 + 0.45 * (setCurve[setCurve.length - 1].cumBenefitPct / 100), 0, 1.05);
    dPelvis += s.mechanics.pelvicTiltDeltaDeg * eff;
    dLumbar += s.mechanics.lumbarLoadDeltaN * eff;
    dScapula += s.mechanics.scapularTiltDeltaDeg * eff;
    dCervical += s.mechanics.cervicalMomentDeltaNm * eff;
    dAnkle += s.mechanics.ankleDorsiflexDeltaDeg * eff;
  }

  // Regional interdependence coupling:
  // Correcting anterior pelvic tilt automatically reduces compensatory thoracic/cervical forward lean by ~15%.
  dCervical += 0.22 * dPelvis;

  const after = {
    pelvicTiltDeg: clamp(base.pelvicTiltDeg + dPelvis, 8.5, 16.0),
    lumbarLoadN: clamp(base.lumbarLoadN + dLumbar, 340, 650),
    scapularTiltDeg: clamp(base.scapularTiltDeg + dScapula, 7.5, 16.0),
    cervicalMomentNm: clamp(base.cervicalMomentNm + dCervical, 6.2, 15.0),
    ankleDorsiflexDeg: clamp(base.ankleDorsiflexDeg + dAnkle, 9.0, 18.5),
  };

  // Compute 2-D sagittal joint coordinates (normalized [0,1]x[0,1], y up) for both baseline & released
  const buildChain = (state) => {
    const ankle = { x: 0.48, y: 0.10, label: 'Ankle (talocrural)' };
    const shinAngle = ((90 - (state.ankleDorsiflexDeg - 9.5) * 0.9) * Math.PI) / 180;
    const knee = {
      x: ankle.x + 0.19 * Math.cos(shinAngle),
      y: ankle.y + 0.19 * Math.sin(shinAngle),
      label: 'Knee',
    };
    const thighAngle = ((93 + (state.pelvicTiltDeg - 9.0) * 0.6) * Math.PI) / 180;
    const hip = {
      x: knee.x + 0.20 * Math.cos(thighAngle),
      y: knee.y + 0.20 * Math.sin(thighAngle),
      label: 'Pelvis & hip',
    };
    const lumbarLeanDeg = (state.pelvicTiltDeg - 9.0) * 1.45;
    const lumbarAngle = ((90 - lumbarLeanDeg) * Math.PI) / 180;
    const lumbar = {
      x: hip.x + 0.14 * Math.cos(lumbarAngle),
      y: hip.y + 0.14 * Math.sin(lumbarAngle),
      label: 'L4–L5 lumbar',
    };
    const thoraxLeanDeg = (state.scapularTiltDeg - 8.0) * 1.3;
    const thoraxAngle = ((90 + thoraxLeanDeg) * Math.PI) / 180;
    const thorax = {
      x: lumbar.x + 0.15 * Math.cos(thoraxAngle),
      y: lumbar.y + 0.15 * Math.sin(thoraxAngle),
      label: 'T4 thorax & scapula',
    };
    const headForward = (state.cervicalMomentNm - 6.5) * 0.0085;
    const head = {
      x: thorax.x - headForward,
      y: thorax.y + 0.13,
      label: 'C0–C2 cranium',
    };
    return { ankle, knee, hip, lumbar, thorax, head };
  };

  return {
    base,
    after,
    deltas: {
      pelvicTiltDeg: after.pelvicTiltDeg - base.pelvicTiltDeg,
      lumbarLoadN: after.lumbarLoadN - base.lumbarLoadN,
      scapularTiltDeg: after.scapularTiltDeg - base.scapularTiltDeg,
      cervicalMomentNm: after.cervicalMomentNm - base.cervicalMomentNm,
      ankleDorsiflexDeg: after.ankleDorsiflexDeg - base.ankleDorsiflexDeg,
    },
    chainBase: buildChain(base),
    chainAfter: buildChain(after),
  };
}

// Simulate 28 days of a brief consistent micro-habit (e.g. 2 stretches x 30 s,
// 6 days/week) vs an "all-or-nothing" binge (e.g. 20 min once every 10 days).
// Tracks daily fascial mobility + chronic serial sarcomerogenesis (Thomas et al.
// 2018; Wisdom et al. 2015).
export function simulateWeeklyHabit({
  daysPerWeek = 6,
  stretchesPerDay = 2,
  holdSec = 30,
  totalDays = 28,
} = {}) {
  const days = new Float64Array(totalDays + 1);
  const microMobility = new Float64Array(totalDays + 1);
  const microSarcomere = new Float64Array(totalDays + 1);
  const bingeMobility = new Float64Array(totalDays + 1);
  const bingeSarcomere = new Float64Array(totalDays + 1);

  let mAcute = 0.15;
  let mStruct = 0;
  let bAcute = 0.15;
  let bStruct = 0;

  const singleDose = holdDurationResponse(holdSec).romFracOf60 * (1 - Math.exp(-0.75 * stretchesPerDay));

  for (let d = 0; d <= totalDays; d++) {
    days[d] = d;
    if (d > 0) {
      const dayOfWeek = (d - 1) % 7;
      const didMicro = dayOfWeek < daysPerWeek;
      // Acute viscoelastic + fascial HA fluidity decays over ~36-48 hours without movement
      mAcute *= 0.68;
      if (didMicro) {
        mAcute = clamp(mAcute + 0.58 * singleDose, 0, 0.95);
        // Chronic mechanotransduction (sarcomerogenesis + collagen remodeling)
        // compounds whenever daily dose crosses threshold (Thomas et al. 2018)
        mStruct = clamp(mStruct + 0.032 * singleDose * (1 - mStruct / 1.0), 0, 1.0);
      } else {
        mStruct *= 0.992;
      }

      // All-or-nothing perfectionist: waits for a long 20-min session on day 1, 11, 21
      const didBinge = d === 1 || d === 11 || d === 21;
      bAcute *= 0.68;
      if (didBinge) {
        bAcute = 0.88;
        bStruct = clamp(bStruct + 0.055 * (1 - bStruct / 1.0), 0, 1.0);
      } else {
        // Without frequent stimulus, newly added serial sarcomeres regress slowly
        bStruct *= 0.965;
      }
    }
    microMobility[d] = 100 * clamp(0.52 * mAcute + 0.58 * mStruct, 0, 1.0);
    microSarcomere[d] = 100 * mStruct;
    bingeMobility[d] = 100 * clamp(0.52 * bAcute + 0.58 * bStruct, 0, 1.0);
    bingeSarcomere[d] = 100 * bStruct;
  }

  const weeklyMinutes = (daysPerWeek * stretchesPerDay * holdSec) / 60;
  return {
    days,
    microMobility,
    microSarcomere,
    bingeMobility,
    bingeSarcomere,
    weeklyMinutes,
    finalMicroMobilityPct: microMobility[totalDays],
    finalBingeMobilityPct: bingeMobility[totalDays],
    finalMicroSarcomerePct: microSarcomere[totalDays],
    finalBingeSarcomerePct: bingeSarcomere[totalDays],
  };
}
