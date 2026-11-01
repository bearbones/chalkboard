// Canvas renderers for the stretching aid.
// Every colour is read from CSS custom properties via `readPalette` so light
// (whiteboard + markers) and dark (slate chalkboard + chalk) themes stay in
// lockstep without hard-coded colour literals.

import { holdDurationResponse, repetitiveSetsResponse } from './model.js';
import { drawDetailedWholeBodyMap, drawRegionalDissection } from './diagrams.js';

export const PALETTE_KEYS = [
  'bg', 'surface', 'board', 'ink', 'muted', 'line', 'grid',
  'write', 'read', 'accent', 'good', 'bad',
  's1', 's2', 's3', 's4', 's5',
];

export function readPalette(root = document.documentElement) {
  const cs = getComputedStyle(root);
  const pal = {};
  for (const k of PALETTE_KEYS) {
    pal[k] = cs.getPropertyValue('--' + k).trim() || '#888888';
  }
  pal.alpha = (key, a) => {
    const hex = (pal[key] || '#888888').replace('#', '');
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r},${g},${b},${a})`;
    }
    return pal[key];
  };
  return pal;
}

export function sizeCanvas(canvas, aspect = 16 / 9, minH = 220, maxH = 520) {
  const rect = canvas.parentElement?.getBoundingClientRect() || { width: 640 };
  const w = Math.max(280, Math.floor(rect.width));
  const h = Math.max(minH, Math.min(maxH, Math.round(w / aspect)));
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.height = `${h}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h, dpr };
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// ---- 1. Animated Multi-Tissue Dissection Stage (+ Desktop Whole-Body Chain) --
export function drawAnatomyAndRig(
  canvas,
  pal,
  { stretch, selectedIds = [], strainProgress = 0.8, activeLayer = 'all', cycleSec = null },
) {
  const mobile = wHint(canvas) < 660;
  const { ctx, w, h } = sizeCanvas(canvas, mobile ? 0.92 : 1.65, mobile ? 360 : 410, mobile ? 430 : 520);
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, w, h);

  if (mobile) {
    // On phones, dedicate 100% of the canvas to the animated multi-tissue dissection stage
    const rigArea = { x: 8, y: 8, w: w - 16, h: h - 16 };
    const calloutPins = drawRegionalDissection(ctx, pal, rigArea, stretch, {
      strainProgress,
      activeLayer,
      cycleSec,
    });
    return { bodyHotspots: [], calloutPins };
  }

  const mapW = Math.floor(w * 0.30);
  const mapArea = { x: 10, y: 10, w: mapW - 12, h: h - 20 };
  const rigArea = { x: mapW + 4, y: 10, w: w - mapW - 14, h: h - 20 };

  const bodyHotspots = drawDetailedWholeBodyMap(ctx, pal, mapArea, stretch, selectedIds);
  const calloutPins = drawRegionalDissection(ctx, pal, rigArea, stretch, {
    strainProgress,
    activeLayer,
    cycleSec,
  });
  return { bodyHotspots, calloutPins };
}

function wHint(canvas) {
  return canvas.parentElement?.clientWidth || 640;
}

