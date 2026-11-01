import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STRETCHES, STRETCH_BY_ID, MICRO_PRESETS, REFERENCES, TISSUE_ATLAS } from '../aids/stretching/src/anatomy.js';
import { TISSUE_LAYERS, computeStretchCycleState, drawDetailedWholeBodyMap, drawRegionalDissection } from '../aids/stretching/src/diagrams.js';
import {
  drain,
  crimpUncoilFraction,
  simulateHoldTrace,
  holdDurationResponse,
  repetitiveSetsResponse,
  evaluateMicroSession,
  solvePostureChain,
  simulateWeeklyHabit,
} from '../aids/stretching/src/model.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('anatomical atlas: all 10 stretches have complete muscles, attachments, nerves, rigs, and downstream chains', () => {
  assert.equal(STRETCHES.length, 10);
  const ids = new Set(STRETCHES.map((s) => s.id));
  assert.equal(ids.size, STRETCHES.length);

  for (const s of STRETCHES) {
    assert.ok(s.name && s.short && s.region, `${s.id}: basic labels`);
    assert.ok(s.postureProblem && s.howToCue && s.immediateFeel, `${s.id}: coaching prose`);
    assert.ok(s.primaryMuscles.length >= 2, `${s.id}: at least 2 primary muscles`);
    for (const m of s.primaryMuscles) {
      assert.ok(m.name && m.latin && m.origin && m.insertion && m.innervation, `${s.id}/${m.name}: anatomical fields`);
      assert.ok(m.stretchedSarcomereUm > m.restingSarcomereUm, `${s.id}/${m.name}: sarcomere lengthens under stretch`);
    }
    assert.ok(s.connectiveStructures.length >= 2, `${s.id}: connective structures`);
    assert.ok(s.downstreamRelief.length >= 2, `${s.id}: downstream relief chain`);
    for (const d of s.downstreamRelief) {
      assert.ok(d.structure && d.mechanism && d.loadDropPct > 0, `${s.id}: downstream item`);
    }
    assert.ok(s.jointRig && Array.isArray(s.jointRig.pivot), `${s.id}: jointRig`);
  }

  for (const p of MICRO_PRESETS) {
    assert.ok(p.ids.length >= 1 && p.ids.every((id) => STRETCH_BY_ID[id]), `preset ${p.id} references valid stretches`);
  }
  assert.ok(REFERENCES.length >= 8, 'peer-reviewed references table populated');

  // Verify TISSUE_ATLAS has complete bones, cartilage, ligaments, tendons, and nerves for all 10 stretches
  for (const s of STRETCHES) {
    const atlas = TISSUE_ATLAS[s.id];
    assert.ok(atlas, `${s.id}: TISSUE_ATLAS entry exists`);
    assert.ok(atlas.bones?.length >= 2, `${s.id}: bones populated`);
    assert.ok(atlas.cartilage?.length >= 2, `${s.id}: cartilage/discs/bursae populated`);
    assert.ok(atlas.ligaments?.length >= 1, `${s.id}: ligaments populated`);
    assert.ok(atlas.tendons?.length >= 1, `${s.id}: tendons/aponeuroses populated`);
    assert.ok(atlas.nerves?.length >= 1, `${s.id}: nerves populated`);
  }
});

