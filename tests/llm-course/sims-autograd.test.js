// Tests for Chapter 1 kernels (src/sims/autograd.js):
//   - step-by-step reverse-mode traceAutograd events and fan-out accumulation
//   - central finite-difference verification of every analytic adjoint
//   - activation derivatives (sigmoid, relu, gelu, silu) including erf seam
//   - deep-chain gradient flow across depth 1..64 with/without residual & RMSNorm

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drain } from '../../aids/llm-course/src/sims/util.js';
import {
  AUTOGRAD_EXPRS,
  traceAutograd,
  evalAutograd,
  activationAndDeriv,
  createChainBuffers,
  chainGradients,
} from '../../aids/llm-course/src/sims/autograd.js';

test('traceAutograd emits balanced enter/leave spans and valid op payloads', () => {
  for (const exprId of Object.keys(AUTOGRAD_EXPRS)) {
    const events = [];
    const res = drain(traceAutograd(exprId), (e) => events.push(e));
    assert.equal(events[0].t, 'enter');
    assert.equal(events[0].kind, 'forward');
    const leaveFwdIdx = events.findIndex((e) => e.t === 'leave' && e.kind === 'forward');
    const enterBwdIdx = events.findIndex((e) => e.t === 'enter' && e.kind === 'backward');
    assert.ok(leaveFwdIdx > 0 && enterBwdIdx === leaveFwdIdx + 1);
    assert.equal(events[events.length - 1].t, 'leave');
    assert.equal(events[events.length - 1].kind, 'backward');

    for (const ev of events) {
      if (ev.t !== 'op') continue;
      assert.ok(typeof ev.nodeId === 'string');
      assert.ok(Array.isArray(ev.reads));
      assert.ok(Array.isArray(ev.writes) && ev.writes.length >= 1);
      assert.ok(Number.isFinite(ev.val));
      assert.ok(Number.isFinite(ev.grad));
    }
    assert.ok(Number.isFinite(res.output));
  }
});

test('traceAutograd fan-out nodes accumulate multiple backward writes', () => {
  const resEvents = [];
  drain(traceAutograd('residual', { x: 1.5, w: 0.8 }), (e) => resEvents.push(e));
  const xBackWrites = resEvents.filter((e) => e.t === 'op' && e.phase === 'backward' && e.nodeId === 'x');
  assert.equal(xBackWrites.length, 2, 'residual x receives skip + branch adjoint writes');
  assert.equal(xBackWrites[0].grad, 1, 'skip edge contributes 1 first');
  assert.ok(xBackWrites[1].grad > 1, 'branch edge adds positively onto skip gradient');

  const gateEvents = [];
  drain(traceAutograd('gated', { x: 1.2, w1: 1.1, w2: 0.7 }), (e) => gateEvents.push(e));
  const uBackWrites = gateEvents.filter((e) => e.t === 'op' && e.phase === 'backward' && e.nodeId === 'u');
  assert.equal(uBackWrites.length, 2, 'SiLU gate pre-activation u receives direct + sigmoid backward writes');
});

test('every analytic adjoint from traceAutograd matches central finite differences within 1e-7', () => {
  const eps = 1e-6;
  const cases = [
    ['neuron', { x: 1.5, w: 0.8, b: -0.3 }],
    ['neuron', { x: -2.1, w: 1.4, b: 0.7 }],
    ['neuron', { x: 4.0, w: 1.2, b: 0.0 }],
    ['residual', { x: 1.5, w: 0.8 }],
    ['residual', { x: 0.0, w: 2.0 }],
    ['residual', { x: -1.7, w: -0.9 }],
    ['gated', { x: 1.2, w1: 1.1, w2: 0.7 }],
    ['gated', { x: -0.8, w1: 1.5, w2: -1.3 }],
  ];
  for (const [exprId, inputs] of cases) {
    const res = drain(traceAutograd(exprId, inputs));
    for (const k of AUTOGRAD_EXPRS[exprId].inputKeys) {
      const plus = { ...inputs, [k]: inputs[k] + eps };
      const minus = { ...inputs, [k]: inputs[k] - eps };
      const fd = (evalAutograd(exprId, plus) - evalAutograd(exprId, minus)) / (2 * eps);
      const err = Math.abs(res.inputGrads[k] - fd);
      assert.ok(err < 1e-7, `${exprId}/${k} err=${err} (analytic=${res.inputGrads[k]}, fd=${fd})`);
    }
  }
  // Quiz q2 exact worked value: y = x + sigmoid(2x) at x = 0 -> dx = 1.5
  const q2 = drain(traceAutograd('residual', { x: 0, w: 2 }));
  assert.ok(Math.abs(q2.output - 0.5) < 1e-12);
  assert.ok(Math.abs(q2.inputGrads.x - 1.5) < 1e-12);
});

