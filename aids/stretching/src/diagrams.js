// Detailed multi-tissue anatomical motion & physiological animation engine.
// Continuously animates each stretch through a 4-phase cycle:
//   Phase 1: Tight / Shortened Baseline (crimped collagen, compressed joint/disc)
//   Phase 2: Active Joint Motion & Stretch Entry (lever rotation, fascicle elongation, crimp uncoiling)
//   Phase 3: Viscoelastic Creep & Decompression (stress relaxation, disc/bursa rehydration, nerve gliding)
//   Phase 4: Release & 2.5x Reactive Hyperemia (nitric-oxide capillary blood-flow flush)
// All colours are read exclusively from CSS tokens via `pal`.

import { STRETCHES } from './anatomy.js';

export const TISSUE_LAYERS = [
  { id: 'all', label: 'All tissues', token: 'ink' },
  { id: 'bone', label: 'Bones & joint motion', token: 'ink' },
  { id: 'cartilage', label: 'Cartilage, discs & bursae', token: 'read' },
  { id: 'ligament', label: 'Ligaments & capsules', token: 's4' },
  { id: 'tendon', label: 'Tendons & aponeuroses', token: 's3' },
  { id: 'muscle', label: 'Muscle bellies & fascicles', token: 's2' },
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

export const CYCLE_DURATION_SEC = 10.0;

const lerp = (a, b, t) => a + (b - a) * t;
const lerpPt = (p0, p1, t) => [lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t)];
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// Compute continuous 4-phase physiological animation state from `cycleSec`.
export function computeStretchCycleState(cycleSec = 5.2) {
  const mod = ((cycleSec % CYCLE_DURATION_SEC) + CYCLE_DURATION_SEC) % CYCLE_DURATION_SEC;
  const u = mod / CYCLE_DURATION_SEC;

  if (u < 0.16) {
    const loc = u / 0.16;
    return {
      u,
      phaseIndex: 0,
      phaseProgress: loc,
      phaseShort: '1. Tight Posture',
      phaseDetail: 'Shortened muscle · crimped collagen · compressed joint',
      strainProgress: 0.05 + 0.03 * Math.sin(loc * Math.PI),
      relaxProgress: 0,
      decompressionPulse: 0,
      hyperemiaPulse: 0,
      clock: cycleSec,
    };
  }
  if (u < 0.46) {
    const loc = (u - 0.16) / 0.30;
    const p = 0.05 + 0.95 * easeInOutCubic(loc);
    return {
      u,
      phaseIndex: 1,
      phaseProgress: loc,
      phaseShort: '2. Stretch Motion',
      phaseDetail: 'Joint articulates · fascicles lengthen · crimp uncoils',
      strainProgress: p,
      relaxProgress: 0.22 * loc,
      decompressionPulse: 0.4 * loc,
      hyperemiaPulse: 0,
      clock: cycleSec,
    };
  }
  if (u < 0.78) {
    const loc = (u - 0.46) / 0.32;
    const relax = 0.22 + 0.76 * (1 - Math.exp(-3.4 * loc));
    return {
      u,
      phaseIndex: 2,
      phaseProgress: loc,
      phaseShort: '3. Creep & Decompression',
      phaseDetail: 'Stress relaxes −58% · discs rehydrate · nerve glides free',
      strainProgress: 1.0,
      relaxProgress: relax,
      decompressionPulse: 0.6 + 0.4 * Math.sin(loc * Math.PI * 2),
      hyperemiaPulse: 0,
      clock: cycleSec,
    };
  }
  const loc = (u - 0.78) / 0.22;
  const p = 1.0 - 0.95 * easeInOutCubic(clamp01(loc * 1.25));
  return {
    u,
    phaseIndex: 3,
    phaseProgress: loc,
    phaseShort: '4. 2.5× Blood Flush',
    phaseDetail: 'Release opens capillaries · 2.5× nitric-oxide washout',
    strainProgress: p,
    relaxProgress: 0.96 * (1 - 0.6 * loc),
    decompressionPulse: 0.4 * (1 - loc),
    hyperemiaPulse: Math.sin(loc * Math.PI),
    clock: cycleSec,
  };
}

function layerAlpha(activeLayer, kind, base = 1.0) {
  if (!activeLayer || activeLayer === 'all') return base;
  if (activeLayer === kind) return Math.min(1.0, base * 1.15);
  return base * 0.18;
}

// Dynamic 2nd-line status text for each tissue kind during the 4 animation phases.
function dynamicTissueStatus(kind, anim, customRange = '+24°') {
  const { phaseIndex, strainProgress, relaxProgress, hyperemiaPulse } = anim;
  const pct = Math.round(strainProgress * 100);
  switch (kind) {
    case 'muscle':
      if (phaseIndex === 0) return 'Short & tight';
      if (phaseIndex === 1) return `Elongating ${pct}%`;
      if (phaseIndex === 2) return `Creep −${Math.round(relaxProgress * 58)}% tension`;
      return `2.5× blood flush`;
    case 'tendon':
      if (phaseIndex === 0) return 'Crimped fibrils';
      if (phaseIndex === 1) return `Uncoiling ${Math.min(98, 25 + Math.round(pct * 0.73))}%`;
      if (phaseIndex === 2) return 'MTJ stress relief';
      return 'Elastic recoil';
    case 'ligament':
      if (phaseIndex === 0) return 'Capsule slack';
      if (phaseIndex === 1) return 'Spiraling taut';
      if (phaseIndex === 2) return 'Stabilizing joint';
      return 'Unwinding';
    case 'cartilage':
      if (phaseIndex === 0) return 'Pinched / loaded';
      if (phaseIndex === 1) return 'Opening space';
      if (phaseIndex === 2) return 'Decompressing';
      return 'Rehydrated';
    case 'nerve':
      if (phaseIndex === 0) return 'Tunnel narrowed';
      if (phaseIndex === 1) return 'Gliding in sheath';
      if (phaseIndex === 2) return 'Free axon flow';
      return 'Hyperemic vasa';
    case 'bone':
    default:
      if (phaseIndex === 0) return 'Stiff posture';
      if (phaseIndex === 1) return `Moving ${customRange}`;
      if (phaseIndex === 2) return `Held at ${customRange}`;
      return 'Returning neutral';
  }
}

// ---- Low-level Animated Anatomical Primitives -------------------------------

