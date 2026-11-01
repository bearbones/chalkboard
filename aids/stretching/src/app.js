// Interactive wiring for the stretching aid.
// Connects the Micro-Session Builder, Multi-Tissue Anatomical Dissection &
// Lever Rig, Live 4-Layer Tissue Microscope (driven by `simulateHoldTrace`),
// and Diminishing-Returns / Posture-Chain visualisers.

import { STRETCHES, STRETCH_BY_ID, MICRO_PRESETS, REFERENCES, TISSUE_ATLAS } from './anatomy.js';
import { simulateHoldTrace, holdDurationResponse, evaluateMicroSession, simulateWeeklyHabit } from './model.js';
import { readPalette, drawAnatomyAndRig, drawTissueMicroscope, drawHoldCurves, drawDoseResponsePlots, drawPostureChain } from './canvas.js';
import { TISSUE_LAYERS, TISSUE_BADGE } from './diagrams.js';

const $ = (id) => document.getElementById(id);

const ui = {
  themeBtn: $('themeBtn'),
  presetButtons: $('presetButtons'),
  stretchChips: $('stretchChips'),
  holdSec: $('holdSec'),
  holdSecOut: $('holdSecOut'),
  setsSelect: $('setsSelect'),
  daysSelect: $('daysSelect'),
  presetWhy: $('presetWhy'),
  statTime: $('statTime'),
  statTimeSub: $('statTimeSub'),
  statBodyRelief: $('statBodyRelief'),
  statBodySub: $('statBodySub'),
  statHoldEff: $('statHoldEff'),
  statHoldSub: $('statHoldSub'),
  statSpineDrop: $('statSpineDrop'),
  statSpineSub: $('statSpineSub'),
  statHyperemia: $('statHyperemia'),
  statHyperemiaSub: $('statHyperemiaSub'),
  scenario: $('scenario'),
  strainSlider: $('strainSlider'),
  strainOut: $('strainOut'),
  toggleInSessionBtn: $('toggleInSessionBtn'),
  layerChips: $('layerChips'),
  pinDetailBox: $('pinDetailBox'),
  anatTitle: $('anatTitle'),
  anatProblem: $('anatProblem'),
  anatCue: $('anatCue'),
  anatFeel: $('anatFeel'),
  muscleList: $('muscleList'),
  tendonList: $('tendonList'),
  ligamentList: $('ligamentList'),
  boneList: $('boneList'),
  cartilageList: $('cartilageList'),
  nerveList: $('nerveList'),
  reliefList: $('reliefList'),
  playHoldBtn: $('playHoldBtn'),
  stepMilestoneBtn: $('stepMilestoneBtn'),
  resetHoldBtn: $('resetHoldBtn'),
  field: $('field'),
  timeScrubber: $('timeScrubber'),
  timeOut: $('timeOut'),
  milestoneBox: $('milestoneBox'),
  anatomyCanvas: $('anatomyCanvas'),
  microscopeCanvas: $('microscopeCanvas'),
  curvesCanvas: $('curvesCanvas'),
  doseCanvas: $('doseCanvas'),
  postureCanvas: $('postureCanvas'),
  refsList: $('refsList'),
};

export const state = {
  activeStretchId: 'iliopsoas',
  selectedIds: ['iliopsoas', 'pec-minor'],
  activePresetId: 'two-posture',
  holdSec: 30,
  sets: 1,
  daysPerWeek: 6,
  mode: 'static',
  strainProgress: 0.82,
  activeLayer: 'all',
  selectedPinIndex: 0,
  ws: null,
  milestones: [],
  stepIdx: 140,
  playing: false,
  lastRaf: 0,
  bodyHotspots: [],
  calloutPins: [],
};

let pal = readPalette(document.documentElement);

// ---- Theme Toggle -----------------------------------------------------------
function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme');
  const isDark = cur ? cur === 'dark' : window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const next = isDark ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  pal = readPalette(document.documentElement);
  renderAll();
}
ui.themeBtn?.addEventListener('click', toggleTheme);
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  pal = readPalette(document.documentElement);
  renderAll();
});

// ---- Populate Controls & References -----------------------------------------
for (const s of STRETCHES) {
  ui.scenario.append(new Option(`#${s.priorityRank} · ${s.name}`, s.id));
}