test('activation derivatives match central finite differences across regimes', () => {
  const eps = 1e-6;
  const pts = [-5, -3.51, -3.49, -1.2, -0.3, 0.3, 1.4, 3.49, 3.51, 5];
  for (const kind of ['sigmoid', 'relu', 'gelu', 'silu']) {
    for (const z of pts) {
      const [, df] = activationAndDeriv(kind, z);
      const [fp] = activationAndDeriv(kind, z + eps);
      const [fm] = activationAndDeriv(kind, z - eps);
      const fd = (fp - fm) / (2 * eps);
      assert.ok(Math.abs(df - fd) < 1e-8, `${kind} at ${z}: deriv=${df}, fd=${fd}`);
    }
  }
});

test('deep sigmoid chain vanishes (< 1e-8 by depth 20) while residual skip preserves flow >= 1', () => {
  const van20 = chainGradients({ depth: 20, activation: 'sigmoid', residual: false, rmsNorm: false, weightScale: 1.0 });
  assert.ok(van20.gradInput < 1e-8, `expected depth-20 sigmoid grad < 1e-8, got ${van20.gradInput}`);
  assert.ok(van20.gradInput <= 0.25 ** 20 + 1e-18);

  const van64 = chainGradients({ depth: 64, activation: 'sigmoid', residual: false, rmsNorm: false, weightScale: 1.0 });
  assert.ok(van64.gradNorm[64 - 20] < 1e-8, `expected 20 layers back in 64-layer sigmoid < 1e-8, got ${van64.gradNorm[44]}`);
  assert.ok(van64.gradInput < 1e-35);

  const res20 = chainGradients({ depth: 20, activation: 'sigmoid', residual: true, rmsNorm: false, weightScale: 1.0 });
  assert.ok(res20.minGrad >= 1, `expected residual depth-20 minGrad >= 1, got ${res20.minGrad}`);

  const res64 = chainGradients({ depth: 64, activation: 'sigmoid', residual: true, rmsNorm: false, weightScale: 1.0 });
  assert.ok(res64.minGrad >= 1, `expected residual depth-64 minGrad >= 1, got ${res64.minGrad}`);
  assert.ok(res64.gradInput >= 1);
});

test('Pre-RMSNorm tames residual gradient explosion at high weightScale', () => {
  const unnorm = chainGradients({ depth: 64, activation: 'relu', residual: true, rmsNorm: false, weightScale: 1.5 });
  const prenorm = chainGradients({ depth: 64, activation: 'relu', residual: true, rmsNorm: true, weightScale: 1.5 });
  assert.ok(unnorm.gradInput > 1e15, `expected unnormalised ReLU residual explosion, got ${unnorm.gradInput}`);
  assert.ok(unnorm.actRms[63] > 1e15, `expected unnormalised forward RMS explosion, got ${unnorm.actRms[63]}`);
  assert.ok(prenorm.gradInput < 200 && prenorm.gradInput > 0.5, `expected Pre-RMSNorm bounded gradient, got ${prenorm.gradInput}`);
  assert.ok(prenorm.actRms[63] < 100, `expected bounded forward RMS with Pre-RMSNorm, got ${prenorm.actRms[63]}`);
});

test('chainGradients exact backward vector matches finite differences for all variants', () => {
  const eps = 1e-6;
  const depth = 10;
  for (const activation of ['sigmoid', 'gelu', 'silu']) {
    for (const residual of [false, true]) {
      for (const rmsNorm of [false, true]) {
        const res = chainGradients({ depth, activation, residual, rmsNorm, weightScale: 1.0 });
        const x0 = res.xs[0];
        const g0 = res.grads[0];
        for (let j = 0; j < res.width; j++) {
          const xp = new Float64Array(x0);
          const xm = new Float64Array(x0);
          xp[j] += eps;
          xm[j] -= eps;
          const lp = chainGradients({ depth, activation, residual, rmsNorm, weightScale: 1.0, x0Override: xp }).loss;
          const lm = chainGradients({ depth, activation, residual, rmsNorm, weightScale: 1.0, x0Override: xm }).loss;
          const fd = (lp - lm) / (2 * eps);
          const err = Math.abs(g0[j] - fd);
          const tol = 1e-6 * Math.max(1, Math.abs(g0[j]));
          assert.ok(err < tol, `${activation} res=${residual} rms=${rmsNorm} j=${j}: analytic=${g0[j]}, fd=${fd}`);
        }
      }
    }
  }
});

test('createChainBuffers reuses preallocated typed arrays in place', () => {
  const buf = createChainBuffers(32);
  const r = chainGradients({ depth: 32, activation: 'silu', residual: true, rmsNorm: true, out: buf });
  assert.equal(r.layers, buf.layers);
  assert.equal(r.gradNorm, buf.gradNorm);
  assert.equal(r.actRms, buf.actRms);
  assert.equal(buf.layers[0], 1);
  assert.equal(buf.layers[31], 32);
});
