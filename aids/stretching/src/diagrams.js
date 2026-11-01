// Detailed multi-tissue anatomical illustration & kinematic articulation engine.
// Renders regional dissections showing:
//   - Bones & bony landmarks ('bone')
//   - Articular cartilage, intervertebral discs, labra & synovial bursae ('cartilage')
//   - Ligaments, joint capsules & retinacula ('ligament')
//   - Tendons, aponeuroses & myotendinous junctions ('tendon')
//   - Muscle bellies with parallel/pennate fascicles & collagen crimp ('muscle')
//   - Peripheral nerves, plexuses & neurovascular tunnels ('nerve')
// All geometry articulates continuously with `strainProgress` (0..1) and reads
// colours exclusively from CSS tokens via `pal`.

import { STRETCHES } from './anatomy.js';

export const TISSUE_LAYERS = [
  { id: 'all', label: 'All tissues', token: 'ink' },
  { id: 'bone', label: 'Bones', token: 'ink' },
  { id: 'cartilage', label: 'Cartilage, discs & bursae', token: 'read' },
  { id: 'ligament', label: 'Ligaments & capsules', token: 's4' },
  { id: 'tendon', label: 'Tendons & aponeuroses', token: 's3' },
  { id: 'muscle', label: 'Muscles & fascicles', token: 's2' },
  { id: 'nerve', label: 'Nerves & tunnels', token: 'write' },
];

export const TISSUE_BADGE = {
  bone: { tag: 'BONE', token: 'ink' },
  cartilage: { tag: 'CARTILAGE / DISC', token: 'read' },
  ligament: { tag: 'LIGAMENT / CAPSULE', token: 's4' },
  tendon: { tag: 'TENDON / APONEUROSIS', token: 's3' },
  muscle: { tag: 'MUSCLE BELLY', token: 's2' },
  nerve: { tag: 'NERVE', token: 'write' },
};

const lerp = (a, b, t) => a + (b - a) * t;
const lerpPt = (p0, p1, t) => [lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t)];

function layerAlpha(activeLayer, kind, base = 1.0) {
  if (!activeLayer || activeLayer === 'all') return base;
  if (activeLayer === kind) return Math.min(1.0, base * 1.15);
  return base * 0.18;
}

// ---- Low-level Anatomical Drawing Primitives --------------------------------

