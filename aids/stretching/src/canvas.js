// Canvas renderers for the stretching aid.
// Every colour is read from CSS custom properties via `readPalette` so light
// (whiteboard + markers) and dark (slate chalkboard + chalk) themes stay in
// lockstep without hard-coded colour literals.

import { STRETCHES } from './anatomy.js';
import { holdDurationResponse, repetitiveSetsResponse } from './model.js';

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

// ---- 1. Whole-Body Anatomical Map + Zoomed Joint/Fiber Rig --------------------
export function drawAnatomyAndRig(canvas, pal, { stretch, selectedIds = [], strainProgress = 0.75 }) {
  const { ctx, w, h } = sizeCanvas(canvas, wHint(canvas) < 560 ? 0.82 : 1.75, 340, 540);
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, w, h);

  const stacked = w < 560;
  const mapArea = stacked
    ? { x: 10, y: 10, w: w - 20, h: Math.floor(h * 0.48) - 14 }
    : { x: 12, y: 12, w: Math.floor(w * 0.43) - 16, h: h - 24 };
  const rigArea = stacked
    ? { x: 10, y: Math.floor(h * 0.48) + 4, w: w - 20, h: h - Math.floor(h * 0.48) - 14 }
    : { x: Math.floor(w * 0.43) + 6, y: 12, w: w - Math.floor(w * 0.43) - 18, h: h - 24 };

  const hotspots = drawBodyMapPanel(ctx, pal, mapArea, stretch, selectedIds);
  drawJointRigPanel(ctx, pal, rigArea, stretch, strainProgress);
  return hotspots;
}

function wHint(canvas) {
  return canvas.parentElement?.clientWidth || 640;
}

