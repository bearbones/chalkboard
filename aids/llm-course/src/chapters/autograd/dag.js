// autograd-dag: step-by-step / play-pause visualiser for reverse-mode
// automatic differentiation on a computational DAG, driven by traceAutograd()
// from src/sims/autograd.js.

import { frame, slider, select, button, readout, playButton, animate, canvasBox } from '../../kit/widgets.js';
import { palette } from '../../kit/palette.js';
import { AUTOGRAD_EXPRS, traceAutograd } from '../../sims/autograd.js';

const PRESETS = {
  default: { expr: 'neuron', x: 1.5, w: 0.8 },
  residual: { expr: 'residual', x: 1.5, w: 0.8 },
  gated: { expr: 'gated', x: 1.2, w: 1.1 },
  saturated: { expr: 'residual', x: 4.0, w: 1.2 },
};

const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

function fmtShort(v) {
  if (v == null || Number.isNaN(v)) return '–';
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
  if (Math.abs(v) < 1e-12) return '0';
  const s = Number(v.toPrecision(3));
  return (s < 0 ? '−' : '') + String(Math.abs(s));
}

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

export function mountAutogradDag(fig, { signal }) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'Reverse-mode autograd on a computational DAG', wide: true });
  const box = canvasBox(f.stage, {
    aspect: 1.95,
    minHeight: 245,
    maxHeight: 380,
    label: 'Computational directed acyclic graph showing forward values and reverse-mode adjoints',
  });

  const exprSel = select(f.controls, {
    label: 'Expression',
    options: [
      ['neuron', 'Sigmoid neuron σ(wx + b)'],
      ['residual', 'Residual block x + σ(wx)'],
      ['gated', 'SwiGLU-like gate SiLU(w₁x)·(w₂x)'],
    ],
    value: p.expr,
    onChange: () => begin(),
  });
  const xSl = slider(f.controls, {
    label: 'input x',
    min: -3.5,
    max: 4.5,
    step: 0.1,
    value: p.x,
    fmt: (v) => fmtShort(v),
    onInput: () => begin(),
  });
  const wSl = slider(f.controls, {
    label: 'weight w (or w₁)',
    min: -2.0,
    max: 2.5,
    step: 0.1,
    value: p.w,
    fmt: (v) => fmtShort(v),
    onInput: () => begin(),
  });

  let gen = null;
  let phase = 'ready';
  let activeEvent = null;
  let vals = {};
  let grads = {};
  let touchedBack = new Set();
  let acc = 0;
  let narr = '';
  let stepsDone = 0;

  const loop = animate(fig, tick, { autoplay: false, signal });
  playButton(f.controls, loop);
  button(f.controls, { label: 'Step', onClick: () => (loop.pause(), stepOnce(), draw()) });
  button(f.controls, { label: 'Finish pass', onClick: () => (loop.pause(), finishAll(), draw()) });
  button(f.controls, { label: 'Reset', onClick: () => (loop.pause(), begin()) });

  const rdPhase = readout(f.readouts, { label: 'phase' });
  const rdNode = readout(f.readouts, { label: 'active node' });
  const rdVal = readout(f.readouts, { label: 'forward value' });
  const rdGrad = readout(f.readouts, { label: 'adjoint ∂y/∂v' });
  const rdInputs = readout(f.readouts, { label: 'input gradients' });

  function currentInputs() {
    const spec = AUTOGRAD_EXPRS[exprSel.value];
    if (exprSel.value === 'gated') return { ...spec.defaults, x: xSl.value, w1: wSl.value };
    return { ...spec.defaults, x: xSl.value, w: wSl.value };
  }

  function begin() {
    const spec = AUTOGRAD_EXPRS[exprSel.value];
    const inputs = currentInputs();
    gen = traceAutograd(exprSel.value, inputs);
    phase = 'ready';
    activeEvent = null;
    vals = {};
    grads = {};
    touchedBack = new Set();
    for (const n of spec.nodes) {
      vals[n.id] = n.op === 'input' ? inputs[n.id] : NaN;
      grads[n.id] = 0;
    }
    stepsDone = 0;
    narr = `${spec.name} (${spec.formula}). Press Step or Play to trace forward values and reverse adjoints.`;
    draw();
  }

  function stepOnce() {
    if (!gen) begin();
    for (;;) {
      const r = gen.next();
      if (r.done) {
        gen = null;
        phase = 'done';
        activeEvent = null;
        const out = r.value;
        const summary = Object.entries(out.inputGrads)
          .map(([k, v]) => `${k}̄ = ${fmtShort(v)}`)
          .join(', ');
        narr = `Pass complete in ${stepsDone} ops: y = ${fmtShort(out.output)}, gradients ${summary}.`;
        return false;
      }
      const ev = r.value;
      if (ev.t === 'enter') {
        phase = ev.kind;
        continue;
      }
      if (ev.t === 'leave') continue;
      if (ev.t === 'op') {
        stepsDone++;
        activeEvent = ev;
        vals = ev.vals;
        grads = ev.grads;
        if (ev.phase === 'backward') touchedBack.add(ev.nodeId);
        narr = ev.note;
        return true;
      }
    }
  }

  function finishAll() {
    if (!gen) begin();
    while (stepOnce()) {
      // drain all remaining operations
    }
  }

  function tick(dtWall) {
    acc += dtWall * 1.45;
    while (acc >= 1) {
      acc -= 1;
      const cont = stepOnce();
      if (!cont) {
        loop.pause();
        acc = 0;
        break;
      }
    }
    draw();
  }

  function drawArrowHead(ctx, x, y, angle, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-size, -size * 0.45);
    ctx.lineTo(-size, size * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function roundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawCanvas() {
    const { ctx, width: W, height: H } = box;
    const pal = palette();
    box.clear();

    const spec = AUTOGRAD_EXPRS[exprSel.value];
    const nCols = Math.max(...spec.nodes.map((n) => n.col)) + 1;
    const padX = Math.max(8, W * 0.025);
    const padTop = 32;
    const padBot = 14;
    const minGap = W < 440 ? 12 : 22;
    const bw = Math.min(118, Math.max(48, (W - 2 * padX - (nCols - 1) * minGap) / nCols));
    const bh = Math.min(60, Math.max(46, (H - padTop - padBot) * 0.25));

    const pos = {};
    for (const n of spec.nodes) {
      const cx = padX + bw / 2 + (nCols === 1 ? 0 : (n.col / (nCols - 1)) * (W - 2 * padX - bw));
      const cy = padTop + bh / 2 + n.row * (H - padTop - padBot - bh);
      pos[n.id] = { cx, cy };
    }

    // Header legend bar inside canvas
    const topFs = W < 440 ? 10.5 : 12;
    ctx.font = `${topFs}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = pal.css('ink');
    ctx.fillText(spec.formula, padX, 14);

    // Compact write/read colour key on the right
    const keyX = W - padX;
    ctx.textAlign = 'right';
    ctx.fillStyle = pal.css('read');
    ctx.fillText('read (dashed)', keyX, 14);
    const readW = ctx.measureText('read (dashed)').width;
    ctx.fillStyle = pal.css('write');
    ctx.fillText('write', keyX - readW - 14, 14);

    const activeWrites = new Set(activeEvent?.writes || []);
    const activeReads = new Set(activeEvent?.reads || []);
    const isBack = activeEvent?.phase === 'backward';

    // Draw edges
    for (const child of spec.nodes) {
      for (const parentId of child.inputs) {
        const p = pos[parentId];
        const q = pos[child.id];
        const x0 = p.cx + bw / 2;
        const y0 = p.cy;
        const x1 = q.cx - bw / 2;
        const y1 = q.cy;
        const skipSpan = child.col - spec.nodes.find((n) => n.id === parentId).col;
        const archOffset = skipSpan > 1 ? (child.id === 'g' ? 28 : -26) : 0;
        const mx = (x0 + x1) * 0.5;
        const my = (y0 + y1) * 0.5 + archOffset;

        const isActiveFwd = !isBack && activeWrites.has(child.id) && activeReads.has(parentId);
        const isActiveBack = isBack && activeEvent?.fromNode === child.id && activeWrites.has(parentId);

        ctx.save();
        if (isActiveBack) {
          ctx.strokeStyle = pal.css('read');
          ctx.lineWidth = 2.5;
          ctx.setLineDash([5, 3]);
        } else if (isActiveFwd) {
          ctx.strokeStyle = pal.css('read');
          ctx.lineWidth = 2.5;
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = pal.css('line');
          ctx.lineWidth = 1.5;
          ctx.setLineDash([]);
        }

        ctx.beginPath();
        ctx.moveTo(x0, y0);
        if (archOffset !== 0) ctx.quadraticCurveTo(mx, my, x1, y1);
        else ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.setLineDash([]);

        if (isActiveBack) {
          const ang = archOffset !== 0 ? Math.atan2(y0 - my, x0 - mx) : Math.atan2(y0 - y1, x0 - x1);
          drawArrowHead(ctx, x0 + 1, y0, ang, 7, pal.css('read'));
        } else {
          const ang = archOffset !== 0 ? Math.atan2(y1 - my, x1 - mx) : Math.atan2(y1 - y0, x1 - x0);
          drawArrowHead(ctx, x1 - 1, y1, ang, isActiveFwd ? 7 : 5.5, isActiveFwd ? pal.css('read') : pal.css('muted'));
        }
        ctx.restore();
      }
    }

    // Draw nodes
    const compact = bw < 68;
    const lblFs = compact ? 9.5 : 11.5;
    const valFs = compact ? 9 : 10.5;
    for (const n of spec.nodes) {
      const { cx, cy } = pos[n.id];
      const x = cx - bw / 2;
      const y = cy - bh / 2;
      const isWrite = activeWrites.has(n.id);
      const isRead = activeReads.has(n.id);
      const v = vals[n.id];
      const g = grads[n.id];
      const hasVal = Number.isFinite(v);
      const hasBack = touchedBack.has(n.id);

      ctx.save();
      roundedRect(ctx, x, y, bw, bh, 7);
      if (isWrite) {
        ctx.fillStyle = pal.css('write', 0.2);
        ctx.fill();
        ctx.strokeStyle = pal.css('write');
        ctx.lineWidth = 2.6;
        ctx.stroke();
      } else if (isRead) {
        ctx.fillStyle = pal.css('read', 0.14);
        ctx.fill();
        ctx.strokeStyle = pal.css('read');
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 3]);
        ctx.stroke();
      } else {
        ctx.fillStyle = pal.css('surface');
        ctx.fill();
        ctx.strokeStyle = hasVal ? pal.css('ink', 0.5) : pal.css('line');
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();

      const lbl = compact ? n.label.replace(/\s+/g, '') : n.label;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${lblFs}px ${FONT}`;
      ctx.fillStyle = pal.css('ink');
      ctx.fillText(lbl, cx, cy - bh * 0.28, bw - 6);

      ctx.font = `${valFs}px ${MONO}`;
      ctx.fillStyle = hasVal ? pal.css('ink') : pal.css('muted');
      ctx.fillText(`v:${fmtShort(v)}`, cx, cy + 1, bw - 6);

      ctx.fillStyle = hasBack ? (isWrite && isBack ? pal.css('write') : pal.css('accent')) : pal.css('muted');
      ctx.fillText(`g:${hasBack ? fmtShort(g) : '–'}`, cx, cy + bh * 0.29, bw - 6);
    }
  }

  function draw() {
    drawCanvas();
    const spec = AUTOGRAD_EXPRS[exprSel.value];
    rdPhase.set(
      phase === 'forward'
        ? 'forward pass'
        : phase === 'backward'
          ? 'backward pass'
          : phase === 'done'
            ? 'done'
            : 'ready',
    );
    rdNode.set(activeEvent ? activeEvent.nodeId : '–');
    rdVal.set(activeEvent ? fmtShort(activeEvent.val) : '–');
    rdGrad.set(activeEvent && activeEvent.phase === 'backward' ? fmtShort(activeEvent.grad) : '–');
    if (phase === 'done') {
      const txt = spec.inputKeys.map((k) => `${k}̄=${fmtShort(grads[k])}`).join('  ');
      rdInputs.set(txt, 'good');
    } else {
      rdInputs.set(spec.inputKeys.map((k) => `${k}̄:${touchedBack.has(k) ? fmtShort(grads[k]) : '–'}`).join('  '));
    }
    if (f.status.textContent !== narr) f.status.textContent = narr;
  }

  box.onResize(() => draw());
  begin();
  return () => {
    box.destroy();
  };
}