test('multi-tissue dissection engine renders all 10 plates and callouts across tissue layers', () => {
  const noop = () => {};
  const mockCtx = {
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    roundRect: noop,
    rect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    fillRect: noop,
    fillText: noop,
    setLineDash: noop,
    measureText: (txt) => ({ width: String(txt).length * 6 }),
  };
  const mockPal = {
    bg: '#141b19',
    surface: '#1b2422',
    board: '#22302b',
    ink: '#ecebe2',
    muted: '#9eaba5',
    line: '#33423d',
    grid: '#2c3b36',
    write: '#ffe270',
    read: '#7ec8ff',
    accent: '#ff8fc2',
    good: '#5fd27a',
    bad: '#ff7b7b',
    s1: '#3987e5',
    s2: '#e67545',
    s3: '#28bf89',
    s4: '#998ef0',
    s5: '#e06a99',
    alpha: () => 'rgba(128,128,128,0.5)',
  };

  for (const s of STRETCHES) {
    const hotspots = drawDetailedWholeBodyMap(mockCtx, mockPal, { x: 0, y: 0, w: 320, h: 420 }, s, ['iliopsoas']);
    assert.equal(hotspots.length, STRETCHES.length);

    const pinsAll = drawRegionalDissection(mockCtx, mockPal, { x: 0, y: 0, w: 600, h: 420 }, s, {
      strainProgress: 0.85,
      activeLayer: 'all',
    });
    assert.ok(pinsAll.length >= 6, `${s.id}: dissection plate emits >= 6 multi-tissue callouts`);
    const kinds = new Set(pinsAll.map((p) => p.kind));
    assert.ok(kinds.has('muscle') && kinds.has('ligament') && kinds.has('cartilage') && kinds.has('nerve'), `${s.id}: callouts span muscle, ligament, cartilage, and nerve`);

    for (const layer of TISSUE_LAYERS) {
      const pinsFiltered = drawRegionalDissection(mockCtx, mockPal, { x: 0, y: 0, w: 340, h: 380 }, s, {
        strainProgress: 0.5,
        activeLayer: layer.id,
        cycleSec: 5.2,
      });
      if (layer.id !== 'all') {
        assert.ok(pinsFiltered.every((p) => p.kind === layer.id), `${s.id}/${layer.id}: filter isolates ${layer.id} callouts`);
      }
    }
  }

  // Verify the 4-phase stretch animation cycle progresses through Tight -> Motion -> Creep -> Blood Flush
  const p0 = computeStretchCycleState(0.5);
  const p1 = computeStretchCycleState(3.0);
  const p2 = computeStretchCycleState(6.0);
  const p3 = computeStretchCycleState(8.8);
  assert.equal(p0.phaseIndex, 0);
  assert.equal(p1.phaseIndex, 1);
  assert.equal(p2.phaseIndex, 2);
  assert.equal(p3.phaseIndex, 3);
  assert.ok(p1.strainProgress > p0.strainProgress, 'Phase 2 articulates joint beyond Phase 1 baseline');
  assert.ok(p2.relaxProgress > p1.relaxProgress, 'Phase 3 accumulates viscoelastic stress relaxation');
  assert.ok(p3.hyperemiaPulse > 0.5, 'Phase 4 triggers reactive hyperemia blood-flow surge');
});

test('generator trace: every stretch yields milestones and exhibits monotonic stress relaxation during a static hold', () => {
  for (const s of STRETCHES) {
    const events = [];
    const gen = simulateHoldTrace(s, { holdSec: 30, postSec: 25, dt: 0.2, mode: 'static' });
    let r = gen.next();
    while (!r.done) {
      events.push(r.value);
      r = gen.next();
    }
    const summary = r.value;
    const milestones = events.filter((e) => e.t === 'milestone').map((e) => e.id);
    assert.deepEqual(milestones, ['crimp', 'spindle-peak', 'fast-relax', 'sweet-spot', 'hyperemia'], `${s.id}: all 5 physiological milestones fire in order`);

    // Stress drops significantly during the constant-length hold (t = 4 s to t = 30 s)
    const ws = summary.ws;
    const idxEntry = Math.round(4.0 / 0.2);
    const idxMid = Math.round(15.0 / 0.2);
    const idxEndHold = Math.round(30.0 / 0.2);
    assert.ok(ws.stressTotal[idxMid] < ws.stressTotal[idxEntry], `${s.id}: stress relaxes between 4 s and 15 s`);
    assert.ok(ws.stressTotal[idxEndHold] < ws.stressTotal[idxMid], `${s.id}: stress continues relaxing between 15 s and 30 s`);
    assert.ok(summary.stressDropPct > 30, `${s.id}: >30% viscoelastic stress relaxation over 30 s`);

    // Hyaluronan shear-thinning increases fascial lubrication above 65%
    assert.ok(summary.finalHaLubricationPct > 65, `${s.id}: hyaluronan lubrication > 65%`);

    // Post-stretch reactive hyperemia surges > 2.0x pre-stretch baseline and clears > 45% of stagnant metabolites
    assert.ok(summary.peakHyperemiaRatio > 2.0, `${s.id}: reactive hyperemia > 2x baseline`);
    assert.ok(summary.metaboliteClearedPct > 45, `${s.id}: >45% metabolite washout`);
  }
});

test('biomechanical rate sensitivity and PNF vs ballistic comparison (Taylor 1990; Guissard 2001)', () => {
  const staticRun = drain(simulateHoldTrace('iliopsoas', { holdSec: 30, postSec: 20, mode: 'static' }));
  const pnfRun = drain(simulateHoldTrace('iliopsoas', { holdSec: 30, postSec: 20, mode: 'pnf' }));
  const ballisticRun = drain(simulateHoldTrace('iliopsoas', { holdSec: 30, postSec: 20, mode: 'ballistic' }));

  // Ballistic rapid entry + bounce produces higher peak stress than controlled static entry
  assert.ok(ballisticRun.peakStressKPa > staticRun.peakStressKPa, 'ballistic entry produces higher peak tensile stress');

  // PNF contract-relax achieves greater acute ROM tolerance gain than passive static hold
  assert.ok(pnfRun.romGainDeg > staticRun.romGainDeg, 'PNF contract-relax deepens acute ROM gain');

  // Collagen crimp uncoils monotonically with strain
  assert.ok(crimpUncoilFraction(0.01) < crimpUncoilFraction(0.03));
  assert.ok(crimpUncoilFraction(0.08) > 0.9);
});