function buildPresetsAndChips() {
  ui.presetButtons.replaceChildren(
    ...MICRO_PRESETS.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.preset = p.id;
      b.setAttribute('aria-pressed', String(p.id === state.activePresetId));
      b.textContent = p.short;
      b.title = p.name;
      b.addEventListener('click', () => {
        state.activePresetId = p.id;
        state.selectedIds = [...p.ids];
        state.activeStretchId = p.ids[0];
        state.selectedPinIndex = 0;
        ui.scenario.value = state.activeStretchId;
        rebuildSimulation();
        syncControls();
        renderAll();
      });
      return b;
    }),
  );

  ui.stretchChips.replaceChildren(
    ...STRETCHES.map((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.id = s.id;
      b.setAttribute('aria-pressed', String(state.selectedIds.includes(s.id)));
      const rankSpan = document.createElement('span');
      rankSpan.className = 'rank';
      rankSpan.textContent = `#${s.priorityRank}`;
      const labelSpan = document.createElement('span');
      labelSpan.textContent = s.short;
      b.append(rankSpan, labelSpan);
      b.addEventListener('click', () => {
        toggleStretchInSession(s.id);
      });
      return b;
    }),
  );

  ui.layerChips.replaceChildren(
    ...TISSUE_LAYERS.map((layer) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.layer = layer.id;
      b.setAttribute('aria-pressed', String(layer.id === state.activeLayer));
      if (layer.id !== 'all') {
        const dot = document.createElement('i');
        dot.className = 'sw-dot';
        dot.style.background = `var(--${layer.token})`;
        b.append(dot);
      }
      const txt = document.createElement('span');
      txt.textContent = layer.label;
      b.append(txt);
      b.addEventListener('click', () => {
        state.activeLayer = layer.id;
        state.selectedPinIndex = 0;
        syncControls();
        renderAll();
      });
      return b;
    }),
  );
}

function populateReferences() {
  ui.refsList.replaceChildren(
    ...REFERENCES.map((r) => {
      const li = document.createElement('li');
      const cite = document.createElement('b');
      cite.textContent = `${r.authors} (${r.year}). `;
      const title = document.createElement('i');
      title.textContent = `${r.title}. `;
      const j = document.createElement('span');
      j.textContent = `${r.journal}. — ${r.finding}`;
      li.append(cite, title, j);
      return li;
    }),
  );
}

function toggleStretchInSession(id) {
  state.activePresetId = '';
  if (state.selectedIds.includes(id)) {
    if (state.selectedIds.length > 1) {
      state.selectedIds = state.selectedIds.filter((x) => x !== id);
    }
  } else {
    state.selectedIds = [...state.selectedIds, id];
  }
  state.activeStretchId = id;
  state.selectedPinIndex = 0;
  ui.scenario.value = id;
  rebuildSimulation();
  syncControls();
  renderAll();
}

// ---- Drain Generator Simulation for the Active Stretch ----------------------
function rebuildSimulation() {
  const stretch = STRETCH_BY_ID[state.activeStretchId] || STRETCHES[0];
  const postSec = 25;
  const dt = 0.2;
  const gen = simulateHoldTrace(stretch, {
    holdSec: state.holdSec,
    postSec,
    dt,
    mode: state.mode,
  });
  const milestones = [];
  let res = gen.next();
  while (!res.done) {
    const ev = res.value;
    if (ev && ev.t === 'milestone') milestones.push(ev);
    res = gen.next();
  }
  state.ws = res.value.ws;
  state.milestones = milestones;
  const maxTime = state.holdSec + postSec;
  ui.timeScrubber.max = String(maxTime);
  const targetStep = Math.min(state.ws.n - 1, Math.round(Math.min(state.holdSec - 1, 28) / dt));
  state.stepIdx = Math.max(0, targetStep);
  ui.timeScrubber.value = String(state.ws.t[state.stepIdx]);
  ui.timeOut.textContent = `${state.ws.t[state.stepIdx].toFixed(1)} s`;
}

function syncControls() {
  for (const b of ui.presetButtons.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.preset === state.activePresetId));
  }
  for (const b of ui.stretchChips.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(state.selectedIds.includes(b.dataset.id)));
  }
  for (const b of ui.layerChips.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.layer === state.activeLayer));
  }
  const inSess = state.selectedIds.includes(state.activeStretchId);
  ui.toggleInSessionBtn.textContent = inSess ? '✓ In micro-session' : '+ Add to micro-session';
  ui.toggleInSessionBtn.className = inSess ? 'btn primary' : 'btn';
  ui.holdSecOut.textContent = `${state.holdSec} s`;
  ui.strainOut.textContent = `${Math.round(state.strainProgress * 100)}%`;
}