// Subtle dashed ghost outline of the pre-stretch (tight) bone lever so the
// viewer sees the exact range of motion relative to baseline.
function drawGhostBone(ctx, pal, p0, p1, width = 9) {
  ctx.save();
  ctx.strokeStyle = pal.alpha('muted', 0.34);
  ctx.lineWidth = Math.max(2, width * 0.65);
  ctx.lineCap = 'round';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(p0[0], p0[1]);
  ctx.lineTo(p1[0], p1[1]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

// Curved directional motion arrow showing joint rotation from `aStart` to `aCur`.
function drawMotionArc(ctx, pal, pivot, radius, aStart, aCur, degLabel) {
  const diff = aCur - aStart;
  if (Math.abs(diff) < 0.04) return;
  ctx.save();
  ctx.strokeStyle = pal.write;
  ctx.lineWidth = 2.0;
  ctx.setLineDash([3, 2]);
  ctx.beginPath();
  ctx.arc(pivot[0], pivot[1], radius, aStart, aCur, diff < 0);
  ctx.stroke();
  ctx.setLineDash([]);

  // Arrowhead at aCur
  const tipX = pivot[0] + Math.cos(aCur) * radius;
  const tipY = pivot[1] + Math.sin(aCur) * radius;
  const tang = aCur + (diff >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
  ctx.fillStyle = pal.write;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX - Math.cos(tang - 0.45) * 7, tipY - Math.sin(tang - 0.45) * 7);
  ctx.lineTo(tipX - Math.cos(tang + 0.45) * 7, tipY - Math.sin(tang + 0.45) * 7);
  ctx.closePath();
  ctx.fill();

  if (degLabel) {
    const midA = (aStart + aCur) * 0.5;
    const lx = pivot[0] + Math.cos(midA) * (radius + 13);
    const ly = pivot[1] + Math.sin(midA) * (radius + 13);
    ctx.font = '700 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = pal.write;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(degLabel, lx, ly);
  }
  ctx.restore();
}

function drawBoneShape(ctx, pal, pts, { closed = true, width = 0, activeLayer = 'all', hatchEnds = true } = {}) {
  const a = layerAlpha(activeLayer, 'bone', 1.0);
  ctx.save();
  ctx.globalAlpha = a;
  if (width > 0 && pts.length === 2) {
    const [p0, p1] = pts;
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L;
    const uy = dy / L;
    const nx = -uy;
    const ny = ux;
    const w0 = width * 1.24;
    const wm = width * 0.72;
    const w1 = width * 1.28;
    const m = [(p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5];

    ctx.beginPath();
    ctx.moveTo(p0[0] + nx * w0, p0[1] + ny * w0);
    ctx.quadraticCurveTo(m[0] + nx * wm, m[1] + ny * wm, p1[0] + nx * w1, p1[1] + ny * w1);
    ctx.arc(p1[0], p1[1], w1, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false);
    ctx.quadraticCurveTo(m[0] - nx * wm, m[1] - ny * wm, p0[0] - nx * w0, p0[1] - ny * w0);
    ctx.arc(p0[0], p0[1], w0, Math.atan2(-ny, -nx), Math.atan2(ny, nx), false);
    ctx.closePath();

    ctx.fillStyle = pal.alpha('ink', 0.12);
    ctx.fill();
    ctx.strokeStyle = pal.alpha('ink', 0.84);
    ctx.lineWidth = 1.8;
    ctx.stroke();

    if (hatchEnds) {
      ctx.strokeStyle = pal.alpha('ink', 0.22);
      ctx.lineWidth = 1.0;
      for (const end of [p0, p1]) {
        ctx.beginPath();
        ctx.arc(end[0], end[1], width * 0.82, 0, Math.PI * 2);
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
    ctx.fillStyle = pal.alpha('ink', 0.12);
    if (closed) ctx.fill();
    ctx.strokeStyle = pal.alpha('ink', 0.84);
    ctx.lineWidth = 1.75;
    ctx.stroke();
  }
  ctx.restore();
}

function drawCartilagePad(
  ctx,
  pal,
  pts,
  { kind = 'disc', radius = 10, activeLayer = 'all', decompressionPulse = 0 } = {},
) {
  const a = layerAlpha(activeLayer, 'cartilage', 1.0);
  ctx.save();
  ctx.globalAlpha = a;
  if (kind === 'bursa') {
    const [cx, cy] = pts[0];
    const rx = (pts[1]?.[0] || radius) * (1 + 0.14 * decompressionPulse);
    const ry = (pts[1]?.[1] || radius * 0.55) * (1 + 0.18 * decompressionPulse);
    const rot = pts[1]?.[2] || 0;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
    ctx.fillStyle = pal.alpha('read', 0.28 + 0.18 * decompressionPulse);
    ctx.fill();
    ctx.strokeStyle = decompressionPulse > 0.35 ? pal.good : pal.read;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 2]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (decompressionPulse > 0.25) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx + 3.5 * decompressionPulse, ry + 3.5 * decompressionPulse, rot, 0, Math.PI * 2);
      ctx.strokeStyle = pal.alpha('good', 0.45 * decompressionPulse);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  } else if (kind === 'arc') {
    const [cx, cy] = pts[0];
    const [r, a0, a1] = pts[1];
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.strokeStyle = pal.read;
    ctx.lineWidth = 4.2 + 1.2 * decompressionPulse;
    ctx.lineCap = 'round';
    ctx.stroke();
  } else {
    ctx.beginPath();
    for (let k = 0; k < pts.length; k++) {
      if (k === 0) ctx.moveTo(pts[k][0], pts[k][1]);
      else ctx.lineTo(pts[k][0], pts[k][1]);
    }
    ctx.closePath();
    ctx.fillStyle = pal.alpha('read', 0.36 + 0.18 * decompressionPulse);
    ctx.fill();
    ctx.strokeStyle = decompressionPulse > 0.4 ? pal.good : pal.read;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (pts.length >= 4) {
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      ctx.fillStyle = decompressionPulse > 0.35 ? pal.good : pal.read;
      ctx.beginPath();
      ctx.arc(cx, cy, 2.4 + 1.4 * decompressionPulse, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawLigamentStrap(
  ctx,
  pal,
  p0,
  p1,
  { width = 7, curve = 0, activeLayer = 'all', strainProgress = 0.8 } = {},
) {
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
  // Ligament straightens as it pulls taut with strainProgress
  const effCurve = curve * (1 - 0.55 * strainProgress);
  const mid = [(p0[0] + p1[0]) * 0.5 + nx * effCurve, (p0[1] + p1[1]) * 0.5 + ny * effCurve];
  const hw = width * 0.5 * (1 - 0.1 * strainProgress);

  ctx.beginPath();
  ctx.moveTo(p0[0] + nx * hw, p0[1] + ny * hw);
  ctx.quadraticCurveTo(mid[0] + nx * hw, mid[1] + ny * hw, p1[0] + nx * hw, p1[1] + ny * hw);
  ctx.lineTo(p1[0] - nx * hw, p1[1] - ny * hw);
  ctx.quadraticCurveTo(mid[0] - nx * hw, mid[1] - ny * hw, p0[0] - nx * hw, p0[1] - ny * hw);
  ctx.closePath();

  ctx.fillStyle = pal.alpha('s4', 0.22 + 0.14 * strainProgress);
  ctx.fill();
  ctx.strokeStyle = pal.s4;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.strokeStyle = pal.alpha('s4', 0.75);
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  for (const off of [-0.26, 0.26]) {
    ctx.moveTo(p0[0] + nx * hw * off, p0[1] + ny * hw * off);
    ctx.quadraticCurveTo(mid[0] + nx * hw * off, mid[1] + ny * hw * off, p1[0] + nx * hw * off, p1[1] + ny * hw * off);
  }
  ctx.stroke();
  ctx.restore();
}

function drawTendonCord(
  ctx,
  pal,
  p0,
  p1,
  { width = 6, curve = 0, activeLayer = 'all', strainProgress = 0.8 } = {},
) {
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

  ctx.fillStyle = pal.alpha('s3', 0.28 + 0.14 * strainProgress);
  ctx.fill();
  ctx.strokeStyle = pal.s3;
  ctx.lineWidth = 1.7;
  ctx.stroke();

  ctx.strokeStyle = pal.alpha('s3', 0.85);
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(p0[0], p0[1]);
  ctx.quadraticCurveTo(mid[0], mid[1], p1[0], p1[1]);
  ctx.stroke();
  ctx.restore();
}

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
    relaxProgress = 0.4,
    hyperemiaPulse = 0,
    clock = 0,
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

  if (bellyStart > 0.02) {
    drawTendonCord(ctx, pal, orig, t1, {
      width: Math.max(4.5, width * 0.34),
      curve: curve * 0.18,
      activeLayer,
      strainProgress,
    });
  }
  if (bellyEnd < 0.98) {
    drawTendonCord(ctx, pal, t2, ins, {
      width: Math.max(4.5, width * 0.34),
      curve: curve * 0.18,
      activeLayer,
      strainProgress,
    });
  }

  const a = layerAlpha(activeLayer, 'muscle', 1.0);
  ctx.save();
  ctx.globalAlpha = a;

  // Faint un-stretched belly width envelope when elongated so narrowing/elongation is visible
  if (primary && strainProgress > 0.25) {
    const restTop = ptAt((bellyStart + bellyEnd) * 0.5, width * 1.05);
    const restBot = ptAt((bellyStart + bellyEnd) * 0.5, -width * 1.05);
    ctx.strokeStyle = pal.alpha('s2', 0.22);
    ctx.lineWidth = 1.0;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(t1[0], t1[1]);
    ctx.quadraticCurveTo(restTop[0], restTop[1], t2[0], t2[1]);
    ctx.quadraticCurveTo(restBot[0], restBot[1], t1[0], t1[1]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const effW = Math.max(6, width * (1 - 0.24 * strainProgress + 0.08 * hyperemiaPulse));
  const midTop = ptAt((bellyStart + bellyEnd) * 0.5, effW);
  const midBot = ptAt((bellyStart + bellyEnd) * 0.5, -effW);

  const colorKey = hyperemiaPulse > 0.35 ? 'good' : primary ? 's2' : 'accent';
  ctx.beginPath();
  ctx.moveTo(t1[0], t1[1]);
  ctx.quadraticCurveTo(midTop[0], midTop[1], t2[0], t2[1]);
  ctx.quadraticCurveTo(midBot[0], midBot[1], t1[0], t1[1]);
  ctx.closePath();
  ctx.fillStyle = pal.alpha(colorKey, primary ? 0.28 + 0.15 * hyperemiaPulse : 0.18);
  ctx.fill();
  ctx.strokeStyle = pal[colorKey];
  ctx.lineWidth = primary ? 2.1 : 1.5;
  ctx.stroke();

  ctx.save();
  ctx.clip();
  const crimpAmp = Math.max(0.35, (1 - Math.min(1, strainProgress * 1.15)) * 4.2);
  ctx.strokeStyle = pal.alpha(colorKey, 0.8);
  ctx.lineWidth = 1.15;

  if (pennate) {
    const mMid = ptAt((bellyStart + bellyEnd) * 0.5, 0);
    ctx.strokeStyle = pal.s3;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(t1[0], t1[1]);
    ctx.quadraticCurveTo(mMid[0], mMid[1], t2[0], t2[1]);
    ctx.stroke();

    ctx.strokeStyle = pal.alpha(colorKey, 0.8);
    ctx.lineWidth = 1.1;
    const tilt = 0.04 + 0.03 * strainProgress;
    for (let k = 1; k <= 8; k++) {
      const u = bellyStart + ((bellyEnd - bellyStart) * k) / 9;
      const cPt = ptAt(u, 0);
      const topPt = ptAt(u - tilt, effW * 0.9);
      const botPt = ptAt(u - tilt, -effW * 0.9);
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

  // Animated viscoelastic creep wave during hold OR oxygenated blood corpuscles during release
  if (primary && (relaxProgress > 0.25 || hyperemiaPulse > 0.1)) {
    const nParticles = hyperemiaPulse > 0.1 ? 6 : 4;
    const speed = hyperemiaPulse > 0.1 ? 0.55 : 0.25;
    const pCol = hyperemiaPulse > 0.1 ? pal.good : pal.s3;
    ctx.fillStyle = pCol;
    for (let k = 0; k < nParticles; k++) {
      const f = ((k / nParticles) + clock * speed) % 1;
      const u = bellyStart + (bellyEnd - bellyStart) * f;
      const lat = ((k % 3) - 1) * effW * 0.36 * Math.sin(f * Math.PI);
      const pt = ptAt(u, lat);
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], hyperemiaPulse > 0.1 ? 2.8 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
  ctx.restore();
}

function drawNervePath(ctx, pal, pts, { branches = [], activeLayer = 'all', clock = 0 } = {}) {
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

  strokeSpline(pts, 4.6, pal.alpha('write', 0.26));
  strokeSpline(pts, 2.2, pal.write);
  for (const br of branches) {
    strokeSpline(br, 3.2, pal.alpha('write', 0.2));
    strokeSpline(br, 1.5, pal.write, [4, 2]);
  }

  // Animated traveling neural gliding / conduction pulses along main nerve trunk
  if (pts.length >= 2) {
    for (let pIdx = 0; pIdx < 2; pIdx++) {
      const u = ((clock * 0.32 + pIdx * 0.5) % 1) * (pts.length - 1);
      const seg = Math.min(pts.length - 2, Math.floor(u));
      const frac = u - seg;
      const px = lerp(pts[seg][0], pts[seg + 1][0], frac);
      const py = lerp(pts[seg][1], pts[seg + 1][1], frac);
      ctx.fillStyle = pal.write;
      ctx.beginPath();
      ctx.arc(px, py, 3.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// ---- Clean, Non-Overlapping Margin Pointers (Zero Boxes Over the Art!) ------
function drawMarginPointers(ctx, pal, stageBox, callouts, anim, activeLayer = 'all') {
  const pins = [];
  const compact = stageBox.w < 460;
  const leftX = stageBox.x + 8;
  const rightX = stageBox.x + stageBox.w - 8;
  const marginTextW = compact ? 74 : 112;
  const slotYs = [
    stageBox.y + stageBox.h * 0.28,
    stageBox.y + stageBox.h * 0.54,
    stageBox.y + stageBox.h * 0.80,
  ];

  let leftCount = 0;
  let rightCount = 0;

  ctx.save();
  for (let i = 0; i < callouts.length; i++) {
    const c = callouts[i];
    if (activeLayer !== 'all' && c.kind !== activeLayer) continue;

    const badge = TISSUE_BADGE[c.kind] || TISSUE_BADGE.bone;
    const col = pal[badge.token] || pal.ink;

    // Assign each callout to one of 3 fixed vertical slots on Left or Right margin
    const preferLeft = c.side ? c.side === 'L' : c.ax < stageBox.x + stageBox.w * 0.5;
    let isLeft = preferLeft;
    if (isLeft && leftCount >= 3) isLeft = false;
    if (!isLeft && rightCount >= 3) isLeft = true;
    const slotIdx = isLeft ? leftCount++ : rightCount++;
    if (slotIdx >= 3) {
      pins.push({ index: i, ...c, rx: c.ax - 6, ry: c.ay - 6, rw: 12, rh: 12 });
      continue;
    }

    const ty = slotYs[slotIdx];
    const tx = isLeft ? leftX : rightX;
    const lineStartX = isLeft ? leftX + marginTextW : rightX - marginTextW;
    const elbowX = isLeft ? lineStartX + 10 : lineStartX - 10;

    // Subtle leader line from outer margin to the moving tissue anchor (ax, ay)
    ctx.strokeStyle = pal.alpha(badge.token, 0.58);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(lineStartX, ty - 2);
    ctx.lineTo(elbowX, ty - 2);
    ctx.lineTo(c.ax, c.ay);
    ctx.stroke();

    // Small anchor dot on the tissue itself
    ctx.fillStyle = col;
    ctx.strokeStyle = pal.board;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(c.ax, c.ay, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Line 1: Short anatomical name in the outer margin (never crosses center art)
    const shortName = c.shortLabel || c.label.split(' (')[0].split(' →')[0].slice(0, 17);
    ctx.font = `700 ${compact ? '10px' : '11px'} "Atkinson Hyperlegible", system-ui, sans-serif`;
    ctx.fillStyle = col;
    ctx.textAlign = isLeft ? 'left' : 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(shortName, tx, ty - 4);

    // Line 2: Live dynamic tissue effect during current animation phase
    const statusText = dynamicTissueStatus(c.kind, anim, c.motionRange || '+24°');
    ctx.font = `600 ${compact ? '9.2px' : '10px'} "JetBrains Mono", ui-monospace, monospace`;
    ctx.fillStyle = anim.phaseIndex >= 2 ? pal.good : pal.muted;
    ctx.fillText(statusText, tx, ty + 8);

    pins.push({
      index: i,
      ...c,
      rx: isLeft ? leftX : rightX - marginTextW,
      ry: ty - 14,
      rw: marginTextW,
      rh: 26,
    });
  }
  ctx.restore();
  return pins;
}

// ---- Whole-Body Kinematic Context (Desktop Sidebar Only) --------------------
export function drawDetailedWholeBodyMap(ctx, pal, box, activeStretch, selectedIds = []) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = '700 11px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('WHOLE-BODY RELIEF CHAIN', box.x + 10, box.y + 17);

  const cx = box.x + box.w * 0.5;
  const topY = box.y + 28;
  const figH = box.h - 54;
  const figW = Math.min(box.w * 0.86, figH * 0.64);
  const px = (nx) => cx + (nx - 0.5) * figW;
  const py = (ny) => topY + ny * figH;

  // Axial & appendicular skeleton silhouette
  ctx.strokeStyle = pal.alpha('ink', 0.36);
  ctx.fillStyle = pal.alpha('ink', 0.08);
  ctx.lineWidth = 1.5;

  // Cranium
  ctx.beginPath();
  ctx.ellipse(px(0.5), py(0.075), figW * 0.068, figH * 0.044, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Vertebral column + discs
  for (let v = 0; v < 16; v++) {
    const vy = lerp(0.125, 0.445, v / 15);
    const vw = figW * lerp(0.026, 0.05, v / 15);
    ctx.fillStyle = v % 2 === 0 ? pal.alpha('ink', 0.22) : pal.alpha('read', 0.34);
    ctx.fillRect(px(0.5) - vw * 0.5, py(vy) - 1.8, vw, 3.2);
  }

  // Ribcage
  ctx.strokeStyle = pal.alpha('ink', 0.32);
  for (let r = 0; r < 5; r++) {
    const ry = lerp(0.21, 0.34, r / 4);
    const rw = figW * (0.11 + 0.042 * Math.sin((r / 4) * Math.PI));
    ctx.beginPath();
    ctx.ellipse(px(0.5), py(ry), rw, figH * 0.016, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Pelvis
  ctx.beginPath();
  ctx.ellipse(px(0.42), py(0.475), figW * 0.072, figH * 0.044, -0.3, 0, Math.PI * 2);
  ctx.ellipse(px(0.58), py(0.475), figW * 0.072, figH * 0.044, 0.3, 0, Math.PI * 2);
  ctx.fillStyle = pal.alpha('ink', 0.12);
  ctx.fill();
  ctx.strokeStyle = pal.alpha('ink', 0.44);
  ctx.stroke();

  // Limbs
  for (const sgn of [-1, 1]) {
    ctx.strokeStyle = pal.alpha('ink', 0.42);
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(px(0.5 + sgn * 0.17), py(0.21));
    ctx.lineTo(px(0.5 + sgn * 0.21), py(0.49));
    ctx.moveTo(px(0.5 + sgn * 0.10), py(0.50));
    ctx.lineTo(px(0.5 + sgn * 0.09), py(0.90));
    ctx.stroke();
  }

  // Highlight ONLY the active stretch target and its downstream unloaded joints (clean, no clutter)
  const t0 = activeStretch.bodyMap.targetNodes[0];
  for (const rel of activeStretch.bodyMap.relievedNodes) {
    ctx.strokeStyle = pal.good;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(px(t0.x), py(t0.y));
    ctx.lineTo(px(rel.x), py(rel.y));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = pal.alpha('good', 0.24);
    ctx.beginPath();
    ctx.arc(px(rel.x), py(rel.y), 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.good;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = pal.good;
    ctx.font = '600 10px "Atkinson Hyperlegible", system-ui, sans-serif';
    ctx.textAlign = rel.x >= 0.5 ? 'left' : 'right';
    ctx.fillText(`↓ ${rel.label}`, px(rel.x) + (rel.x >= 0.5 ? 10 : -10), py(rel.y) + 3);
  }

  // Active target hub
  ctx.fillStyle = pal.alpha('s2', 0.28);
  ctx.beginPath();
  ctx.arc(px(t0.x), py(t0.y), 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.s2;
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(px(t0.x), py(t0.y), 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = pal.write;
  ctx.font = '700 10.5px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = t0.x < 0.48 ? 'right' : 'left';
  ctx.fillText(t0.label, px(t0.x) + (t0.x < 0.48 ? -11 : 11), py(t0.y) + 3);

  const hotspots = STRETCHES.map((s) => {
    const n = s.bodyMap.targetNodes[0];
    return { id: s.id, x: px(n.x), y: py(n.y), r: 14 };
  });

  const legY = box.y + box.h - 9;
  ctx.font = '10px "Atkinson Hyperlegible", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.s2;
  ctx.fillText('● Stretched hub', box.x + 10, legY);
  ctx.fillStyle = pal.good;
  ctx.fillText('◌ Unloaded downstream joint', box.x + 102, legY);

  ctx.restore();
  return hotspots;
}

// ---- Regional Multi-Tissue Motion & Physiological Animation Stage -----------
export function drawRegionalDissection(
  ctx,
  pal,
  box,
  stretch,
  { strainProgress = 0.8, activeLayer = 'all', cycleSec = null } = {},
) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, 8);
  ctx.fillStyle = pal.alpha('surface', 0.55);
  ctx.fill();
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  const anim =
    cycleSec !== null && cycleSec !== undefined
      ? computeStretchCycleState(cycleSec)
      : {
          u: strainProgress * 0.5,
          phaseIndex: strainProgress > 0.7 ? 2 : strainProgress > 0.15 ? 1 : 0,
          phaseProgress: strainProgress,
          phaseShort: strainProgress > 0.7 ? '3. Creep & Decompression' : '2. Stretch Motion',
          phaseDetail: 'Joint articulates · fascicles lengthen · crimp uncoils',
          strainProgress,
          relaxProgress: strainProgress * 0.8,
          decompressionPulse: strainProgress * 0.7,
          hyperemiaPulse: 0,
          clock: strainProgress * 6,
        };

  const compact = box.w < 460;

  // 1. Top Header & 4-Phase Animation Progress Strip (never overflows on phone)
  ctx.fillStyle = pal.ink;
  ctx.font = `700 ${compact ? '11px' : '12px'} "Atkinson Hyperlegible", system-ui, sans-serif`;
  ctx.textAlign = 'left';
  const titleStr = compact ? stretch.short.toUpperCase() : `${stretch.short.toUpperCase()} · ${stretch.jointRig.jointName.toUpperCase()}`;
  ctx.fillText(titleStr, box.x + 10, box.y + 16);

  ctx.font = `700 ${compact ? '10px' : '11px'} "JetBrains Mono", ui-monospace, monospace`;
  ctx.fillStyle = anim.phaseIndex === 3 ? pal.good : anim.phaseIndex === 2 ? pal.read : pal.write;
  ctx.textAlign = 'right';
  ctx.fillText(anim.phaseShort, box.x + box.w - 10, box.y + 16);

  // Segmented 4-phase timeline bar at y = box.y + 22
  const barX = box.x + 10;
  const barY = box.y + 22;
  const barW = box.w - 20;
  const barH = 4;
  const segEnds = [0.16, 0.46, 0.78, 1.0];
  const segTokens = ['muted', 's2', 'read', 'good'];
  let prevU = 0;
  for (let s = 0; s < 4; s++) {
    const sx = barX + prevU * barW + (s > 0 ? 1.5 : 0);
    const sw = (segEnds[s] - prevU) * barW - (s > 0 ? 1.5 : 0);
    ctx.fillStyle = pal.alpha(segTokens[s], 0.22);
    ctx.fillRect(sx, barY, sw, barH);
    const fillFrac = clamp01((anim.u - prevU) / (segEnds[s] - prevU));
    if (fillFrac > 0) {
      ctx.fillStyle = pal[segTokens[s]];
      ctx.fillRect(sx, barY, sw * fillFrac, barH);
    }
    prevU = segEnds[s];
  }

  // Subtitle describing what is happening right now
  ctx.font = `600 ${compact ? '10px' : '11px'} "Atkinson Hyperlegible", system-ui, sans-serif`;
  ctx.fillStyle = pal.muted;
  ctx.textAlign = 'center';
  ctx.fillText(anim.phaseDetail, box.x + box.w * 0.5, box.y + 39);

  // 2. Center Anatomical Stage: uniform aspect-preserving scale centered in the box
  const pad = { t: 46, b: 28 };
  const sh = Math.max(160, box.h - pad.t - pad.b);
  const sw = Math.min(box.w * (compact ? 0.72 : 0.66), sh * 0.96);
  const stageLeft = box.x + (box.w - sw) * 0.5;
  const P = (nx, ny) => [stageLeft + nx * sw, box.y + pad.t + ny * sh];

  const callouts = renderPlateById(stretch.id, ctx, pal, P, Math.min(sw, sh), anim, activeLayer);
  const pins = drawMarginPointers(ctx, pal, box, callouts, anim, activeLayer);

  // 3. Bottom Live Metrics Strip (compact & phone-safe, never overflows)
  const muscle = stretch.primaryMuscles[0];
  const sLen = muscle.restingSarcomereUm + (muscle.stretchedSarcomereUm - muscle.restingSarcomereUm) * anim.strainProgress;
  const crimpPct = Math.round(
    (1 - Math.exp(-(anim.strainProgress * stretch.mechanics.targetStrain) / stretch.mechanics.crimpStrain)) * 100,
  );
  const hudY = box.y + box.h - 9;
  ctx.font = `600 ${compact ? '9.5px' : '10.5px'} "JetBrains Mono", ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.fillStyle = pal.muted;
  const hudText = compact
    ? `Sarcomere ${sLen.toFixed(2)} µm · Crimp ${crimpPct}% straight · Creep −${Math.round(anim.relaxProgress * 58)}%`
    : `Sarcomere ${sLen.toFixed(2)} µm  ·  Collagen crimp ${crimpPct}% uncoiled  ·  Stress creep −${Math.round(anim.relaxProgress * 58)}%  ·  Perfusion ${(1 + 1.5 * anim.hyperemiaPulse).toFixed(1)}×`;
  ctx.fillText(hudText, box.x + box.w * 0.5, hudY);

  ctx.restore();
  return pins;
}

// ---- 10 Custom Animated Multi-Tissue Anatomical Plates ----------------------
function renderPlateById(id, ctx, pal, P, scale, anim, activeLayer) {
  switch (id) {
    case 'iliopsoas':
      return plateIliopsoas(ctx, pal, P, scale, anim, activeLayer);
    case 'pec-minor':
      return platePecMinor(ctx, pal, P, scale, anim, activeLayer);
    case 'upper-trap-levator':
      return plateUpperTrapLevator(ctx, pal, P, scale, anim, activeLayer);
    case 'piriformis-glute':
      return platePiriformis(ctx, pal, P, scale, anim, activeLayer);
    case 'supine-hamstring':
      return plateHamstring(ctx, pal, P, scale, anim, activeLayer);
    case 'suboccipital-thoracic':
      return plateSuboccipital(ctx, pal, P, scale, anim, activeLayer);
    case 'calf-soleus':
      return plateCalfSoleus(ctx, pal, P, scale, anim, activeLayer);
    case 'lat-ql-sidebend':
      return plateLatQl(ctx, pal, P, scale, anim, activeLayer);
    case 'hip-90-90-adductor':
      return plateAdductorHip(ctx, pal, P, scale, anim, activeLayer);
    case 'wrist-flexor-median':
      return plateWristMedian(ctx, pal, P, scale, anim, activeLayer);
    default:
      return plateIliopsoas(ctx, pal, P, scale, anim, activeLayer);
  }
}

// 1. ILIOPSOAS & RECTUS FEMORIS (Lumbopelvic & Anterior Hip Dissection)
function plateIliopsoas(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const hip = P(0.48, 0.54);
  const a0 = (56 * Math.PI) / 180;
  const aCur = ((56 + p * 52) * Math.PI) / 180;
  const femLen = 0.42;
  const knee0 = [hip[0] + Math.cos(a0) * femLen * scale, hip[1] + Math.sin(a0) * femLen * scale];
  const knee = [hip[0] + Math.cos(aCur) * femLen * scale, hip[1] + Math.sin(aCur) * femLen * scale];
  const lTroch = [hip[0] + Math.cos(aCur - 0.34) * 0.11 * scale, hip[1] + Math.sin(aCur - 0.34) * 0.11 * scale];
  const gTroch = [hip[0] + Math.cos(aCur + 0.55) * 0.085 * scale, hip[1] + Math.sin(aCur + 0.55) * 0.085 * scale];

  // Ghost of flexed femur + motion arc arrow
  drawGhostBone(ctx, pal, hip, knee0, 10);
  drawMotionArc(ctx, pal, hip, 0.30 * scale, a0, aCur, `+${Math.round(p * 28)}°`);

  // Lumbar bodies T12-L5 + intervertebral discs (hyperlordosis flattens as p rises)
  const verts = [];
  for (let k = 0; k < 6; k++) {
    const u = k / 5;
    const lordosis = (1 - 0.55 * p) * 0.06 * Math.sin(u * Math.PI);
    const vc = P(0.44 - lordosis, lerp(0.08, 0.41, u));
    verts.push(vc);
    const vw = 16;
    const vh = 9.5;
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
    drawBoneShape(
      ctx,
      pal,
      [
        [vc[0] + vw, vc[1] - 3.5],
        [vc[0] + vw + 12, vc[1] + 2],
        [vc[0] + vw, vc[1] + 4.5],
      ],
      { activeLayer },
    );
    if (k < 5) {
      const nextU = (k + 1) / 5;
      const nextLord = (1 - 0.55 * p) * 0.06 * Math.sin(nextU * Math.PI);
      const vn = P(0.44 - nextLord, lerp(0.08, 0.41, nextU));
      drawCartilagePad(
        ctx,
        pal,
        [
          [vc[0] - vw + 2, vc[1] + vh * 0.5],
          [vc[0] + vw - 2, vc[1] + vh * 0.5],
          [vn[0] + vw - 2, vn[1] - vh * 0.5],
          [vn[0] - vw + 2, vn[1] - vh * 0.5],
        ],
        { kind: 'disc', activeLayer, decompressionPulse: anim.decompressionPulse },
      );
    }
  }

  // Pelvis
  const iliacCrest = P(0.60, 0.37);
  const asis = P(0.32, 0.43);
  const aiis = P(0.35, 0.49);
  const pubis = P(0.30, 0.58);
  const ischium = P(0.58, 0.61);
  drawBoneShape(ctx, pal, [iliacCrest, asis, aiis, pubis, ischium, P(0.64, 0.47)], { activeLayer });

  // Acetabular labrum & iliopectineal bursa
  drawCartilagePad(ctx, pal, [hip, [19, Math.PI * 0.65, Math.PI * 1.85]], {
    kind: 'arc',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });
  const bursaPt = lerpPt(aiis, hip, 0.45);
  drawCartilagePad(ctx, pal, [bursaPt, [10, 5.5, -0.4]], {
    kind: 'bursa',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });

  // Moving Femur
  drawBoneShape(ctx, pal, [hip, knee], { width: 10, activeLayer });
  drawBoneShape(ctx, pal, [hip, gTroch, [hip[0] + 10, hip[1] + 15]], { activeLayer });
  drawBoneShape(ctx, pal, [hip, lTroch, [lTroch[0] - 7, lTroch[1] + 9]], { activeLayer });

  // Iliofemoral Y-ligament of Bigelow & inguinal ligament
  drawLigamentStrap(ctx, pal, asis, pubis, { width: 5, curve: 3, activeLayer, strainProgress: p });
  drawLigamentStrap(ctx, pal, aiis, gTroch, { width: 7.5, curve: -5, activeLayer, strainProgress: p });
  drawLigamentStrap(ctx, pal, aiis, lTroch, { width: 7, curve: 4, activeLayer, strainProgress: p });

  // Iliacus & Psoas major muscle bellies
  drawMuscleBelly(ctx, pal, P(0.54, 0.40), lTroch, {
    bellyStart: 0.06,
    bellyEnd: 0.74,
    width: 16,
    curve: -8,
    ...anim,
    activeLayer,
    primary: true,
  });
  for (let k = 1; k <= 4; k += 2) {
    drawMuscleBelly(ctx, pal, verts[k], lTroch, {
      bellyStart: 0.08,
      bellyEnd: 0.72,
      width: 14,
      curve: -12,
      ...anim,
      activeLayer,
      primary: true,
    });
  }

  // Rectus femoris (bipennate)
  const patella = [knee[0] - 12, knee[1] + 4];
  drawMuscleBelly(ctx, pal, aiis, patella, {
    bellyStart: 0.14,
    bellyEnd: 0.80,
    width: 14,
    curve: -6,
    pennate: true,
    ...anim,
    activeLayer,
    primary: true,
  });

  // Femoral nerve (L2-L4)
  drawNervePath(ctx, pal, [verts[2], P(0.36, 0.36), P(0.34, 0.48), [knee[0] - 20, knee[1] - 14]], {
    branches: [[P(0.34, 0.48), P(0.28, 0.62)]],
    activeLayer,
    clock: anim.clock,
  });

  return [
    { side: 'L', kind: 'muscle', shortLabel: 'Psoas & iliacus', label: 'Psoas major & iliacus', ax: P(0.40, 0.32)[0], ay: P(0.40, 0.32)[1] },
    { side: 'L', kind: 'nerve', shortLabel: 'Femoral nerve', label: 'Femoral nerve (L2–L4)', ax: P(0.35, 0.46)[0], ay: P(0.35, 0.46)[1] },
    { side: 'L', kind: 'muscle', shortLabel: 'Rectus femoris', label: 'Rectus femoris (bipennate)', ax: lerpPt(aiis, patella, 0.52)[0], ay: lerpPt(aiis, patella, 0.52)[1] },
    { side: 'R', kind: 'cartilage', shortLabel: 'L1–L5 discs', label: 'L4–L5 intervertebral disc', ax: verts[3][0] + 10, ay: verts[3][1] + 5 },
    { side: 'R', kind: 'ligament', shortLabel: 'Y-ligament', label: 'Iliofemoral Y-ligament', ax: lerpPt(aiis, gTroch, 0.55)[0], ay: lerpPt(aiis, gTroch, 0.55)[1] },
    { side: 'R', kind: 'tendon', shortLabel: 'Iliopsoas tendon', label: 'Iliopsoas tendon', ax: lTroch[0], ay: lTroch[1] },
  ];
}

// 2. PECTORALIS MINOR & MAJOR (Anterior Thorax, Coracoid, Costal Cartilage & Brachial Plexus)
function platePecMinor(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const sternumTop = P(0.72, 0.16);
  const sternumBot = P(0.72, 0.72);
  drawBoneShape(
    ctx,
    pal,
    [
      [sternumTop[0] - 12, sternumTop[1]],
      [sternumTop[0] + 12, sternumTop[1]],
      [sternumBot[0] + 9, sternumBot[1]],
      [sternumBot[0] - 9, sternumBot[1]],
    ],
    { activeLayer },
  );

  // Ribs 1..5 + hyaline Costal Cartilages
  const ribPts = [];
  for (let r = 0; r < 5; r++) {
    const ry = lerp(0.22, 0.68, r / 4);
    const stJ = [sternumTop[0] - 11, P(0.72, ry)[1]];
    const ccJ = P(0.56 - r * 0.012, ry + 0.015);
    const ribLat = P(0.28, ry + 0.035);
    ribPts.push(ccJ);
    drawCartilagePad(
      ctx,
      pal,
      [
        [stJ[0], stJ[1] - 3.8],
        [ccJ[0], ccJ[1] - 3.8],
        [ccJ[0], ccJ[1] + 3.8],
        [stJ[0], stJ[1] + 3.8],
      ],
      { kind: 'disc', activeLayer, decompressionPulse: anim.decompressionPulse },
    );
    drawBoneShape(
      ctx,
      pal,
      [
        [ccJ[0], ccJ[1] - 4],
        [ribLat[0], ribLat[1] - 4],
        [ribLat[0], ribLat[1] + 4],
        [ccJ[0], ccJ[1] + 4],
      ],
      { activeLayer },
    );
  }

  // Scapula coracoid tilts up/back and Humerus abducts/externally rotates as p rises
  const coracoid = P(0.36 - 0.05 * p, 0.28 - 0.06 * p);
  const acromion = P(0.24 - 0.04 * p, 0.18 - 0.05 * p);
  const glenoid = P(0.26 - 0.03 * p, 0.32 - 0.03 * p);
  const a0 = (102 * Math.PI) / 180;
  const aCur = ((102 + p * 32) * Math.PI) / 180;
  const hum0 = [glenoid[0] + Math.cos(a0) * 0.36 * scale, glenoid[1] + Math.sin(a0) * 0.36 * scale];
  const humShaft = [glenoid[0] + Math.cos(aCur) * 0.36 * scale, glenoid[1] + Math.sin(aCur) * 0.36 * scale];

  drawGhostBone(ctx, pal, glenoid, hum0, 9);
  drawMotionArc(ctx, pal, glenoid, 0.24 * scale, a0, aCur, `+${Math.round(p * 22)}°`);

  drawBoneShape(ctx, pal, [P(0.68, 0.15), acromion], { width: 6, activeLayer });
  drawBoneShape(ctx, pal, [acromion, coracoid, glenoid, P(0.33, 0.44)], { activeLayer });
  drawBoneShape(ctx, pal, [glenoid, humShaft], { width: 10, activeLayer });

  // Glenoid labrum + Subacromial bursa decompressing as acromion lifts
  drawCartilagePad(ctx, pal, [glenoid, [16, -0.8, 1.2]], {
    kind: 'arc',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });
  const subBursa = lerpPt(acromion, glenoid, 0.52);
  drawCartilagePad(ctx, pal, [subBursa, [12, 5.5, -0.2]], {
    kind: 'bursa',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });

  // Coracoacromial & coracoclavicular ligaments
  drawLigamentStrap(ctx, pal, coracoid, acromion, { width: 5.5, curve: -4, activeLayer, strainProgress: p });
  drawLigamentStrap(ctx, pal, coracoid, lerpPt(P(0.68, 0.15), acromion, 0.72), { width: 6, activeLayer, strainProgress: p });

  // Brachial plexus cords passing beneath coracoid & pectoralis minor
  drawNervePath(
    ctx,
    pal,
    [P(0.46, 0.10), [coracoid[0] + 5, coracoid[1] + 11], [glenoid[0] - 6, glenoid[1] + 22], [humShaft[0] + 5, humShaft[1] - 10]],
    {
      branches: [[[coracoid[0] + 5, coracoid[1] + 11], P(0.44, 0.46)]],
      activeLayer,
      clock: anim.clock,
    },
  );

  // Pectoralis minor (3 slips from Ribs 3-5 -> Coracoid)
  for (const rIdx of [2, 3, 4]) {
    const rOrigin = lerpPt(ribPts[rIdx], P(0.28, 0.22 + rIdx * 0.11), 0.22);
    drawMuscleBelly(ctx, pal, rOrigin, coracoid, {
      bellyStart: 0.10,
      bellyEnd: 0.78,
      width: 11,
      curve: -5,
      ...anim,
      activeLayer,
      primary: true,
    });
  }

  // Pectoralis major fan
  const bicipitalGroove = lerpPt(glenoid, humShaft, 0.35);
  drawMuscleBelly(ctx, pal, P(0.66, 0.38), bicipitalGroove, {
    bellyStart: 0.08,
    bellyEnd: 0.76,
    width: 15,
    curve: 10,
    ...anim,
    activeLayer,
    primary: false,
  });

  return [
    { side: 'L', kind: 'cartilage', shortLabel: 'Subacromial bursa', label: 'Subacromial bursa & labrum', ax: subBursa[0], ay: subBursa[1] },
    { side: 'L', kind: 'ligament', shortLabel: 'Coracoacromial lig.', label: 'Coracoacromial ligament', ax: lerpPt(coracoid, acromion, 0.5)[0], ay: lerpPt(coracoid, acromion, 0.5)[1] },
    { side: 'L', kind: 'muscle', shortLabel: 'Pectoralis major', label: 'Pectoralis major tendon', ax: bicipitalGroove[0], ay: bicipitalGroove[1] },
    { side: 'R', kind: 'nerve', shortLabel: 'Brachial plexus', label: 'Brachial plexus (C5–T1)', ax: coracoid[0] + 5, ay: coracoid[1] + 11 },
    { side: 'R', kind: 'tendon', shortLabel: 'Coracoid tendon', label: 'Pec minor → coracoid', ax: coracoid[0], ay: coracoid[1] },
    { side: 'R', kind: 'muscle', shortLabel: 'Pectoralis minor', label: 'Pectoralis minor (ribs 3–5)', ax: P(0.45, 0.46)[0], ay: P(0.45, 0.46)[1] },
  ];
}

// 3. UPPER TRAPEZIUS, LEVATOR SCAPULAE & SCALENES
function plateUpperTrapLevator(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const tiltX = p * 0.11;
  const occiput0 = P(0.52, 0.14);
  const occiput = P(0.52 + tiltX, 0.14 + p * 0.02);
  const baseC7 = P(0.52, 0.48);

  drawGhostBone(ctx, pal, baseC7, occiput0, 9);
  drawMotionArc(ctx, pal, baseC7, 0.26 * scale, -Math.PI * 0.5, -Math.PI * 0.5 + p * 0.34, `+${Math.round(p * 28)}°`);

  drawBoneShape(
    ctx,
    pal,
    [P(0.42 + tiltX, 0.15), P(0.62 + tiltX, 0.14), P(0.60 + tiltX, 0.07), P(0.44 + tiltX, 0.08)],
    { activeLayer },
  );

  const cVerts = [];
  for (let c = 0; c < 7; c++) {
    const u = c / 6;
    const vp = P(lerp(0.52 + tiltX, 0.52, u), lerp(0.19, 0.48, u));
    cVerts.push(vp);
    drawBoneShape(
      ctx,
      pal,
      [
        [vp[0] - 14, vp[1] - 3.8],
        [vp[0] + 14, vp[1] - 3.8],
        [vp[0] + 14, vp[1] + 3.8],
        [vp[0] - 14, vp[1] + 3.8],
      ],
      { activeLayer },
    );
    if (c < 6) {
      const vn = P(lerp(0.52 + tiltX, 0.52, (c + 1) / 6), lerp(0.19, 0.48, (c + 1) / 6));
      drawCartilagePad(
        ctx,
        pal,
        [
          [vp[0] - 12, vp[1] + 3.8],
          [vp[0] + 12, vp[1] + 3.8],
          [vn[0] + 12, vn[1] - 3.8],
          [vn[0] - 12, vn[1] - 3.8],
        ],
        { kind: 'disc', activeLayer, decompressionPulse: anim.decompressionPulse },
      );
    }
  }

  const supAngle = P(0.28, 0.56 + 0.03 * p);
  const acromion = P(0.16, 0.54 + 0.03 * p);
  const infAngle = P(0.30, 0.84);
  const firstRib = P(0.38, 0.55);
  drawBoneShape(ctx, pal, [supAngle, acromion, infAngle, P(0.34, 0.68)], { activeLayer });
  drawBoneShape(ctx, pal, [cVerts[6], firstRib, P(0.48, 0.60)], { activeLayer });

  drawCartilagePad(ctx, pal, [acromion, [9, 5, 0]], {
    kind: 'bursa',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });
  drawLigamentStrap(ctx, pal, occiput, cVerts[6], { width: 5.5, curve: 8, activeLayer, strainProgress: p });

  for (let c = 0; c < 3; c++) {
    drawMuscleBelly(ctx, pal, [cVerts[c][0] - 12, cVerts[c][1]], supAngle, {
      bellyStart: 0.14,
      bellyEnd: 0.82,
      width: 10.5,
      curve: -5,
      ...anim,
      activeLayer,
      primary: true,
    });
  }

  drawMuscleBelly(ctx, pal, occiput, acromion, {
    bellyStart: 0.10,
    bellyEnd: 0.84,
    width: 15,
    curve: -12,
    ...anim,
    activeLayer,
    primary: true,
  });

  drawMuscleBelly(ctx, pal, [cVerts[3][0] - 11, cVerts[3][1]], firstRib, {
    bellyStart: 0.12,
    bellyEnd: 0.85,
    width: 9.5,
    curve: 4,
    ...anim,
    activeLayer,
    primary: false,
  });

  drawNervePath(ctx, pal, [P(0.44 + tiltX, 0.16), P(0.35, 0.35), supAngle, P(0.28, 0.72)], {
    branches: [[cVerts[4], firstRib, P(0.22, 0.66)]],
    activeLayer,
    clock: anim.clock,
  });

  return [
    { side: 'L', kind: 'muscle', shortLabel: 'Upper trapezius', label: 'Upper trapezius', ax: lerpPt(occiput, acromion, 0.48)[0], ay: lerpPt(occiput, acromion, 0.48)[1] },
    { side: 'L', kind: 'muscle', shortLabel: 'Levator scapulae', label: 'Levator scapulae', ax: lerpPt(cVerts[1], supAngle, 0.55)[0], ay: lerpPt(cVerts[1], supAngle, 0.55)[1] },
    { side: 'L', kind: 'bone', shortLabel: 'Scapular angle', label: 'Superior angle of scapula', ax: supAngle[0], ay: supAngle[1], motionRange: 'Anchored' },
    { side: 'R', kind: 'ligament', shortLabel: 'Lig. nuchae', label: 'Ligamentum nuchae', ax: lerpPt(occiput, cVerts[6], 0.45)[0] + 6, ay: lerpPt(occiput, cVerts[6], 0.45)[1] },
    { side: 'R', kind: 'cartilage', shortLabel: 'C2–C7 discs', label: 'Cervical discs C2–C7', ax: cVerts[3][0], ay: cVerts[3][1] + 4 },
    { side: 'R', kind: 'nerve', shortLabel: 'Accessory/C5 n.', label: 'Accessory & dorsal scapular n.', ax: P(0.35, 0.35)[0], ay: P(0.35, 0.35)[1] },
  ];
}

// 4. PIRIFORMIS & DEEP EXTERNAL ROTATORS
function platePiriformis(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const sacrumTop = P(0.68, 0.22);
  const sacrumTip = P(0.68, 0.62);
  const iliumWing = P(0.34, 0.16);
  const ischialTub = P(0.54, 0.76);
  const ischialSpine = P(0.56, 0.56);
  const hipSocket = P(0.36, 0.50);

  const gTroch0 = P(0.26, 0.44);
  const gTroch = P(0.26 - 0.09 * p, 0.44 + 0.06 * p);
  const femShaft = P(0.20 - 0.06 * p, 0.84);

  drawGhostBone(ctx, pal, hipSocket, gTroch0, 10);
  drawMotionArc(ctx, pal, hipSocket, 0.20 * scale, Math.PI * 1.15, Math.PI * (1.15 - 0.28 * p), `+${Math.round(p * 35)}°`);

  drawBoneShape(ctx, pal, [sacrumTop, P(0.76, 0.26), sacrumTip, P(0.60, 0.52), P(0.60, 0.26)], { activeLayer });
  drawBoneShape(ctx, pal, [iliumWing, P(0.60, 0.24), ischialSpine, ischialTub, P(0.38, 0.62), hipSocket], { activeLayer });
  drawBoneShape(ctx, pal, [hipSocket, gTroch, femShaft], { width: 11, activeLayer });

  drawCartilagePad(
    ctx,
    pal,
    [P(0.59, 0.25), P(0.61, 0.25), P(0.61, 0.46), P(0.59, 0.46)],
    { kind: 'disc', activeLayer, decompressionPulse: anim.decompressionPulse },
  );
  drawCartilagePad(ctx, pal, [hipSocket, [18, 2.2, 4.1]], {
    kind: 'arc',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });
  drawCartilagePad(ctx, pal, [[gTroch[0] - 5, gTroch[1] + 5], [9, 12, 0.2]], {
    kind: 'bursa',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });

  drawLigamentStrap(ctx, pal, P(0.66, 0.48), ischialTub, { width: 7.5, curve: 4, activeLayer, strainProgress: p });
  drawLigamentStrap(ctx, pal, P(0.65, 0.54), ischialSpine, { width: 5.5, activeLayer, strainProgress: p });
  drawLigamentStrap(ctx, pal, P(0.46, 0.56), gTroch, { width: 7, curve: -7, activeLayer, strainProgress: p });

  const sciaticExit = P(0.48, 0.47);
  drawNervePath(ctx, pal, [P(0.62, 0.36), sciaticExit, P(0.38, 0.64), P(0.35, 0.86)], {
    branches: [[sciaticExit, P(0.48, 0.62)]],
    activeLayer,
    clock: anim.clock,
  });

  drawMuscleBelly(ctx, pal, P(0.66, 0.38), gTroch, {
    bellyStart: 0.08,
    bellyEnd: 0.72,
    width: 17,
    curve: -5,
    ...anim,
    activeLayer,
    primary: true,
  });

  drawMuscleBelly(ctx, pal, ischialSpine, [gTroch[0] + 5, gTroch[1] + 13], {
    bellyStart: 0.12,
    bellyEnd: 0.70,
    width: 11,
    curve: 4,
    ...anim,
    activeLayer,
    primary: false,
  });

  return [
    { side: 'L', kind: 'muscle', shortLabel: 'Piriformis belly', label: 'Piriformis (S2–S4)', ax: lerpPt(P(0.66, 0.38), gTroch, 0.45)[0], ay: lerpPt(P(0.66, 0.38), gTroch, 0.45)[1] },
    { side: 'L', kind: 'ligament', shortLabel: 'Ischiofemoral lig.', label: 'Ischiofemoral ligament', ax: P(0.35, 0.52)[0], ay: P(0.35, 0.52)[1] },
    { side: 'L', kind: 'nerve', shortLabel: 'Sciatic nerve', label: 'Sciatic nerve (L4–S3)', ax: sciaticExit[0], ay: sciaticExit[1] + 6 },
    { side: 'R', kind: 'cartilage', shortLabel: 'SI joint & bursa', label: 'Sacroiliac joint fibrocartilage', ax: P(0.60, 0.34)[0], ay: P(0.60, 0.34)[1] },
    { side: 'R', kind: 'muscle', shortLabel: 'Gemelli/obturator', label: 'Obturator internus & gemelli', ax: lerpPt(ischialSpine, gTroch, 0.45)[0], ay: lerpPt(ischialSpine, gTroch, 0.45)[1] + 8 },
    { side: 'R', kind: 'ligament', shortLabel: 'Sacrotuberous lig.', label: 'Sacrotuberous ligament', ax: lerpPt(P(0.66, 0.48), ischialTub, 0.5)[0], ay: lerpPt(P(0.66, 0.48), ischialTub, 0.5)[1] },
  ];
}

// 5. HAMSTRINGS (Ischial Tuberosity, Conjoint Tendon, Femur, Sciatic Bifurcation & Knee Menisci)
function plateHamstring(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const hip = P(0.28, 0.68);
  const ischialTub = P(0.33, 0.78);
  const sacrum = P(0.18, 0.70);
  const knee = P(0.52, 0.38);

  const a0 = (22 * Math.PI) / 180;
  const aCur = ((22 - p * 54) * Math.PI) / 180;
  const tib0 = [knee[0] + Math.cos(a0) * 0.34 * scale, knee[1] + Math.sin(a0) * 0.34 * scale];
  const ankle = [knee[0] + Math.cos(aCur) * 0.34 * scale, knee[1] + Math.sin(aCur) * 0.34 * scale];
  const fibHead = [knee[0] + Math.cos(aCur + 0.35) * 0.07 * scale, knee[1] + Math.sin(aCur + 0.35) * 0.07 * scale];
  const pesAnserinus = [knee[0] + Math.cos(aCur - 0.25) * 0.08 * scale, knee[1] + Math.sin(aCur - 0.25) * 0.08 * scale];

  drawGhostBone(ctx, pal, knee, tib0, 9);
  drawMotionArc(ctx, pal, knee, 0.24 * scale, a0, aCur, `+${Math.round(p * 42)}°`);

  drawBoneShape(ctx, pal, [sacrum, P(0.24, 0.56), hip, ischialTub], { activeLayer });
  drawBoneShape(ctx, pal, [hip, knee], { width: 10.5, activeLayer });
  drawBoneShape(ctx, pal, [knee, ankle], { width: 9, activeLayer });
  drawBoneShape(ctx, pal, [fibHead, [ankle[0] + 5, ankle[1] + 4]], { width: 4, activeLayer });

  drawCartilagePad(
    ctx,
    pal,
    [
      [knee[0] - 8, knee[1] - 5],
      [knee[0] + 9, knee[1] - 2],
      [knee[0] + 7, knee[1] + 5],
      [knee[0] - 9, knee[1] + 1],
    ],
    { kind: 'disc', activeLayer, decompressionPulse: anim.decompressionPulse },
  );
  drawCartilagePad(ctx, pal, [ischialTub, [10, 6.5, 0.3]], {
    kind: 'bursa',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });

  drawLigamentStrap(ctx, pal, sacrum, ischialTub, { width: 7, curve: 5, activeLayer, strainProgress: p });
  drawLigamentStrap(ctx, pal, knee, fibHead, { width: 5, activeLayer, strainProgress: p });

  const popApex = lerpPt(hip, knee, 0.78);
  drawNervePath(ctx, pal, [P(0.26, 0.74), popApex, lerpPt(knee, ankle, 0.65)], {
    branches: [[popApex, fibHead, lerpPt(fibHead, ankle, 0.5)]],
    activeLayer,
    clock: anim.clock,
  });

  drawMuscleBelly(ctx, pal, ischialTub, fibHead, {
    bellyStart: 0.16,
    bellyEnd: 0.78,
    width: 16,
    curve: 11,
    ...anim,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, ischialTub, pesAnserinus, {
    bellyStart: 0.12,
    bellyEnd: 0.72,
    width: 13.5,
    curve: -5,
    pennate: true,
    ...anim,
    activeLayer,
    primary: true,
  });

  return [
    { side: 'L', kind: 'cartilage', shortLabel: 'Knee menisci', label: 'Knee menisci & capsule', ax: knee[0], ay: knee[1] },
    { side: 'L', kind: 'muscle', shortLabel: 'Medial hamstrings', label: 'Semitendinosus & semimembranosus', ax: lerpPt(ischialTub, pesAnserinus, 0.5)[0] - 5, ay: lerpPt(ischialTub, pesAnserinus, 0.5)[1] - 4 },
    { side: 'L', kind: 'ligament', shortLabel: 'Sacrotuberous lig.', label: 'Sacrotuberous ligament', ax: lerpPt(sacrum, ischialTub, 0.5)[0], ay: lerpPt(sacrum, ischialTub, 0.5)[1] },
    { side: 'R', kind: 'nerve', shortLabel: 'Sciatic/tibial n.', label: 'Sciatic → tibial bifurcation', ax: popApex[0], ay: popApex[1] },
    { side: 'R', kind: 'muscle', shortLabel: 'Biceps femoris', label: 'Biceps femoris (long head)', ax: lerpPt(ischialTub, fibHead, 0.5)[0] + 6, ay: lerpPt(ischialTub, fibHead, 0.5)[1] + 5 },
    { side: 'R', kind: 'tendon', shortLabel: 'Conjoint tendon', label: 'Ischial conjoint tendon', ax: ischialTub[0], ay: ischialTub[1] },
  ];
}

// 6. SUBOCCIPITAL TRIANGLE (C0-C2), MYODURAL BRIDGE & UPPER THORACIC
function plateSuboccipital(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const nodY = -p * 0.06;
  const c1Arch = P(0.54, 0.38);
  const c1Trans = P(0.36, 0.36);
  const c2Spinous = P(0.60, 0.54);
  const c3Body = P(0.36, 0.66);
  const t1Body = P(0.38, 0.82);

  drawGhostBone(ctx, pal, P(0.28, 0.20), P(0.62, 0.18), 8);
  drawMotionArc(ctx, pal, c1Trans, 0.22 * scale, -0.35, -0.35 - p * 0.32, `+${Math.round(p * 14)}°`);

  drawBoneShape(ctx, pal, [P(0.26, 0.16 + nodY), P(0.42, 0.24 + nodY), P(0.64, 0.16 + nodY), P(0.58, 0.08 + nodY)], {
    activeLayer,
  });
  drawBoneShape(ctx, pal, [c1Trans, c1Arch, [c1Arch[0] - 8, c1Arch[1] + 10]], { activeLayer });
  drawBoneShape(ctx, pal, [P(0.36, 0.50), c2Spinous, [c2Spinous[0] - 12, c2Spinous[1] + 10], P(0.36, 0.58)], {
    activeLayer,
  });
  drawBoneShape(ctx, pal, [c3Body, [c3Body[0] + 26, c3Body[1]], [t1Body[0] + 26, t1Body[1]], t1Body], { activeLayer });

  drawCartilagePad(ctx, pal, [[c1Trans[0], c1Trans[1] - 11], [13, -2.5, -0.6]], {
    kind: 'arc',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });
  drawCartilagePad(
    ctx,
    pal,
    [P(0.41, 0.22 + nodY), P(0.44, 0.22 + nodY), P(0.45, 0.82), P(0.42, 0.82)],
    { kind: 'disc', activeLayer, decompressionPulse: anim.decompressionPulse },
  );

  const duraBridgePt = P(0.435, 0.31);
  drawLigamentStrap(ctx, pal, c1Arch, duraBridgePt, { width: 6, activeLayer, strainProgress: p });
  drawLigamentStrap(ctx, pal, P(0.60, 0.18 + nodY), c2Spinous, { width: 5, curve: 12, activeLayer, strainProgress: p });

  drawMuscleBelly(ctx, pal, c1Arch, P(0.50, 0.19 + nodY), {
    bellyStart: 0.10,
    bellyEnd: 0.85,
    width: 10.5,
    curve: -3,
    ...anim,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, c2Spinous, P(0.56, 0.17 + nodY), {
    bellyStart: 0.12,
    bellyEnd: 0.84,
    width: 12,
    curve: 5,
    ...anim,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, c2Spinous, c1Trans, {
    bellyStart: 0.12,
    bellyEnd: 0.84,
    width: 11,
    curve: -4,
    ...anim,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, c1Trans, P(0.42, 0.19 + nodY), {
    bellyStart: 0.12,
    bellyEnd: 0.84,
    width: 10,
    curve: -4,
    ...anim,
    activeLayer,
    primary: false,
  });

  const triCenter = P(0.48, 0.36);
  drawNervePath(ctx, pal, [P(0.48, 0.56), triCenter, P(0.60, 0.12 + nodY)], {
    branches: [[triCenter, c1Trans]],
    activeLayer,
    clock: anim.clock,
  });

  return [
    { side: 'L', kind: 'ligament', shortLabel: 'Myodural bridge', label: 'Myodural bridge → dura', ax: duraBridgePt[0], ay: duraBridgePt[1] },
    { side: 'L', kind: 'muscle', shortLabel: 'Obliquus capitis', label: 'Obliquus capitis inf./sup.', ax: lerpPt(c2Spinous, c1Trans, 0.5)[0], ay: lerpPt(c2Spinous, c1Trans, 0.5)[1] },
    { side: 'L', kind: 'cartilage', shortLabel: 'Spinal dura & C0', label: 'Spinal dura & C0–C1 joint', ax: P(0.43, 0.62)[0], ay: P(0.43, 0.62)[1] },
    { side: 'R', kind: 'muscle', shortLabel: 'Rectus capitis', label: 'Rectus capitis post. major/minor', ax: P(0.53, 0.28)[0], ay: P(0.53, 0.28)[1] },
    { side: 'R', kind: 'nerve', shortLabel: 'C1 & C2 nerves', label: 'Suboccipital & greater occipital n.', ax: triCenter[0], ay: triCenter[1] },
    { side: 'R', kind: 'bone', shortLabel: 'C1 atlas & C2 axis', label: 'Atlas (C1) & Axis (C2)', ax: c2Spinous[0], ay: c2Spinous[1], motionRange: '+14° nod' },
  ];
}

// 7. GASTROCNEMIUS, SOLEUS, TWISTED ACHILLES SUBTENDONS, ANKLE & PLANTAR FASCIA
function plateCalfSoleus(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const talus = P(0.44, 0.74);
  const calcaneus = P(0.60, 0.80);
  const forefoot = P(0.22, 0.82);
  const a0 = (-80 * Math.PI) / 180;
  const aCur = ((-80 - p * 22) * Math.PI) / 180;
  const knee0 = [talus[0] + Math.cos(a0) * 0.56 * scale, talus[1] + Math.sin(a0) * 0.56 * scale];
  const knee = [talus[0] + Math.cos(aCur) * 0.56 * scale, talus[1] + Math.sin(aCur) * 0.56 * scale];
  const femCondyle = [knee[0] + 7, knee[1] - 20];
  const solealLine = lerpPt(knee, talus, 0.34);

  drawGhostBone(ctx, pal, talus, knee0, 9.5);
  drawMotionArc(ctx, pal, talus, 0.34 * scale, a0, aCur, `+${Math.round(p * 18)}°`);

  drawBoneShape(ctx, pal, [femCondyle, knee], { width: 10.5, activeLayer });
  drawBoneShape(ctx, pal, [knee, talus], { width: 9.5, activeLayer });
  drawBoneShape(ctx, pal, [talus, calcaneus, [calcaneus[0], calcaneus[1] + 13], [talus[0] - 11, talus[1] + 13]], {
    activeLayer,
  });
  drawBoneShape(ctx, pal, [talus, forefoot, [forefoot[0], forefoot[1] + 9], [talus[0] - 8, talus[1] + 11]], {
    activeLayer,
  });

  drawCartilagePad(ctx, pal, [talus, [14, -Math.PI * 0.85, -Math.PI * 0.15]], {
    kind: 'arc',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });
  const retroBursa = [calcaneus[0] - 4, calcaneus[1] - 7];
  drawCartilagePad(ctx, pal, [retroBursa, [7.5, 5.5, 0.2]], {
    kind: 'bursa',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });

  drawLigamentStrap(ctx, pal, [calcaneus[0] - 4, calcaneus[1] + 12], [forefoot[0] + 6, forefoot[1] + 8], {
    width: 6,
    curve: -4,
    activeLayer,
    strainProgress: p,
  });
  drawLigamentStrap(ctx, pal, talus, [calcaneus[0] - 9, calcaneus[1] + 5], { width: 5.5, activeLayer, strainProgress: p });

  const achillesMid = lerpPt(solealLine, calcaneus, 0.62);
  drawMuscleBelly(ctx, pal, solealLine, calcaneus, {
    bellyStart: 0.08,
    bellyEnd: 0.64,
    width: 14,
    curve: 7,
    pennate: true,
    ...anim,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, femCondyle, calcaneus, {
    bellyStart: 0.12,
    bellyEnd: 0.54,
    width: 15,
    curve: 16,
    ...anim,
    activeLayer,
    primary: true,
  });

  drawNervePath(ctx, pal, [[knee[0] + 12, knee[1]], [talus[0] + 10, talus[1] + 2], [forefoot[0] + 20, forefoot[1] + 5]], {
    activeLayer,
    clock: anim.clock,
  });

  return [
    { side: 'L', kind: 'nerve', shortLabel: 'Tibial nerve', label: 'Tibial nerve (tarsal tunnel)', ax: talus[0] + 10, ay: talus[1] + 2 },
    { side: 'L', kind: 'cartilage', shortLabel: 'Talocrural dome', label: 'Talocrural dome & bursa', ax: talus[0], ay: talus[1] - 8 },
    { side: 'L', kind: 'ligament', shortLabel: 'Plantar fascia', label: 'Plantar aponeurosis', ax: P(0.38, 0.84)[0], ay: P(0.38, 0.84)[1] },
    { side: 'R', kind: 'muscle', shortLabel: 'Gastrocnemius', label: 'Gastrocnemius', ax: lerpPt(femCondyle, calcaneus, 0.32)[0] + 12, ay: lerpPt(femCondyle, calcaneus, 0.32)[1] },
    { side: 'R', kind: 'muscle', shortLabel: 'Soleus (pennate)', label: 'Soleus (multipennate)', ax: lerpPt(solealLine, calcaneus, 0.36)[0] + 4, ay: lerpPt(solealLine, calcaneus, 0.36)[1] },
    { side: 'R', kind: 'tendon', shortLabel: 'Achilles tendon', label: 'Achilles tendon', ax: achillesMid[0] + 5, ay: achillesMid[1] },
  ];
}

// 8. LATISSIMUS DORSI, THORACOLUMBAR FASCIA & QUADRATUS LUMBORUM
function plateLatQl(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const bendX = p * 0.09;
  const iliacCrest = P(0.42, 0.72);
  const sacrum = P(0.56, 0.76);
  const rib12 = P(0.40 - bendX * 0.4, 0.46 - p * 0.04);
  const hum0 = P(0.28, 0.20);
  const humerus = P(0.28 - bendX, 0.20 - p * 0.06);

  drawGhostBone(ctx, pal, P(0.34, 0.32), hum0, 9);
  drawMotionArc(ctx, pal, sacrum, 0.42 * scale, -Math.PI * 0.5, -Math.PI * 0.5 - p * 0.26, `+${Math.round(p * 24)}°`);

  const lVerts = [];
  for (let k = 0; k < 5; k++) {
    const u = k / 4;
    const vp = P(0.56 - bendX * (1 - u) * 0.5, lerp(0.42, 0.70, u));
    lVerts.push(vp);
    drawBoneShape(
      ctx,
      pal,
      [
        [vp[0] - 14, vp[1] - 3.8],
        [vp[0] + 14, vp[1] - 3.8],
        [vp[0] + 14, vp[1] + 3.8],
        [vp[0] - 14, vp[1] + 3.8],
      ],
      { activeLayer },
    );
    if (k < 4) {
      const vn = P(0.56 - bendX * (1 - (k + 1) / 4) * 0.5, lerp(0.42, 0.70, (k + 1) / 4));
      drawCartilagePad(
        ctx,
        pal,
        [
          [vp[0] - 12, vp[1] + 3.8],
          [vp[0] + 12, vp[1] + 3.8],
          [vn[0] + 12, vn[1] - 3.8],
          [vn[0] - 12, vn[1] - 3.8],
        ],
        { kind: 'disc', activeLayer, decompressionPulse: anim.decompressionPulse },
      );
    }
  }

  drawBoneShape(ctx, pal, [sacrum, iliacCrest, P(0.32, 0.80), P(0.56, 0.84)], { activeLayer });
  drawBoneShape(ctx, pal, [lVerts[0], rib12], { width: 5, activeLayer });
  drawBoneShape(ctx, pal, [P(0.34 - bendX, 0.30), humerus], { width: 9, activeLayer });

  drawTendonCord(ctx, pal, lVerts[0], sacrum, { width: 20, curve: -9, activeLayer, strainProgress: p });
  drawLigamentStrap(ctx, pal, lVerts[3], iliacCrest, { width: 6.5, activeLayer, strainProgress: p });

  drawMuscleBelly(ctx, pal, iliacCrest, rib12, {
    bellyStart: 0.06,
    bellyEnd: 0.90,
    width: 14,
    curve: 4,
    ...anim,
    activeLayer,
    primary: true,
  });

  drawMuscleBelly(ctx, pal, lerpPt(iliacCrest, sacrum, 0.4), humerus, {
    bellyStart: 0.18,
    bellyEnd: 0.82,
    width: 18,
    curve: -16,
    ...anim,
    activeLayer,
    primary: true,
  });

  drawNervePath(ctx, pal, [P(0.34 - bendX, 0.22), P(0.36 - bendX * 0.5, 0.42), P(0.44, 0.62)], {
    branches: [[lVerts[1], rib12]],
    activeLayer,
    clock: anim.clock,
  });

  return [
    { side: 'L', kind: 'muscle', shortLabel: 'Latissimus dorsi', label: 'Latissimus dorsi', ax: P(0.32 - bendX * 0.5, 0.36)[0], ay: P(0.32 - bendX * 0.5, 0.36)[1] },
    { side: 'L', kind: 'muscle', shortLabel: 'Quad. lumborum', label: 'Quadratus lumborum', ax: lerpPt(iliacCrest, rib12, 0.5)[0], ay: lerpPt(iliacCrest, rib12, 0.5)[1] },
    { side: 'L', kind: 'ligament', shortLabel: 'Iliolumbar lig.', label: 'Iliolumbar ligament', ax: lerpPt(lVerts[3], iliacCrest, 0.5)[0], ay: lerpPt(lVerts[3], iliacCrest, 0.5)[1] },
    { side: 'R', kind: 'nerve', shortLabel: 'Thoracodorsal n.', label: 'Thoracodorsal & T12 nerve', ax: P(0.36 - bendX * 0.5, 0.42)[0], ay: P(0.36 - bendX * 0.5, 0.42)[1] },
    { side: 'R', kind: 'tendon', shortLabel: 'TL fascia sheet', label: 'Thoracolumbar fascia', ax: P(0.52, 0.56)[0], ay: P(0.52, 0.56)[1] },
    { side: 'R', kind: 'cartilage', shortLabel: 'L1–L5 discs', label: 'Lumbar discs L1–L5', ax: lVerts[2][0], ay: lVerts[2][1] + 4 },
  ];
}

// 9. 90/90 HIP CAPSULE, PUBOFEMORAL LIGAMENT & ADDUCTOR MAGNUS HIATUS
function plateAdductorHip(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const hip = P(0.36, 0.32);
  const pubis = P(0.58, 0.38);
  const ischium = P(0.56, 0.48);
  const a0 = (78 * Math.PI) / 180;
  const aCur = ((78 + p * 34) * Math.PI) / 180;
  const cond0 = [hip[0] + Math.cos(a0) * 0.46 * scale, hip[1] + Math.sin(a0) * 0.46 * scale];
  const medCondyle = [hip[0] + Math.cos(aCur) * 0.46 * scale, hip[1] + Math.sin(aCur) * 0.46 * scale];
  const lineaAspera = lerpPt(hip, medCondyle, 0.54);
  const tibPes = [medCondyle[0] + 4, medCondyle[1] + 24];

  drawGhostBone(ctx, pal, hip, cond0, 10);
  drawMotionArc(ctx, pal, hip, 0.28 * scale, a0, aCur, `+${Math.round(p * 26)}°`);

  drawBoneShape(ctx, pal, [P(0.32, 0.18), pubis, ischium, hip], { activeLayer });
  drawBoneShape(ctx, pal, [hip, medCondyle], { width: 10.5, activeLayer });
  drawBoneShape(ctx, pal, [medCondyle, tibPes], { width: 9, activeLayer });

  drawCartilagePad(
    ctx,
    pal,
    [
      [pubis[0] - 3, pubis[1] - 9],
      [pubis[0] + 4, pubis[1] - 9],
      [pubis[0] + 4, pubis[1] + 9],
      [pubis[0] - 3, pubis[1] + 9],
    ],
    { kind: 'disc', activeLayer, decompressionPulse: anim.decompressionPulse },
  );
  drawCartilagePad(ctx, pal, [hip, [17, -0.4, 2.2]], {
    kind: 'arc',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });

  drawLigamentStrap(ctx, pal, pubis, lerpPt(hip, medCondyle, 0.2), { width: 7.5, curve: -5, activeLayer, strainProgress: p });

  drawMuscleBelly(ctx, pal, pubis, lineaAspera, {
    bellyStart: 0.10,
    bellyEnd: 0.82,
    width: 15,
    curve: -4,
    ...anim,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, ischium, medCondyle, {
    bellyStart: 0.10,
    bellyEnd: 0.72,
    width: 14,
    curve: 7,
    ...anim,
    activeLayer,
    primary: true,
  });
  drawMuscleBelly(ctx, pal, pubis, tibPes, {
    bellyStart: 0.08,
    bellyEnd: 0.76,
    width: 9.5,
    curve: 14,
    ...anim,
    activeLayer,
    primary: false,
  });

  const hiatusPt = lerpPt(lineaAspera, medCondyle, 0.55);
  drawNervePath(ctx, pal, [P(0.48, 0.24), P(0.48, 0.44), hiatusPt, [medCondyle[0] - 10, medCondyle[1] + 12]], {
    activeLayer,
    clock: anim.clock,
  });

  return [
    { side: 'L', kind: 'ligament', shortLabel: 'Pubofemoral lig.', label: 'Pubofemoral ligament', ax: lerpPt(pubis, hip, 0.55)[0], ay: lerpPt(pubis, hip, 0.55)[1] + 5 },
    { side: 'L', kind: 'muscle', shortLabel: 'Adductor magnus', label: 'Adductor magnus & longus', ax: lerpPt(pubis, lineaAspera, 0.5)[0], ay: lerpPt(pubis, lineaAspera, 0.5)[1] },
    { side: 'L', kind: 'tendon', shortLabel: 'Adductor hiatus', label: 'Adductor hiatus tendon', ax: hiatusPt[0], ay: hiatusPt[1] },
    { side: 'R', kind: 'cartilage', shortLabel: 'Labrum & pubis', label: 'Acetabular labrum & symphysis', ax: pubis[0], ay: pubis[1] },
    { side: 'R', kind: 'nerve', shortLabel: 'Obturator nerve', label: 'Obturator nerve (L2–L4)', ax: P(0.48, 0.40)[0], ay: P(0.48, 0.40)[1] },
    { side: 'R', kind: 'muscle', shortLabel: 'Gracilis', label: 'Gracilis → pes anserinus', ax: lerpPt(pubis, tibPes, 0.55)[0] + 8, ay: lerpPt(pubis, tibPes, 0.55)[1] },
  ];
}

// 10. WRIST FLEXORS, MEDIAL EPICONDYLE, CARPAL TUNNEL RETINACULUM & MEDIAN NERVE
function plateWristMedian(ctx, pal, P, scale, anim, activeLayer) {
  const p = anim.strainProgress;
  const medEpicondyle = P(0.20, 0.38);
  const elbowJoint = P(0.20, 0.52);
  const wrist = P(0.60, 0.52);
  const a0 = (8 * Math.PI) / 180;
  const aCur = ((8 - p * 52) * Math.PI) / 180;
  const tip0 = [wrist[0] + Math.cos(a0) * 0.28 * scale, wrist[1] + Math.sin(a0) * 0.28 * scale];
  const mcp = [wrist[0] + Math.cos(aCur) * 0.15 * scale, wrist[1] + Math.sin(aCur) * 0.15 * scale];
  const fingerTips = [mcp[0] + Math.cos(aCur - 0.18 * p) * 0.13 * scale, mcp[1] + Math.sin(aCur - 0.18 * p) * 0.13 * scale];

  drawGhostBone(ctx, pal, wrist, tip0, 8);
  drawMotionArc(ctx, pal, wrist, 0.22 * scale, a0, aCur, `+${Math.round(p * 45)}°`);

  drawBoneShape(ctx, pal, [medEpicondyle, elbowJoint, [elbowJoint[0] - 10, elbowJoint[1] + 9]], { activeLayer });
  drawBoneShape(ctx, pal, [[elbowJoint[0], elbowJoint[1] - 5], [wrist[0], wrist[1] - 6]], { width: 5.5, activeLayer });
  drawBoneShape(ctx, pal, [[elbowJoint[0], elbowJoint[1] + 6], [wrist[0], wrist[1] + 6]], { width: 5, activeLayer });
  drawBoneShape(
    ctx,
    pal,
    [
      [wrist[0] - 5, wrist[1] - 12],
      [wrist[0] + 14, wrist[1] - 12],
      [wrist[0] + 14, wrist[1] + 12],
      [wrist[0] - 5, wrist[1] + 12],
    ],
    { activeLayer },
  );
  drawBoneShape(ctx, pal, [wrist, mcp], { width: 6.5, activeLayer });
  drawBoneShape(ctx, pal, [mcp, fingerTips], { width: 5, activeLayer });

  drawCartilagePad(ctx, pal, [wrist, [13, -1.2, 1.2]], {
    kind: 'arc',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });
  drawCartilagePad(ctx, pal, [[wrist[0] + 7, wrist[1]], [14, 8, aCur * 0.4]], {
    kind: 'bursa',
    activeLayer,
    decompressionPulse: anim.decompressionPulse,
  });

  drawMuscleBelly(ctx, pal, medEpicondyle, lerpPt(elbowJoint, wrist, 0.55), {
    bellyStart: 0.10,
    bellyEnd: 0.85,
    width: 10,
    curve: -4,
    ...anim,
    activeLayer,
    primary: false,
  });
  drawMuscleBelly(ctx, pal, medEpicondyle, fingerTips, {
    bellyStart: 0.10,
    bellyEnd: 0.56,
    width: 15,
    curve: 7,
    pennate: true,
    ...anim,
    activeLayer,
    primary: true,
  });

  drawNervePath(ctx, pal, [P(0.16, 0.46), P(0.38, 0.49), [wrist[0] + 5, wrist[1] - 1], mcp, fingerTips], {
    branches: [[[wrist[0] + 10, wrist[1] - 2], [mcp[0] - 6, mcp[1] - 14]]],
    activeLayer,
    clock: anim.clock,
  });

  drawLigamentStrap(ctx, pal, [wrist[0] + 5, wrist[1] - 14], [wrist[0] + 5, wrist[1] + 14], {
    width: 12,
    activeLayer,
    strainProgress: p,
  });

  return [
    { side: 'L', kind: 'tendon', shortLabel: 'Flexor origin', label: 'Common flexor tendon', ax: medEpicondyle[0], ay: medEpicondyle[1] },
    { side: 'L', kind: 'muscle', shortLabel: 'FDS & FDP bellies', label: 'Flexor digitorum bellies', ax: P(0.40, 0.46)[0], ay: P(0.40, 0.46)[1] },
    { side: 'L', kind: 'muscle', shortLabel: 'Pronator teres', label: 'Pronator teres', ax: P(0.30, 0.44)[0], ay: P(0.30, 0.44)[1] },
    { side: 'R', kind: 'ligament', shortLabel: 'Carpal retinaculum', label: 'Transverse carpal ligament', ax: wrist[0] + 5, ay: wrist[1] - 12 },
    { side: 'R', kind: 'cartilage', shortLabel: 'Carpal bursae/TFCC', label: 'Carpal synovial bursae', ax: wrist[0] - 2, ay: wrist[1] + 7 },
    { side: 'R', kind: 'nerve', shortLabel: 'Median nerve', label: 'Median nerve (C6–T1)', ax: wrist[0] + 5, ay: wrist[1] },
  ];
}
