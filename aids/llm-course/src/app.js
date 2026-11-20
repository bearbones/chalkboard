// The course shell: hash router (#/chapter/section), sidebar contents with
// progress, the home page, and the theme toggle.

import { h, $ } from './kit/dom.js';
import { texInHtml } from './kit/math.js';
import { renderChapter, hydrate } from './kit/render.js';
import { progress, store } from './kit/store.js';
import { course, PARTS, REFERENCE } from './course.js';

const view = $('#view');
const toc = $('#toc');
const menu = $('#menu');
const crumb = $('#crumb');
const themeBtn = $('#theme');
let current = null;

// ---- theme --------------------------------------------------------------------
const THEMES = ['auto', 'light', 'dark'];
const THEME_LABEL = { auto: 'Theme: match system', light: 'Theme: whiteboard (light)', dark: 'Theme: chalkboard (dark)' };
function applyTheme(t) {
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  themeBtn.dataset.mode = t;
  themeBtn.title = THEME_LABEL[t];
  themeBtn.setAttribute('aria-label', THEME_LABEL[t]);
}
applyTheme(store.get('theme', 'auto'));
themeBtn.addEventListener('click', () => {
  const t = THEMES[(THEMES.indexOf(themeBtn.dataset.mode) + 1) % THEMES.length];
  store.set('theme', t);
  applyTheme(t);
});

// ---- routing ------------------------------------------------------------------
function parse() {
  const raw = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const [id, section] = raw.split('/');
  return { id: id || '', section: section || '' };
}

function route() {
  const { id, section } = parse();
  if (id && !course.byId(id)) {
    const el = document.getElementById(id);
    if (el && current) return el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const target = course.byId(id) ? id : '';
  if (!current || current.id !== target) show(target);
  closeMenu();
  if (section) {
    requestAnimationFrame(() => {
      const el = document.getElementById(section);
      if (!el) return;
      if (el.tagName === 'DETAILS') el.open = true;
      el.scrollIntoView({ block: 'start' });
    });
  }
}

function show(id) {
  current?.controller.abort();
  const controller = new AbortController();
  current = { id, controller };
  const ctx = { course, signal: controller.signal, go, current: () => current?.id };
  window.scrollTo(0, 0);
  let sections = [];
  if (!id) {
    renderHome(ctx);
    document.title = 'Transformers by the Numbers';
    crumb.textContent = '';
  } else {
    const ch = course.byId(id);
    ({ sections } = renderChapter(ch, view, ctx));
    document.title = `${ch.short || ch.title} · Transformers by the Numbers`;
    crumb.textContent = ch.n ? `${ch.n}. ${ch.short || ch.title}` : ch.short || ch.title;
  }
  current.sections = sections;
  renderToc(id, sections);
  view.focus({ preventScroll: true });
}

function go(route) {
  location.hash = route.startsWith('#') ? route : `#/${route}`;
}

// ---- sidebar contents ---------------------------------------------------------
function status(id) {
  const p = progress.chapter(id);
  const ch = course.byId(id);
  const total = Object.keys(ch.quizzes || {}).length;
  const right = Object.values(p.quiz).filter((v) => v === 'right').length;
  return { read: p.read, total, right, answered: Object.keys(p.quiz).length };
}

function renderToc(activeId, sections = []) {
  const item = (ch) => {
    const st = status(ch.id);
    const active = ch.id === activeId;
    const li = h(
      'li',
      { class: active ? 'active' : null },
      h(
        'a',
        { href: `#/${ch.id}`, 'aria-current': active ? 'page' : null },
        ch.n ? h('span.toc-n', String(ch.n)) : null,
        h('span.toc-t', ch.short || ch.title),
        st.read ? h('span.toc-done', { title: 'read', 'aria-label': 'read' }, '✓') : null,
      ),
    );
    if (active && sections.length) {
      li.append(h('ol.toc-sections', sections.map((s) => h('li', h('a', { href: `#/${ch.id}/${s.id}` }, s.title)))));
    }
    return li;
  };
  const read = course.chapters.filter((c) => progress.chapter(c.id).read).length;
  toc.replaceChildren(
    h('a.toc-home', { href: '#/', class: activeId ? null : 'active' }, 'Course map'),
    ...PARTS.map((p) => h('section.toc-part', h('p.toc-part-title', h('span.toc-numeral', p.numeral), p.name), h('ol', p.chapters.map(item)))),
    h('section.toc-part', h('p.toc-part-title', 'Reference'), h('ol.toc-ref', REFERENCE.map(item))),
    h('p.toc-progress', `${read} of ${course.chapters.length} chapters read`),
  );
}

progress.subscribe(() => {
  if (current) renderToc(current.id, current.sections || []);
});

// ---- mobile menu --------------------------------------------------------------
function closeMenu() {
  document.body.classList.remove('menu-open');
  menu.setAttribute('aria-expanded', 'false');
}
menu.addEventListener('click', () => {
  const open = !document.body.classList.contains('menu-open');
  document.body.classList.toggle('menu-open', open);
  menu.setAttribute('aria-expanded', String(open));
});
$('#scrim').addEventListener('click', closeMenu);
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeMenu());

