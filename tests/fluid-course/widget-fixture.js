// Exercise real widget controls and readouts in Node without layout or painting.
import { Plot } from '../../aids/fluid-course/src/kit/plot.js';

export function mountWidget(t, mount, preset = '') {
  const controls = [];
  const buttons = [];
  const canvas = new Proxy({}, { get: () => () => {} });
  const readouts = [];
  class Element {
    constructor(tag) {
      this.style = {};
      this.dataset = {};
      this.classList = { add() {} };
      if (tag === 'select' || tag === 'input') controls.push(this);
      if (tag === 'dd') readouts.push(this);
      if (tag === 'button') buttons.push(this);
    }
    append(...nodes) {
      for (const node of nodes) {
        if (node instanceof Element) node.previousElementSibling = this.last;
        this.last = node;
      }
    }
    querySelector() { return null; }
    replaceChildren(...children) { this.children = children; }
    setAttribute(k, v) { this[k] = String(v); }
    addEventListener(type, fn) { this[type] = fn; }
    getContext() { return canvas; }
  }

  let frame;
  const globals = {
    document: { createElement: (tag) => new Element(tag), createTextNode: String, addEventListener() {}, removeEventListener() {} },
    Node: Element, Option: Element, window: {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class {
      constructor(fn) { this.fn = fn; }
      observe() { this.fn([{ isIntersecting: true }]); }
      disconnect() {}
    },
    requestAnimationFrame(fn) { frame = fn; return 1; },
    cancelAnimationFrame() { frame = null; },
  };
  const controller = new AbortController();
  const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  let cleanup;
  t.after(() => {
    try {
      controller.abort();
      cleanup?.();
    } finally {
      for (const [key, old] of saved) {
        if (old) Object.defineProperty(globalThis, key, old);
        else delete globalThis[key];
      }
    }
  });
  Object.assign(globalThis, globals);
  t.mock.method(Plot.prototype, 'render', () => {});
  t.mock.method(Plot.prototype, 'renderLegend', () => {});
  const fig = new Element('figure');
  fig.dataset.preset = preset;
  cleanup = mount(fig, { signal: controller.signal });
  return { controls, buttons, readouts, status: fig.children.at(-1), tick: () => frame(16) };
}
