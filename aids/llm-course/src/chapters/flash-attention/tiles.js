// flash-tiles: step-by-step generator visualising Q-tile Br and K,V-tiles Bc
// streaming through SRAM, live (m_i, l_i) rescaling, write (yellow) / read (blue)
// cell highlights, and HBM traffic curves vs. sequence length N.

import { fmt, sci } from '../../kit/dom.js';
import { frame, select, button, readout, playButton, animate, canvasBox } from '../../kit/widgets.js';
import { Plot } from '../../kit/plot.js';
import { palette } from '../../kit/palette.js';
import {
  makeSampleQKV,
  naiveAttention,
  traceFlashAttention,
  hbmTrafficBytes,
} from '../../sims/flash.js';
import { normInf } from '../../sims/util.js';

const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

const TRAFFIC_N_COUNT = 24;
const TRAFFIC_D = 64;

export function mountFlashTiles(fig, { signal }) {
  const f = frame(fig, { title: 'FlashAttention tiled forward pass & HBM traffic', wide: true });
  f.stage.classList.add('cols');

  const left = document.createElement('div');
  const right = document.createElement('div');
  f.stage.append(left, right);

  const box = canvasBox(left, {
    aspect: 1.05,
    minHeight: 260,
    label: 'Tiled Q, K, V matrices, SRAM scratchpad with running (m, l) rescaling, and final HBM output O',
  });

  const plot = new Plot(right, {
    x: { label: 'sequence length N', min: 32, max: 16384, log: true },
    y: { label: 'HBM traffic (MiB)', min: 0.01, max: 4096, log: true },
    aspect: 1.05,
    label: 'HBM bytes transferred vs. sequence length N for naive materialised attention and SRAM-tiled FlashAttention',
  });

  const nSel = select(f.controls, {
    label: 'N',
    options: [['6', '6'], ['8', '8'], ['9', '9']],
    value: '8',
    onChange: () => reset(),
  });
  const brSel = select(f.controls, {
    label: 'Br (Q tile)',
    options: [['2', '2'], ['3', '3'], ['4', '4']],
    value: '2',
    onChange: () => reset(),
  });
  const bcSel = select(f.controls, {
    label: 'Bc (KV tile)',
    options: [['2', '2'], ['3', '3'], ['4', '4']],
    value: '2',
    onChange: () => reset(),
  });
  const sramSel = select(f.controls, {
    label: 'SRAM M',
    options: [
      ['16384', '32 KiB (Bc=64)'],
      ['32768', '64 KiB (Bc=128)'],
      ['65536', '128 KiB (Bc=256)'],
    ],
    value: '32768',
    onChange: () => {
      updateTrafficArrays();
      drawPlot();
    },
  });

  const loop = animate(fig, tick, { autoplay: false, signal });
  playButton(f.controls, loop);
  button(f.controls, { label: 'Next op', onClick: () => (loop.pause(), stepOp(), draw()) });
  button(f.controls, { label: 'Finish pass', onClick: () => (loop.pause(), finishAll(), draw()) });
  button(f.controls, { label: 'Reset', onClick: () => (loop.pause(), reset()) });

  const rdOp = readout(f.readouts, { label: 'operation' });
  const rdTile = readout(f.readouts, { label: 'active tile' });
  const rdStats = readout(f.readouts, { label: 'row 0 (m, ℓ)' });
  const rdErr = readout(f.readouts, { label: 'max |Flash − Naive|' });
  const rdHbm = readout(f.readouts, { label: 'traced HBM floats' });

  // Preallocated HBM curve arrays
  const trafficN = new Float64Array(TRAFFIC_N_COUNT);
  const trafficNaiveMiB = new Float64Array(TRAFFIC_N_COUNT);
  const trafficFlashMiB = new Float64Array(TRAFFIC_N_COUNT);
  for (let k = 0; k < TRAFFIC_N_COUNT; k++) {
    // 32 .. 16384 log-spaced (2^5 .. 2^14)
    trafficN[k] = Math.round(32 * 2 ** ((9 * k) / (TRAFFIC_N_COUNT - 1)));
  }

  // Mutable simulation state
  let N = 8;
  const d = 4;
  let Br = 2;
  let Bc = 2;
  let problem = null;
  let ref = null;
  let gen = null;
  let state = {
    phase: 'ready',
    op: 'ready',
    qTile: -1,
    kvTile: -1,
    r0: 0,
    r1: 0,
    c0: 0,
    c1: 0,
    hbmReads: 0,
    hbmWrites: 0,
    doneTiles: null, // Uint8Array(Tr * Tc)
    writtenRows: null, // Uint8Array(N)
    mCur: null,
    lCur: null,
    oFlash: null,
    lastS: null,
    lastErr: NaN,
    narr: '',
  };
  let acc = 0;
  let trafficBc = 128;

  function updateTrafficArrays() {
    const sramFloats = Number(sramSel.value);
    for (let k = 0; k < TRAFFIC_N_COUNT; k++) {
      const t = hbmTrafficBytes({ N: trafficN[k], d: TRAFFIC_D, sramFloats });
      trafficNaiveMiB[k] = t.naiveBytes / (1024 * 1024);
      trafficFlashMiB[k] = t.flashBytes / (1024 * 1024);
      trafficBc = t.Bc;
    }
  }

  function reset() {
    N = Number(nSel.value);
    Br = Number(brSel.value);
    Bc = Number(bcSel.value);
    problem = makeSampleQKV({ N, d, seed: 21 + N });
    ref = naiveAttention({ Q: problem.Q, K: problem.K, V: problem.V, N, d });
    gen = traceFlashAttention({ Q: problem.Q, K: problem.K, V: problem.V, N, d, Br, Bc });

    const Tr = Math.ceil(N / Br);
    const Tc = Math.ceil(N / Bc);
    state = {
      phase: 'ready',
      op: 'ready',
      qTile: -1,
      kvTile: -1,
      r0: 0,
      r1: 0,
      c0: 0,
      c1: 0,
      hbmReads: 0,
      hbmWrites: 0,
      doneTiles: new Uint8Array(Tr * Tc),
      writtenRows: new Uint8Array(N),
      mCur: new Float64Array(N).fill(-Infinity),
      lCur: new Float64Array(N),
      oFlash: new Float64Array(N * d),
      lastS: null,
      lastErr: NaN,
      narr: `Ready: N=${N}, d=${d} partitioned into Br=${Br} Q-tiles and Bc=${Bc} K/V-tiles (${Tr} × ${Tc} blocks). Press Next op or Play.`,
    };
    draw();
  }

  function stepOp() {
    if (!gen) return reset();
    for (;;) {
      const r = gen.next();
      if (r.done) {
        const res = r.value;
        state.phase = 'done';
        state.op = 'done';
        state.qTile = -1;
        state.kvTile = -1;
        state.hbmReads = res.hbmReads;
        state.hbmWrites = res.hbmWrites;
        state.oFlash.set(res.O);
        state.lastErr = normInf(res.O, ref.O);
        const naiveFloats = 4 * N * d + 4 * N * N;
        state.narr = `Pass complete: max |Flash − Naive| = ${sci(state.lastErr, 2)} (< 10⁻¹¹). Tiled pass moved ${res.hbmTotalFloats} HBM floats vs. ${naiveFloats} for materialised S, P.`;
        gen = null;
        return;
      }
      const ev = r.value;
      if (ev.t === 'enter') {
        state.phase = 'active';
        state.qTile = ev.qTile;
        state.kvTile = -1;
        state.r0 = ev.r0;
        state.r1 = ev.r1;
        continue;
      }
      if (ev.t === 'leave') continue;
      if (ev.t !== 'op') continue;

      const Tc = Math.ceil(N / Bc);
      state.op = ev.op;
      state.qTile = ev.qTile;
      state.kvTile = ev.kvTile ?? -1;
      state.r0 = ev.r0;
      state.r1 = ev.r1;
      state.c0 = ev.c0 ?? 0;
      state.c1 = ev.c1 ?? 0;
      state.hbmReads = ev.hbmReads;
      state.hbmWrites = ev.hbmWrites;

      if (ev.op === 'load-kv') {
        state.narr = `Load K[${ev.c0}:${ev.c1}], V[${ev.c0}:${ev.c1}] into SRAM (${ev.hbmReadDelta} floats read from HBM; Q[${ev.r0}:${ev.r1}] stays on-chip).`;
      } else if (ev.op === 'scores') {
        state.lastS = ev.S;
        state.narr = `Compute ${ev.br}×${ev.bc} score tile S_${ev.qTile},${ev.kvTile} = Q_${ev.qTile} K_${ev.kvTile}ᵀ / √d inside SRAM without touching HBM.`;
      } else if (ev.op === 'update-stats') {
        for (let a = 0; a < ev.br; a++) {
          state.mCur[ev.r0 + a] = ev.mNew[a];
          state.lCur[ev.r0 + a] = ev.lNew[a];
        }
        state.narr = `Update running row max m_new = max(m_old, tile_max) and rescaled normaliser ℓ_new = exp(m_old − m_new)·ℓ_old + Σ exp(S − m_new).`;
      } else if (ev.op === 'rescale-o') {
        for (let a = 0; a < ev.br; a++) {
          for (let k = 0; k < d; k++) state.oFlash[(ev.r0 + a) * d + k] = ev.O_norm[a * d + k];
        }
        state.doneTiles[ev.qTile * Tc + ev.kvTile] = 1;
        state.narr = `Rescale O_${ev.qTile} accumulator by exp(m_old − m_new) and add P_${ev.qTile},${ev.kvTile} V_${ev.kvTile}; discard S_${ev.qTile},${ev.kvTile} from SRAM.`;
      } else if (ev.op === 'write-o') {
        for (let a = 0; a < ev.br; a++) {
          const row = ev.r0 + a;
          state.writtenRows[row] = 1;
          for (let k = 0; k < d; k++) state.oFlash[row * d + k] = ev.O_tile[a * d + k];
        }
        state.narr = `Divide O_${ev.qTile} by final ℓ_${ev.qTile} and write rows ${ev.r0}..${ev.r1 - 1} back to HBM once (${ev.hbmWriteDelta} floats).`;
      }
      return;
    }
  }

  function finishAll() {
    if (!gen) reset();
    while (gen) stepOp();
  }

  function tick(dt) {
    acc += dt * 3.0;
    while (acc >= 1) {
      acc -= 1;
      stepOp();
      if (state.phase === 'done') {
        loop.pause();
        acc = 0;
        break;
      }
    }
    draw();
  }

  function drawTiles() {
    const { ctx, width: W, height: H } = box;
    const pal = palette();
    box.clear();

    const Tr = Math.ceil(N / Br);
    const Tc = Math.ceil(N / Bc);
    const pad = 10;
    const topLabelH = 18;
    // Grid area in upper 62% of canvas; SRAM box in lower 38%
    const sramH = Math.max(76, Math.round(H * 0.34));
    const upperH = Math.max(120, H - sramH - pad * 2);

    const cell = Math.max(8, Math.min(22, (W - pad * 4) / (N + d * 2 + 2), (upperH - topLabelH - d * 8 - 18) / N));
    const qW = d * cell * 0.85;
    const gridS = N * cell;
    const oW = d * cell * 0.85;
    const ktH = d * cell * 0.85;
    const totalW = qW + 10 + gridS + 10 + oW;
    const xStart = Math.max(pad, Math.round((W - totalW) / 2));

    const xQ = xStart;
    const xGrid = xQ + qW + 10;
    const xO = xGrid + gridS + 10;
    const yK = topLabelH + 4;
    const yMain = yK + ktH + 14;

    ctx.font = `11px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = pal.css('muted');
    ctx.fillText('Q (HBM)', xQ + qW / 2, yMain - 3);
    ctx.fillText('Kᵀ (HBM)', xGrid + gridS / 2, yK - 2);
    ctx.fillText('S / P (SRAM tile)', xGrid + gridS / 2, yMain - 3);
    ctx.fillText('O (HBM)', xO + oW / 2, yMain - 3);

    // Draw Q blocks
    for (let r = 0; r < N; r++) {
      const y = yMain + r * cell;
      const inActiveQ = state.qTile >= 0 && r >= state.r0 && r < state.r1;
      ctx.fillStyle = inActiveQ ? pal.css('read', 0.25) : pal.css('muted', 0.12);
      ctx.fillRect(xQ, y, qW, cell - 1);
    }
    ctx.strokeStyle = pal.css('muted', 0.5);
    ctx.lineWidth = 1;
    ctx.strokeRect(xQ + 0.5, yMain + 0.5, qW - 1, gridS - 1);
    if (state.qTile >= 0) {
      ctx.strokeStyle = pal.css('read');
      ctx.lineWidth = 2;
      ctx.strokeRect(xQ + 1, yMain + state.r0 * cell + 1, qW - 2, (state.r1 - state.r0) * cell - 2);
    }

    // Draw K^T columns
    for (let c = 0; c < N; c++) {
      const x = xGrid + c * cell;
      const inActiveK = state.kvTile >= 0 && c >= state.c0 && c < state.c1;
      ctx.fillStyle = inActiveK ? pal.css('read', 0.28) : pal.css('muted', 0.12);
      ctx.fillRect(x, yK, cell - 1, ktH);
    }
    ctx.strokeStyle = pal.css('muted', 0.5);
    ctx.lineWidth = 1;
    ctx.strokeRect(xGrid + 0.5, yK + 0.5, gridS - 1, ktH - 1);
    if (state.kvTile >= 0) {
      ctx.strokeStyle = pal.css('read');
      ctx.lineWidth = 2;
      ctx.strokeRect(xGrid + state.c0 * cell + 1, yK + 1, (state.c1 - state.c0) * cell - 2, ktH - 2);
    }

    // Draw conceptual N x N grid (S / P tiles)
    for (let i = 0; i < Tr; i++) {
      const r0 = i * Br;
      const r1 = Math.min(N, r0 + Br);
      for (let j = 0; j < Tc; j++) {
        const c0 = j * Bc;
        const c1 = Math.min(N, c0 + Bc);
        const rx = xGrid + c0 * cell;
        const ry = yMain + r0 * cell;
        const rw = (c1 - c0) * cell;
        const rh = (r1 - r0) * cell;
        const isCurrent = i === state.qTile && j === state.kvTile;
        const done = state.doneTiles[i * Tc + j] === 1;

        if (isCurrent) {
          const isWrite = state.op === 'scores' || state.op === 'update-stats';
          ctx.fillStyle = pal.css(isWrite ? 'write' : 'read', 0.25);
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = pal.css(isWrite ? 'write' : 'read');
          ctx.lineWidth = 2.2;
          ctx.strokeRect(rx + 1, ry + 1, rw - 2, rh - 2);
        } else if (done) {
          ctx.fillStyle = pal.css('muted', 0.12);
          ctx.fillRect(rx + 1, ry + 1, rw - 2, rh - 2);
        }
        ctx.strokeStyle = pal.css('grid');
        ctx.lineWidth = 1;
        ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
      }
    }
    ctx.strokeStyle = pal.css('muted', 0.5);
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(xGrid + 0.5, yMain + 0.5, gridS - 1, gridS - 1);
    ctx.setLineDash([]);

    // Draw O (HBM) blocks
    for (let r = 0; r < N; r++) {
      const y = yMain + r * cell;
      const isWriting = state.op === 'write-o' && r >= state.r0 && r < state.r1;
      const isWritten = state.writtenRows[r] === 1;
      ctx.fillStyle = isWriting ? pal.css('write', 0.35) : isWritten ? pal.css('good', 0.22) : pal.css('muted', 0.1);
      ctx.fillRect(xO, y, oW, cell - 1);
    }
    ctx.strokeStyle = pal.css('muted', 0.5);
    ctx.strokeRect(xO + 0.5, yMain + 0.5, oW - 1, gridS - 1);
    if (state.op === 'write-o') {
      ctx.strokeStyle = pal.css('write');
      ctx.lineWidth = 2.2;
      ctx.strokeRect(xO + 1, yMain + state.r0 * cell + 1, oW - 2, (state.r1 - state.r0) * cell - 2);
    }

    // Lower SRAM scratchpad box
    const sy = yMain + gridS + 12;
    const sh = Math.max(58, H - sy - 8);
    const sx = pad;
    const sw = W - pad * 2;
    ctx.fillStyle = pal.css('surface', 0.55);
    ctx.fillRect(sx, sy, sw, sh);
    const sramActive = state.op === 'update-stats' || state.op === 'rescale-o';
    ctx.strokeStyle = sramActive ? pal.css('write') : pal.css('line');
    ctx.lineWidth = sramActive ? 2 : 1;
    ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);

    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = pal.css('ink');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('On-chip SRAM accumulators (active Q rows):', sx + 8, sy + 6);

    const activeStart = state.qTile >= 0 ? state.r0 : 0;
    const activeEnd = state.qTile >= 0 ? state.r1 : Math.min(N, Br);
    const rowsToShow = Math.min(4, activeEnd - activeStart);
    ctx.font = `10.5px ${MONO}`;
    for (let k = 0; k < rowsToShow; k++) {
      const r = activeStart + k;
      const ry = sy + 24 + k * 14;
      if (ry + 12 > sy + sh) break;
      const mVal = Number.isFinite(state.mCur[r]) ? fmt(state.mCur[r], 3) : '−∞';
      const lVal = fmt(state.lCur[r], 3);
      const oVal = fmt(state.oFlash[r * d], 3);
      ctx.fillStyle = state.op === 'update-stats' || state.op === 'rescale-o' ? pal.css('write') : pal.css('ink');
      ctx.fillText(`row ${r}:  m=${mVal}   ℓ=${lVal}   O[0]=${oVal}`, sx + 10, ry);
    }
  }

  function drawPlot() {
    plot.draw(
      [
        { x: trafficN, y: trafficNaiveMiB, color: 's2', dash: [5, 4], width: 2, label: 'naive O(N² + Nd)' },
        { x: trafficN, y: trafficFlashMiB, color: 's1', width: 2.2, label: 'FlashAttention O(N²d²/M)' },
      ],
      {
        extra(ctx, tx, ty, area, pal) {
          const cx = tx(trafficBc);
          if (cx >= area.x0 && cx <= area.x1) {
            ctx.strokeStyle = pal.css('muted', 0.7);
            ctx.setLineDash([3, 3]);
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(cx, area.y0);
            ctx.lineTo(cx, area.y1);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = pal.css('muted');
            ctx.font = `11px ${FONT}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(`N = Bc (${trafficBc})`, Math.min(area.x1 - 74, cx + 4), area.y0 + 4);
          }
        },
      },
    );
  }

  function draw() {
    drawTiles();
    drawPlot();

    const opLabels = {
      ready: 'ready',
      'load-kv': 'load K/V tile',
      scores: 'tile scores Sᵢⱼ',
      'update-stats': 'update (m, ℓ)',
      'rescale-o': 'rescale Oᵢ',
      'write-o': 'write Oᵢ to HBM',
      done: 'pass complete',
    };
    rdOp.set(opLabels[state.op] || state.op, state.phase === 'done' ? 'good' : '');
    rdTile.set(
      state.qTile >= 0
        ? state.kvTile >= 0
          ? `Q${state.qTile}[${state.r0}:${state.r1}] × KV${state.kvTile}[${state.c0}:${state.c1}]`
          : `Q${state.qTile}[${state.r0}:${state.r1}]`
        : '–',
    );
    const rShow = state.qTile >= 0 ? state.r0 : 0;
    const mStr = Number.isFinite(state.mCur[rShow]) ? fmt(state.mCur[rShow], 3) : '−∞';
    rdStats.set(`(${mStr}, ${fmt(state.lCur[rShow], 3)})`);
    rdErr.set(Number.isNaN(state.lastErr) ? 'pending' : state.lastErr === 0 ? '0' : sci(state.lastErr, 2), !Number.isNaN(state.lastErr) && state.lastErr < 1e-11 ? 'good' : '');
    rdHbm.set(`${state.hbmReads}R + ${state.hbmWrites}W`);

    if (f.status.textContent !== state.narr) f.status.textContent = state.narr;
  }

  box.onResize(() => drawTiles());
  updateTrafficArrays();
  reset();

  return () => {
    box.destroy();
    plot.destroy();
  };
}