// ---- 2. 4-Layer Microscopic Tissue, Spindle & Capillary Perfusion View -------
export function drawTissueMicroscope(canvas, pal, { stretch, ws, stepIdx, holdSec }) {
  const compact = wHint(canvas) < 520;
  const { ctx, w, h } = sizeCanvas(canvas, compact ? 1.02 : 1.9, 290, 420);
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, w, h);

  const i = Math.max(0, Math.min(ws.n - 1, stepIdx));
  const time = ws.t[i];
  const strain = ws.strain[i];
  const maxStrain = Math.max(0.08, stretch.mechanics.targetStrain);
  const stretchRatio = Math.min(1.2, strain / maxStrain);
  const crimp = ws.crimpUncoiled[i];
  const haLub = ws.haLubrication[i];
  const ia = ws.spindleIa[i];
  const hRef = ws.hReflex[i];
  const flow = ws.capillaryFlow[i];
  const no = ws.nitricOxide[i];
  const metab = ws.metaboliteLoad[i];
  const sarcUm = ws.sarcomereUm[i];

  const padX = 10;
  const bandGap = 7;
  const bandH = Math.floor((h - 24 - bandGap * 3) / 4);
  const bandW = w - padX * 2;

  // Band 1: Sarcomere Actin-Myosin Overlap & Titin Spring
  const y1 = 10;
  drawBandFrame(
    ctx,
    pal,
    padX,
    y1,
    bandW,
    bandH,
    compact ? '1. SARCOMERE & TITIN' : '1. SARCOMERE & TITIN SPRING',
    compact ? `L=${sarcUm.toFixed(2)}µm · ${ws.stressTotal[i].toFixed(0)}kPa` : `L = ${sarcUm.toFixed(2)} µm · σ = ${ws.stressTotal[i].toFixed(1)} kPa`,
    'write',
  );
  const nSarc = w < 480 ? 3 : 5;
  const sSpan = Math.min((bandW - 40) / nSarc, 76 + stretchRatio * 24);
  const startX = padX + (bandW - nSarc * sSpan) * 0.5;
  const midY1 = y1 + bandH * 0.62;
  for (let k = 0; k < nSarc; k++) {
    const x0 = startX + k * sSpan;
    const x1 = x0 + sSpan;
    const xm = (x0 + x1) * 0.5;
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x0, midY1 - 13);
    ctx.lineTo(x0, midY1 + 13);
    ctx.moveTo(x1, midY1 - 13);
    ctx.lineTo(x1, midY1 + 13);
    ctx.stroke();

    ctx.strokeStyle = pal.write;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x0, midY1 - 8);
    ctx.lineTo(xm - sSpan * 0.22, midY1 - 8);
    ctx.moveTo(xm + sSpan * 0.22, midY1 - 8);
    ctx.lineTo(x1, midY1 - 8);
    ctx.stroke();

    ctx.strokeStyle = pal.read;
    ctx.lineWidth = 2;
    const actinLen = sSpan * 0.36;
    ctx.beginPath();
    ctx.moveTo(x0, midY1 - 3);
    ctx.lineTo(x0 + actinLen, midY1 - 3);
    ctx.moveTo(x1, midY1 - 3);
    ctx.lineTo(x1 - actinLen, midY1 - 3);
    ctx.moveTo(x0, midY1 + 5);
    ctx.lineTo(x0 + actinLen, midY1 + 5);
    ctx.moveTo(x1, midY1 + 5);
    ctx.lineTo(x1 - actinLen, midY1 + 5);
    ctx.stroke();

    ctx.strokeStyle = pal.s2;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(xm - sSpan * 0.24, midY1 + 1);
    ctx.lineTo(xm + sSpan * 0.24, midY1 + 1);
    ctx.stroke();
  }

  // Band 2: Perimysium Collagen Crimp & Hyaluronan Fascial Sliding
  const y2 = y1 + bandH + bandGap;
  drawBandFrame(
    ctx,
    pal,
    padX,
    y2,
    bandW,
    bandH,
    compact ? '2. COLLAGEN CRIMP & HA' : '2. FASCIAL COLLAGEN CRIMP & HYALURONAN (HA)',
    compact ? `Crimp ${(crimp * 100).toFixed(0)}% · HA ${(haLub * 100).toFixed(0)}%` : `Crimp ${(crimp * 100).toFixed(0)}% straight · HA fluidity ${(haLub * 100).toFixed(0)}%`,
    's1',
  );
  const midY2 = y2 + bandH * 0.63;
  const amp = Math.max(0.7, (1 - crimp) * 8.5);
  for (const rowOff of [-8, 7]) {
    ctx.strokeStyle = rowOff < 0 ? pal.s1 : pal.read;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const segs = 40;
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const xx = padX + 16 + u * (bandW - 32);
      const yy = midY2 + rowOff + Math.sin(u * Math.PI * 10 + (rowOff > 0 ? 1.2 : 0)) * amp;
      if (s === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    }
    ctx.stroke();
  }
  const nHa = 12;
  for (let hIdx = 0; hIdx < nHa; hIdx++) {
    const hx = padX + 28 + ((bandW - 56) * hIdx) / (nHa - 1);
    ctx.strokeStyle = pal.alpha('good', 0.45 + 0.5 * haLub);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const len = 5 + haLub * 10;
    const tangle = (1 - haLub) * 4.5;
    ctx.moveTo(hx - len, midY2 + tangle);
    ctx.quadraticCurveTo(hx, midY2 - tangle, hx + len, midY2);
    ctx.stroke();
  }

  // Band 3: Muscle Spindle (Ia), GTO (Ib) & Spinal H-Reflex
  const y3 = y2 + bandH + bandGap;
  drawBandFrame(
    ctx,
    pal,
    padX,
    y3,
    bandW,
    bandH,
    compact ? '3. SPINDLE (Ia) & H-REFLEX' : '3. MUSCLE SPINDLE (Ia) & SPINAL H-REFLEX',
    compact ? `Ia ${ia.toFixed(2)} · H-ref ${(hRef * 100).toFixed(0)}%` : `Ia rate ${ia.toFixed(2)} · H-reflex ${(hRef * 100).toFixed(0)}% of baseline`,
    's4',
  );
  const midY3 = y3 + bandH * 0.63;
  const spX = padX + bandW * 0.22;
  const spW = Math.min(110, bandW * 0.32) * (0.88 + 0.18 * stretchRatio);
  ctx.fillStyle = pal.alpha('s4', 0.2);
  ctx.strokeStyle = pal.s4;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(spX, midY3, spW * 0.5, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = pal.write;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let c = -3; c <= 3; c++) {
    ctx.moveTo(spX + c * 5 - 2, midY3 - 9);
    ctx.lineTo(spX + c * 5 + 2, midY3 + 9);
  }
  ctx.stroke();
  const axonStart = spX + spW * 0.5 + 8;
  const axonEnd = padX + bandW - 18;
  ctx.strokeStyle = pal.alpha('ink', 0.45);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(axonStart, midY3);
  ctx.lineTo(axonEnd, midY3);
  ctx.stroke();

  const nSpikes = Math.max(1, Math.round(ia * 8));
  ctx.strokeStyle = ia > 0.7 ? pal.accent : pal.good;
  ctx.lineWidth = 2;
  for (let k = 0; k < nSpikes; k++) {
    const frac = ((k / nSpikes) + time * 0.35) % 1;
    const sx = axonStart + frac * (axonEnd - axonStart - 20);
    ctx.beginPath();
    ctx.moveTo(sx - 3, midY3);
    ctx.lineTo(sx, midY3 - 10);
    ctx.lineTo(sx + 3, midY3 + 7);
    ctx.lineTo(sx + 6, midY3);
    ctx.stroke();
  }

  // Band 4: Microvascular Capillary Bed, eNOS Nitric Oxide & Reactive Hyperemia
  const y4 = y3 + bandH + bandGap;
  const isPost = time > holdSec;
  drawBandFrame(
    ctx,
    pal,
    padX,
    y4,
    bandW,
    bandH,
    compact ? '4. CAPILLARY BED & NO' : '4. CAPILLARY BED, eNOS NITRIC OXIDE & HYPEREMIA',
    compact ? `Flow ${flow.toFixed(1)}× · NO ${(no * 100).toFixed(0)}%` : `Flow ${flow.toFixed(2)}× · NO ${(no * 100).toFixed(0)}% · Metab ${(metab * 100).toFixed(0)}%`,
    isPost ? 'good' : 's2',
  );
  const midY4 = y4 + bandH * 0.64;
  const lumenR = Math.max(3.5, Math.min(12.5, 7.5 * (0.55 + 0.45 * Math.min(1.8, flow))));
  ctx.fillStyle = pal.alpha(isPost ? 'good' : 's2', 0.16);
  ctx.fillRect(padX + 16, midY4 - lumenR, bandW - 32, lumenR * 2);
  ctx.strokeStyle = isPost ? pal.good : pal.s2;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX + 16, midY4 - lumenR);
  ctx.lineTo(padX + bandW - 16, midY4 - lumenR);
  ctx.moveTo(padX + 16, midY4 + lumenR);
  ctx.lineTo(padX + bandW - 16, midY4 + lumenR);
  ctx.stroke();

  const nRbc = 10;
  ctx.fillStyle = pal.s2;
  for (let r = 0; r < nRbc; r++) {
    const u = ((r / nRbc) + time * 0.14 * flow) % 1;
    const rx = padX + 22 + u * (bandW - 44);
    ctx.beginPath();
    ctx.ellipse(rx, midY4, 5.5, Math.min(4.2, lumenR * 0.65), 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const nMetab = Math.round(metab * 16);
  ctx.fillStyle = pal.bad;
  for (let mIdx = 0; mIdx < nMetab; mIdx++) {
    const mx = padX + 26 + ((mIdx * 53) % Math.max(40, bandW - 52));
    const my = midY4 + (mIdx % 2 === 0 ? -lumenR - 3 : lumenR + 3);
    ctx.beginPath();
    ctx.arc(mx, my, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBandFrame(ctx, pal, x, y, w, h, title, readoutText, accentKey) {
  roundRect(ctx, x, y, w, h, 6);
  ctx.fillStyle = pal.alpha('surface', 0.65);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = pal[accentKey] || pal.ink;
  ctx.fillRect(x, y, 4, h);

  ctx.font = '700 10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.fillStyle = pal.ink;
  ctx.textAlign = 'left';
  ctx.fillText(title, x + 9, y + 14);

  ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = pal.muted;
  ctx.textAlign = 'right';
  ctx.fillText(readoutText, x + w - 8, y + 14);
}

// ---- 3. Synchronized Time-Series Curves for the Single Hold ------------------
export function drawHoldCurves(canvas, pal, { ws, stepIdx, holdSec }) {
  const compact = wHint(canvas) < 480;
  const { ctx, w, h } = sizeCanvas(canvas, compact ? 1.65 : 2.35, 195, 290);
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, w, h);

  const pad = { l: 36, r: 14, t: 26, b: 28 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const tMax = ws.t[ws.n - 1] || 60;
  let maxStress = 10;
  for (let k = 0; k < ws.n; k++) if (ws.stressTotal[k] > maxStress) maxStress = ws.stressTotal[k];

  const tx = (t) => pad.l + (t / tMax) * pw;
  const tyNorm = (u) => pad.t + (1 - Math.max(0, Math.min(1.15, u)) / 1.15) * ph;

  const xHoldEnd = tx(holdSec);
  ctx.fillStyle = pal.alpha('write', 0.08);
  ctx.fillRect(pad.l, pad.t, xHoldEnd - pad.l, ph);
  ctx.fillStyle = pal.alpha('good', 0.08);
  ctx.fillRect(xHoldEnd, pad.t, pad.l + pw - xHoldEnd, ph);

  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.font = '10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.fillStyle = pal.muted;
  ctx.textAlign = 'center';
  for (let sec = 0; sec <= tMax; sec += 10) {
    const x = Math.round(tx(sec)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, pad.t);
    ctx.lineTo(x, pad.t + ph);
    ctx.stroke();
    ctx.fillText(`${sec}s`, x, pad.t + ph + 15);
  }

  if (holdSec >= 25) {
    const x30 = Math.round(tx(Math.min(30, holdSec))) + 0.5;
    ctx.strokeStyle = pal.alpha('write', 0.7);
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x30, pad.t);
    ctx.lineTo(x30, pad.t + ph);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = pal.write;
    ctx.textAlign = 'right';
    ctx.fillText('~86% relaxed by 30 s', x30 - 4, pad.t + 12);
  }

  drawTraceLine(ctx, pal.s1, 2.3, [], ws.n, (k) => tx(ws.t[k]), (k) => tyNorm(ws.stressTotal[k] / maxStress));
  drawTraceLine(ctx, pal.s4, 1.9, [5, 3], ws.n, (k) => tx(ws.t[k]), (k) => tyNorm(ws.hReflex[k] * 0.75));
  drawTraceLine(ctx, pal.good, 2.1, [2, 2], ws.n, (k) => tx(ws.t[k]), (k) => tyNorm(ws.capillaryFlow[k] / 2.5));

  const curIdx = Math.max(0, Math.min(ws.n - 1, stepIdx));
  const cx = Math.round(tx(ws.t[curIdx])) + 0.5;
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, pad.t);
  ctx.lineTo(cx, pad.t + ph);
  ctx.stroke();

  // Top legend spaced proportionally so it never overflows on phone
  ctx.textAlign = 'left';
  ctx.font = `600 ${compact ? '10px' : '11px'} "Atkinson Hyperlegible", system-ui, sans-serif`;
  ctx.fillStyle = pal.s1;
  ctx.fillText(compact ? '— Tension σ(t)' : '— Passive tension σ(t)', pad.l, 15);
  ctx.fillStyle = pal.s4;
  ctx.fillText(compact ? '-- H-reflex' : '-- Spinal H-reflex', pad.l + pw * 0.36, 15);
  ctx.fillStyle = pal.good;
  ctx.fillText(compact ? '··· Blood flow Q' : '··· Capillary flow Q(t)', pad.l + pw * 0.67, 15);
}

function drawTraceLine(ctx, color, width, dash, n, fx, fy) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  for (let k = 0; k < n; k++) {
    const x = fx(k);
    const y = fy(k);
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

// ---- 4. Concave Dose-Response & Habit Compounding ("Not All-or-Nothing") -----
export function drawDoseResponsePlots(canvas, pal, { stretch, holdSec, sets, habitData }) {
  const stacked = wHint(canvas) < 620;
  const { ctx, w, h } = sizeCanvas(canvas, stacked ? 0.85 : 2.55, stacked ? 450 : 230, 560);
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, w, h);

  const panels = stacked
    ? [
        { x: 10, y: 8, w: w - 20, h: Math.floor(h / 3) - 10 },
        { x: 10, y: Math.floor(h / 3) + 4, w: w - 20, h: Math.floor(h / 3) - 10 },
        { x: 10, y: Math.floor((2 * h) / 3) + 2, w: w - 20, h: h - Math.floor((2 * h) / 3) - 10 },
      ]
    : [
        { x: 10, y: 10, w: Math.floor(w / 3) - 14, h: h - 20 },
        { x: Math.floor(w / 3) + 4, y: 10, w: Math.floor(w / 3) - 14, h: h - 20 },
        { x: Math.floor((2 * w) / 3) + 4, y: 10, w: w - Math.floor((2 * w) / 3) - 14, h: h - 20 },
      ];

  drawDurationKneePanel(ctx, pal, panels[0], stretch, holdSec);
  drawSetDiminishingPanel(ctx, pal, panels[1], stretch, holdSec, sets);
  drawHabitCompoundingPanel(ctx, pal, panels[2], habitData);
}

function drawDurationKneePanel(ctx, pal, box, stretch, holdSec) {
  roundRect(ctx, box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.stroke();

  ctx.fillStyle = pal.ink;
  ctx.font = '700 11px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('A. SINGLE HOLD (Bandy & Irion 1994)', box.x + 10, box.y + 16);

  const pad = { l: 30, r: 12, t: 26, b: 24 };
  const px = (sec) => box.x + pad.l + (sec / 60) * (box.w - pad.l - pad.r);
  const py = (pct) => box.y + pad.t + (1 - pct / 105) * (box.h - pad.t - pad.b);

  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  for (const s of [15, 30, 45, 60]) {
    const x = Math.round(px(s)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, box.y + pad.t);
    ctx.lineTo(x, box.y + box.h - pad.b);
    ctx.stroke();
    ctx.fillStyle = pal.muted;
    ctx.font = '10px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${s}s`, x, box.y + box.h - 8);
  }

  ctx.strokeStyle = pal.s1;
  ctx.lineWidth = 2.3;
  ctx.beginPath();
  for (let s = 0; s <= 60; s += 2) {
    const r = holdDurationResponse(s, stretch);
    const pct = Math.min(100, r.romFracOf60 * 100);
    if (s === 0) ctx.moveTo(px(s), py(pct));
    else ctx.lineTo(px(s), py(pct));
  }
  ctx.stroke();

  const clampedS = Math.min(60, holdSec);
  const cur = holdDurationResponse(clampedS, stretch);
  const curPct = Math.min(100, cur.romFracOf60 * 100);
  const mx = px(clampedS);
  const my = py(curPct);
  ctx.fillStyle = pal.write;
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(mx, my, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = pal.write;
  ctx.font = '700 10.5px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = clampedS > 32 ? 'right' : 'left';
  ctx.fillText(`${clampedS}s → ${curPct.toFixed(0)}% of 60s gain`, mx + (clampedS > 32 ? -8 : 8), Math.max(box.y + 36, my - 6));
}

function drawSetDiminishingPanel(ctx, pal, box, stretch, holdSec, activeSets) {
  roundRect(ctx, box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.stroke();

  ctx.fillStyle = pal.ink;
  ctx.font = '700 11px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('B. SETS PER SESSION (Taylor 1990)', box.x + 10, box.y + 16);

  const data = repetitiveSetsResponse(4, holdSec, stretch);
  const pad = { l: 24, r: 12, t: 28, b: 24 };
  const availW = box.w - pad.l - pad.r;
  const availH = box.h - pad.t - pad.b;
  const barW = Math.min(36, availW / 5.5);

  for (let k = 0; k < data.length; k++) {
    const item = data[k];
    const bx = box.x + pad.l + (k + 0.5) * (availW / 4) - barW * 0.5;
    const bh = (item.cumBenefitPct / 100) * availH;
    const by = box.y + pad.t + availH - bh;
    const isChosen = item.set === Math.min(4, activeSets);

    ctx.fillStyle = isChosen ? pal.write : item.set <= activeSets ? pal.s1 : pal.alpha('muted', 0.3);
    roundRect(ctx, bx, by, barW, bh, 4);
    ctx.fill();

    ctx.fillStyle = pal.ink;
    ctx.font = '700 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${item.cumBenefitPct.toFixed(0)}%`, bx + barW * 0.5, by - 4);

    ctx.fillStyle = pal.muted;
    ctx.font = '10px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.fillText(`Set ${item.set}`, bx + barW * 0.5, box.y + box.h - 8);
  }
}

function drawHabitCompoundingPanel(ctx, pal, box, habit) {
  roundRect(ctx, box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.stroke();

  ctx.fillStyle = pal.ink;
  ctx.font = '700 11px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('C. 28-DAY MICRO-HABIT vs BINGE', box.x + 10, box.y + 16);

  const pad = { l: 20, r: 12, t: 28, b: 24 };
  const n = habit.days.length;
  const px = (d) => box.x + pad.l + (d / (n - 1)) * (box.w - pad.l - pad.r);
  const py = (pct) => box.y + pad.t + (1 - pct / 100) * (box.h - pad.t - pad.b);

  drawTraceLine(ctx, pal.s2, 1.8, [4, 3], n, (k) => px(habit.days[k]), (k) => py(habit.bingeMobility[k]));
  drawTraceLine(ctx, pal.good, 2.4, [], n, (k) => px(habit.days[k]), (k) => py(habit.microMobility[k]));

  ctx.font = '600 10px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.fillStyle = pal.good;
  ctx.fillText(`— Daily micro (${habit.finalMicroMobilityPct.toFixed(0)}%)`, box.x + 12, box.y + box.h - 8);
  ctx.fillStyle = pal.s2;
  ctx.fillText(`-- Rare binge (${habit.finalBingeMobilityPct.toFixed(0)}%)`, box.x + box.w * 0.54, box.y + box.h - 8);
}

// ---- 5. Segmental Kinetic-Chain & Posture Equilibrium Canvas -----------------
export function drawPostureChain(canvas, pal, { posture }) {
  const stacked = wHint(canvas) < 560;
  const { ctx, w, h } = sizeCanvas(canvas, stacked ? 0.82 : 1.75, stacked ? 410 : 280, stacked ? 470 : 380);
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, w, h);

  // On phones (`stacked`), place the posture skeleton in the top 42% and the 5 gauges full-width below
  const skelBox = stacked
    ? { x: 10, y: 10, w: w - 20, h: Math.floor(h * 0.42) }
    : { x: 10, y: 10, w: Math.floor(w * 0.44), h: h - 20 };
  const gaugeBox = stacked
    ? { x: 14, y: Math.floor(h * 0.44) + 6, w: w - 28, h: h - Math.floor(h * 0.44) - 14 }
    : { x: Math.floor(w * 0.48), y: 14, w: w - Math.floor(w * 0.48) - 16, h: h - 28 };

  const figH = skelBox.h - 28;
  const figW = Math.min(skelBox.w * 0.55, figH * 0.8);
  const cx = stacked ? skelBox.x + skelBox.w * 0.34 : skelBox.x + skelBox.w * 0.52;
  const botY = skelBox.y + skelBox.h - 8;
  const px = (nx) => cx + (nx - 0.48) * figW * 2.1;
  const py = (ny) => botY - ny * figH;

  ctx.strokeStyle = pal.alpha('muted', 0.35);
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(px(0.48), skelBox.y + 8);
  ctx.lineTo(px(0.48), botY);
  ctx.stroke();
  ctx.setLineDash([]);

  const drawSkeleton = (chain, color, width, dash, fillHead) => {
    const pts = [chain.ankle, chain.knee, chain.hip, chain.lumbar, chain.thorax, chain.head];
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let k = 0; k < pts.length; k++) {
      const x = px(pts[k].x);
      const y = py(pts[k].y);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    for (let k = 0; k < pts.length - 1; k++) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(px(pts[k].x), py(pts[k].y), width * 0.85, 0, Math.PI * 2);
      ctx.fill();
    }
    const hx = px(chain.head.x);
    const hy = py(chain.head.y);
    ctx.beginPath();
    ctx.arc(hx, hy - 9, 11, 0, Math.PI * 2);
    if (fillHead) {
      ctx.fillStyle = pal.alpha('good', 0.2);
      ctx.fill();
    }
    ctx.stroke();
    ctx.restore();
  };

  drawSkeleton(posture.chainBase, pal.alpha('bad', 0.65), 3.2, [5, 4], false);
  drawSkeleton(posture.chainAfter, pal.good, 4.2, [], true);

  if (stacked) {
    // Legend right next to the skeleton on phone
    const lx = skelBox.x + skelBox.w * 0.56;
    const ly = skelBox.y + skelBox.h * 0.36;
    ctx.font = '700 11px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.bad;
    ctx.fillText('-- Stiff baseline', lx, ly);
    ctx.fillStyle = pal.good;
    ctx.fillText('— After micro-session', lx, ly + 20);
    ctx.font = '10px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.fillStyle = pal.muted;
    ctx.fillText('Plumb line = gravity axis', lx, ly + 38);
  }

  const rows = [
    {
      label: 'L4–L5 lumbar disc compression',
      before: `${posture.base.lumbarLoadN.toFixed(0)} N`,
      after: `${posture.after.lumbarLoadN.toFixed(0)} N`,
      delta: `${posture.deltas.lumbarLoadN.toFixed(0)} N`,
      fracBefore: posture.base.lumbarLoadN / 650,
      fracAfter: posture.after.lumbarLoadN / 650,
    },
    {
      label: 'Anterior pelvic tilt (psoas pull)',
      before: `${posture.base.pelvicTiltDeg.toFixed(1)}°`,
      after: `${posture.after.pelvicTiltDeg.toFixed(1)}°`,
      delta: `${posture.deltas.pelvicTiltDeg.toFixed(1)}°`,
      fracBefore: posture.base.pelvicTiltDeg / 18,
      fracAfter: posture.after.pelvicTiltDeg / 18,
    },
    {
      label: stacked ? 'C7 forward-head moment' : 'C7 cervical forward-head moment',
      before: `${posture.base.cervicalMomentNm.toFixed(1)} N·m`,
      after: `${posture.after.cervicalMomentNm.toFixed(1)} N·m`,
      delta: `${posture.deltas.cervicalMomentNm.toFixed(1)} N·m`,
      fracBefore: posture.base.cervicalMomentNm / 16,
      fracAfter: posture.after.cervicalMomentNm / 16,
    },
    {
      label: 'Scapular anterior tilt (pec minor)',
      before: `${posture.base.scapularTiltDeg.toFixed(1)}°`,
      after: `${posture.after.scapularTiltDeg.toFixed(1)}°`,
      delta: `${posture.deltas.scapularTiltDeg.toFixed(1)}°`,
      fracBefore: posture.base.scapularTiltDeg / 18,
      fracAfter: posture.after.scapularTiltDeg / 18,
    },
    {
      label: 'Ankle dorsiflexion clearance',
      before: `${posture.base.ankleDorsiflexDeg.toFixed(1)}°`,
      after: `${posture.after.ankleDorsiflexDeg.toFixed(1)}°`,
      delta: `+${posture.deltas.ankleDorsiflexDeg.toFixed(1)}°`,
      fracBefore: posture.base.ankleDorsiflexDeg / 18,
      fracAfter: posture.after.ankleDorsiflexDeg / 18,
      moreIsGood: true,
    },
  ];

  const rowH = Math.floor(gaugeBox.h / rows.length);
  for (let r = 0; r < rows.length; r++) {
    const item = rows[r];
    const ry = gaugeBox.y + r * rowH;
    ctx.fillStyle = pal.ink;
    ctx.font = '600 10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(item.label, gaugeBox.x, ry + 11);

    ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = pal.good;
    ctx.textAlign = 'right';
    ctx.fillText(`${item.before} → ${item.after} (${item.delta})`, gaugeBox.x + gaugeBox.w, ry + 11);

    const barY = ry + 16;
    const barH = 7;
    ctx.fillStyle = pal.alpha('line', 0.6);
    roundRect(ctx, gaugeBox.x, barY, gaugeBox.w, barH, 4);
    ctx.fill();

    if (!item.moreIsGood) {
      ctx.fillStyle = pal.alpha('bad', 0.35);
      roundRect(ctx, gaugeBox.x, barY, gaugeBox.w * item.fracBefore, barH, 4);
      ctx.fill();
      ctx.fillStyle = pal.good;
      roundRect(ctx, gaugeBox.x, barY, gaugeBox.w * item.fracAfter, barH, 4);
      ctx.fill();
    } else {
      ctx.fillStyle = pal.good;
      roundRect(ctx, gaugeBox.x, barY, gaugeBox.w * item.fracAfter, barH, 4);
      ctx.fill();
      ctx.fillStyle = pal.alpha('bad', 0.55);
      roundRect(ctx, gaugeBox.x, barY, gaugeBox.w * item.fracBefore, barH, 4);
      ctx.fill();
    }
  }
}
