// bpe-stepper: interactive Byte Pair Encoding merge stepper showing UTF-8
// byte fallback, greedy pair merging, live colour-coded subword splits via
// palette() tokens, and split traps on digits and indentation.

import { h, fmt } from '../../kit/dom.js';
import { frame, slider, select, button, readout, playButton, animate, canvasBox } from '../../kit/widgets.js';
import { palette, onThemeChange } from '../../kit/palette.js';
import { drain } from '../../sims/util.js';
import { DEFAULT_BPE_CORPUS, traceBpeMerges, encodeBpe, formatToken } from '../../sims/bpe.js';

const MAX_MERGES = 64;

const TEXTS = {
  prose: 'The transformer predicts the next subword token from context.',
  python: 'def predict_next(logits, target):\n    probs = softmax(logits)\n    return -log(probs[target])',
  arith: '3847 + 9125 = 12972\n3848 + 9126 = 12974',
  'split-trap': 'def check_sum():\n    # 3847 + 9125 vs 3848 + 9126\n    return 3847 + 9125',
};

const PRESETS = {
  default: { textKey: 'prose', merges: 16 },
  prose: { textKey: 'prose', merges: 16 },
  python: { textKey: 'python', merges: 48 },
  arith: { textKey: 'arith', merges: MAX_MERGES },
  'split-trap': { textKey: 'split-trap', merges: MAX_MERGES },
};

const FONT = '"Atkinson Hyperlegible", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';

function presetFor(fig) {
  const key = fig.dataset.preset;
  return { ...PRESETS.default, ...(key && PRESETS[key] ? PRESETS[key] : {}) };
}