function drawBodyMapPanel(ctx, pal, box, activeStretch, selectedIds) {
  ctx.save();
  roundRect(ctx, box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = '600 12px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('ANATOMICAL TARGET & DOWNSTREAM CHAIN (tap a node)', box.x + 10, box.y + 18);

  const cx = box.x + box.w * 0.5;
  const topY = box.y + 28;
  const figH = box.h - 54;
  const figW = Math.min(box.w * 0.85, figH * 0.65);
  const px = (nx) => cx + (nx - 0.5) * figW;
  const py = (ny) => topY + ny * figH;

  // Stylized skeletal axial + appendicular silhouette
  ctx.strokeStyle = pal.alpha('ink', 0.28);
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Head & cranium
  ctx.beginPath();
  ctx.arc(px(0.5), py(0.09), figH * 0.048, 0, Math.PI * 2);
  ctx.stroke();

  // Spine (C1 -> T12 -> L5 -> Sacrum)
  ctx.beginPath();
  ctx.moveTo(px(0.5), py(0.14));
  ctx.lineTo(px(0.5), py(0.47));
  ctx.stroke();

  // Ribcage oval
  ctx.beginPath();
  ctx.ellipse(px(0.5), py(0.29), figW * 0.14, figH * 0.085, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Clavicles & scapulae
  ctx.beginPath();
  ctx.moveTo(px(0.34), py(0.21));
  ctx.lineTo(px(0.66), py(0.21));
  ctx.stroke();

  // Pelvis bowl
  ctx.beginPath();
  ctx.ellipse(px(0.5), py(0.49), figW * 0.13, figH * 0.045, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Left & right arms
  for (const sgn of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(px(0.5 + sgn * 0.16), py(0.21));
    ctx.lineTo(px(0.5 + sgn * 0.20), py(0.36));
    ctx.lineTo(px(0.5 + sgn * 0.23), py(0.51));
    ctx.stroke();
  }

  // Left & right legs (femur -> knee -> tibia -> foot)
  for (const sgn of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(px(0.5 + sgn * 0.09), py(0.51));
    ctx.lineTo(px(0.5 + sgn * 0.08), py(0.71));
    ctx.lineTo(px(0.5 + sgn * 0.08), py(0.90));
    ctx.lineTo(px(0.5 + sgn * 0.12), py(0.94));
    ctx.stroke();
  }

  // Draw dashed relief connectors from activeStretch targetNodes to relievedNodes
  const t0 = activeStretch.bodyMap.targetNodes[0];
  for (const rel of activeStretch.bodyMap.relievedNodes) {
    ctx.save();
    ctx.strokeStyle = pal.good;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(px(t0.x), py(t0.y));
    ctx.lineTo(px(rel.x), py(rel.y));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = pal.alpha('good', 0.22);
    ctx.beginPath();
    ctx.arc(px(rel.x), py(rel.y), Math.max(8, rel.r * figH * 0.65), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.good;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = pal.good;
    ctx.font = '600 11px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = rel.x >= 0.5 ? 'left' : 'right';
    const offX = rel.x >= 0.5 ? 11 : -11;
    ctx.fillText(`↓ ${rel.label}`, px(rel.x) + offX, py(rel.y) + 4);
    ctx.restore();
  }

  // Draw clickable nodes for all stretches so user can tap any anatomical part
  const hotspots = [];
  for (const s of STRETCHES) {
    const node = s.bodyMap.targetNodes[0];
    const x = px(node.x);
    const y = py(node.y);
    const isCurrent = s.id === activeStretch.id;
    const inSession = selectedIds.includes(s.id);
    const rad = isCurrent ? 10 : inSession ? 7.5 : 5.5;

    if (isCurrent || inSession) {
      ctx.fillStyle = pal.alpha(isCurrent ? 'write' : 's1', isCurrent ? 0.28 : 0.18);
      ctx.beginPath();
      ctx.arc(x, y, rad + 6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = isCurrent ? pal.write : inSession ? pal.s1 : pal.surface;
    ctx.strokeStyle = isCurrent ? pal.ink : inSession ? pal.s1 : pal.muted;
    ctx.lineWidth = isCurrent ? 2.2 : 1.5;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (isCurrent) {
      ctx.fillStyle = pal.write;
      ctx.font = '700 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
      ctx.textAlign = node.x < 0.48 ? 'right' : 'left';
      const dx = node.x < 0.48 ? -14 : 14;
      ctx.fillText(node.label, x + dx, y - 2);
    }

    hotspots.push({ id: s.id, x, y, r: Math.max(14, rad + 6) });
  }

  // Legend row at bottom of body map
  const legY = box.y + box.h - 10;
  ctx.font = '11px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.write;
  ctx.fillText('● Active target', box.x + 10, legY);
  ctx.fillStyle = pal.s1;
  ctx.fillText('● In micro-session', box.x + 102, legY);
  ctx.fillStyle = pal.good;
  ctx.fillText('◌ Unloaded downstream', box.x + 212, legY);

  ctx.restore();
  return hotspots;
}

function drawJointRigPanel(ctx, pal, box, stretch, strainProgress) {
  ctx.save();
  roundRect(ctx, box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  const rig = stretch.jointRig;
  const muscle = stretch.primaryMuscles[0];
  const p = Math.max(0, Math.min(1.15, strainProgress));

  ctx.fillStyle = pal.muted;
  ctx.font = '600 12px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`BIOMECHANICAL LEVER: ${rig.jointName.toUpperCase()}`, box.x + 12, box.y + 18);

  const cx = box.x + box.w * rig.pivot[0];
  const cy = box.y + 18 + (box.h - 58) * rig.pivot[1];
  const scale = Math.min(box.w, box.h - 48);

  // Proximal anchored bone segment
  const proxX = box.x + box.w * rig.proximalSeg[1][0];
  const proxY = box.y + 18 + (box.h - 58) * rig.proximalSeg[1][1];

  // Distal rotating bone segment: interpolate rest -> stretched angle
  const deg = rig.distalRestAngleDeg + (rig.distalStretchAngleDeg - rig.distalRestAngleDeg) * p;
  const rad = (deg * Math.PI) / 180;
  const restRad = (rig.distalRestAngleDeg * Math.PI) / 180;
  const distLenPx = rig.distalLen * scale;
  const distX = cx + Math.cos(rad) * distLenPx;
  const distY = cy + Math.sin(rad) * distLenPx;
  const ghostX = cx + Math.cos(restRad) * distLenPx;
  const ghostY = cy + Math.sin(restRad) * distLenPx;

  // Ghost unstretched bone position (dashed)
  ctx.strokeStyle = pal.alpha('muted', 0.45);
  ctx.lineWidth = 5;
  ctx.setLineDash([5, 4]);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(ghostX, ghostY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Joint capsule sector
  ctx.fillStyle = pal.alpha('read', 0.14);
  ctx.strokeStyle = pal.alpha('read', 0.65);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, 32, (rig.capsuleArcDeg[0] * Math.PI) / 180, (rig.capsuleArcDeg[1] * Math.PI) / 180);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Draw proximal & distal bones
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(proxX, proxY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(distX, distY);
  ctx.stroke();

  // Joint pivot condyle
  ctx.fillStyle = pal.board;
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Origin & insertion coordinates for the muscle-tendon unit
  const origX = cx + rig.originLocal[0] * scale;
  const origY = cy + rig.originLocal[1] * scale;
  const insDist = Math.hypot(rig.insertionLocal[0], rig.insertionLocal[1]) * scale;
  const insAngleOffset = Math.atan2(rig.insertionLocal[1], rig.insertionLocal[0]);
  const insX = cx + Math.cos(rad + insAngleOffset * 0.35) * Math.max(28, insDist);
  const insY = cy + Math.sin(rad + insAngleOffset * 0.35) * Math.max(28, insDist);

  // Draw tendon ends + fusiform muscle belly + collagen crimp waves between (origX,origY) and (insX,insY)
  const dx = insX - origX;
  const dy = insY - origY;
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L;
  const uy = dy / L;
  const nx = -uy;
  const ny = ux;

  const t1x = origX + ux * L * 0.18;
  const t1y = origY + uy * L * 0.18;
  const t2x = origX + ux * L * 0.82;
  const t2y = origY + uy * L * 0.82;
  const bellyWidth = Math.max(8, 17 * (1 - 0.25 * p));

  // Tendon origins/insertions
  ctx.strokeStyle = pal.read;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(origX, origY);
  ctx.lineTo(t1x, t1y);
  ctx.moveTo(t2x, t2y);
  ctx.lineTo(insX, insY);
  ctx.stroke();

  // Muscle belly envelope
  const midX = (origX + insX) * 0.5;
  const midY = (origY + insY) * 0.5;
  ctx.fillStyle = pal.alpha('write', 0.26);
  ctx.strokeStyle = pal.write;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(t1x, t1y);
  ctx.quadraticCurveTo(midX + nx * bellyWidth, midY + ny * bellyWidth, t2x, t2y);
  ctx.quadraticCurveTo(midX - nx * bellyWidth, midY - ny * bellyWidth, t1x, t1y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Wavy collagen crimp / striation lines inside belly (straighten as p -> 1)
  const waviness = Math.max(0.8, (1 - Math.min(1, p * 1.15)) * 6.5);
  ctx.strokeStyle = pal.alpha('write', 0.85);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  const steps = 22;
  for (let k = 0; k <= steps; k++) {
    const f = k / steps;
    const bx = t1x + (t2x - t1x) * f;
    const by = t1y + (t2y - t1y) * f;
    const wOff = Math.sin(f * Math.PI * 7) * waviness;
    if (k === 0) ctx.moveTo(bx + nx * wOff, by + ny * wOff);
    else ctx.lineTo(bx + nx * wOff, by + ny * wOff);
  }
  ctx.stroke();

  // Origin & insertion pins
  for (const [ax, ay, tag] of [
    [origX, origY, 'Origin'],
    [insX, insY, 'Insertion'],
  ]) {
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.arc(ax, ay, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.ink;
    ctx.font = '600 11px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = ax < cx ? 'right' : 'left';
    ctx.fillText(tag, ax + (ax < cx ? -8 : 8), ay + 4);
  }

  // Bone & nerve labels
  ctx.fillStyle = pal.muted;
  ctx.font = '11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(rig.proximalLabel, Math.min(box.x + box.w - 140, Math.max(box.x + 12, proxX - 30)), Math.max(box.y + 34, proxY - 8));
  ctx.fillStyle = pal.ink;
  ctx.fillText(rig.distalLabel, Math.min(box.x + box.w - 135, Math.max(box.x + 12, distX - 20)), Math.min(box.y + box.h - 32, distY + 16));

  // Bottom HUD bar inside rig panel
  const sLen = muscle.restingSarcomereUm + (muscle.stretchedSarcomereUm - muscle.restingSarcomereUm) * p;
  const crimpPct = Math.round((1 - Math.exp(-(p * stretch.mechanics.targetStrain) / stretch.mechanics.crimpStrain)) * 100);
  const romDeg = stretch.mechanics.romBaseDeg + stretch.mechanics.romMaxGainDeg * p;

  const hudY = box.y + box.h - 11;
  ctx.font = '600 11.5px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = pal.write;
  ctx.fillText(`Sarcomere: ${sLen.toFixed(2)} µm`, box.x + 12, hudY);
  ctx.fillStyle = pal.read;
  ctx.fillText(`Crimp uncoiled: ${crimpPct}%`, box.x + Math.min(165, box.w * 0.36), hudY);
  ctx.fillStyle = pal.good;
  ctx.fillText(`Angle: ${romDeg.toFixed(1)}°`, box.x + Math.min(325, box.w * 0.71), hudY);

  ctx.restore();
}

// ---- 2. 4-Layer Microscopic Tissue, Spindle & Capillary Perfusion View -------
export function drawTissueMicroscope(canvas, pal, { stretch, ws, stepIdx, holdSec }) {
  const { ctx, w, h } = sizeCanvas(canvas, wHint(canvas) < 520 ? 1.05 : 1.9, 290, 420);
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

  const padX = 12;
  const bandGap = 7;
  const bandH = Math.floor((h - 24 - bandGap * 3) / 4);
  const bandW = w - padX * 2;

  // Band 1: Sarcomere Actin-Myosin Overlap & Titin Spring
  const y1 = 10;
  drawBandFrame(ctx, pal, padX, y1, bandW, bandH, '1. SARCOMERE & TITIN SPRING', `L = ${sarcUm.toFixed(2)} µm · σ = ${ws.stressTotal[i].toFixed(1)} kPa`, 'write');
  const nSarc = w < 480 ? 3 : 5;
  const sSpan = Math.min((bandW - 40) / nSarc, 76 + stretchRatio * 24);
  const startX = padX + (bandW - nSarc * sSpan) * 0.5;
  const midY1 = y1 + bandH * 0.62;
  for (let k = 0; k < nSarc; k++) {
    const x0 = startX + k * sSpan;
    const x1 = x0 + sSpan;
    const xm = (x0 + x1) * 0.5;
    // Z-discs
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x0, midY1 - 13);
    ctx.lineTo(x0, midY1 + 13);
    ctx.moveTo(x1, midY1 - 13);
    ctx.lineTo(x1, midY1 + 13);
    ctx.stroke();

    // Titin elastic spring connecting Z-disc to thick filament
    ctx.strokeStyle = pal.write;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x0, midY1 - 8);
    ctx.lineTo(xm - sSpan * 0.22, midY1 - 8);
    ctx.moveTo(xm + sSpan * 0.22, midY1 - 8);
    ctx.lineTo(x1, midY1 - 8);
    ctx.stroke();

    // Thin actin filaments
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

    // Thick myosin filament in center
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
    '2. FASCIAL COLLAGEN CRIMP & HYALURONAN (HA) THIXOTROPY',
    `Crimp ${(crimp * 100).toFixed(0)}% straight · HA fluidity ${(haLub * 100).toFixed(0)}%`,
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
  // Hyaluronan chains between the two fascial layers (entangled blobs -> aligned strokes)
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
    '3. MUSCLE SPINDLE (Ia) ADAPTATION & SPINAL H-REFLEX',
    `Ia rate ${ia.toFixed(2)} · H-reflex ${(hRef * 100).toFixed(0)}% of baseline`,
    's4',
  );
  const midY3 = y3 + bandH * 0.63;
  // Intrafusal spindle capsule on left
  const spX = padX + bandW * 0.22;
  const spW = Math.min(110, bandW * 0.32) * (0.88 + 0.18 * stretchRatio);
  ctx.fillStyle = pal.alpha('s4', 0.2);
  ctx.strokeStyle = pal.s4;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(spX, midY3, spW * 0.5, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Annulospiral Ia coils around spindle center
  ctx.strokeStyle = pal.write;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let c = -3; c <= 3; c++) {
    ctx.moveTo(spX + c * 5 - 2, midY3 - 9);
    ctx.lineTo(spX + c * 5 + 2, midY3 + 9);
  }
  ctx.stroke();
  // Action potential spikes travelling along Ia axon toward spinal cord on right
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
    '4. CAPILLARY BED, eNOS NITRIC OXIDE & REACTIVE HYPEREMIA',
    `Flow ${flow.toFixed(2)}× · NO ${(no * 100).toFixed(0)}% · Metabolites ${(metab * 100).toFixed(0)}%`,
    isPost ? 'good' : 's2',
  );
  const midY4 = y4 + bandH * 0.64;
  // Vessel lumen radius: pinched during hold, dilated during post-stretch reactive hyperemia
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

  // Flowing Red Blood Cells (RBC discs)
  const nRbc = 10;
  ctx.fillStyle = pal.s2;
  for (let r = 0; r < nRbc; r++) {
    const u = ((r / nRbc) + time * 0.14 * flow) % 1;
    const rx = padX + 22 + u * (bandW - 44);
    ctx.beginPath();
    ctx.ellipse(rx, midY4, 5.5, Math.min(4.2, lumenR * 0.65), 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Stagnant nociceptive metabolite dots (H+, bradykinin) outside/inside vessel that get flushed out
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

  ctx.font = '700 11px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.fillStyle = pal.ink;
  ctx.textAlign = 'left';
  ctx.fillText(title, x + 10, y + 14);

  ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = pal.muted;
  ctx.textAlign = 'right';
  ctx.fillText(readoutText, x + w - 8, y + 14);
}

// ---- 3. Synchronized Time-Series Curves for the Single Hold ------------------
export function drawHoldCurves(canvas, pal, { ws, stepIdx, holdSec }) {
  const { ctx, w, h } = sizeCanvas(canvas, 2.35, 195, 290);
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, w, h);

  const pad = { l: 44, r: 16, t: 24, b: 30 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const tMax = ws.t[ws.n - 1] || 60;
  let maxStress = 10;
  for (let k = 0; k < ws.n; k++) if (ws.stressTotal[k] > maxStress) maxStress = ws.stressTotal[k];

  const tx = (t) => pad.l + (t / tMax) * pw;
  const tyNorm = (u) => pad.t + (1 - Math.max(0, Math.min(1.15, u)) / 1.15) * ph;

  // Shade hold window vs post-release hyperemia window
  const xHoldEnd = tx(holdSec);
  ctx.fillStyle = pal.alpha('write', 0.08);
  ctx.fillRect(pad.l, pad.t, xHoldEnd - pad.l, ph);
  ctx.fillStyle = pal.alpha('good', 0.08);
  ctx.fillRect(xHoldEnd, pad.t, pad.l + pw - xHoldEnd, ph);

  // Grid lines & labels
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.font = '11px "Atkinson Hyperlegible", system-ui, sans-serif';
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

  // 30s sweet spot vertical marker if holdSec >= 25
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

  // Series 1: Normalized Passive Tension sigma(t) / peakStress
  drawTraceLine(ctx, pal.s1, 2.3, [], ws.n, (k) => tx(ws.t[k]), (k) => tyNorm(ws.stressTotal[k] / maxStress));

  // Series 2: Spinal H-reflex excitability (normalized, 1.0 = baseline)
  drawTraceLine(ctx, pal.s4, 1.9, [5, 3], ws.n, (k) => tx(ws.t[k]), (k) => tyNorm(ws.hReflex[k] * 0.75));

  // Series 3: Capillary Perfusion Q(t) / 2.6
  drawTraceLine(ctx, pal.good, 2.1, [2, 2], ws.n, (k) => tx(ws.t[k]), (k) => tyNorm(ws.capillaryFlow[k] / 2.5));

  // Playhead cursor
  const curIdx = Math.max(0, Math.min(ws.n - 1, stepIdx));
  const cx = Math.round(tx(ws.t[curIdx])) + 0.5;
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, pad.t);
  ctx.lineTo(cx, pad.t + ph);
  ctx.stroke();

  // Top legend
  ctx.textAlign = 'left';
  ctx.font = '600 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.fillStyle = pal.s1;
  ctx.fillText('— Passive tension σ(t)', pad.l, 15);
  ctx.fillStyle = pal.s4;
  ctx.fillText('-- Spinal H-reflex tone', pad.l + 150, 15);
  ctx.fillStyle = pal.good;
  ctx.fillText('··· Capillary blood flow Q(t)', pad.l + 300, 15);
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
  const { ctx, w, h } = sizeCanvas(canvas, stacked ? 0.92 : 2.55, stacked ? 440 : 230, 560);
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
  ctx.font = '700 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('A. SINGLE HOLD (Bandy & Irion 1994)', box.x + 10, box.y + 16);

  const pad = { l: 34, r: 12, t: 26, b: 24 };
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
    ctx.font = '10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${s}s`, x, box.y + box.h - 8);
  }

  // Curve: ROM & viscoelastic relaxation % of 60s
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

  // Current holdSec marker
  const clampedS = Math.min(60, holdSec);
  const cur = holdDurationResponse(clampedS, stretch);
  const curPct = Math.min(100, cur.romFracOf60 * 100);
  const mx = px(clampedS);
  const my = py(curPct);
  ctx.fillStyle = pal.write;
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(mx, my, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = pal.write;
  ctx.font = '700 11px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = clampedS > 38 ? 'right' : 'left';
  ctx.fillText(`${clampedS}s → ${curPct.toFixed(0)}% of 60s gain`, mx + (clampedS > 38 ? -8 : 8), Math.max(box.y + 36, my - 6));
}

function drawSetDiminishingPanel(ctx, pal, box, stretch, holdSec, activeSets) {
  roundRect(ctx, box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.stroke();

  ctx.fillStyle = pal.ink;
  ctx.font = '700 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('B. SETS PER SESSION (Taylor 1990)', box.x + 10, box.y + 16);

  const data = repetitiveSetsResponse(4, holdSec, stretch);
  const pad = { l: 28, r: 12, t: 28, b: 24 };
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
    ctx.font = '700 10.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${item.cumBenefitPct.toFixed(0)}%`, bx + barW * 0.5, by - 4);

    ctx.fillStyle = pal.muted;
    ctx.font = '10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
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
  ctx.font = '700 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('C. 28-DAY MICRO-HABIT vs BINGE', box.x + 10, box.y + 16);

  const pad = { l: 28, r: 10, t: 28, b: 24 };
  const n = habit.days.length;
  const px = (d) => box.x + pad.l + (d / (n - 1)) * (box.w - pad.l - pad.r);
  const py = (pct) => box.y + pad.t + (1 - pct / 100) * (box.h - pad.t - pad.b);

  // Binge curve (dashed bad/s2)
  drawTraceLine(ctx, pal.s2, 1.8, [4, 3], n, (k) => px(habit.days[k]), (k) => py(habit.bingeMobility[k]));
  // Daily micro-habit curve (solid good)
  drawTraceLine(ctx, pal.good, 2.4, [], n, (k) => px(habit.days[k]), (k) => py(habit.microMobility[k]));

  ctx.font = '600 10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.fillStyle = pal.good;
  ctx.fillText(`— Daily micro (${habit.finalMicroMobilityPct.toFixed(0)}%)`, box.x + pad.l, box.y + box.h - 8);
  ctx.fillStyle = pal.s2;
  ctx.fillText(`-- Rare 20m binge (${habit.finalBingeMobilityPct.toFixed(0)}%)`, box.x + pad.l + 115, box.y + box.h - 8);
}

// ---- 5. Segmental Kinetic-Chain & Posture Equilibrium Canvas -----------------
export function drawPostureChain(canvas, pal, { posture }) {
  const { ctx, w, h } = sizeCanvas(canvas, wHint(canvas) < 520 ? 1.05 : 1.75, 280, 380);
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, w, h);

  const figW = Math.min(w * 0.44, h * 0.72);
  const cx = w * 0.27;
  const botY = h - 24;
  const figH = h - 48;
  const px = (nx) => cx + (nx - 0.48) * figW * 2.2;
  const py = (ny) => botY - ny * figH;

  // Plumb line (gravitational vertical reference)
  ctx.strokeStyle = pal.alpha('muted', 0.35);
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(px(0.48), 16);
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
      ctx.arc(px(pts[k].x), py(pts[k].y), width * 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
    // Cranium circle
    const hx = px(chain.head.x);
    const hy = py(chain.head.y);
    ctx.beginPath();
    ctx.arc(hx, hy - 10, 13, 0, Math.PI * 2);
    if (fillHead) {
      ctx.fillStyle = pal.alpha('good', 0.2);
      ctx.fill();
    }
    ctx.stroke();
    ctx.restore();
  };

  // Draw stiff desk baseline (dashed) then post-stretch chain (solid)
  drawSkeleton(posture.chainBase, pal.alpha('bad', 0.65), 3.5, [5, 4], false);
  drawSkeleton(posture.chainAfter, pal.good, 4.5, [], true);

  // Right side: 5 quantitative joint-load gauges comparing Before vs After
  const gx = Math.floor(w * 0.48);
  const gw = w - gx - 16;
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
      label: 'C7 cervical forward-head moment',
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

  const rowH = Math.floor((h - 28) / rows.length);
  for (let r = 0; r < rows.length; r++) {
    const item = rows[r];
    const ry = 16 + r * rowH;
    ctx.fillStyle = pal.ink;
    ctx.font = '600 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(item.label, gx, ry + 12);

    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = pal.good;
    ctx.textAlign = 'right';
    ctx.fillText(`${item.before} → ${item.after} (${item.delta})`, gx + gw, ry + 12);

    // Dual bar: faded red/muted for before, solid green/blue for after
    const barY = ry + 18;
    const barH = 8;
    ctx.fillStyle = pal.alpha('line', 0.6);
    roundRect(ctx, gx, barY, gw, barH, 4);
    ctx.fill();

    if (!item.moreIsGood) {
      ctx.fillStyle = pal.alpha('bad', 0.35);
      roundRect(ctx, gx, barY, gw * item.fracBefore, barH, 4);
      ctx.fill();
      ctx.fillStyle = pal.good;
      roundRect(ctx, gx, barY, gw * item.fracAfter, barH, 4);
      ctx.fill();
    } else {
      ctx.fillStyle = pal.good;
      roundRect(ctx, gx, barY, gw * item.fracAfter, barH, 4);
      ctx.fill();
      ctx.fillStyle = pal.alpha('bad', 0.55);
      roundRect(ctx, gx, barY, gw * item.fracBefore, barH, 4);
      ctx.fill();
    }
  }
}