// ---- Render Inspector & Dashboard Text --------------------------------------
function renderMicroSummary() {
  const evalRes = evaluateMicroSession(state.selectedIds, {
    holdSec: state.holdSec,
    sets: state.sets,
  });
  const activeStretch = STRETCH_BY_ID[state.activeStretchId] || STRETCHES[0];
  const holdResp = holdDurationResponse(state.holdSec, activeStretch);

  const preset = MICRO_PRESETS.find((p) => p.id === state.activePresetId);
  if (preset) {
    ui.presetWhy.innerHTML = `<b>${preset.name}:</b> ${preset.whyItWorks}`;
  } else {
    const names = state.selectedIds.map((id) => STRETCH_BY_ID[id]?.short).join(' + ');
    ui.presetWhy.innerHTML = `<b>Custom micro-session (${state.selectedIds.length} ${state.selectedIds.length === 1 ? 'stretch' : 'stretches'} · ${evalRes.totalTimeSec} s total):</b> ${names}. Captures <b>${evalRes.wholeBodyReliefPct.toFixed(0)}%</b> of whole-body postural bottleneck relief and unloads L4–L5 by <b>${Math.abs(evalRes.posture.deltas.lumbarLoadN).toFixed(0)} N</b>.`;
  }

  ui.statTime.textContent = evalRes.totalTimeSec >= 60
    ? `${(evalRes.totalTimeSec / 60).toFixed(1).replace(/\.0$/, '')} min (${evalRes.totalTimeSec} s)`
    : `${evalRes.totalTimeSec} s`;
  ui.statTimeSub.textContent = `${evalRes.count} ${evalRes.count === 1 ? 'stretch' : 'stretches'} × ${state.holdSec} s × ${state.sets} ${state.sets === 1 ? 'set' : 'sets'}`;

  ui.statBodyRelief.textContent = `${evalRes.wholeBodyReliefPct.toFixed(0)}%`;
  ui.statBodySub.textContent = evalRes.count <= 2
    ? `From just ${evalRes.count} high-leverage ${evalRes.count === 1 ? 'hub' : 'hubs'}`
    : `Across ${evalRes.count} anatomical hubs`;

  const effPct = Math.min(100, holdResp.romFracOf60 * 100);
  ui.statHoldEff.textContent = `${effPct.toFixed(0)}%`;
  ui.statHoldSub.textContent = `${state.holdSec} s gives ${effPct.toFixed(0)}% of a 60 s hold`;

  const dL = Math.abs(evalRes.posture.deltas.lumbarLoadN);
  const dC = Math.abs(evalRes.posture.deltas.cervicalMomentNm);
  ui.statSpineDrop.textContent = dL >= 15 ? `−${dL.toFixed(0)} N` : `−${dC.toFixed(1)} N·m`;
  ui.statSpineSub.textContent = `L4–L5 −${dL.toFixed(0)} N · C7 −${dC.toFixed(1)} N·m`;

  const maxHyp = evalRes.perStretch.reduce((m, s) => Math.max(m, s.hyperemiaPeak), 2.3);
  ui.statHyperemia.textContent = `${maxHyp.toFixed(2)}×`;
  ui.statHyperemiaSub.textContent = 'Capillary washout on release';

  return evalRes;
}