export function mountBpeStepper(fig, { signal }) {
  const p = presetFor(fig);
  const f = frame(fig, { title: 'Byte Pair Encoding: from UTF-8 bytes to subword tokens', wide: true });

  // Train the deterministic merge table once on mount and record every step snapshot.
  const stepEvents = [];
  const trained = drain(traceBpeMerges(DEFAULT_BPE_CORPUS, MAX_MERGES), (ev) => {
    if (ev.t === 'op') stepEvents.push(ev);
  });
  const totalMerges = trained.merges.length;

  const streamBox = h('div.bpe-stream', {
    'aria-label': 'Tokenised output chips',
    style: {
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: '5px',
      padding: '12px',
      borderRadius: '8px',
      background: 'var(--board)',
      border: '1px solid var(--line)',
      minHeight: '72px',
      maxWidth: '100%',
      overflowWrap: 'anywhere',
      fontFamily: MONO,
      fontSize: '0.88rem',
      lineHeight: '1.35',
    },
  });

  const canvasWrap = document.createElement('div');
  f.stage.append(streamBox, canvasWrap);
  const box = canvasBox(canvasWrap, {
    aspect: 2.6,
    minHeight: 165,
    maxHeight: 240,
    label: 'Top competing byte pairs at the current BPE merge step',
  });

  const textSel = select(f.controls, {
    label: 'Sample text',
    options: [
      ['prose', 'English prose'],
      ['python', 'Python code (4-space indent)'],
      ['arith', 'Arithmetic (3847 + 9125)'],
      ['split-trap', 'Split trap (digits + indent)'],
    ],
    value: p.textKey,
    onChange: () => {
      if (textSel.value === 'split-trap' || textSel.value === 'arith') {
        mergeSl.set(totalMerges, { silent: true });
      }
      render();
    },
  });

  const mergeSl = slider(f.controls, {
    label: 'merges applied',
    min: 0,
    max: totalMerges,
    step: 1,
    value: Math.min(p.merges, totalMerges),
    fmt: (v) => `${Math.round(v)}`,
    onInput: () => {
      loop.pause();
      render();
    },
  });

  let acc = 0;
  const loop = animate(fig, tick, { autoplay: false, signal });
  playButton(f.controls, loop);
  button(f.controls, {
    label: 'Step merge',
    onClick: () => {
      loop.pause();
      const k = Math.round(mergeSl.value);
      mergeSl.set(k < totalMerges ? k + 1 : 0);
    },
  });
  button(f.controls, {
    label: 'Reset',
    onClick: () => {
      loop.pause();
      mergeSl.set(0);
    },
  });

  const rdMerges = readout(f.readouts, { label: 'merges applied' });
  const rdRule = readout(f.readouts, { label: 'last merge rule' });
  const rdTokens = readout(f.readouts, { label: 'token count' });
  const rdBytes = readout(f.readouts, { label: 'UTF-8 bytes' });
  const rdRatio = readout(f.readouts, { label: 'bytes / token' });
  const rdVocab = readout(f.readouts, { label: 'vocab size' });

  function tick(dtWall) {
    acc += dtWall * 5;
    while (acc >= 1) {
      acc -= 1;
      const k = Math.round(mergeSl.value);
      if (k >= totalMerges) {
        loop.pause();
        acc = 0;
        break;
      }
      mergeSl.set(k + 1, { silent: true });
    }
    render();
  }

  function renderChips(tokens, pal, lastMerged) {
    const chips = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const lbl = formatToken(tok);
      const isFresh = lastMerged && tok === lastMerged;
      const isDigitFrag = /^[0-9]+$/.test(tok);
      const sTok = pal.series(i);
      const borderColor = isFresh ? pal.css('write') : pal.css(sTok, 0.85);
      const bgColor = isFresh ? pal.css('write', 0.24) : pal.css(sTok, 0.16);
      const chip = h(
        'span.bpe-tok',
        {
          title: `token #${i + 1}: "${lbl}" (${tok.length} byte${tok.length === 1 ? '' : 's'})`,
          style: {
            display: 'inline-block',
            padding: '2px 6px',
            borderRadius: '6px',
            border: `${isFresh ? '2px' : '1px'} ${isDigitFrag && textSel.value === 'split-trap' ? 'dashed' : 'solid'} ${borderColor}`,
            background: bgColor,
            color: 'var(--ink)',
            maxWidth: '100%',
            overflowWrap: 'anywhere',
          },
        },
        lbl,
      );
      chips.push(chip);
      if (tok.includes('\n')) chips.push(h('span', { style: { flexBasis: '100%', height: '0' } }));
    }
    streamBox.replaceChildren(...chips);
  }

  function drawChart(k, pal) {
    const { ctx, width: W, height: H } = box;
    box.clear();

    const ev = k > 0 ? stepEvents[k - 1] : null;
    const nextEv = k < stepEvents.length ? stepEvents[k] : null;
    const displayEv = ev || nextEv;
    const pairs = displayEv ? displayEv.topPairs : [];
    const padL = W < 440 ? 108 : 138;
    const padR = 46;
    const padT = 26;
    const padB = 10;
    const plotW = Math.max(40, W - padL - padR);
    const rows = Math.max(1, pairs.length);
    const rowH = (H - padT - padB) / rows;
    const maxCount = pairs.length ? Math.max(...pairs.map((q) => q.count)) : 1;

    ctx.font = `700 12px ${FONT}`;
    ctx.fillStyle = pal.css('ink');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const title = ev
      ? `Step ${k}: merged “${formatToken(ev.pair[0])}” + “${formatToken(ev.pair[1])}” → “${formatToken(ev.merged)}” (×${ev.count})`
      : 'Step 0 (raw UTF-8 bytes) — top candidate pairs ready to merge next';
    ctx.fillText(title, 8, 13, W - 16);

    for (let i = 0; i < pairs.length; i++) {
      const q = pairs[i];
      const y = padT + i * rowH;
      const bh = Math.max(10, rowH * 0.64);
      const by = y + (rowH - bh) * 0.5;
      const bw = (q.count / maxCount) * plotW;
      const isWinner = ev && i === 0;

      ctx.font = `11.5px ${MONO}`;
      ctx.fillStyle = isWinner ? pal.css('ink') : pal.css('muted');
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const pairLbl = `${formatToken(q.left)} + ${formatToken(q.right)}`;
      ctx.fillText(pairLbl, padL - 8, by + bh / 2, padL - 12);

      ctx.fillStyle = isWinner ? pal.css('write', 0.35) : pal.css('read', 0.22);
      ctx.fillRect(padL, by, bw, bh);
      ctx.strokeStyle = isWinner ? pal.css('write') : pal.css('read');
      ctx.lineWidth = isWinner ? 2 : 1.2;
      if (!isWinner) ctx.setLineDash([4, 3]);
      ctx.strokeRect(padL, by, bw, bh);
      ctx.setLineDash([]);

      ctx.textAlign = 'left';
      ctx.fillStyle = pal.css('ink');
      ctx.fillText(String(q.count), padL + bw + 6, by + bh / 2);
    }
  }

  function render() {
    const pal = palette();
    const k = Math.round(mergeSl.value);
    const activeMerges = trained.merges.slice(0, k);
    const text = TEXTS[textSel.value];
    const tokens = encodeBpe(text, activeMerges);
    const byteCount = new TextEncoder().encode(text).length;
    const ratio = tokens.length ? byteCount / tokens.length : 0;
    const lastMerge = k > 0 ? trained.merges[k - 1] : null;

    renderChips(tokens, pal, lastMerge ? lastMerge.merged : null);
    drawChart(k, pal);

    rdMerges.set(`${k} / ${totalMerges}`);
    rdRule.set(lastMerge ? `${formatToken(lastMerge.left)} + ${formatToken(lastMerge.right)} → ${formatToken(lastMerge.merged)}` : 'none (bytes)');
    rdTokens.set(String(tokens.length));
    rdBytes.set(String(byteCount));
    rdRatio.set(fmt(ratio, 3), ratio < 1.35 && k > 32 ? 'bad' : ratio >= 1.8 ? 'good' : '');
    rdVocab.set(`256 + ${k} = ${256 + k}`);

    let msg;
    if (k === 0) {
      msg = `At 0 merges, every UTF-8 byte is its own token (${tokens.length} tokens = ${byteCount} bytes). Press Step merge or Play to merge frequent pairs.`;
    } else if (textSel.value === 'split-trap' || textSel.value === 'arith') {
      msg = `${k} merges compress the sample to ${tokens.length} tokens, yet numbers still split inconsistently on corpus statistics (384|7 vs 91|25 vs 91|2|6).`;
    } else {
      msg = `After ${k} merges, ${byteCount} UTF-8 bytes compress into ${tokens.length} tokens (${fmt(ratio, 3)} bytes/token).`;
    }
    if (f.status.textContent !== msg) f.status.textContent = msg;
  }

  box.onResize(() => render());
  const offTheme = onThemeChange(() => render());
  render();

  return () => {
    offTheme();
    box.destroy();
  };
}