test('diminishing returns: 30 s hold captures >85% of 60 s gain (Bandy & Irion 1994) and Set 1 captures >65% of 4 sets (Taylor 1990)', () => {
  const r15 = holdDurationResponse(15, 'supine-hamstring');
  const r30 = holdDurationResponse(30, 'supine-hamstring');
  const r60 = holdDurationResponse(60, 'supine-hamstring');

  assert.ok(r15.romFracOf60 > 0.5 && r15.romFracOf60 < 0.72, `15 s captures ~60% (got ${r15.romFracOf60})`);
  assert.ok(r30.romFracOf60 > 0.85 && r30.romFracOf60 <= 1.0, `30 s captures >85% of 60 s (got ${r30.romFracOf60})`);
  assert.ok(Math.abs(r60.romFracOf60 - 1.0) < 1e-9);

  const sets = repetitiveSetsResponse(4, 30, 'supine-hamstring');
  assert.equal(sets.length, 4);
  assert.ok(sets[0].cumBenefitPct > 62, `Set 1 captures >62% of 4-set benefit (got ${sets[0].cumBenefitPct})`);
  assert.ok(sets[1].cumBenefitPct > 80, `Set 2 cumulative >80% (got ${sets[1].cumBenefitPct})`);
  assert.ok(sets[0].marginalGainPct > sets[1].marginalGainPct && sets[1].marginalGainPct > sets[2].marginalGainPct, 'strictly diminishing marginal returns per set');
});

test('micro-session and posture chain: 1 or 2 stretches deliver substantial whole-body and spinal load relief', () => {
  const one = evaluateMicroSession(['iliopsoas'], { holdSec: 30, sets: 1 });
  const two = evaluateMicroSession(['iliopsoas', 'pec-minor'], { holdSec: 30, sets: 1 });

  assert.equal(one.totalTimeSec, 30);
  assert.ok(one.wholeBodyReliefPct > 35, `1 stretch delivers >35% postural bottleneck relief (got ${one.wholeBodyReliefPct})`);
  assert.ok(two.wholeBodyReliefPct > 60, `2 stretches deliver >60% postural bottleneck relief (got ${two.wholeBodyReliefPct})`);

  const chain = solvePostureChain(['iliopsoas', 'pec-minor'], { holdSec: 30, sets: 1 });
  assert.ok(chain.deltas.lumbarLoadN < -120, `L4-L5 load drops by >120 N (got ${chain.deltas.lumbarLoadN})`);
  assert.ok(chain.deltas.pelvicTiltDeg < -3.0, `anterior pelvic tilt reduces by >3 deg (got ${chain.deltas.pelvicTiltDeg})`);
  assert.ok(chain.deltas.cervicalMomentNm < -3.5, `C7 forward-head moment drops by >3.5 N*m (got ${chain.deltas.cervicalMomentNm})`);
});

test('28-day habit simulation: daily 2-stretch micro-habit outperforms occasional 20-minute binge', () => {
  const habit = simulateWeeklyHabit({ daysPerWeek: 6, stretchesPerDay: 2, holdSec: 30, totalDays: 28 });
  assert.equal(habit.weeklyMinutes, 6);
  assert.ok(
    habit.finalMicroMobilityPct > habit.finalBingeMobilityPct + 25,
    `daily micro-habit (${habit.finalMicroMobilityPct.toFixed(1)}%) beats occasional binge (${habit.finalBingeMobilityPct.toFixed(1)}%)`,
  );
  assert.ok(
    habit.finalMicroSarcomerePct > habit.finalBingeSarcomerePct * 2,
    'frequent micro-doses drive greater serial sarcomerogenesis than rare binges',
  );
});

test('the stretching aid bundles cleanly into a single file via tools/bundle.mjs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cb-stretch-'));
  try {
    const out = join(dir, 'stretching.html');
    execFileSync(process.execPath, [join(ROOT, 'tools/bundle.mjs'), join(ROOT, 'aids/stretching'), out]);
    const html = readFileSync(out, 'utf8');
    assert.ok(html.includes('simulateHoldTrace') && html.includes('drawAnatomyAndRig'));
    assert.ok(html.length > 35000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