// Draw an articulated or contoured bone polygon/capsule with cortical outline
// and spongy trabecular cross-hatching near ends.
function drawBoneShape(ctx, pal, pts, { closed = true, width = 0, activeLayer = 'all', hatchEnds = true } = {}) {
  const a = layerAlpha(activeLayer, 'bone', 1.0);
  ctx.save();
  ctx.globalAlpha = a;
  if (width > 0 && pts.length === 2) {
    // Long bone shaft with epiphyseal flares
    const [p0, p1] = pts;
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L;
    const uy = dy / L;
    const nx = -uy;
    const ny = ux;
    const w0 = width * 1.28;
    const wm = width * 0.72;
    const w1 = width * 1.32;
    const m = [(p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5];

    ctx.beginPath();
    ctx.moveTo(p0[0] + nx * w0, p0[1] + ny * w0);
    ctx.quadraticCurveTo(m[0] + nx * wm, m[1] + ny * wm, p1[0] + nx * w1, p1[1] + ny * w1);
    ctx.arc(p1[0], p1[1], w1, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false);
    ctx.quadraticCurveTo(m[0] - nx * wm, m[1] - ny * wm, p0[0] - nx * w0, p0[1] - ny * w0);
    ctx.arc(p0[0], p0[1], w0, Math.atan2(-ny, -nx), Math.atan2(ny, nx), false);
    ctx.closePath();

    ctx.fillStyle = pal.alpha('ink', 0.11);
    ctx.fill();
    ctx.strokeStyle = pal.alpha('ink', 0.82);
    ctx.lineWidth = 1.9;
    ctx.stroke();

    // Trabecular lines at bone ends
    if (hatchEnds) {
      ctx.strokeStyle = pal.alpha('ink', 0.22);
      ctx.lineWidth = 1.0;
      for (const end of [p0, p1]) {
        ctx.beginPath();
        ctx.arc(end[0], end[1], width * 0.85, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  } else {
    ctx.beginPath();
    for (let k = 0; k < pts.length; k++) {
      if (k === 0) ctx.moveTo(pts[k][0], pts[k][1]);
      else ctx.lineTo(pts[k][0], pts[k][1]);
    }
    if (closed) ctx.closePath();
    ctx.fillStyle = pal.alpha('ink', 0.11);
    if (closed) ctx.fill();
    ctx.strokeStyle = pal.alpha('ink', 0.82);
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();
}

// Draw hyaline articular cartilage pad, fibrocartilage disc, labrum, or bursa.
function drawCartilagePad(ctx, pal, pts, { kind = 'disc', radius = 10, activeLayer = 'all' } = {}) {
  const a = layerAlpha(activeLayer, 'cartilage', 1.0);
  ctx.save();
  ctx.globalAlpha = a;
  if (kind === 'bursa') {
    const [cx, cy] = pts[0];
    const rx = pts[1]?.[0] || radius;
    const ry = pts[1]?.[1] || radius * 0.55;
    const rot = pts[1]?.[2] || 0;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
    ctx.fillStyle = pal.alpha('read', 0.26);
    ctx.fill();
    ctx.strokeStyle = pal.read;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 2]);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (kind === 'arc') {
    const [cx, cy] = pts[0];
    const [r, a0, a1] = pts[1];
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.strokeStyle = pal.read;
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.strokeStyle = pal.alpha('board', 0.55);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  } else {
    // Fibrocartilage intervertebral disc / costal cartilage / meniscus polygon
    ctx.beginPath();
    for (let k = 0; k < pts.length; k++) {
      if (k === 0) ctx.moveTo(pts[k][0], pts[k][1]);
      else ctx.lineTo(pts[k][0], pts[k][1]);
    }
    ctx.closePath();
    ctx.fillStyle = pal.alpha('read', 0.34);
    ctx.fill();
    ctx.strokeStyle = pal.read;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Central nucleus pulposus / chondral highlight
    if (pts.length >= 4) {
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      ctx.fillStyle = pal.alpha('read', 0.55);
      ctx.beginPath();
      ctx.arc(cx, cy, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// Draw a dense regular collagen ligament band or joint capsule strap with
// oblique/parallel fiber cross-striations.
function drawLigamentStrap(ctx, pal, p0, p1, { width = 7, curve = 0, activeLayer = 'all' } = {}) {
  const a = layerAlpha(activeLayer, 'ligament', 1.0);
  ctx.save();
  ctx.globalAlpha = a;
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L;
  const uy = dy / L;
  const nx = -uy;
  const ny = ux;
  const mid = [(p0[0] + p1[0]) * 0.5 + nx * curve, (p0[1] + p1[1]) * 0.5 + ny * curve];
  const hw = width * 0.5;

  ctx.beginPath();
  ctx.moveTo(p0[0] + nx * hw, p0[1] + ny * hw);
  ctx.quadraticCurveTo(mid[0] + nx * hw, mid[1] + ny * hw, p1[0] + nx * hw, p1[1] + ny * hw);
  ctx.lineTo(p1[0] - nx * hw, p1[1] - ny * hw);
  ctx.quadraticCurveTo(mid[0] - nx * hw, mid[1] - ny * hw, p0[0] - nx * hw, p0[1] - ny * hw);
  ctx.closePath();

  ctx.fillStyle = pal.alpha('s4', 0.24);
  ctx.fill();
  ctx.strokeStyle = pal.s4;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Internal collagen cross-fibers
  ctx.strokeStyle = pal.alpha('s4', 0.72);
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  for (const off of [-0.25, 0.25]) {
    ctx.moveTo(p0[0] + nx * hw * off, p0[1] + ny * hw * off);
    ctx.quadraticCurveTo(mid[0] + nx * hw * off, mid[1] + ny * hw * off, p1[0] + nx * hw * off, p1[1] + ny * hw * off);
  }
  ctx.stroke();
  ctx.restore();
}

// Draw a collagenous tendon or aponeurotic sheet connecting bone to muscle belly.
function drawTendonCord(ctx, pal, p0, p1, { width = 6, curve = 0, activeLayer = 'all' } = {}) {
  const a = layerAlpha(activeLayer, 'tendon', 1.0);
  ctx.save();
  ctx.globalAlpha = a;
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L;
  const ny = dx / L;
  const mid = [(p0[0] + p1[0]) * 0.5 + nx * curve, (p0[1] + p1[1]) * 0.5 + ny * curve];
  const hw = width * 0.5;

  ctx.beginPath();
  ctx.moveTo(p0[0] + nx * hw, p0[1] + ny * hw);
  ctx.quadraticCurveTo(mid[0] + nx * hw, mid[1] + ny * hw, p1[0] + nx * hw, p1[1] + ny * hw);
  ctx.lineTo(p1[0] - nx * hw, p1[1] - ny * hw);
  ctx.quadraticCurveTo(mid[0] - nx * hw, mid[1] - ny * hw, p0[0] - nx * hw, p0[1] - ny * hw);
  ctx.closePath();

  ctx.fillStyle = pal.alpha('s3', 0.26);
  ctx.fill();
  ctx.strokeStyle = pal.s3;
  ctx.lineWidth = 1.7;
  ctx.stroke();

  // Parallel dense collagen fibril lines
  ctx.strokeStyle = pal.alpha('s3', 0.82);
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(p0[0], p0[1]);
  ctx.quadraticCurveTo(mid[0], mid[1], p1[0], p1[1]);
  ctx.stroke();
  ctx.restore();
}

// Draw a striated anatomical muscle belly with proximal/distal tendons and
// internal fascicles + wavy collagen crimp that straightens with `strainProgress`.
function drawMuscleBelly(
  ctx,
  pal,
  orig,
  ins,
  {
    bellyStart = 0.16,
    bellyEnd = 0.82,
    width = 18,
    curve = 0,
    pennate = false,
    strainProgress = 0.75,
    activeLayer = 'all',
    primary = true,
  } = {},
) {
  const dx = ins[0] - orig[0];
  const dy = ins[1] - orig[1];
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L;
  const uy = dy / L;
  const nx = -uy;
  const ny = ux;

  const ptAt = (u, lat = 0) => {
    const arc = 4 * u * (1 - u) * curve;
    return [orig[0] + ux * L * u + nx * (arc + lat), orig[1] + uy * L * u + ny * (arc + lat)];
  };

  const t1 = ptAt(bellyStart);
  const t2 = ptAt(bellyEnd);

  // Draw proximal & distal tendons on the 'tendon' layer
  if (bellyStart > 0.02) {
    drawTendonCord(ctx, pal, orig, t1, { width: Math.max(4.5, width * 0.34), curve: curve * 0.18, activeLayer });
  }
  if (bellyEnd < 0.98) {
    drawTendonCord(ctx, pal, t2, ins, { width: Math.max(4.5, width * 0.34), curve: curve * 0.18, activeLayer });
  }

  // Draw muscle belly envelope & striated fascicles on the 'muscle' layer
  const a = layerAlpha(activeLayer, 'muscle', 1.0);
  ctx.save();
  ctx.globalAlpha = a;
  const effW = Math.max(6, width * (1 - 0.22 * strainProgress));
  const midTop = ptAt((bellyStart + bellyEnd) * 0.5, effW);
  const midBot = ptAt((bellyStart + bellyEnd) * 0.5, -effW);

  const colorKey = primary ? 's2' : 'accent';
  ctx.beginPath();
  ctx.moveTo(t1[0], t1[1]);
  ctx.quadraticCurveTo(midTop[0], midTop[1], t2[0], t2[1]);
  ctx.quadraticCurveTo(midBot[0], midBot[1], t1[0], t1[1]);
  ctx.closePath();
  ctx.fillStyle = pal.alpha(colorKey, primary ? 0.28 : 0.18);
  ctx.fill();
  ctx.strokeStyle = pal[colorKey];
  ctx.lineWidth = primary ? 2.1 : 1.5;
  ctx.stroke();

  // Internal fascicle striations + crimp waviness
  ctx.save();
  ctx.clip();
  const crimpAmp = Math.max(0.4, (1 - Math.min(1, strainProgress * 1.15)) * 3.8);
  ctx.strokeStyle = pal.alpha(colorKey, 0.78);
  ctx.lineWidth = 1.15;

  if (pennate) {
    // Central aponeurotic septum + feather-like pennate fibers
    const mMid = ptAt((bellyStart + bellyEnd) * 0.5, 0);
    ctx.strokeStyle = pal.s3;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(t1[0], t1[1]);
    ctx.quadraticCurveTo(mMid[0], mMid[1], t2[0], t2[1]);
    ctx.stroke();

    ctx.strokeStyle = pal.alpha(colorKey, 0.78);
    ctx.lineWidth = 1.1;
    for (let k = 1; k <= 8; k++) {
      const u = bellyStart + ((bellyEnd - bellyStart) * k) / 9;
      const cPt = ptAt(u, 0);
      const topPt = ptAt(u - 0.05, effW * 0.9);
      const botPt = ptAt(u - 0.05, -effW * 0.9);
      ctx.beginPath();
      ctx.moveTo(cPt[0], cPt[1]);
      ctx.lineTo(topPt[0], topPt[1]);
      ctx.moveTo(cPt[0], cPt[1]);
      ctx.lineTo(botPt[0], botPt[1]);
      ctx.stroke();
    }
  } else {
    for (const latFrac of [-0.58, -0.2, 0.2, 0.58]) {
      ctx.beginPath();
      const segs = 18;
      for (let s = 0; s <= segs; s++) {
        const f = s / segs;
        const u = bellyStart + (bellyEnd - bellyStart) * f;
        const env = Math.sin(f * Math.PI);
        const wave = Math.sin(f * Math.PI * 6) * crimpAmp * env;
        const pt = ptAt(u, latFrac * effW * env + wave);
        if (s === 0) ctx.moveTo(pt[0], pt[1]);
        else ctx.lineTo(pt[0], pt[1]);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
  ctx.restore();
}

// Draw a branching peripheral nerve trunk with epineurial highlight.
function drawNervePath(ctx, pal, pts, { branches = [], activeLayer = 'all' } = {}) {
  const a = layerAlpha(activeLayer, 'nerve', 1.0);
  ctx.save();
  ctx.globalAlpha = a;
  const strokeSpline = (arr, w, col, dash = []) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (let k = 0; k < arr.length; k++) {
      if (k === 0) ctx.moveTo(arr[k][0], arr[k][1]);
      else ctx.lineTo(arr[k][0], arr[k][1]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };

  // Outer epineurial glow + inner axon core
  strokeSpline(pts, 4.8, pal.alpha('write', 0.28));
  strokeSpline(pts, 2.3, pal.write);
  for (const br of branches) {
    strokeSpline(br, 3.4, pal.alpha('write', 0.22));
    strokeSpline(br, 1.6, pal.write, [4, 2]);
  }
  ctx.restore();
}

// ---- Callout Pin & Leader-Line Overlay --------------------------------------
function drawCallouts(ctx, pal, box, callouts, { activeLayer = 'all', selectedPinIndex = -1 } = {}) {
  const pins = [];
  ctx.save();
  for (let i = 0; i < callouts.length; i++) {
    const c = callouts[i];
    if (activeLayer !== 'all' && c.kind !== activeLayer) continue;

    const badge = TISSUE_BADGE[c.kind] || TISSUE_BADGE.bone;
    const isSel = i === selectedPinIndex;
    const col = pal[badge.token] || pal.ink;

    // Leader line from anatomical anchor (ax, ay) to label position (lx, ly)
    ctx.strokeStyle = isSel ? pal.write : pal.alpha(badge.token, 0.72);
    ctx.lineWidth = isSel ? 1.9 : 1.15;
    ctx.beginPath();
    ctx.moveTo(c.ax, c.ay);
    ctx.lineTo(c.lx, c.ly);
    ctx.stroke();

    // Anchor dot on tissue
    ctx.fillStyle = col;
    ctx.strokeStyle = pal.board;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(c.ax, c.ay, isSel ? 4.8 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Pill label at (lx, ly)
    ctx.font = `${isSel ? '700' : '600'} 10.5px "Atkinson Hyperlegible", system-ui, sans-serif`;
    const textW = ctx.measureText(c.label).width;
    const pw = textW + 12;
    const ph = 17;
    const alignRight = c.lx < c.ax;
    const rx = Math.max(box.x + 4, Math.min(box.x + box.w - pw - 4, alignRight ? c.lx - pw : c.lx));
    const ry = Math.max(box.y + 22, Math.min(box.y + box.h - ph - 22, c.ly - ph * 0.5));

    ctx.fillStyle = isSel ? pal.alpha('write', 0.24) : pal.alpha('board', 0.88);
    ctx.strokeStyle = isSel ? pal.write : col;
    ctx.lineWidth = isSel ? 1.8 : 1.1;
    ctx.beginPath();
    ctx.roundRect(rx, ry, pw, ph, 4);
    ctx.fill();
    ctx.stroke();

    // Left tissue colour bar on pill
    ctx.fillStyle = col;
    ctx.fillRect(rx, ry, 3.5, ph);

    ctx.fillStyle = pal.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(c.label, rx + 7, ry + ph * 0.5 + 0.5);

    pins.push({
      index: i,
      ...c,
      rx,
      ry,
      rw: pw,
      rh: ph,
    });
  }
  ctx.restore();
  return pins;
}

// ---- Detailed Whole-Body Skeleton & Myology Map (Left Panel) ----------------
export function drawDetailedWholeBodyMap(ctx, pal, box, activeStretch, selectedIds) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = '700 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('MUSCULOSKELETAL BODY MAP (tap any region)', box.x + 10, box.y + 17);

  const cx = box.x + box.w * 0.5;
  const topY = box.y + 26;
  const figH = box.h - 50;
  const figW = Math.min(box.w * 0.88, figH * 0.66);
  const px = (nx) => cx + (nx - 0.5) * figW;
  const py = (ny) => topY + ny * figH;

  // 1. Detailed Axial & Appendicular Skeleton
  ctx.strokeStyle = pal.alpha('ink', 0.36);
  ctx.fillStyle = pal.alpha('ink', 0.08);
  ctx.lineWidth = 1.6;

  // Cranium & mandible
  ctx.beginPath();
  ctx.ellipse(px(0.5), py(0.075), figW * 0.068, figH * 0.044, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Individual Cervical (C1-C7), Thoracic (T1-T12) & Lumbar (L1-L5) vertebrae + discs
  for (let v = 0; v < 18; v++) {
    const vy = lerp(0.125, 0.445, v / 17);
    const vw = figW * lerp(0.026, 0.052, v / 17);
    ctx.fillStyle = v % 2 === 0 ? pal.alpha('ink', 0.22) : pal.alpha('read', 0.35);
    ctx.fillRect(px(0.5) - vw * 0.5, py(vy) - 2, vw, 3.5);
  }

  // Ribcage pairs (Ribs 1-10 + Sternum + Costal Cartilage arc)
  ctx.strokeStyle = pal.alpha('ink', 0.34);
  ctx.lineWidth = 1.5;
  for (let r = 0; r < 6; r++) {
    const ry = lerp(0.21, 0.34, r / 5);
    const rw = figW * (0.11 + 0.045 * Math.sin((r / 5) * Math.PI));
    ctx.beginPath();
    ctx.ellipse(px(0.5), py(ry), rw, figH * 0.016, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Sternum midline
  ctx.fillStyle = pal.alpha('ink', 0.2);
  ctx.fillRect(px(0.5) - 3, py(0.205), 6, py(0.32) - py(0.205));

  // Clavicles & Scapulae
  ctx.strokeStyle = pal.alpha('ink', 0.5);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(px(0.33), py(0.205));
  ctx.quadraticCurveTo(px(0.42), py(0.195), px(0.49), py(0.205));
  ctx.moveTo(px(0.51), py(0.205));
  ctx.quadraticCurveTo(px(0.58), py(0.195), px(0.67), py(0.205));
  ctx.stroke();

  // Pelvic girdle (Iliac wings, sacrum, pubic symphysis, obturator rings)
  ctx.beginPath();
  ctx.ellipse(px(0.42), py(0.475), figW * 0.075, figH * 0.045, -0.3, 0, Math.PI * 2);
  ctx.ellipse(px(0.58), py(0.475), figW * 0.075, figH * 0.045, 0.3, 0, Math.PI * 2);
  ctx.fillStyle = pal.alpha('ink', 0.12);
  ctx.fill();
  ctx.strokeStyle = pal.alpha('ink', 0.45);
  ctx.lineWidth = 1.7;
  ctx.stroke();
  // Pubic symphysis cartilage pad
  ctx.fillStyle = pal.read;
  ctx.fillRect(px(0.5) - 2, py(0.50), 4, 7);

  // Upper limbs (Humerus, Radius/Ulna, Carpus/Hand)
  for (const sgn of [-1, 1]) {
    ctx.strokeStyle = pal.alpha('ink', 0.42);
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(px(0.5 + sgn * 0.17), py(0.21));
    ctx.lineTo(px(0.5 + sgn * 0.20), py(0.36));
    ctx.stroke();
    // Radius & Ulna pair
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(px(0.5 + sgn * 0.195), py(0.36));
    ctx.lineTo(px(0.5 + sgn * 0.215), py(0.50));
    ctx.moveTo(px(0.5 + sgn * 0.208), py(0.36));
    ctx.lineTo(px(0.5 + sgn * 0.232), py(0.50));
    ctx.stroke();
  }

  // Lower limbs (Femur with neck/trochanter, Patella, Tibia & Fibula, Talus/Calcaneus)
  for (const sgn of [-1, 1]) {
    const hipX = px(0.5 + sgn * 0.10);
    const hipY = py(0.50);
    const trochX = px(0.5 + sgn * 0.125);
    const trochY = py(0.515);
    const kneeX = px(0.5 + sgn * 0.09);
    const kneeY = py(0.715);
    const ankX = px(0.5 + sgn * 0.088);
    const ankY = py(0.90);

    // Femoral neck + shaft
    ctx.strokeStyle = pal.alpha('ink', 0.48);
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(trochX, trochY);
    ctx.lineTo(kneeX, kneeY);
    ctx.stroke();

    // Knee meniscus cartilage & patella
    ctx.strokeStyle = pal.read;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(kneeX - 6, kneeY);
    ctx.lineTo(kneeX + 6, kneeY);
    ctx.stroke();

    // Tibia + Fibula
    ctx.strokeStyle = pal.alpha('ink', 0.48);
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(kneeX, kneeY + 2);
    ctx.lineTo(ankX, ankY);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(kneeX + sgn * 5, kneeY + 4);
    ctx.lineTo(ankX + sgn * 5, ankY);
    ctx.stroke();

    // Foot & calcaneus
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(ankX - sgn * 3, ankY + 3);
    ctx.lineTo(ankX + sgn * 12, ankY + 7);
    ctx.stroke();
  }

  // 2. Superficial Myology Contours on the Body Map (subtle muscle bellies)
  const muscleZones = [
    // Upper traps
    [
      [px(0.5), py(0.13)],
      [px(0.34), py(0.205)],
      [px(0.46), py(0.22)],
    ],
    [
      [px(0.5), py(0.13)],
      [px(0.66), py(0.205)],
      [px(0.54), py(0.22)],
    ],
    // Pecs
    [
      [px(0.49), py(0.21)],
      [px(0.35), py(0.22)],
      [px(0.40), py(0.30)],
      [px(0.49), py(0.30)],
    ],
    // Lats
    [
      [px(0.52), py(0.30)],
      [px(0.63), py(0.26)],
      [px(0.59), py(0.44)],
      [px(0.51), py(0.45)],
    ],
    // Iliopsoas & Quads (left side)
    [
      [px(0.48), py(0.38)],
      [px(0.42), py(0.53)],
      [px(0.38), py(0.69)],
      [px(0.44), py(0.69)],
    ],
    // Hamstrings & Calves (right side)
    [
      [px(0.56), py(0.51)],
      [px(0.62), py(0.69)],
      [px(0.55), py(0.69)],
    ],
    [
      [px(0.56), py(0.73)],
      [px(0.62), py(0.82)],
      [px(0.58), py(0.89)],
      [px(0.55), py(0.82)],
    ],
  ];
  ctx.fillStyle = pal.alpha('s2', 0.14);
  ctx.strokeStyle = pal.alpha('s2', 0.32);
  ctx.lineWidth = 1;
  for (const poly of muscleZones) {
    ctx.beginPath();
    poly.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // 3. Downstream Relieved Connectors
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
    ctx.arc(px(rel.x), py(rel.y), 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.good;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = pal.good;
    ctx.font = '600 10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = rel.x >= 0.5 ? 'left' : 'right';
    ctx.fillText(`↓ ${rel.label}`, px(rel.x) + (rel.x >= 0.5 ? 11 : -11), py(rel.y) + 3);
    ctx.restore();
  }

  // 4. Interactive Stretch Nodes
  const hotspots = [];
  for (const s of STRETCHES) {
    const node = s.bodyMap.targetNodes[0];
    const x = px(node.x);
    const y = py(node.y);
    const isCurrent = s.id === activeStretch.id;
    const inSession = selectedIds.includes(s.id);
    const rad = isCurrent ? 9.5 : inSession ? 7 : 5.2;

    if (isCurrent || inSession) {
      ctx.fillStyle = pal.alpha(isCurrent ? 'write' : 's1', isCurrent ? 0.3 : 0.2);
      ctx.beginPath();
      ctx.arc(x, y, rad + 5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = isCurrent ? pal.write : inSession ? pal.s1 : pal.surface;
    ctx.strokeStyle = isCurrent ? pal.ink : inSession ? pal.s1 : pal.muted;
    ctx.lineWidth = isCurrent ? 2.2 : 1.4;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (isCurrent) {
      ctx.fillStyle = pal.write;
      ctx.font = '700 11px "Atkinson Hyperlegible", system-ui, sans-serif';
      ctx.textAlign = node.x < 0.48 ? 'right' : 'left';
      ctx.fillText(node.label, x + (node.x < 0.48 ? -13 : 13), y - 2);
    }

    hotspots.push({ id: s.id, x, y, r: Math.max(14, rad + 6) });
  }

  const legY = box.y + box.h - 9;
  ctx.font = '10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.write;
  ctx.fillText('● Active dissection', box.x + 10, legY);
  ctx.fillStyle = pal.s1;
  ctx.fillText('● In session', box.x + 114, legY);
  ctx.fillStyle = pal.good;
  ctx.fillText('◌ Unloaded joint', box.x + 190, legY);

  ctx.restore();
  return hotspots;
}

// ---- Detailed Regional Anatomical Dissection Plate (Right Panel) ------------
export function drawRegionalDissection(
  ctx,
  pal,
  box,
  stretch,
  { strainProgress = 0.8, activeLayer = 'all', selectedPinIndex = -1 } = {},
) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = '700 11.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`REGIONAL ANATOMICAL DISSECTION · ${stretch.jointRig.jointName.toUpperCase()}`, box.x + 12, box.y + 17);

  // Coordinate mapping helper inside box (normalized [0,1] x [0,1] inside inner stage)
  const pad = { l: 14, r: 14, t: 26, b: 30 };
  const sw = box.w - pad.l - pad.r;
  const sh = box.h - pad.t - pad.b;
  const P = (nx, ny) => [box.x + pad.l + nx * sw, box.y + pad.t + ny * sh];

  const p = Math.max(0, Math.min(1.1, strainProgress));
  const callouts = renderPlateById(stretch.id, ctx, pal, P, Math.min(sw, sh), p, activeLayer);

  const pins = drawCallouts(ctx, pal, box, callouts, { activeLayer, selectedPinIndex });

  // Bottom tissue colour key + live sarcomere/crimp HUD
  const muscle = stretch.primaryMuscles[0];
  const sLen = muscle.restingSarcomereUm + (muscle.stretchedSarcomereUm - muscle.restingSarcomereUm) * p;
  const crimpPct = Math.round((1 - Math.exp(-(p * stretch.mechanics.targetStrain) / stretch.mechanics.crimpStrain)) * 100);
  const hudY = box.y + box.h - 9;

  ctx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.s2;
  ctx.fillText(`■ Muscle (${sLen.toFixed(2)} µm)`, box.x + 12, hudY);
  ctx.fillStyle = pal.s3;
  ctx.fillText(`■ Tendon (${crimpPct}% uncoiled)`, box.x + 148, hudY);
  ctx.fillStyle = pal.s4;
  ctx.fillText('■ Ligament', box.x + 302, hudY);
  ctx.fillStyle = pal.read;
  ctx.fillText('■ Cartilage/Disc', box.x + 378, hudY);
  ctx.fillStyle = pal.write;
  ctx.fillText('■ Nerve', box.x + 485, hudY);

  ctx.restore();
  return pins;
}

// ---- 10 Custom Multi-Tissue Anatomical Plates -------------------------------
function renderPlateById(id, ctx, pal, P, scale, p, activeLayer) {
  switch (id) {
    case 'iliopsoas':
      return plateIliopsoas(ctx, pal, P, scale, p, activeLayer);
    case 'pec-minor':
      return platePecMinor(ctx, pal, P, scale, p, activeLayer);
    case 'upper-trap-levator':
      return plateUpperTrapLevator(ctx, pal, P, scale, p, activeLayer);
    case 'piriformis-glute':
      return platePiriformis(ctx, pal, P, scale, p, activeLayer);
    case 'supine-hamstring':
      return plateHamstring(ctx, pal, P, scale, p, activeLayer);
    case 'suboccipital-thoracic':
      return plateSuboccipital(ctx, pal, P, scale, p, activeLayer);
    case 'calf-soleus':
      return plateCalfSoleus(ctx, pal, P, scale, p, activeLayer);
    case 'lat-ql-sidebend':
      return plateLatQl(ctx, pal, P, scale, p, activeLayer);
    case 'hip-90-90-adductor':
      return plateAdductorHip(ctx, pal, P, scale, p, activeLayer);
    case 'wrist-flexor-median':
      return plateWristMedian(ctx, pal, P, scale, p, activeLayer);
    default:
      return plateIliopsoas(ctx, pal, P, scale, p, activeLayer);
  }
}

// 1. ILIOPSOAS & RECTUS FEMORIS (Lumbopelvic & Anterior Hip Dissection)
function plateIliopsoas(ctx, pal, P, scale, p, activeLayer) {
  // Pelvis tilts posteriorly slightly as p increases, femur extends backward
  const hip = P(0.46, 0.54);
  const femAngle = ((76 + p * 34) * Math.PI) / 180; // 76 deg (flexed) -> 110 deg (extended)
  const femLen = 0.36;
  const knee = [hip[0] + Math.cos(femAngle) * femLen * scale, hip[1] + Math.sin(femAngle) * femLen * scale];
  const lTroch = [hip[0] + Math.cos(femAngle - 0.32) * 0.095 * scale, hip[1] + Math.sin(femAngle - 0.32) * 0.095 * scale];
  const gTroch = [hip[0] + Math.cos(femAngle + 0.55) * 0.075 * scale, hip[1] + Math.sin(femAngle + 0.55) * 0.075 * scale];

  // Lumbar bodies T12, L1, L2, L3, L4, L5 + intervertebral discs
  const verts = [];
  for (let k = 0; k < 6; k++) {
    const u = k / 5;
    const lordosis = (1 - 0.45 * p) * 0.045 * Math.sin(u * Math.PI);
    const vc = P(0.43 - lordosis, lerp(0.11, 0.41, u));
    verts.push(vc);
    const vw = 20;
    const vh = 11;
    drawBoneShape(
      ctx,
      pal,
      [
        [vc[0] - vw, vc[1] - vh * 0.5],
        [vc[0] + vw, vc[1] - vh * 0.5],
        [vc[0] + vw, vc[1] + vh * 0.5],
        [vc[0] - vw, vc[1] + vh * 0.5],
      ],
      { activeLayer },
    );
    // Spinous process on right (posterior)
    drawBoneShape(
      ctx,
      pal,
      [
        [vc[0] + vw, vc[1] - 4],
        [vc[0] + vw + 15, vc[1] + 2],
        [vc[0] + vw, vc[1] + 5],
      ],
      { activeLayer },
    );
    if (k < 5) {
      const nextU = (k + 1) / 5;
      const nextLord = (1 - 0.45 * p) * 0.045 * Math.sin(nextU * Math.PI);
      const vn = P(0.43 - nextLord, lerp(0.11, 0.41, nextU));
      drawCartilagePad(
        ctx,
        pal,
        [
          [vc[0] - vw + 2, vc[1] + vh * 0.5],
          [vc[0] + vw - 2, vc[1] + vh * 0.5],
          [vn[0] + vw - 2, vn[1] - vh * 0.5],
          [vn[0] - vw + 2, vn[1] - vh * 0.5],
        ],
        { kind: 'disc', activeLayer },
      );
    }
  }

  // Pelvis (Ilium wing, ASIS, AIIS, Acetabulum, Pubic ramus, Sacrum)
  const iliacCrest = P(0.55, 0.38);
  const asis = P(0.33, 0.43);
  const aiis = P(0.36, 0.49);
  const pubis = P(0.32, 0.58);
  const ischium = P(0.55, 0.61);
  drawBoneShape(ctx, pal, [iliacCrest, asis, aiis, pubis, ischium, P(0.59, 0.47)], { activeLayer });

  // Acetabular hyaline cartilage + labrum + iliopectineal bursa
  drawCartilagePad(ctx, pal, [hip, [22, Math.PI * 0.65, Math.PI * 1.85]], { kind: 'arc', activeLayer });
  const bursaPt = lerpPt(aiis, hip, 0.45);
  drawCartilagePad(ctx, pal, [bursaPt, [11, 6, -0.4]], { kind: 'bursa', activeLayer });

  // Femur shaft, head, greater & lesser trochanters, patella
  drawBoneShape(ctx, pal, [hip, knee], { width: 11, activeLayer });
  drawBoneShape(ctx, pal, [hip, gTroch, [hip[0] + 12, hip[1] + 18]], { activeLayer });
  drawBoneShape(ctx, pal, [hip, lTroch, [lTroch[0] - 8, lTroch[1] + 10]], { activeLayer });

  // Anterior longitudinal ligament + Inguinal ligament + Iliofemoral Y-ligament of Bigelow
  drawLigamentStrap(ctx, pal, [verts[0][0] - 19, verts[0][1]], [verts[5][0] - 19, verts[5][1]], { width: 5, activeLayer });
  drawLigamentStrap(ctx, pal, asis, pubis, { width: 5.5, curve: 4, activeLayer });
  drawLigamentStrap(ctx, pal, aiis, gTroch, { width: 8, curve: -6, activeLayer });
  drawLigamentStrap(ctx, pal, aiis, lTroch, { width: 7.5, curve: 4, activeLayer });

  // Iliacus fan inside iliac fossa -> lesser trochanter
  drawMuscleBelly(ctx, pal, P(0.51, 0.41), lTroch, {
    bellyStart: 0.06,
    bellyEnd: 0.74,
    width: 19,
    curve: -10,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  // Psoas major slips from T12-L5 -> lesser trochanter via iliopsoas tendon
  for (let k = 1; k <= 4; k += 2) {
    drawMuscleBelly(ctx, pal, verts[k], lTroch, {
      bellyStart: 0.08,
      bellyEnd: 0.72,
      width: 15,
      curve: -14,
      strainProgress: p,
      activeLayer,
      primary: true,
    });
  }

  // Rectus femoris (bipennate) from AIIS -> patellar tendon at knee
  const patella = [knee[0] - 14, knee[1] + 4];
  drawMuscleBelly(ctx, pal, aiis, patella, {
    bellyStart: 0.14,
    bellyEnd: 0.80,
    width: 16,
    curve: -8,
    pennate: true,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  // Femoral nerve (L2-L4) emerging lateral to psoas under inguinal ligament
  drawNervePath(ctx, pal, [verts[2], P(0.38, 0.37), P(0.36, 0.48), [knee[0] - 26, knee[1] - 18]], {
    branches: [[P(0.36, 0.48), P(0.30, 0.62)]],
    activeLayer,
  });

  return [
    { kind: 'muscle', label: 'Psoas major (T12–L5 slips)', ax: P(0.41, 0.31)[0], ay: P(0.41, 0.31)[1], lx: P(0.14, 0.22)[0], ly: P(0.14, 0.22)[1], detail: 'Originates from T12–L5 vertebrae & discs; crosses the pelvic brim to insert on the lesser trochanter.' },
    { kind: 'muscle', label: 'Iliacus (iliac fossa fan)', ax: P(0.49, 0.44)[0], ay: P(0.49, 0.44)[1], lx: P(0.76, 0.36)[0], ly: P(0.76, 0.36)[1], detail: 'Fills the iliac fossa and merges with psoas major into the common iliopsoas tendon.' },
    { kind: 'tendon', label: 'Iliopsoas tendon → lesser trochanter', ax: lTroch[0], ay: lTroch[1], lx: P(0.74, 0.64)[0], ly: P(0.74, 0.64)[1], detail: 'Dense collagenous insertion on the lesser trochanter; unloads ~60% of its peak viscous stress in 30 s.' },
    { kind: 'muscle', label: 'Rectus femoris (bipennate)', ax: lerpPt(aiis, patella, 0.5)[0], ay: lerpPt(aiis, patella, 0.5)[1], lx: P(0.13, 0.72)[0], ly: P(0.13, 0.72)[1], detail: 'Biarticular hip flexor and knee extensor originating from the AIIS and superior acetabular rim.' },
    { kind: 'ligament', label: 'Iliofemoral Y-ligament (Bigelow)', ax: lerpPt(aiis, gTroch, 0.5)[0], ay: lerpPt(aiis, gTroch, 0.5)[1], lx: P(0.75, 0.52)[0], ly: P(0.75, 0.52)[1], detail: 'Strongest capsular ligament in the body; spirals taut during hip extension to check anterior femoral translation.' },
    { kind: 'cartilage', label: 'L4–L5 intervertebral disc', ax: verts[4][0], ay: verts[4][1] + 8, lx: P(0.74, 0.22)[0], ly: P(0.74, 0.22)[1], detail: 'Fibrocartilage annulus + nucleus pulposus; lengthening psoas removes ~145 N of hyperlordotic shear.' },
    { kind: 'cartilage', label: 'Acetabular labrum & iliopectineal bursa', ax: bursaPt[0], ay: bursaPt[1], lx: P(0.14, 0.54)[0], ly: P(0.14, 0.54)[1], detail: 'Synovial bursa cushioning the iliopsoas tendon over the iliopectineal eminence and hip labrum.' },
    { kind: 'nerve', label: 'Femoral nerve (L2–L4)', ax: P(0.36, 0.45)[0], ay: P(0.36, 0.45)[1], lx: P(0.12, 0.38)[0], ly: P(0.12, 0.38)[1], detail: 'Emerges from the lumbar plexus along the lateral border of psoas major beneath the inguinal ligament.' },
  ];
}

// 2. PECTORALIS MINOR & MAJOR (Anterior Thorax, Coracoid, Costal Cartilage & Brachial Plexus)
function platePecMinor(ctx, pal, P, scale, p, activeLayer) {
  // Sternum on right-center, Ribs 1-6 curving left, Scapula coracoid + Humerus on left
  const sternumTop = P(0.68, 0.18);
  const sternumBot = P(0.68, 0.72);
  drawBoneShape(
    ctx,
    pal,
    [
      [sternumTop[0] - 14, sternumTop[1]],
      [sternumTop[0] + 14, sternumTop[1]],
      [sternumBot[0] + 10, sternumBot[1]],
      [sternumBot[0] - 10, sternumBot[1]],
    ],
    { activeLayer },
  );

  // Ribs 1..5 + blue hyaline Costal Cartilages 1..5
  const ribPts = [];
  for (let r = 0; r < 5; r++) {
    const ry = lerp(0.24, 0.68, r / 4);
    const stJ = [sternumTop[0] - 12, P(0.68, ry)[1]];
    const ccJ = P(0.54 - r * 0.015, ry + 0.02);
    const ribLat = P(0.26, ry + 0.04);
    ribPts.push(ccJ);

    // Costal cartilage bar (sternocostal to costochondral junction)
    drawCartilagePad(
      ctx,
      pal,
      [
        [stJ[0], stJ[1] - 4],
        [ccJ[0], ccJ[1] - 4],
        [ccJ[0], ccJ[1] + 4],
        [stJ[0], stJ[1] + 4],
      ],
      { kind: 'disc', activeLayer },
    );
    // Bony rib shaft
    drawBoneShape(
      ctx,
      pal,
      [
        [ccJ[0], ccJ[1] - 4.5],
        [ribLat[0], ribLat[1] - 4.5],
        [ribLat[0], ribLat[1] + 4.5],
        [ccJ[0], ccJ[1] + 4.5],
      ],
      { activeLayer },
    );
  }

  // Clavicle, Acromion, Coracoid process (lifts up/back as p increases) & Humerus
  const coracoid = P(0.34 - 0.03 * p, 0.26 - 0.04 * p);
  const acromion = P(0.22 - 0.02 * p, 0.17 - 0.03 * p);
  const glenoid = P(0.24 - 0.02 * p, 0.31 - 0.02 * p);
  const humShaft = P(0.14 - 0.04 * p, 0.68);

  // Clavicle
  drawBoneShape(ctx, pal, [P(0.66, 0.17), acromion], { width: 6.5, activeLayer });
  // Scapular coracoid + glenoid neck
  drawBoneShape(ctx, pal, [acromion, coracoid, glenoid, P(0.32, 0.44)], { activeLayer });
  // Humerus head & shaft
  drawBoneShape(ctx, pal, [glenoid, humShaft], { width: 11, activeLayer });

  // Glenoid labrum + Subacromial bursa
  drawCartilagePad(ctx, pal, [glenoid, [18, -0.8, 1.2]], { kind: 'arc', activeLayer });
  const subBursa = lerpPt(acromion, glenoid, 0.52);
  drawCartilagePad(ctx, pal, [subBursa, [14, 6, -0.2]], { kind: 'bursa', activeLayer });

  // Coracoacromial & Coracoclavicular (trapezoid/conoid) ligaments + anterior GH capsule
  drawLigamentStrap(ctx, pal, coracoid, acromion, { width: 6, curve: -4, activeLayer });
  drawLigamentStrap(ctx, pal, coracoid, lerpPt(P(0.66, 0.17), acromion, 0.72), { width: 6.5, activeLayer });
  drawLigamentStrap(ctx, pal, glenoid, [glenoid[0] - 12, glenoid[1] + 14], { width: 8, activeLayer });

  // Brachial plexus cords passing directly beneath coracoid & pectoralis minor
  drawNervePath(
    ctx,
    pal,
    [P(0.45, 0.11), [coracoid[0] + 6, coracoid[1] + 12], [glenoid[0] - 8, glenoid[1] + 24], [humShaft[0] + 6, humShaft[1] - 10]],
    {
      branches: [[[coracoid[0] + 6, coracoid[1] + 12], P(0.44, 0.45)]],
      activeLayer,
    },
  );

  // Pectoralis minor: 3 distinct slips from Ribs 3, 4, 5 to Coracoid process
  for (const rIdx of [2, 3, 4]) {
    const rOrigin = lerpPt(ribPts[rIdx], P(0.26, 0.24 + rIdx * 0.11), 0.25);
    drawMuscleBelly(ctx, pal, rOrigin, coracoid, {
      bellyStart: 0.10,
      bellyEnd: 0.78,
      width: 12,
      curve: -6,
      strainProgress: p,
      activeLayer,
      primary: true,
    });
  }

  // Pectoralis major (clavicular + sternocostal head fan to intertubercular groove of humerus)
  const bicipitalGroove = lerpPt(glenoid, humShaft, 0.34);
  drawMuscleBelly(ctx, pal, P(0.64, 0.38), bicipitalGroove, {
    bellyStart: 0.08,
    bellyEnd: 0.76,
    width: 17,
    curve: 12,
    strainProgress: p,
    activeLayer,
    primary: false,
  });

  return [
    { kind: 'muscle', label: 'Pectoralis minor (ribs 3–5 slips)', ax: P(0.42, 0.46)[0], ay: P(0.42, 0.46)[1], lx: P(0.72, 0.50)[0], ly: P(0.72, 0.50)[1], detail: 'Three muscular digitations from ribs 3–5 near their costal cartilages; tethers the scapula in anterior tilt when short.' },
    { kind: 'tendon', label: 'Pec minor tendon → coracoid process', ax: coracoid[0], ay: coracoid[1], lx: P(0.70, 0.22)[0], ly: P(0.70, 0.22)[1], detail: 'Inserts on the medial border of the coracoid process of the scapula.' },
    { kind: 'cartilage', label: 'Subacromial bursa & glenoid labrum', ax: subBursa[0], ay: subBursa[1], lx: P(0.14, 0.14)[0], ly: P(0.14, 0.14)[1], detail: 'Posterior scapular tilt during the doorway stretch lifts the acromion and decompresses the subacromial bursa.' },
    { kind: 'ligament', label: 'Coracoacromial & coracoclavicular ligs.', ax: lerpPt(coracoid, acromion, 0.5)[0], ay: lerpPt(coracoid, acromion, 0.5)[1], lx: P(0.14, 0.28)[0], ly: P(0.14, 0.28)[1], detail: 'Form the coracoacromial arch and suspend the scapula from the clavicle.' },
    { kind: 'cartilage', label: 'Costal cartilages (ribs 1–5)', ax: ribPts[2][0] + 16, ay: ribPts[2][1], lx: P(0.74, 0.36)[0], ly: P(0.74, 0.36)[1], detail: 'Hyaline cartilage bars linking the anterior ribs to the sternum; provide elastic ribcage expansion.' },
    { kind: 'muscle', label: 'Pectoralis major → bicipital groove', ax: bicipitalGroove[0], ay: bicipitalGroove[1], lx: P(0.14, 0.76)[0], ly: P(0.14, 0.76)[1], detail: 'Bilaminar tendon inserting on the lateral lip of the intertubercular sulcus of the humerus.' },
    { kind: 'nerve', label: 'Brachial plexus & pectoral nerves', ax: coracoid[0] + 6, ay: coracoid[1] + 12, lx: P(0.70, 0.12)[0], ly: P(0.70, 0.12)[1], detail: 'Pass through the retropectoral minor space directly beneath the coracoid process.' },
  ];
}

// 3. UPPER TRAPEZIUS, LEVATOR SCAPULAE & SCALENES (Cervicoscapular C0-C7 & Interscalene Triangle)
function plateUpperTrapLevator(ctx, pal, P, scale, p, activeLayer) {
  // Head/Cervical column tilts right (away from anchored left scapula) as p increases
  const tiltX = p * 0.07;
  const occiput = P(0.54 + tiltX, 0.14);
  drawBoneShape(ctx, pal, [P(0.44 + tiltX, 0.15), P(0.64 + tiltX, 0.14), P(0.62 + tiltX, 0.07), P(0.46 + tiltX, 0.08)], { activeLayer });

  // Cervical vertebrae C1..C7 + intervertebral discs
  const cVerts = [];
  for (let c = 0; c < 7; c++) {
    const u = c / 6;
    const vx = lerp(0.54 + tiltX, 0.52, u);
    const vy = lerp(0.19, 0.48, u);
    const vp = P(vx, vy);
    cVerts.push(vp);
    drawBoneShape(
      ctx,
      pal,
      [
        [vp[0] - 16, vp[1] - 4],
        [vp[0] + 16, vp[1] - 4],
        [vp[0] + 16, vp[1] + 4],
        [vp[0] - 16, vp[1] + 4],
      ],
      { activeLayer },
    );
    if (c < 6) {
      const vn = P(lerp(0.54 + tiltX, 0.52, (c + 1) / 6), lerp(0.19, 0.48, (c + 1) / 6));
      drawCartilagePad(
        ctx,
        pal,
        [
          [vp[0] - 13, vp[1] + 4],
          [vp[0] + 13, vp[1] + 4],
          [vn[0] + 13, vn[1] - 4],
          [vn[0] - 13, vn[1] - 4],
        ],
        { kind: 'disc', activeLayer },
      );
    }
  }

  // Anchored Scapula (superior angle, spine of scapula, acromion) & First Rib on left
  const supAngle = P(0.28, 0.56 + 0.02 * p);
  const acromion = P(0.15, 0.54 + 0.02 * p);
  const infAngle = P(0.30, 0.84);
  const firstRib = P(0.38, 0.55);
  drawBoneShape(ctx, pal, [supAngle, acromion, infAngle, P(0.34, 0.68)], { activeLayer });
  drawBoneShape(ctx, pal, [cVerts[6], firstRib, P(0.48, 0.60)], { activeLayer });

  // AC joint cartilage & Ligamentum nuchae midline septum
  drawCartilagePad(ctx, pal, [acromion, [9, 5, 0]], { kind: 'bursa', activeLayer });
  drawLigamentStrap(ctx, pal, occiput, cVerts[6], { width: 6, curve: 8, activeLayer });

  // Levator scapulae: C1-C4 transverse processes -> Superior angle of scapula
  for (let c = 0; c < 3; c++) {
    drawMuscleBelly(ctx, pal, [cVerts[c][0] - 14, cVerts[c][1]], supAngle, {
      bellyStart: 0.14,
      bellyEnd: 0.82,
      width: 11,
      curve: -6,
      strainProgress: p,
      activeLayer,
      primary: true,
    });
  }

  // Upper trapezius (descending fibers): Occiput & ligamentum nuchae -> lateral clavicle / acromion
  drawMuscleBelly(ctx, pal, occiput, acromion, {
    bellyStart: 0.10,
    bellyEnd: 0.84,
    width: 16,
    curve: -14,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  // Anterior & Middle Scalenes: C3-C6 -> First rib (framing the interscalene triangle)
  drawMuscleBelly(ctx, pal, [cVerts[3][0] - 12, cVerts[3][1]], firstRib, {
    bellyStart: 0.12,
    bellyEnd: 0.85,
    width: 10,
    curve: 4,
    strainProgress: p,
    activeLayer,
    primary: false,
  });

  // Spinal accessory nerve (CN XI), Dorsal scapular nerve (C5) & Brachial plexus in interscalene triangle
  drawNervePath(ctx, pal, [P(0.46 + tiltX, 0.16), P(0.35, 0.35), supAngle, P(0.28, 0.72)], {
    branches: [[cVerts[4], firstRib, P(0.22, 0.66)]],
    activeLayer,
  });

  return [
    { kind: 'muscle', label: 'Upper trapezius (descending)', ax: lerpPt(occiput, acromion, 0.48)[0], ay: lerpPt(occiput, acromion, 0.48)[1], lx: P(0.12, 0.22)[0], ly: P(0.12, 0.22)[1], detail: 'Spans from the superior nuchal line and ligamentum nuchae to the lateral clavicle and acromion.' },
    { kind: 'muscle', label: 'Levator scapulae (C1–C4 slips)', ax: lerpPt(cVerts[1], supAngle, 0.55)[0], ay: lerpPt(cVerts[1], supAngle, 0.55)[1], lx: P(0.12, 0.40)[0], ly: P(0.12, 0.40)[1], detail: 'Originates on C1–C4 posterior tubercles and inserts on the superior medial angle of the scapula.' },
    { kind: 'bone', label: 'Superior angle & spine of scapula', ax: supAngle[0], ay: supAngle[1], lx: P(0.12, 0.74)[0], ly: P(0.12, 0.74)[1], detail: 'Anchoring the hand depresses the scapula so lateral neck flexion lengthens the muscle rather than hiking the shoulder.' },
    { kind: 'ligament', label: 'Ligamentum nuchae (C0–C7)', ax: lerpPt(occiput, cVerts[6], 0.45)[0] + 6, ay: lerpPt(occiput, cVerts[6], 0.45)[1], lx: P(0.76, 0.30)[0], ly: P(0.76, 0.30)[1], detail: 'Midline fibroelastic septum sharing passive flexion tension across the cervical spinous processes.' },
    { kind: 'cartilage', label: 'Cervical discs C2–C7', ax: cVerts[3][0], ay: cVerts[3][1] + 4, lx: P(0.76, 0.46)[0], ly: P(0.76, 0.46)[1], detail: 'Releasing hypertonic levator and scalene pull reduces asymmetric compressive load on the cervical discs.' },
    { kind: 'nerve', label: 'Accessory (CN XI) & dorsal scapular (C5) n.', ax: P(0.35, 0.35)[0], ay: P(0.35, 0.35)[1], lx: P(0.74, 0.64)[0], ly: P(0.74, 0.64)[1], detail: 'Motor nerves to trapezius and levator scapulae; brachial plexus trunks exit between the scalenes above the 1st rib.' },
  ];
}

// 4. PIRIFORMIS & DEEP EXTERNAL ROTATORS (Posterior Sacrum, Greater Sciatic Foramen & Sciatic Nerve)
function platePiriformis(ctx, pal, P, scale, p, activeLayer) {
  // Posterior view of Sacrum (right), Ilium/Ischium, and Greater Trochanter of Femur (left)
  const sacrumTop = P(0.68, 0.22);
  const sacrumTip = P(0.68, 0.62);
  const iliumWing = P(0.34, 0.16);
  const ischialTub = P(0.54, 0.76);
  const ischialSpine = P(0.56, 0.56);
  const hipSocket = P(0.36, 0.50);

  // Femur externally rotates / adducts in Figure-4 stretch, pulling Greater Trochanter away from Sacrum
  const gTroch = P(0.22 - 0.05 * p, 0.46 + 0.04 * p);
  const femShaft = P(0.18 - 0.04 * p, 0.84);

  // Ilium + Ischium + Sacrum bones
  drawBoneShape(ctx, pal, [sacrumTop, P(0.76, 0.26), sacrumTip, P(0.60, 0.52), P(0.60, 0.26)], { activeLayer });
  drawBoneShape(ctx, pal, [iliumWing, P(0.60, 0.24), ischialSpine, ischialTub, P(0.38, 0.62), hipSocket], { activeLayer });
  drawBoneShape(ctx, pal, [hipSocket, gTroch, femShaft], { width: 12, activeLayer });

  // Sacroiliac (SI) joint cartilage, Posterior Hip Labrum & Trochanteric bursa
  drawCartilagePad(
    ctx,
    pal,
    [
      P(0.59, 0.25),
      P(0.61, 0.25),
      P(0.61, 0.46),
      P(0.59, 0.46),
    ],
    { kind: 'disc', activeLayer },
  );
  drawCartilagePad(ctx, pal, [hipSocket, [20, 2.2, 4.1]], { kind: 'arc', activeLayer });
  drawCartilagePad(ctx, pal, [[gTroch[0] - 6, gTroch[1] + 6], [10, 14, 0.2]], { kind: 'bursa', activeLayer });

  // Sacrotuberous & Sacrospinous ligaments (framing the Greater & Lesser Sciatic Foramina) + Ischiofemoral ligament
  drawLigamentStrap(ctx, pal, P(0.66, 0.48), ischialTub, { width: 8, curve: 4, activeLayer });
  drawLigamentStrap(ctx, pal, P(0.65, 0.54), ischialSpine, { width: 6, activeLayer });
  drawLigamentStrap(ctx, pal, P(0.46, 0.56), gTroch, { width: 7.5, curve: -8, activeLayer });

  // Sciatic nerve (L4-S3) emerging directly beneath Piriformis through the Greater Sciatic Foramen
  const sciaticExit = P(0.48, 0.47);
  drawNervePath(ctx, pal, [P(0.62, 0.36), sciaticExit, P(0.38, 0.64), P(0.35, 0.86)], {
    branches: [[sciaticExit, P(0.48, 0.62)]],
    activeLayer,
  });

  // Piriformis muscle & round tendon: Anterior sacrum (S2-S4) -> superior tip of Greater Trochanter
  drawMuscleBelly(ctx, pal, P(0.66, 0.38), gTroch, {
    bellyStart: 0.08,
    bellyEnd: 0.72,
    width: 18,
    curve: -6,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  // Triceps coxae (Superior gemellus, Obturator internus tendon, Inferior gemellus) below piriformis
  drawMuscleBelly(ctx, pal, ischialSpine, [gTroch[0] + 6, gTroch[1] + 14], {
    bellyStart: 0.12,
    bellyEnd: 0.70,
    width: 12,
    curve: 4,
    strainProgress: p,
    activeLayer,
    primary: false,
  });

  return [
    { kind: 'muscle', label: 'Piriformis (S2–S4 → greater trochanter)', ax: lerpPt(P(0.66, 0.38), gTroch, 0.42)[0], ay: lerpPt(P(0.66, 0.38), gTroch, 0.42)[1], lx: P(0.14, 0.22)[0], ly: P(0.14, 0.22)[1], detail: 'Exits the pelvis through the greater sciatic foramen directly above the sciatic nerve.' },
    { kind: 'nerve', label: 'Sciatic nerve (L4–S3) in infrapiriformis tunnel', ax: sciaticExit[0], ay: sciaticExit[1] + 6, lx: P(0.14, 0.74)[0], ly: P(0.14, 0.74)[1], detail: 'Passes immediately beneath piriformis and over the gemelli/obturator internus; relieved of compression as piriformis relaxes.' },
    { kind: 'ligament', label: 'Sacrotuberous & sacrospinous ligaments', ax: lerpPt(P(0.66, 0.48), ischialTub, 0.5)[0], ay: lerpPt(P(0.66, 0.48), ischialTub, 0.5)[1], lx: P(0.74, 0.72)[0], ly: P(0.74, 0.72)[1], detail: 'Convert the sciatic notches of the pelvis into the greater and lesser sciatic foramina.' },
    { kind: 'ligament', label: 'Ischiofemoral capsular ligament', ax: P(0.35, 0.52)[0], ay: P(0.35, 0.52)[1], lx: P(0.14, 0.36)[0], ly: P(0.14, 0.36)[1], detail: 'Posterior hip capsule ligament that spirals taut and uncoils during Figure-4 flexion and external rotation.' },
    { kind: 'cartilage', label: 'Sacroiliac (SI) joint & trochanteric bursa', ax: P(0.60, 0.34)[0], ay: P(0.60, 0.34)[1], lx: P(0.74, 0.18)[0], ly: P(0.74, 0.18)[1], detail: 'Auricular fibrocartilage of the SI joint; releasing piriformis drops oblique sacral shear by ~30%.' },
    { kind: 'muscle', label: 'Obturator internus & gemelli', ax: lerpPt(ischialSpine, gTroch, 0.45)[0], ay: lerpPt(ischialSpine, gTroch, 0.45)[1] + 8, lx: P(0.74, 0.56)[0], ly: P(0.74, 0.56)[1], detail: 'Deep external rotator cuff of the hip floor beneath the sciatic nerve.' },
  ];
}

// 5. HAMSTRINGS (Ischial Tuberosity, Conjoint Tendon, Femur, Sciatic Bifurcation & Knee Menisci)
function plateHamstring(ctx, pal, P, scale, p, activeLayer) {
  // Supine view: Pelvis anchored flat on left-bottom, Femur vertical at 90 deg hip flexion, Tibia extending upward
  const hip = P(0.28, 0.68);
  const ischialTub = P(0.33, 0.78);
  const sacrum = P(0.16, 0.70);
  const knee = P(0.52, 0.36);

  // Tibia extends from flexed (-35 deg) toward straight (15 deg) as p goes 0 -> 1
  const tibAngle = ((-52 + p * 38) * Math.PI) / 180;
  const ankle = [knee[0] + Math.cos(tibAngle) * 0.34 * scale, knee[1] + Math.sin(tibAngle) * 0.34 * scale];
  const fibHead = [knee[0] + Math.cos(tibAngle + 0.35) * 0.07 * scale, knee[1] + Math.sin(tibAngle + 0.35) * 0.07 * scale];
  const pesAnserinus = [knee[0] + Math.cos(tibAngle - 0.25) * 0.08 * scale, knee[1] + Math.sin(tibAngle - 0.25) * 0.08 * scale];

  // Pelvis, Femur, Tibia & Fibula bones
  drawBoneShape(ctx, pal, [sacrum, P(0.24, 0.56), hip, ischialTub], { activeLayer });
  drawBoneShape(ctx, pal, [hip, knee], { width: 11, activeLayer });
  drawBoneShape(ctx, pal, [knee, ankle], { width: 9.5, activeLayer });
  drawBoneShape(ctx, pal, [fibHead, [ankle[0] + 6, ankle[1] + 5]], { width: 4.5, activeLayer });

  // Knee Menisci, Condylar Cartilage & Ischiogluteal / Pes Anserinus Bursae
  drawCartilagePad(
    ctx,
    pal,
    [
      [knee[0] - 8, knee[1] - 6],
      [knee[0] + 10, knee[1] - 2],
      [knee[0] + 8, knee[1] + 5],
      [knee[0] - 10, knee[1] + 1],
    ],
    { kind: 'disc', activeLayer },
  );
  drawCartilagePad(ctx, pal, [ischialTub, [11, 7, 0.3]], { kind: 'bursa', activeLayer });

  // Sacrotuberous ligament (continuous with biceps femoris long head!) + Fibular collateral ligament
  drawLigamentStrap(ctx, pal, sacrum, ischialTub, { width: 7.5, curve: 5, activeLayer });
  drawLigamentStrap(ctx, pal, knee, fibHead, { width: 5.5, activeLayer });

  // Sciatic nerve bifurcating at the popliteal fossa into Tibial & Common Fibular nerves
  const popApex = lerpPt(hip, knee, 0.78);
  drawNervePath(ctx, pal, [P(0.26, 0.74), popApex, lerpPt(knee, ankle, 0.65)], {
    branches: [[popApex, fibHead, lerpPt(fibHead, ankle, 0.5)]],
    activeLayer,
  });

  // Biceps femoris (long head) & Semitendinosus/Semimembranosus from Ischial Tuberosity
  drawMuscleBelly(ctx, pal, ischialTub, fibHead, {
    bellyStart: 0.16,
    bellyEnd: 0.78,
    width: 17,
    curve: 12,
    strainProgress: p,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, ischialTub, pesAnserinus, {
    bellyStart: 0.12,
    bellyEnd: 0.72,
    width: 14,
    curve: -6,
    pennate: true,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  return [
    { kind: 'tendon', label: 'Proximal conjoint tendon at ischial tuberosity', ax: ischialTub[0], ay: ischialTub[1], lx: P(0.68, 0.80)[0], ly: P(0.68, 0.80)[1], detail: 'Shared origin of biceps femoris (long head) and semitendinosus on the ischial tuberosity.' },
    { kind: 'muscle', label: 'Biceps femoris → head of fibula', ax: lerpPt(ischialTub, fibHead, 0.5)[0] + 8, ay: lerpPt(ischialTub, fibHead, 0.5)[1] + 6, lx: P(0.72, 0.56)[0], ly: P(0.72, 0.56)[1], detail: 'Lateral hamstring inserting on the fibular head; elongates cleanly when the pelvis stays anchored on the floor.' },
    { kind: 'muscle', label: 'Semimembranosus & semitendinosus (pes anserinus)', ax: lerpPt(ischialTub, pesAnserinus, 0.5)[0] - 6, ay: lerpPt(ischialTub, pesAnserinus, 0.5)[1] - 4, lx: P(0.12, 0.44)[0], ly: P(0.12, 0.44)[1], detail: 'Medial hamstrings inserting on the posterior medial tibial condyle and pes anserinus.' },
    { kind: 'ligament', label: 'Sacrotuberous ligament continuity', ax: lerpPt(sacrum, ischialTub, 0.5)[0], ay: lerpPt(sacrum, ischialTub, 0.5)[1], lx: P(0.12, 0.84)[0], ly: P(0.12, 0.84)[1], detail: 'Collagen fibers of the long head of biceps femoris continue directly into the sacrotuberous ligament.' },
    { kind: 'cartilage', label: 'Knee menisci & popliteal capsule', ax: knee[0], ay: knee[1], lx: P(0.14, 0.24)[0], ly: P(0.14, 0.24)[1], detail: 'Fibrocartilage menisci and posterior capsule; keeping a 5° soft knee bend avoids over-tensioning the sciatic nerve.' },
    { kind: 'nerve', label: 'Sciatic → tibial & common fibular bifurcation', ax: popApex[0], ay: popApex[1], lx: P(0.70, 0.36)[0], ly: P(0.70, 0.36)[1], detail: 'Slides 12–18 mm inside its paraneural sheath during supine hip flexion and knee extension.' },
  ];
}

// 6. SUBOCCIPITAL TRIANGLE (C0-C2), MYODURAL BRIDGE & UPPER THORACIC (T1-T6)
function plateSuboccipital(ctx, pal, P, scale, p, activeLayer) {
  // Sagittal/oblique close-up of Occiput (C0), Atlas (C1), Axis (C2), Spinal Dura & Myodural Bridge
  const nodY = -p * 0.045; // Occiput gently nods / lengthens upward as chin tucks
  const occiput = P(0.46, 0.20 + nodY);
  const c1Arch = P(0.52, 0.38);
  const c1Trans = P(0.36, 0.36);
  const c2Spinous = P(0.58, 0.54);
  const c3Body = P(0.36, 0.66);
  const t1Body = P(0.38, 0.82);

  // Occipital squama & condyle
  drawBoneShape(ctx, pal, [P(0.24, 0.16 + nodY), P(0.42, 0.24 + nodY), P(0.64, 0.16 + nodY), P(0.58, 0.08 + nodY)], { activeLayer });
  // Atlas (C1), Axis (C2) & C3-T1 bodies
  drawBoneShape(ctx, pal, [c1Trans, c1Arch, [c1Arch[0] - 8, c1Arch[1] + 10]], { activeLayer });
  drawBoneShape(ctx, pal, [P(0.36, 0.50), c2Spinous, [c2Spinous[0] - 12, c2Spinous[1] + 10], P(0.36, 0.58)], { activeLayer });
  drawBoneShape(ctx, pal, [c3Body, [c3Body[0] + 28, c3Body[1]], [t1Body[0] + 28, t1Body[1]], t1Body], { activeLayer });

  // Atlanto-occipital cartilage + C2-C3 disc + Spinal Dura Mater sheet
  drawCartilagePad(ctx, pal, [[c1Trans[0], c1Trans[1] - 12], [14, -2.5, -0.6]], { kind: 'arc', activeLayer });
  drawCartilagePad(
    ctx,
    pal,
    [
      [P(0.41, 0.22 + nodY)[0], P(0.41, 0.22 + nodY)[1]],
      [P(0.44, 0.22 + nodY)[0], P(0.44, 0.22 + nodY)[1]],
      [P(0.45, 0.82)[0], P(0.45, 0.82)[1]],
      [P(0.42, 0.82)[0], P(0.42, 0.82)[1]],
    ],
    { kind: 'disc', activeLayer },
  );

  // Myodural bridge ligament (linking Rectus capitis posterior minor & C1-C2 directly to Spinal Dura Mater!)
  const duraBridgePt = P(0.435, 0.31);
  drawLigamentStrap(ctx, pal, c1Arch, duraBridgePt, { width: 6.5, activeLayer });
  drawLigamentStrap(ctx, pal, P(0.60, 0.18 + nodY), c2Spinous, { width: 5.5, curve: 14, activeLayer });

  // The 4 Suboccipital Muscles forming the Suboccipital Triangle:
  // 1. Rectus capitis posterior minor (C1 posterior tubercle -> inferior nuchal line)
  drawMuscleBelly(ctx, pal, c1Arch, P(0.50, 0.19 + nodY), {
    bellyStart: 0.10,
    bellyEnd: 0.85,
    width: 11,
    curve: -3,
    strainProgress: p,
    activeLayer,
    primary: true,
  });
  // 2. Rectus capitis posterior major (C2 spinous -> inferior nuchal line)
  drawMuscleBelly(ctx, pal, c2Spinous, P(0.56, 0.17 + nodY), {
    bellyStart: 0.12,
    bellyEnd: 0.84,
    width: 13,
    curve: 6,
    strainProgress: p,
    activeLayer,
    primary: true,
  });
  // 3. Obliquus capitis inferior (C2 spinous -> C1 transverse process)
  drawMuscleBelly(ctx, pal, c2Spinous, c1Trans, {
    bellyStart: 0.12,
    bellyEnd: 0.84,
    width: 12,
    curve: -4,
    strainProgress: p,
    activeLayer,
    primary: true,
  });
  // 4. Obliquus capitis superior (C1 transverse -> occiput)
  drawMuscleBelly(ctx, pal, c1Trans, P(0.42, 0.19 + nodY), {
    bellyStart: 0.12,
    bellyEnd: 0.84,
    width: 11,
    curve: -5,
    strainProgress: p,
    activeLayer,
    primary: false,
  });

  // Suboccipital nerve (C1) & Greater occipital nerve (C2 looping under obliquus capitis inferior)
  const triCenter = P(0.48, 0.36);
  drawNervePath(ctx, pal, [P(0.48, 0.56), triCenter, P(0.60, 0.12 + nodY)], {
    branches: [[triCenter, c1Trans]],
    activeLayer,
  });

  return [
    { kind: 'muscle', label: 'Rectus capitis post. major & minor', ax: P(0.53, 0.28)[0], ay: P(0.53, 0.28)[1], lx: P(0.74, 0.22)[0], ly: P(0.74, 0.22)[1], detail: 'Pack ~200 muscle spindles per gram; nodding the chin lengthens C0–C2 and resets postural tone.' },
    { kind: 'ligament', label: 'Myodural bridge → spinal dura mater', ax: duraBridgePt[0], ay: duraBridgePt[1], lx: P(0.12, 0.28)[0], ly: P(0.12, 0.28)[1], detail: 'Connective-tissue tract linking rectus capitis posterior minor through the atlanto-occipital membrane to the spinal dura.' },
    { kind: 'muscle', label: 'Obliquus capitis inferior & superior', ax: lerpPt(c2Spinous, c1Trans, 0.5)[0], ay: lerpPt(c2Spinous, c1Trans, 0.5)[1], lx: P(0.12, 0.50)[0], ly: P(0.12, 0.50)[1], detail: 'Frame the suboccipital triangle between C1 (atlas), C2 (axis), and the occipital bone.' },
    { kind: 'nerve', label: 'Suboccipital (C1) & greater occipital (C2) n.', ax: triCenter[0], ay: triCenter[1], lx: P(0.74, 0.42)[0], ly: P(0.74, 0.42)[1], detail: 'Greater occipital nerve loops directly beneath obliquus capitis inferior on its way to the scalp.' },
    { kind: 'cartilage', label: 'Spinal dura & atlanto-occipital joint', ax: P(0.43, 0.62)[0], ay: P(0.43, 0.62)[1], lx: P(0.12, 0.72)[0], ly: P(0.12, 0.72)[1], detail: 'Decompressing C0–C2 and extending T1–T6 cuts C7 forward-head moment load by ~40%.' },
    { kind: 'bone', label: 'Axis (C2 spinous) & Atlas (C1 arch)', ax: c2Spinous[0], ay: c2Spinous[1], lx: P(0.74, 0.64)[0], ly: P(0.74, 0.64)[1], detail: 'Bony levers of upper cervical rotation and nodding flexion.' },
  ];
}

// 7. GASTROCNEMIUS, SOLEUS, TWISTED ACHILLES SUBTENDONS, ANKLE & PLANTAR FASCIA
function plateCalfSoleus(ctx, pal, P, scale, p, activeLayer) {
  // Sagittal ankle & lower leg: Tibia tilts forward into dorsiflexion (10..15 deg) over planted Talus/Calcaneus
  const talus = P(0.44, 0.74);
  const calcaneus = P(0.58, 0.80);
  const forefoot = P(0.20, 0.82);
  const dfAngle = ((-84 - p * 16) * Math.PI) / 180;
  const knee = [talus[0] + Math.cos(dfAngle) * 0.58 * scale, talus[1] + Math.sin(dfAngle) * 0.58 * scale];
  const femCondyle = [knee[0] + 8, knee[1] - 22];
  const solealLine = lerpPt(knee, talus, 0.34);

  // Femoral condyle, Tibia/Fibula shaft, Talus, Calcaneus & Metatarsals
  drawBoneShape(ctx, pal, [femCondyle, knee], { width: 11, activeLayer });
  drawBoneShape(ctx, pal, [knee, talus], { width: 10, activeLayer });
  drawBoneShape(ctx, pal, [talus, calcaneus, [calcaneus[0], calcaneus[1] + 14], [talus[0] - 12, talus[1] + 14]], { activeLayer });
  drawBoneShape(ctx, pal, [talus, forefoot, [forefoot[0], forefoot[1] + 10], [talus[0] - 8, talus[1] + 12]], { activeLayer });

  // Talocrural dome hyaline cartilage & Retrocalcaneal bursa
  drawCartilagePad(ctx, pal, [talus, [15, -Math.PI * 0.85, -Math.PI * 0.15]], { kind: 'arc', activeLayer });
  const retroBursa = [calcaneus[0] - 4, calcaneus[1] - 8];
  drawCartilagePad(ctx, pal, [retroBursa, [8, 6, 0.2]], { kind: 'bursa', activeLayer });

  // Plantar aponeurosis (fascia) under arch + Deltoid/Talofibular ankle ligaments
  drawLigamentStrap(ctx, pal, [calcaneus[0] - 4, calcaneus[1] + 13], [forefoot[0] + 6, forefoot[1] + 9], {
    width: 6.5,
    curve: -5,
    activeLayer,
  });
  drawLigamentStrap(ctx, pal, talus, [calcaneus[0] - 10, calcaneus[1] + 6], { width: 6, activeLayer });

  // Soleus (deep multipennate belly from tibia/fibula) + Gastrocnemius (from femoral condyles)
  // converging into the twisted subtendons of the Achilles tendon
  const achillesMid = lerpPt(solealLine, calcaneus, 0.62);
  drawMuscleBelly(ctx, pal, solealLine, calcaneus, {
    bellyStart: 0.08,
    bellyEnd: 0.64,
    width: 15,
    curve: 8,
    pennate: true,
    strainProgress: p,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, femCondyle, calcaneus, {
    bellyStart: 0.12,
    bellyEnd: 0.54,
    width: 16,
    curve: 18,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  // Tibial nerve (S1-S2) descending into the Tarsal Tunnel and branching to Plantar nerves
  drawNervePath(ctx, pal, [[knee[0] + 14, knee[1]], [talus[0] + 12, talus[1] + 2], [forefoot[0] + 22, forefoot[1] + 6]], {
    activeLayer,
  });

  return [
    { kind: 'muscle', label: 'Gastrocnemius (biarticular condylar heads)', ax: lerpPt(femCondyle, calcaneus, 0.32)[0] + 14, ay: lerpPt(femCondyle, calcaneus, 0.32)[1], lx: P(0.72, 0.22)[0], ly: P(0.72, 0.22)[1], detail: 'Originates above the femoral condyles; stretched with the back knee straight.' },
    { kind: 'muscle', label: 'Soleus (deep multipennate + venous pump)', ax: lerpPt(solealLine, calcaneus, 0.36)[0] + 4, ay: lerpPt(solealLine, calcaneus, 0.36)[1], lx: P(0.72, 0.40)[0], ly: P(0.72, 0.40)[1], detail: 'Originates on the tibia and fibula; bending the knee slackens gastrocnemius to load soleus directly.' },
    { kind: 'tendon', label: 'Achilles tendon (twisted subtendons)', ax: achillesMid[0] + 6, ay: achillesMid[1], lx: P(0.72, 0.58)[0], ly: P(0.72, 0.58)[1], detail: 'Spiral collagen fascicles from gastrocnemius and soleus slide against each other during dorsiflexion.' },
    { kind: 'cartilage', label: 'Talocrural dome & retrocalcaneal bursa', ax: retroBursa[0], ay: retroBursa[1], lx: P(0.72, 0.74)[0], ly: P(0.72, 0.74)[1], detail: 'Bursa lubricating the angle between the anterior Achilles tendon and superior calcaneus.' },
    { kind: 'ligament', label: 'Plantar aponeurosis (fascia)', ax: P(0.38, 0.85)[0], ay: P(0.38, 0.85)[1], lx: P(0.14, 0.66)[0], ly: P(0.14, 0.66)[1], detail: 'Continuous with the Achilles paratenon around the calcaneal tuberosity.' },
    { kind: 'nerve', label: 'Tibial nerve (S1–S2) in tarsal tunnel', ax: talus[0] + 12, ay: talus[1] + 2, lx: P(0.14, 0.44)[0], ly: P(0.14, 0.44)[1], detail: 'Passes behind the medial malleolus under the flexor retinaculum into the sole of the foot.' },
  ];
}

// 8. LATISSIMUS DORSI, THORACOLUMBAR FASCIA & QUADRATUS LUMBORUM
function plateLatQl(ctx, pal, P, scale, p, activeLayer) {
  // Posterior trunk & pelvis: Humerus & Ribcage side-bend away from Iliac Crest as p increases
  const bendX = p * 0.06;
  const iliacCrest = P(0.42, 0.72);
  const sacrum = P(0.56, 0.76);
  const rib12 = P(0.40 - bendX * 0.4, 0.46 - p * 0.03);
  const humerus = P(0.24 - bendX, 0.16 - p * 0.04);

  // Lumbar spine L1-L5 + discs
  const lVerts = [];
  for (let k = 0; k < 5; k++) {
    const u = k / 4;
    const vp = P(0.56 - bendX * (1 - u) * 0.5, lerp(0.42, 0.70, u));
    lVerts.push(vp);
    drawBoneShape(
      ctx,
      pal,
      [
        [vp[0] - 15, vp[1] - 4],
        [vp[0] + 15, vp[1] - 4],
        [vp[0] + 15, vp[1] + 4],
        [vp[0] - 15, vp[1] + 4],
      ],
      { activeLayer },
    );
    if (k < 4) {
      const vn = P(0.56 - bendX * (1 - (k + 1) / 4) * 0.5, lerp(0.42, 0.70, (k + 1) / 4));
      drawCartilagePad(
        ctx,
        pal,
        [
          [vp[0] - 13, vp[1] + 4],
          [vp[0] + 13, vp[1] + 4],
          [vn[0] + 13, vn[1] - 4],
          [vn[0] - 13, vn[1] - 4],
        ],
        { kind: 'disc', activeLayer },
      );
    }
  }

  // Iliac crest, 12th Rib & Humerus bones
  drawBoneShape(ctx, pal, [sacrum, iliacCrest, P(0.32, 0.80), P(0.56, 0.84)], { activeLayer });
  drawBoneShape(ctx, pal, [lVerts[0], rib12], { width: 5.5, activeLayer });
  drawBoneShape(ctx, pal, [P(0.30 - bendX, 0.28), humerus], { width: 9.5, activeLayer });

  // Thoracolumbar fascia diamond aponeurosis + Iliolumbar ligament
  drawTendonCord(ctx, pal, lVerts[0], sacrum, { width: 22, curve: -10, activeLayer });
  drawLigamentStrap(ctx, pal, lVerts[3], iliacCrest, { width: 7, activeLayer });

  // Quadratus lumborum (deep between Iliac Crest, L1-L4 transverse processes, and 12th Rib)
  drawMuscleBelly(ctx, pal, iliacCrest, rib12, {
    bellyStart: 0.06,
    bellyEnd: 0.90,
    width: 15,
    curve: 4,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  // Latissimus dorsi: sweeping from Thoracolumbar fascia & Iliac Crest up to Humerus intertubercular groove
  drawMuscleBelly(ctx, pal, lerpPt(iliacCrest, sacrum, 0.4), humerus, {
    bellyStart: 0.18,
    bellyEnd: 0.82,
    width: 20,
    curve: -18,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  // Thoracodorsal nerve (C6-C8) & Subcostal/Iliohypogastric (T12-L1) nerves
  drawNervePath(ctx, pal, [P(0.34 - bendX, 0.22), P(0.36 - bendX * 0.5, 0.42), P(0.44, 0.62)], {
    branches: [[lVerts[1], rib12]],
    activeLayer,
  });

  return [
    { kind: 'muscle', label: 'Latissimus dorsi → humeral groove', ax: P(0.32 - bendX * 0.5, 0.36)[0], ay: P(0.32 - bendX * 0.5, 0.36)[1], lx: P(0.72, 0.20)[0], ly: P(0.72, 0.20)[1], detail: 'Only muscle connecting the upper limb (humerus) directly to the pelvis via the thoracolumbar fascia.' },
    { kind: 'muscle', label: 'Quadratus lumborum (iliac crest → 12th rib)', ax: lerpPt(iliacCrest, rib12, 0.5)[0], ay: lerpPt(iliacCrest, rib12, 0.5)[1], lx: P(0.14, 0.54)[0], ly: P(0.14, 0.54)[1], detail: 'Deep lateral stabilizer clamping the 12th rib to the iliac crest and L1–L4 transverse processes.' },
    { kind: 'tendon', label: 'Thoracolumbar fascia aponeurosis', ax: P(0.52, 0.56)[0], ay: P(0.52, 0.56)[1], lx: P(0.74, 0.50)[0], ly: P(0.74, 0.50)[1], detail: 'Diamond-shaped collagen sheet transmitting tension between latissimus dorsi, gluteus maximus, and lumbar spines.' },
    { kind: 'ligament', label: 'Iliolumbar ligament (L4–L5 → ilium)', ax: lerpPt(lVerts[3], iliacCrest, 0.5)[0], ay: lerpPt(lVerts[3], iliacCrest, 0.5)[1], lx: P(0.14, 0.76)[0], ly: P(0.14, 0.76)[1], detail: 'Stabilizes L4–L5 on the iliac crest; unloads during lateral side-bending.' },
    { kind: 'cartilage', label: 'L1–L5 discs (lateral decompression)', ax: lVerts[2][0], ay: lVerts[2][1] + 5, lx: P(0.74, 0.68)[0], ly: P(0.74, 0.68)[1], detail: 'Opening the lateral rib-to-pelvis distance relieves asymmetric disc wedging.' },
    { kind: 'nerve', label: 'Thoracodorsal (C6–C8) & subcostal (T12) n.', ax: P(0.36 - bendX * 0.5, 0.42)[0], ay: P(0.36 - bendX * 0.5, 0.42)[1], lx: P(0.72, 0.34)[0], ly: P(0.72, 0.34)[1], detail: 'Course along the deep surface of latissimus dorsi and anterior surface of quadratus lumborum.' },
  ];
}

// 9. 90/90 HIP CAPSULE, PUBOFEMORAL LIGAMENT & ADDUCTOR MAGNUS HIATUS
function plateAdductorHip(ctx, pal, P, scale, p, activeLayer) {
  // Anterior/medial pelvis & femur abducting/rotating from 0..1
  const hip = P(0.36, 0.32);
  const pubis = P(0.58, 0.38);
  const ischium = P(0.56, 0.48);
  const femAngle = ((84 + p * 26) * Math.PI) / 180;
  const medCondyle = [hip[0] + Math.cos(femAngle) * 0.48 * scale, hip[1] + Math.sin(femAngle) * 0.48 * scale];
  const lineaAspera = lerpPt(hip, medCondyle, 0.54);
  const tibPes = [medCondyle[0] + 4, medCondyle[1] + 28];

  // Pelvis (acetabulum, pubic & ischial rami) + Femur + proximal Tibia
  drawBoneShape(ctx, pal, [P(0.32, 0.18), pubis, ischium, hip], { activeLayer });
  drawBoneShape(ctx, pal, [hip, medCondyle], { width: 11.5, activeLayer });
  drawBoneShape(ctx, pal, [medCondyle, tibPes], { width: 10, activeLayer });

  // Pubic symphysis fibrocartilage disc, Acetabular labrum & Medial knee meniscus
  drawCartilagePad(
    ctx,
    pal,
    [
      [pubis[0] - 3, pubis[1] - 10],
      [pubis[0] + 4, pubis[1] - 10],
      [pubis[0] + 4, pubis[1] + 10],
      [pubis[0] - 3, pubis[1] + 10],
    ],
    { kind: 'disc', activeLayer },
  );
  drawCartilagePad(ctx, pal, [hip, [19, -0.4, 2.2]], { kind: 'arc', activeLayer });
  drawCartilagePad(
    ctx,
    pal,
    [
      [medCondyle[0] - 10, medCondyle[1] + 6],
      [medCondyle[0] + 10, medCondyle[1] + 6],
      [medCondyle[0] + 10, medCondyle[1] + 12],
      [medCondyle[0] - 10, medCondyle[1] + 12],
    ],
    { kind: 'disc', activeLayer },
  );

  // Pubofemoral ligament (inferior/medial hip capsule)
  drawLigamentStrap(ctx, pal, pubis, lerpPt(hip, medCondyle, 0.2), { width: 8, curve: -6, activeLayer });

  // Adductor longus/magnus (to linea aspera) + Ischiocondylar Adductor magnus (to adductor tubercle, framing Adductor Hiatus) + Gracilis
  drawMuscleBelly(ctx, pal, pubis, lineaAspera, {
    bellyStart: 0.10,
    bellyEnd: 0.82,
    width: 16,
    curve: -4,
    strainProgress: p,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, ischium, medCondyle, {
    bellyStart: 0.10,
    bellyEnd: 0.72,
    width: 15,
    curve: 8,
    strainProgress: p,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, pubis, tibPes, {
    bellyStart: 0.08,
    bellyEnd: 0.76,
    width: 10,
    curve: 16,
    strainProgress: p,
    activeLayer,
    primary: false,
  });

  // Obturator nerve (L2-L4) & Femoral vessels passing through the Adductor Hiatus
  const hiatusPt = lerpPt(lineaAspera, medCondyle, 0.55);
  drawNervePath(ctx, pal, [P(0.48, 0.24), P(0.48, 0.44), hiatusPt, [medCondyle[0] - 12, medCondyle[1] + 14]], {
    activeLayer,
  });

  return [
    { kind: 'muscle', label: 'Adductor magnus & longus (linea aspera)', ax: lerpPt(pubis, lineaAspera, 0.5)[0], ay: lerpPt(pubis, lineaAspera, 0.5)[1], lx: P(0.72, 0.22)[0], ly: P(0.72, 0.22)[1], detail: 'Broad triangular fan from the pubic and ischial rami to the linea aspera and adductor tubercle.' },
    { kind: 'ligament', label: 'Pubofemoral capsular ligament', ax: lerpPt(pubis, hip, 0.55)[0], ay: lerpPt(pubis, hip, 0.55)[1] + 6, lx: P(0.14, 0.24)[0], ly: P(0.14, 0.24)[1], detail: 'Inferomedial hip capsule band that checks abduction and external rotation.' },
    { kind: 'cartilage', label: 'Acetabular labrum & pubic symphysis', ax: pubis[0], ay: pubis[1], lx: P(0.74, 0.38)[0], ly: P(0.74, 0.38)[1], detail: 'Fibrocartilage ring deepening the hip socket by ~28% and maintaining the synovial suction seal.' },
    { kind: 'tendon', label: 'Adductor tubercle tendon & hiatus', ax: hiatusPt[0], ay: hiatusPt[1], lx: P(0.14, 0.62)[0], ly: P(0.14, 0.62)[1], detail: 'Tendinous arch above the medial femoral condyle through which the femoral vessels pass to the popliteal fossa.' },
    { kind: 'muscle', label: 'Gracilis → pes anserinus (tibia)', ax: lerpPt(pubis, tibPes, 0.55)[0] + 10, ay: lerpPt(pubis, tibPes, 0.55)[1], lx: P(0.74, 0.64)[0], ly: P(0.74, 0.64)[1], detail: 'Only biarticular muscle of the adductor group; releasing it unloads medial knee valgus shear.' },
    { kind: 'nerve', label: 'Obturator nerve (L2–L4)', ax: P(0.48, 0.40)[0], ay: P(0.48, 0.40)[1], lx: P(0.74, 0.50)[0], ly: P(0.74, 0.50)[1], detail: 'Exits the obturator canal to innervate the adductor compartment.' },
  ];
}

// 10. WRIST FLEXORS, MEDIAL EPICONDYLE, CARPAL TUNNEL RETINACULUM & MEDIAN NERVE
function plateWristMedian(ctx, pal, P, scale, p, activeLayer) {
  // Volar forearm from Humerus medial epicondyle (left) to Carpal Tunnel & Digits extending (right)
  const medEpicondyle = P(0.16, 0.36);
  const elbowJoint = P(0.16, 0.50);
  const wrist = P(0.62, 0.50);
  const extAngle = ((-8 - p * 38) * Math.PI) / 180;
  const mcp = [wrist[0] + Math.cos(extAngle) * 0.16 * scale, wrist[1] + Math.sin(extAngle) * 0.16 * scale];
  const fingerTips = [mcp[0] + Math.cos(extAngle - 0.18 * p) * 0.14 * scale, mcp[1] + Math.sin(extAngle - 0.18 * p) * 0.14 * scale];

  // Radius, Ulna, 8 Carpal bones, Metacarpals & Phalanges
  drawBoneShape(ctx, pal, [medEpicondyle, elbowJoint, [elbowJoint[0] - 12, elbowJoint[1] + 10]], { activeLayer });
  drawBoneShape(ctx, pal, [[elbowJoint[0], elbowJoint[1] - 5], [wrist[0], wrist[1] - 7]], { width: 6, activeLayer });
  drawBoneShape(ctx, pal, [[elbowJoint[0], elbowJoint[1] + 7], [wrist[0], wrist[1] + 7]], { width: 5.5, activeLayer });
  // Carpal arch
  drawBoneShape(ctx, pal, [[wrist[0] - 6, wrist[1] - 14], [wrist[0] + 16, wrist[1] - 14], [wrist[0] + 16, wrist[1] + 14], [wrist[0] - 6, wrist[1] + 14]], { activeLayer });
  drawBoneShape(ctx, pal, [wrist, mcp], { width: 7, activeLayer });
  drawBoneShape(ctx, pal, [mcp, fingerTips], { width: 5.5, activeLayer });

  // Radiocarpal cartilage, TFCC & Carpal Tenosynovial Bursae (sheaths)
  drawCartilagePad(ctx, pal, [wrist, [14, -1.2, 1.2]], { kind: 'arc', activeLayer });
  drawCartilagePad(ctx, pal, [[wrist[0] + 8, wrist[1]], [16, 9, extAngle * 0.4]], { kind: 'bursa', activeLayer });

  // Pronator teres & Flexor Digitorum Superficialis/Profundus -> 4 long tendons through Carpal Tunnel
  drawMuscleBelly(ctx, pal, medEpicondyle, lerpPt(elbowJoint, wrist, 0.55), {
    bellyStart: 0.10,
    bellyEnd: 0.85,
    width: 11,
    curve: -5,
    strainProgress: p,
    activeLayer,
    primary: false,
  });
  drawMuscleBelly(ctx, pal, medEpicondyle, fingerTips, {
    bellyStart: 0.10,
    bellyEnd: 0.56,
    width: 17,
    curve: 8,
    pennate: true,
    strainProgress: p,
    activeLayer,
    primary: true,
  });

  // Median nerve (C6-T1) gliding through Pronator Teres, down forearm, under Transverse Carpal Ligament
  drawNervePath(ctx, pal, [P(0.12, 0.44), P(0.36, 0.47), [wrist[0] + 6, wrist[1] - 1], mcp, fingerTips], {
    branches: [[[wrist[0] + 12, wrist[1] - 2], [mcp[0] - 8, mcp[1] - 16]]],
    activeLayer,
  });

  // Transverse Carpal Ligament (Flexor Retinaculum) bridging over the Median Nerve & Flexor Tendons!
  drawLigamentStrap(ctx, pal, [wrist[0] + 6, wrist[1] - 16], [wrist[0] + 6, wrist[1] + 16], {
    width: 14,
    activeLayer,
  });

  return [
    { kind: 'tendon', label: 'Common flexor tendon (medial epicondyle)', ax: medEpicondyle[0], ay: medEpicondyle[1], lx: P(0.14, 0.16)[0], ly: P(0.14, 0.16)[1], detail: 'Shared origin of FCR, palmaris longus, FCU, FDS, and pronator teres on the humerus medial epicondyle.' },
    { kind: 'muscle', label: 'Flexor digitorum superficialis & profundus', ax: P(0.38, 0.44)[0], ay: P(0.38, 0.44)[1], lx: P(0.38, 0.20)[0], ly: P(0.38, 0.20)[1], detail: 'Volar forearm bellies transitioning into 8 digital flexor tendons that pass through the carpal tunnel.' },
    { kind: 'ligament', label: 'Transverse carpal ligament (retinaculum)', ax: wrist[0] + 6, ay: wrist[1] - 14, lx: P(0.70, 0.18)[0], ly: P(0.70, 0.18)[1], detail: 'Fibrous roof of the carpal tunnel spanning from scaphoid/trapezium to pisiform/hook of hamate.' },
    { kind: 'nerve', label: 'Median nerve (C6–T1) gliding in tunnel', ax: wrist[0] + 6, ay: wrist[1], lx: P(0.68, 0.78)[0], ly: P(0.68, 0.78)[1], detail: 'Glides 8–12 mm longitudinally during wrist and finger extension, relieving intraneural venous congestion.' },
    { kind: 'cartilage', label: 'Carpal synovial bursae & TFCC', ax: wrist[0] - 2, ay: wrist[1] + 8, lx: P(0.24, 0.78)[0], ly: P(0.24, 0.78)[1], detail: 'Tenosynovial sheaths lubricating the 9 flexor tendons inside the narrow osteofibrous carpal canal.' },
    { kind: 'muscle', label: 'Pronator teres (humeral & ulnar heads)', ax: P(0.28, 0.42)[0], ay: P(0.28, 0.42)[1], lx: P(0.14, 0.64)[0], ly: P(0.14, 0.64)[1], detail: 'Median nerve passes directly between its two heads in the proximal forearm.' },
  ];
}
