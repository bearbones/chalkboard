// attn-heatmap: interactive Scaled Dot-Product Attention matrix & Jacobian
// saturation figure. Supports data-preset="hero" (Home Page) and
// data-preset="unscaled" (Pathologies gallery + saturation demo).

import { h, fmt } from '../../kit/dom.js';
import { frame, slider, toggle, readout, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette, gradientCss } from '../../kit/palette.js';
import { createSnippetArena, runSnippetAttention, SNIPPET_TOKENS } from '../../sims/attention.js';

const PRESETS = {
  default: { dk: 64, scale: true, causal: true },
  hero: { dk: 64, scale: true, causal: true },
  unscaled: { dk: 256, scale: false, causal: true },
};

const DK_SWEEP = [2, 4, 8, 16, 32, 64, 96, 128, 160, 192, 224, 256];
const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

function luma(rgb) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

export function mountHeatmap(fig, { signal }) {
  const p = presetFor(fig);
  const isHero = fig.dataset.preset === 'hero';
  const f = frame(fig, {
    title: isHero
      ? 'Scaled dot-product attention: A = softmax(QKᵀ / √dₖ + M)'
      : 'Attention weights & softmax saturation as head dimension dₖ grows',
    wide: true,
  });
  f.stage.classList.add('cols');

  const leftCol = document.createElement('div');
  const rightCol = document.createElement('div');
  f.stage.append(leftCol, rightCol);

  const box = canvasBox(leftCol, {
    aspect: 1.08,
    minHeight: 240,
    maxHeight: 430,
    label: 'Token-by-token attention probability heatmap for the Winograd sentence',
  });

  const legBar = h('div.legend-bar');
  const legRow = h(
    'div.legend-row',
    { style: { marginTop: '6px' } },
    legBar,
    h('div.legend-labels', h('span', '0.00'), h('span', 'attention weight A_ij'), h('span', '1.00')),
  );
  leftCol.append(legRow);

  const curvePlot = new Plot(rightCol, {
    x: { label: 'head dimension d_k', min: 2, max: 256 },
    y: { label: 'gradient norm ||∂O/∂S||_F', min: 0, max: 1.25 },
    aspect: 1.25,
    minHeight: 210,
    label: 'Output-to-score Jacobian norm across d_k with 1/sqrt(d_k) scaling on vs off',
  });

  const arena = createSnippetArena(256, 16, 29);
  const T = SNIPPET_TOKENS.length;

  // Sweep arrays (preallocated)
  const sweepX = new Float64Array(DK_SWEEP.length);
  const sweepScaled = new Float64Array(DK_SWEEP.length);
  const sweepUnscaled = new Float64Array(DK_SWEEP.length);
  for (let k = 0; k < DK_SWEEP.length; k++) sweepX[k] = DK_SWEEP[k];

  let active = { res: null, dk: p.dk, scale: p.scale, causal: p.causal };
  let selI = 5; // "it"
  let selJ = 1; // "trophy"
  let sweepCausal = null;
  let cellGeom = { gx0: 0, gy0: 0, cell: 1 };

  const dkS = slider(f.controls, {
    label: 'head dimension d_k',
    min: 2,
    max: 256,
    step: 1,
    value: p.dk,
    fmt: (v) => String(Math.round(v)),
    onInput: () => recompute(),
  });
  const scaleT = toggle(f.controls, {
    label: 'Scale by 1/√d_k',
    checked: p.scale,
    onChange: () => recompute(),
  });
  const causalT = toggle(f.controls, {
    label: 'Causal mask',
    checked: p.causal,
    onChange: () => recompute(),
  });

  const rdEnt = readout(f.readouts, { label: 'mean entropy H' });
  const rdGrad = readout(f.readouts, { label: 'gradient ||∂O/∂S||_F' });
  const rdMaxS = readout(f.readouts, { label: 'max |logit|' });
  const rdCell = readout(f.readouts, { label: 'selected cell' });

  function syncSweep(causal) {
    if (sweepCausal === causal) return;
    sweepCausal = causal;
    for (let k = 0; k < DK_SWEEP.length; k++) {
      const d = DK_SWEEP[k];
      sweepScaled[k] = runSnippetAttention(arena, { dk: d, scale: true, causal }).gradNormF;
      sweepUnscaled[k] = runSnippetAttention(arena, { dk: d, scale: false, causal }).gradNormF;
    }
  }

  function syncLegend() {
    legBar.style.background = gradientCss('seq');
  }

  function drawHeatmap() {
    const pal = palette();
    const { ctx, width: W, height: H } = box;
    box.clear(pal.css('board'));

    const res = active.res;
    if (!res) return;

    const leftPad = Math.min(68, Math.max(48, W * 0.19));
    const topPad = Math.min(56, Math.max(42, W * 0.16));
    const padR = 10;
    const padB = 10;
    const cell = Math.max(12, Math.floor(Math.min((W - leftPad - padR) / T, (H - topPad - padB) / T)));
    const gridW = cell * T;
    const gx0 = Math.round(leftPad + Math.max(0, (W - leftPad - padR - gridW) / 2));
    const gy0 = Math.round(topPad + Math.max(0, (H - topPad - padB - gridW) / 2));
    cellGeom = { gx0, gy0, cell };

    const inkL = luma(pal.rgb.ink);
    const boardL = luma(pal.rgb.board);
    const labelPx = Math.max(10, Math.min(12, Math.floor(cell * 0.34)));

    // Column labels (keys, rotated above columns)
    ctx.font = `600 ${labelPx}px ${FONT}`;
    ctx.fillStyle = pal.css('ink');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let j = 0; j < T; j++) {
      ctx.save();
      ctx.translate(gx0 + (j + 0.5) * cell, gy0 - 6);
      ctx.rotate(-0.68);
      ctx.fillStyle = j === selJ ? pal.css('write') : pal.css('ink');
      ctx.fillText(SNIPPET_TOKENS[j], 0, 0);
      ctx.restore();
    }

    // Row labels (queries, right-aligned on left)
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < T; i++) {
      ctx.fillStyle = i === selI ? pal.css('write') : pal.css('ink');
      ctx.fillText(SNIPPET_TOKENS[i], gx0 - 7, gy0 + (i + 0.5) * cell);
    }

    // Heatmap cells
    const valFont = `${Math.max(8, Math.min(11, Math.floor(cell * 0.3)))}px ${MONO}`;
    for (let i = 0; i < T; i++) {
      for (let j = 0; j < T; j++) {
        const x = gx0 + j * cell;
        const y = gy0 + i * cell;
        const masked = active.causal && j > i;
        if (masked) {
          ctx.fillStyle = pal.css('grid', 0.65);
          ctx.fillRect(x, y, cell, cell);
          ctx.strokeStyle = pal.css('line', 0.75);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x + 3, y + cell - 3);
          ctx.lineTo(x + cell - 3, y + 3);
          ctx.stroke();
          continue;
        }
        const w = res.A[i * T + j];
        const rgb = pal.seq(w);
        ctx.fillStyle = `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})`;
        ctx.fillRect(x, y, cell, cell);

        if (cell >= 24 && w >= 0.01) {
          const cl = luma(rgb);
          ctx.fillStyle = Math.abs(cl - inkL) > Math.abs(cl - boardL) ? pal.css('ink') : pal.css('board');
          ctx.font = valFont;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(w >= 0.995 ? '1.0' : w.toFixed(2).replace(/^0/, ''), x + cell * 0.5, y + cell * 0.52);
        }
      }
    }

    // Grid lines
    ctx.strokeStyle = pal.css('line', 0.85);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = 0; k <= T; k++) {
      const px = gx0 + k * cell + 0.5;
      const py = gy0 + k * cell + 0.5;
      ctx.moveTo(px, gy0);
      ctx.lineTo(px, gy0 + gridW);
      ctx.moveTo(gx0, py);
      ctx.lineTo(gx0 + gridW, py);
    }
    ctx.stroke();

    // Highlight selected/hovered cell
    ctx.strokeStyle = pal.css('write');
    ctx.lineWidth = 2.2;
    ctx.strokeRect(gx0 + selJ * cell + 1, gy0 + selI * cell + 1, cell - 2, cell - 2);
  }

  function updateCellReadout() {
    const res = active.res;
    if (!res) return;
    const masked = active.causal && selJ > selI;
    const qTok = SNIPPET_TOKENS[selI];
    const kTok = SNIPPET_TOKENS[selJ];
    if (masked) {
      rdCell.set(`${qTok} → ${kTok}: masked (−∞)`);
    } else {
      const s = res.S[selI * T + selJ];
      const w = res.A[selI * T + selJ];
      rdCell.set(`${qTok} → ${kTok}: S=${fmt(s, 2)}, A=${w.toFixed(3)}`);
    }
  }

  function recompute() {
    const dk = Math.round(dkS.value);
    const scale = scaleT.value;
    const causal = causalT.value;

    syncSweep(causal);
    const res = runSnippetAttention(arena, { dk, scale, causal });
    active = { res, dk, scale, causal };

    syncLegend();
    drawHeatmap();

    curvePlot.draw(
      [
        { x: sweepX, y: sweepScaled, color: 's1', width: 2.2, label: 'Scaled 1/√d_k' },
        { x: sweepX, y: sweepUnscaled, color: 's2', width: 2.2, dash: [6, 4], label: 'Unscaled (1)' },
      ],
      {
        yExtent: [0, 1.2],
        extra(ctx, tx, ty, area, pal) {
          const px = tx(dk);
          const py = ty(res.gradNormF);
          ctx.save();
          ctx.strokeStyle = pal.css('write', 0.75);
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(px, area.y0);
          ctx.lineTo(px, area.y1);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = pal.css(scale ? 's1' : 's2');
          ctx.strokeStyle = pal.css('board');
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(px, py, 5.5, 0, 2 * Math.PI);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        },
      },
    );

    const ent = res.meanNonTrivialEntropy;
    const gnorm = res.gradNormF;
    rdEnt.set(`${fmt(ent, 3)} nats`, ent < 0.2 ? 'bad' : ent >= 0.6 ? 'good' : '');
    rdGrad.set(fmt(gnorm, 3), gnorm < 0.05 ? 'bad' : gnorm >= 0.4 ? 'good' : '');
    rdMaxS.set(fmt(res.maxAbsLogit, 3), res.maxAbsLogit > 12 ? 'bad' : '');
    updateCellReadout();

    if (!scale && dk >= 64 && gnorm < 0.15) {
      f.status.textContent = `Unscaled at d_k = ${dk}: logits reach ${fmt(res.maxAbsLogit, 2)}, softmax snaps one-hot, and ||∂O/∂S||_F collapses to ${fmt(gnorm, 2)}.`;
    } else if (!causal) {
      f.status.textContent = `Causal mask OFF: query tokens read future words to the right of the diagonal.`;
    } else {
      f.status.textContent = `1/√d_k keeps logit variance near 1 across d_k = ${dk} (entropy ${fmt(ent, 2)} nats, ||∂O/∂S||_F = ${fmt(gnorm, 2)}).`;
    }
  }

  const pickCell = (e) => {
    const pt = box.pointer(e);
    const { gx0, gy0, cell } = cellGeom;
    const j = Math.floor((pt.x - gx0) / cell);
    const i = Math.floor((pt.y - gy0) / cell);
    if (i >= 0 && i < T && j >= 0 && j < T) {
      if (i !== selI || j !== selJ) {
        selI = i;
        selJ = j;
        drawHeatmap();
        updateCellReadout();
      }
    }
  };
  box.canvas.addEventListener('pointermove', pickCell);
  box.canvas.addEventListener('pointerdown', pickCell);

  box.onResize(() => {
    syncLegend();
    drawHeatmap();
  });

  recompute();

  const onAbort = () => {
    box.destroy();
    curvePlot.destroy();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  return onAbort;
}
