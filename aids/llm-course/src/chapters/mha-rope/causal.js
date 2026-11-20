// mha-rope/causal.js: Side-by-side multi-head attention head inspector and
// causal-mask leakage lab on an 8-token Python signature snippet.

import { h, fmt } from '../../kit/dom.js';
import { frame, segmented, toggle, readout, canvasBox } from '../../kit/widgets.js';
import { palette, gradientCss } from '../../kit/palette.js';
import { createMhaSnippet, evaluateCausalLeak } from '../../sims/rope.js';

const PRESETS = {
  default: { head: '2', causal: true },
  'mask-leak': { head: '2', causal: false },
};

const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

function luma(rgb) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

export function mountMhaCausal(fig, { signal }) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'Multi-head attention subspaces & causal masking', wide: true });
  f.stage.classList.add('cols');

  const leftCol = document.createElement('div');
  const rightCol = document.createElement('div');
  f.stage.append(leftCol, rightCol);

  const mainBox = canvasBox(leftCol, {
    aspect: 1.08,
    minHeight: 240,
    maxHeight: 420,
    label: 'Selected attention head probability matrix with future-token leakage highlight',
  });
  const legBar = h('div.legend-bar');
  leftCol.append(
    h(
      'div.legend-row',
      { style: { marginTop: '6px' } },
      legBar,
      h('div.legend-labels', h('span', '0.00'), h('span', 'head weight A^(h)_ij'), h('span', '1.00')),
    ),
  );

  const gridBox = canvasBox(rightCol, {
    aspect: 1.08,
    minHeight: 240,
    maxHeight: 420,
    label: 'All four attention heads side by side (click a head to inspect)',
  });

  const snippet = createMhaSnippet();
  const leakReport = evaluateCausalLeak(snippet);
  const T = snippet.T;
  const H = snippet.heads;

  let activeHead = Number(p.head);
  let causal = p.causal;
  let selI = 6;
  let selJ = 2;
  let mainGeom = { gx0: 0, gy0: 0, cell: 1 };
  const quadRects = [];

  const headSeg = segmented(f.controls, {
    label: 'Active head (d_h = 8)',
    options: [
      ['0', 'H1 Prev'],
      ['1', 'H2 Syntax'],
      ['2', 'H3 Induct'],
      ['3', 'H4 Delim'],
    ],
    value: p.head,
    onChange: (v) => {
      activeHead = Number(v);
      renderAll();
    },
  });

  const causalT = toggle(f.controls, {
    label: 'Causal mask',
    checked: p.causal,
    onChange: (v) => {
      causal = v;
      renderAll();
    },
  });

  const rdSub = readout(f.readouts, { label: 'subspace split' });
  const rdLeak = readout(f.readouts, { label: 'head future leak' });
  const rdMeanLeak = readout(f.readouts, { label: 'all-heads leak' });
  const rdDrift = readout(f.readouts, { label: 'prefix drift ||O − O_prefix||' });
  const rdCell = readout(f.readouts, { label: 'selected cell' });

  function currentPass() {
    return causal ? leakReport.causalPass : leakReport.unmaskedPass;
  }

  function drawMain() {
    const pal = palette();
    const { ctx, width: W, height: Hgt } = mainBox;
    mainBox.clear(pal.css('board'));

    const pass = currentPass();
    const A = pass.headWeights[activeHead];
    const leftPad = Math.min(54, Math.max(40, W * 0.15));
    const topPad = Math.min(48, Math.max(36, W * 0.13));
    const padR = 10;
    const padB = 10;
    const cell = Math.max(14, Math.floor(Math.min((W - leftPad - padR) / T, (Hgt - topPad - padB) / T)));
    const gridW = cell * T;
    const gx0 = Math.round(leftPad + Math.max(0, (W - leftPad - padR - gridW) / 2));
    const gy0 = Math.round(topPad + Math.max(0, (Hgt - topPad - padB - gridW) / 2));
    mainGeom = { gx0, gy0, cell };

    const inkL = luma(pal.rgb.ink);
    const boardL = luma(pal.rgb.board);
    const labelPx = Math.max(10, Math.min(12, Math.floor(cell * 0.36)));

    ctx.font = `700 ${labelPx}px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let j = 0; j < T; j++) {
      ctx.fillStyle = j === selJ ? pal.css('write') : pal.css('ink');
      ctx.fillText(snippet.tokens[j], gx0 + (j + 0.5) * cell, gy0 - 6);
    }

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < T; i++) {
      ctx.fillStyle = i === selI ? pal.css('write') : pal.css('ink');
      ctx.fillText(snippet.tokens[i], gx0 - 7, gy0 + (i + 0.5) * cell);
    }

    ctx.font = `600 ${Math.max(9, Math.min(11, Math.floor(cell * 0.32)))}px ${FONT}`;
    ctx.fillStyle = pal.css('muted');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`H${activeHead + 1}: ${snippet.headNames[activeHead]}`, gx0, 6);

    const valFont = `${Math.max(8, Math.min(11, Math.floor(cell * 0.3)))}px ${MONO}`;
    for (let i = 0; i < T; i++) {
      for (let j = 0; j < T; j++) {
        const x = gx0 + j * cell;
        const y = gy0 + i * cell;
        if (causal && j > i) {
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
        const w = A[i * T + j];
        const rgb = pal.seq(w);
        ctx.fillStyle = `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})`;
        ctx.fillRect(x, y, cell, cell);

        if (!causal && j > i && w >= 0.02) {
          ctx.strokeStyle = pal.css('bad', 0.9);
          ctx.lineWidth = 1.6;
          ctx.strokeRect(x + 1.5, y + 1.5, cell - 3, cell - 3);
        }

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

    ctx.strokeStyle = pal.css('write');
    ctx.lineWidth = 2.2;
    ctx.strokeRect(gx0 + selJ * cell + 1, gy0 + selI * cell + 1, cell - 2, cell - 2);
  }

  function drawGrid() {
    const pal = palette();
    const { ctx, width: W, height: Hgt } = gridBox;
    gridBox.clear(pal.css('board'));

    const pass = currentPass();
    const pad = 10;
    const gap = 10;
    const qw = (W - pad * 2 - gap) / 2;
    const qh = (Hgt - pad * 2 - gap) / 2;
    quadRects.length = 0;

    for (let hIdx = 0; hIdx < H; hIdx++) {
      const col = hIdx % 2;
      const row = Math.floor(hIdx / 2);
      const x0 = pad + col * (qw + gap);
      const y0 = pad + row * (qh + gap);
      quadRects.push({ hIdx, x0, y0, w: qw, h: qh });

      const isSel = hIdx === activeHead;
      ctx.fillStyle = pal.css('surface', 0.7);
      ctx.fillRect(x0, y0, qw, qh);
      ctx.strokeStyle = isSel ? pal.css('write') : pal.css('line');
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, qw - 1, qh - 1);

      const headerH = 22;
      const leakPct = pass.headFutureMass[hIdx] * 100;
      ctx.font = `700 11px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = isSel ? pal.css('write') : pal.css('ink');
      ctx.fillText(`H${hIdx + 1} ${snippet.headNames[hIdx]}`, x0 + 6, y0 + headerH / 2);

      ctx.textAlign = 'right';
      ctx.font = `600 10px ${MONO}`;
      ctx.fillStyle = leakPct > 0.1 ? pal.css('bad') : pal.css('good');
      ctx.fillText(leakPct > 0.1 ? `leak ${leakPct.toFixed(0)}%` : 'causal', x0 + qw - 6, y0 + headerH / 2);

      const avail = Math.min(qw - 12, qh - headerH - 8);
      const cell = Math.max(6, Math.floor(avail / T));
      const gw = cell * T;
      const mx = Math.round(x0 + (qw - gw) / 2);
      const my = Math.round(y0 + headerH + (qh - headerH - gw) / 2);
      const A = pass.headWeights[hIdx];

      for (let i = 0; i < T; i++) {
        for (let j = 0; j < T; j++) {
          const cx = mx + j * cell;
          const cy = my + i * cell;
          if (causal && j > i) {
            ctx.fillStyle = pal.css('grid', 0.65);
            ctx.fillRect(cx, cy, cell, cell);
          } else {
            const w = A[i * T + j];
            const rgb = pal.seq(w);
            ctx.fillStyle = `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})`;
            ctx.fillRect(cx, cy, cell, cell);
            if (!causal && j > i && w >= 0.02) {
              ctx.strokeStyle = pal.css('bad', 0.85);
              ctx.lineWidth = 1.2;
              ctx.strokeRect(cx + 0.5, cy + 0.5, cell - 1, cell - 1);
            }
          }
        }
      }

      ctx.strokeStyle = pal.css('line', 0.8);
      ctx.lineWidth = 1;
      ctx.strokeRect(mx + 0.5, my + 0.5, gw - 1, gw - 1);
    }
  }

  function updateCellReadout() {
    const pass = currentPass();
    const A = pass.headWeights[activeHead];
    const qTok = snippet.tokens[selI];
    const kTok = snippet.tokens[selJ];
    if (causal && selJ > selI) {
      rdCell.set(`pos ${selI} "${qTok}" → pos ${selJ} "${kTok}": masked`);
    } else {
      const w = A[selI * T + selJ];
      const tag = selJ > selI ? ' [FUTURE LEAK]' : '';
      rdCell.set(`pos ${selI} "${qTok}" → pos ${selJ} "${kTok}": ${w.toFixed(3)}${tag}`);
    }
  }

  function renderAll() {
    legBar.style.background = gradientCss('seq');
    drawMain();
    drawGrid();

    const pass = currentPass();
    const hLeak = pass.headFutureMass[activeHead] * 100;
    const meanLeak = pass.futureMass * 100;
    const drift = causal ? leakReport.causalPrefixDrift : leakReport.unmaskedPrefixDrift;

    rdSub.set(`d=${snippet.d} (${H} × ${snippet.dHead})`);
    rdLeak.set(`${fmt(hLeak, 3)}%`, hLeak > 0.1 ? 'bad' : 'good');
    rdMeanLeak.set(`${fmt(meanLeak, 3)}%`, meanLeak > 0.1 ? 'bad' : 'good');
    rdDrift.set(drift < 1e-12 ? '0 (exact)' : fmt(drift, 3), drift < 1e-9 ? 'good' : 'bad');
    updateCellReadout();

    if (causal) {
      f.status.textContent = `Causal mask ON: upper triangle j > i is strictly zero; full-sequence output matches autoregressive decoding to ${fmt(leakReport.causalPrefixDrift, 2)}.`;
    } else {
      f.status.textContent = `Causal mask OFF: ${fmt(meanLeak, 3)}% of attention weight reads future tokens j > i, creating prefix drift ${fmt(drift, 3)} at generation time.`;
    }
  }

  const pickCell = (e) => {
    const pt = mainBox.pointer(e);
    const { gx0, gy0, cell } = mainGeom;
    const j = Math.floor((pt.x - gx0) / cell);
    const i = Math.floor((pt.y - gy0) / cell);
    if (i >= 0 && i < T && j >= 0 && j < T && (i !== selI || j !== selJ)) {
      selI = i;
      selJ = j;
      drawMain();
      updateCellReadout();
    }
  };
  mainBox.canvas.addEventListener('pointermove', pickCell);
  mainBox.canvas.addEventListener('pointerdown', pickCell);

  gridBox.canvas.addEventListener('pointerdown', (e) => {
    const pt = gridBox.pointer(e);
    for (const q of quadRects) {
      if (pt.x >= q.x0 && pt.x <= q.x0 + q.w && pt.y >= q.y0 && pt.y <= q.y0 + q.h) {
        if (q.hIdx !== activeHead) {
          activeHead = q.hIdx;
          headSeg.set(String(q.hIdx), { silent: true });
          renderAll();
        }
        break;
      }
    }
  });

  mainBox.onResize(() => {
    legBar.style.background = gradientCss('seq');
    drawMain();
  });
  gridBox.onResize(() => drawGrid());

  // Sync control reference cleanly even if causalT was passed initial checked
  causal = causalT.value;
  renderAll();

  const onAbort = () => {
    mainBox.destroy();
    gridBox.destroy();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  return onAbort;
}