function renderAnatomyInspector() {
  const s = STRETCH_BY_ID[state.activeStretchId] || STRETCHES[0];
  const atlas = TISSUE_ATLAS[s.id] || TISSUE_ATLAS.iliopsoas;

  ui.anatTitle.textContent = `#${s.priorityRank} · ${s.name}`;
  ui.anatProblem.textContent = s.postureProblem;
  ui.anatCue.innerHTML = `<b>Biomechanical cue:</b> ${s.howToCue}`;
  ui.anatFeel.textContent = `What 30 seconds accomplishes: ${s.immediateFeel}`;

  ui.muscleList.replaceChildren(
    ...s.primaryMuscles.map((m) => {
      const card = document.createElement('div');
      card.className = 'muscle-card';
      const curSarc = m.restingSarcomereUm + (m.stretchedSarcomereUm - m.restingSarcomereUm) * state.strainProgress;
      card.innerHTML = `
        <h4>${m.name} <span class="latin">(${m.latin})</span></h4>
        <dl class="meta-dl">
          <dt>Origin</dt><dd>${m.origin}</dd>
          <dt>Insertion</dt><dd>${m.insertion}</dd>
          <dt>Nerve</dt><dd>${m.innervation}</dd>
          <dt>Sarcomere</dt><dd>${m.restingSarcomereUm.toFixed(2)} µm → <b>${curSarc.toFixed(2)} µm</b> (max ${m.stretchedSarcomereUm.toFixed(2)} µm)</dd>
        </dl>
      `;
      return card;
    }),
  );

  ui.tendonList.replaceChildren(
    ...atlas.tendons.map((t) => {
      const li = document.createElement('li');
      li.innerHTML = `<b>${t.name}</b> <span class="muted">(${t.junction})</span><br>${t.role}`;
      return li;
    }),
  );

  ui.ligamentList.replaceChildren(
    ...atlas.ligaments.map((l) => {
      const li = document.createElement('li');
      li.innerHTML = `<b>${l.name}</b> <span class="muted">(${l.attachments})</span><br>${l.role}`;
      return li;
    }),
  );

  ui.boneList.replaceChildren(
    ...atlas.bones.map((b) => {
      const li = document.createElement('li');
      li.innerHTML = `<b>${b.name}</b> <span class="muted">[${b.landmarks}]</span><br>${b.role}`;
      return li;
    }),
  );

  ui.cartilageList.replaceChildren(
    ...atlas.cartilage.map((c) => {
      const li = document.createElement('li');
      li.innerHTML = `<b>${c.name}</b> <span class="muted">(${c.kind})</span><br>${c.role}`;
      return li;
    }),
  );

  ui.nerveList.replaceChildren(
    ...atlas.nerves.map((n) => {
      const li = document.createElement('li');
      li.innerHTML = `<b>${n.name}</b> <span class="muted">[${n.roots}]</span><br>${n.role}`;
      return li;
    }),
  );

  ui.reliefList.replaceChildren(
    ...s.downstreamRelief.map((d) => {
      const li = document.createElement('li');
      li.innerHTML = `<b>${d.structure}</b> <span class="badge-drop">−${d.loadDropPct}% load</span><br>${d.mechanism}`;
      return li;
    }),
  );
}

function renderPinDetailBox() {
  const pins = state.calloutPins || [];
  if (!pins.length) {
    ui.pinDetailBox.textContent = 'Tap or hover any callout label on the dissection diagram to inspect its tissue layer and role.';
    return;
  }
  const activePin = pins.find((p) => p.index === state.selectedPinIndex) || pins[0];
  const badge = TISSUE_BADGE[activePin.kind] || TISSUE_BADGE.bone;
  ui.pinDetailBox.innerHTML = `<b>[${badge.tag}] ${activePin.label}:</b> ${activePin.detail} <span class="muted">(tap any callout pill on the dissection plate to inspect another structure)</span>`;
}

function renderMilestoneNarration() {
  if (!state.ws) return;
  const t = state.ws.t[state.stepIdx];
  let activeM = state.milestones[0];
  for (const m of state.milestones) {
    if (m.time <= t + 0.1) activeM = m;
  }
  const stress = state.ws.stressTotal[state.stepIdx];
  const flow = state.ws.capillaryFlow[state.stepIdx];
  const hRef = state.ws.hReflex[state.stepIdx];
  if (activeM) {
    ui.milestoneBox.innerHTML = `<b>t = ${t.toFixed(1)} s · ${activeM.title}:</b> ${activeM.detail} <span class="muted">(σ = ${stress.toFixed(1)} kPa · H-reflex = ${(hRef * 100).toFixed(0)}% · perfusion = ${flow.toFixed(2)}×)</span>`;
  }
}

function renderAnatomyCanvasOnly() {
  const stretch = STRETCH_BY_ID[state.activeStretchId] || STRETCHES[0];
  const { bodyHotspots, calloutPins } = drawAnatomyAndRig(ui.anatomyCanvas, pal, {
    stretch,
    selectedIds: state.selectedIds,
    strainProgress: state.strainProgress,
    activeLayer: state.activeLayer,
    selectedPinIndex: state.selectedPinIndex,
  });
  state.bodyHotspots = bodyHotspots;
  state.calloutPins = calloutPins;
  renderPinDetailBox();
}