// ---- home ---------------------------------------------------------------------
function renderHome(ctx) {
  const next = course.chapters.find((c) => !progress.chapter(c.id).read);
  const started = course.chapters.some((c) => progress.chapter(c.id).read);
  const card = (ch) => {
    const st = status(ch.id);
    return h(
      'a.ch-card',
      { href: `#/${ch.id}` },
      h('span.ch-card-n', ch.n ? String(ch.n) : ''),
      h(
        'span.ch-card-body',
        h('span.ch-card-title', { html: texInHtml(ch.title) }),
        h('span.ch-card-blurb', { html: texInHtml(ch.blurb || '') }),
        h('span.ch-card-meta', [ch.minutes ? `${ch.minutes} min` : null, st.read ? '✓ read' : null, st.answered ? `${st.right}/${st.total} questions right` : null].filter(Boolean).join(' · ')),
      ),
    );
  };
  const home = h(
    'article.home',
    h(
      'header.hero',
      h('p.kicker', 'chalkboard · an interactive course'),
      h('h1.hero-title', 'Transformers by the Numbers'),
      h(
        'p.hero-lede',
        'How reverse-mode calculus and circuit feedback turn into scaled dot-product attention, why KV caches hit a hardware bandwidth wall, and how RLVR and pass@k succeed or break in practice. Every figure runs the real arithmetic in your browser.',
      ),
      course.widget('attn-heatmap') ? h('figure.hero-fig', { dataset: { widget: 'attn-heatmap', preset: 'hero' } }) : null,
      h(
        'div.hero-actions',
        h('a.btn.primary.big', { href: `#/${(next || course.chapters[0]).id}` }, started && next ? `Continue: ${next.short || next.title}` : 'Start with chapter 1'),
        h('a.btn.big', { href: '#/pathologies' }, 'Browse the pathologies'),
      ),
    ),
    h(
      'section.how',
      h('h2', 'How this course works'),
      h(
        'ul.how-list',
        h('li', h('b', 'Break the mechanism first. '), 'Every chapter centres on live models where you can turn off 1/√dₖ scaling, break a causal mask, drop the KL penalty, or inject test flakiness to observe the failure mode directly.'),
        h('li', h('b', 'From DSP and calculus up. '), 'Concepts map directly onto reverse chain rule, z⁻¹ feedback poles, complex phasor lags, hardware arithmetic intensity, and statistical estimators.'),
        h('li', h('b', 'Predict before running. '), 'Short prediction checks and reference pages (People, Symbols, Pathologies, Glossary) keep tensor shapes and definitions close at hand.'),
      ),
    ),
    ...PARTS.map((p) =>
      h('section.map-part', h('p.kicker', `Part ${p.numeral}`), h('h2', p.name), h('p.part-blurb', p.blurb), h('div.ch-cards', p.chapters.map(card))),
    ),
    h('section.map-part', h('p.kicker', 'Reference'), h('h2', 'Look things up'), h('div.ch-cards.ref', REFERENCE.map(card))),
    h(
      'footer.home-foot',
      h('p', 'Part of ', h('a', { href: 'https://github.com/bearbones/chalkboard' }, 'chalkboard'), ', a set of teaching aids that run the real algorithm. Progress is kept only in this browser.'),
      h('button.btn.ghost.small', { type: 'button', onclick: () => progress.reset() }, 'Reset my progress'),
    ),
  );
  view.replaceChildren(home);
  hydrate(home, { id: 'home', widgets: {}, quizzes: {} }, ctx);
}

// ---- boot ---------------------------------------------------------------------
window.addEventListener('hashchange', route);
route();
window.__chalkboard = { ready: true, go, course };