function renderAll() {
  pal = readPalette(document.documentElement);
  const evalRes = renderMicroSummary();
  renderAnatomyInspector();
  renderMilestoneNarration();
  renderAnatomyCanvasOnly();

  const stretch = STRETCH_BY_ID[state.activeStretchId] || STRETCHES[0];
  if (state.ws) {
    drawTissueMicroscope(ui.microscopeCanvas, pal, {
      stretch,
      ws: state.ws,
      stepIdx: state.stepIdx,
      holdSec: state.holdSec,
    });
    drawHoldCurves(ui.curvesCanvas, pal, {
      ws: state.ws,
      stepIdx: state.stepIdx,
      holdSec: state.holdSec,
    });
  }

  const habitData = simulateWeeklyHabit({
    daysPerWeek: state.daysPerWeek,
    stretchesPerDay: state.selectedIds.length,
    holdSec: state.holdSec,
    totalDays: 28,
  });

  drawDoseResponsePlots(ui.doseCanvas, pal, {
    stretch,
    holdSec: state.holdSec,
    sets: state.sets,
    habitData,
  });

  drawPostureChain(ui.postureCanvas, pal, {
    posture: evalRes.posture,
  });
}

// ---- Playback & Milestone Stepping ------------------------------------------
function setPlaying(on) {
  state.playing = on;
  ui.playHoldBtn.textContent = on ? '❚❚ Pause' : '▶ Play hold';
  if (on) {
    if (state.stepIdx >= state.ws.n - 1) state.stepIdx = 0;
    state.lastRaf = performance.now();
    requestAnimationFrame(tickPlay);
  }
}

function tickPlay(now) {
  if (!state.playing) return;
  const dtReal = Math.min(0.1, (now - state.lastRaf) / 1000);
  state.lastRaf = now;
  const curT = state.ws.t[state.stepIdx] + dtReal * 4.0;
  const dtSim = state.ws.t[1] - state.ws.t[0] || 0.2;
  state.stepIdx = Math.min(state.ws.n - 1, Math.round(curT / dtSim));
  ui.timeScrubber.value = String(state.ws.t[state.stepIdx]);
  ui.timeOut.textContent = `${state.ws.t[state.stepIdx].toFixed(1)} s`;
  state.strainProgress = Math.min(1, state.ws.strain[state.stepIdx] / Math.max(0.05, (STRETCH_BY_ID[state.activeStretchId] || STRETCHES[0]).mechanics.targetStrain));
  ui.strainSlider.value = String(state.strainProgress.toFixed(2));
  ui.strainOut.textContent = `${Math.round(state.strainProgress * 100)}%`;

  renderMilestoneNarration();
  renderAnatomyCanvasOnly();
  const stretch = STRETCH_BY_ID[state.activeStretchId] || STRETCHES[0];
  drawTissueMicroscope(ui.microscopeCanvas, pal, {
    stretch,
    ws: state.ws,
    stepIdx: state.stepIdx,
    holdSec: state.holdSec,
  });
  drawHoldCurves(ui.curvesCanvas, pal, {
    ws: state.ws,
    stepIdx: state.stepIdx,
    holdSec: state.holdSec,
  });

  if (state.stepIdx >= state.ws.n - 1) {
    setPlaying(false);
    return;
  }
  requestAnimationFrame(tickPlay);
}

function stepToNextMilestone() {
  setPlaying(false);
  if (!state.milestones.length) return;
  const curStep = state.stepIdx;
  const nextM = state.milestones.find((m) => m.step > curStep + 2) || state.milestones[0];
  state.stepIdx = nextM.step;
  ui.timeScrubber.value = String(state.ws.t[state.stepIdx]);
  ui.timeOut.textContent = `${state.ws.t[state.stepIdx].toFixed(1)} s`;
  renderAll();
}

// ---- Event Listeners --------------------------------------------------------
ui.holdSec.addEventListener('input', () => {
  state.holdSec = Number(ui.holdSec.value);
  rebuildSimulation();
  syncControls();
  renderAll();
});

ui.setsSelect.addEventListener('change', () => {
  state.sets = Number(ui.setsSelect.value);
  renderAll();
});

ui.daysSelect.addEventListener('change', () => {
  state.daysPerWeek = Number(ui.daysSelect.value);
  renderAll();
});

ui.scenario.addEventListener('change', () => {
  state.activeStretchId = ui.scenario.value;
  state.selectedPinIndex = 0;
  rebuildSimulation();
  syncControls();
  renderAll();
});

ui.strainSlider.addEventListener('input', () => {
  state.strainProgress = Number(ui.strainSlider.value);
  ui.strainOut.textContent = `${Math.round(state.strainProgress * 100)}%`;
  renderAnatomyInspector();
  renderAnatomyCanvasOnly();
});

ui.toggleInSessionBtn.addEventListener('click', () => {
  toggleStretchInSession(state.activeStretchId);
});

ui.playHoldBtn.addEventListener('click', () => {
  setPlaying(!state.playing);
});

ui.stepMilestoneBtn.addEventListener('click', stepToNextMilestone);

ui.resetHoldBtn.addEventListener('click', () => {
  setPlaying(false);
  state.stepIdx = 0;
  ui.timeScrubber.value = '0';
  ui.timeOut.textContent = '0.0 s';
  renderAll();
});

ui.field.addEventListener('change', () => {
  state.mode = ui.field.value;
  rebuildSimulation();
  renderAll();
});

ui.timeScrubber.addEventListener('input', () => {
  setPlaying(false);
  const t = Number(ui.timeScrubber.value);
  const dt = state.ws.t[1] - state.ws.t[0] || 0.2;
  state.stepIdx = Math.max(0, Math.min(state.ws.n - 1, Math.round(t / dt)));
  ui.timeOut.textContent = `${state.ws.t[state.stepIdx].toFixed(1)} s`;
  state.strainProgress = Math.min(1, state.ws.strain[state.stepIdx] / Math.max(0.05, (STRETCH_BY_ID[state.activeStretchId] || STRETCHES[0]).mechanics.targetStrain));
  ui.strainSlider.value = String(state.strainProgress.toFixed(2));
  ui.strainOut.textContent = `${Math.round(state.strainProgress * 100)}%`;
  renderAll();
});

// Click/tap on either a Callout Pill in the Dissection Plate OR a Node in the Body Map
ui.anatomyCanvas.addEventListener('click', (e) => {
  const rect = ui.anatomyCanvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  // 1. Check dissection callout pills & anchors first
  for (const pin of state.calloutPins) {
    const inBox = x >= pin.rx && x <= pin.rx + pin.rw && y >= pin.ry && y <= pin.ry + pin.rh;
    const inDot = Math.hypot(x - pin.ax, y - pin.ay) <= 10;
    if (inBox || inDot) {
      state.selectedPinIndex = pin.index;
      renderAnatomyCanvasOnly();
      return;
    }
  }

  // 2. Check whole-body map stretch nodes
  for (const h of state.bodyHotspots) {
    if (Math.hypot(x - h.x, y - h.y) <= h.r) {
      state.activeStretchId = h.id;
      state.selectedPinIndex = 0;
      ui.scenario.value = h.id;
      rebuildSimulation();
      syncControls();
      renderAll();
      return;
    }
  }
});

// Click/drag on the Hold Curves canvas to scrub time directly
ui.curvesCanvas.addEventListener('pointerdown', (e) => {
  const scrubFromEvent = (ev) => {
    const rect = ui.curvesCanvas.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (ev.clientX - rect.left - 44) / Math.max(40, rect.width - 60)));
    const tMax = state.ws.t[state.ws.n - 1] || 55;
    const t = u * tMax;
    const dt = state.ws.t[1] - state.ws.t[0] || 0.2;
    state.stepIdx = Math.max(0, Math.min(state.ws.n - 1, Math.round(t / dt)));
    ui.timeScrubber.value = String(state.ws.t[state.stepIdx]);
    ui.timeOut.textContent = `${state.ws.t[state.stepIdx].toFixed(1)} s`;
    renderAll();
  };
  setPlaying(false);
  scrubFromEvent(e);
  const onMove = (ev) => scrubFromEvent(ev);
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
});

window.addEventListener('resize', () => renderAll());

// ---- Initialisation & Headless Screenshot Hook ------------------------------
function start() {
  const hashId = location.hash.slice(1);
  if (STRETCH_BY_ID[hashId]) {
    state.activeStretchId = hashId;
    ui.scenario.value = hashId;
  } else {
    ui.scenario.value = state.activeStretchId;
  }
  buildPresetsAndChips();
  populateReferences();
  rebuildSimulation();
  syncControls();
  renderAll();
}

function advance(stops = 1) {
  const stepJump = Math.max(1, Number(stops) || 1);
  state.stepIdx = Math.min(state.ws.n - 1, state.stepIdx + stepJump);
  ui.timeScrubber.value = String(state.ws.t[state.stepIdx]);
  ui.timeOut.textContent = `${state.ws.t[state.stepIdx].toFixed(1)} s`;
  renderAll();
  return stepJump;
}

window.__chalkboard = { start, advance, state };
start();
