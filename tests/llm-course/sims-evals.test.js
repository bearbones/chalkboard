import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  passAtK,
  naivePassAtK,
  observedPassAtK,
  fillPassKCurves,
  cohensKappa,
  kappaStats,
  confusionFromPrevalenceAccuracy,
  agentHorizonSuccess,
  fillAgentHorizonCurves,
} from '../../aids/llm-course/src/sims/evals.js';

// Exact brute-force enumeration of all C(n, k) subsets from n samples with c passing.
function bruteForcePassAtK(n, c, k) {
  let total = 0;
  let passingSubsets = 0;
  function choose(start, chosen, hasPass) {
    if (chosen === k) {
      total++;
      if (hasPass) passingSubsets++;
      return;
    }
    for (let i = start; i <= n - (k - chosen); i++) {
      choose(i + 1, chosen + 1, hasPass || i < c);
    }
  }
  choose(0, 0, false);
  return passingSubsets / total;
}

test('passAtK satisfies pass@1 === c/n, boundary = 1 when n - c < k, and matches brute-force combinations', () => {
  for (const n of [4, 6, 8]) {
    for (let c = 0; c <= n; c++) {
      assert.equal(passAtK(n, c, 1), c / n, `passAtK(${n}, ${c}, 1) === ${c}/${n}`);
      for (let k = 1; k <= n; k++) {
        const est = passAtK(n, c, k);
        if (c === 0) assert.equal(est, 0);
        else if (n - c < k) assert.equal(est, 1, `n-c<k must equal 1 for (${n},${c},${k})`);
        const exact = bruteForcePassAtK(n, c, k);
        assert.ok(Math.abs(est - exact) < 1e-12, `(${n},${c},${k}): got ${est}, exact ${exact}`);
      }
    }
  }
});

test('passAtK avoids overflow/NaN at large n and exceeds naive plug-in sampling with replacement', () => {
  const big = passAtK(1000, 200, 100);
  assert.ok(Number.isFinite(big) && !Number.isNaN(big) && big > 0.999 && big <= 1);
  // Independent log-space reference: 1 - exp(sum log((n-c-i)/(n-i)))
  let logFail = 0;
  for (let i = 0; i < 100; i++) logFail += Math.log((800 - i) / (1000 - i));
  const ref = 1 - Math.exp(logFail);
  assert.ok(Math.abs(big - ref) < 1e-13);

  const huge = passAtK(5000, 500, 400);
  assert.ok(Number.isFinite(huge) && !Number.isNaN(huge) && huge === 1);

  // Without-replacement pass@k >= naive with-replacement plug-in for finite n
  for (let k = 1; k <= 10; k++) {
    assert.ok(passAtK(10, 1, k) >= naivePassAtK(10, 1, k) - 1e-15);
  }
  assert.equal(passAtK(10, 1, 10), 1);
  assert.ok(naivePassAtK(10, 1, 10) < 0.66);
});

test('observedPassAtK matches pTrue*(1 - f) + (1 - pTrue)*g and captures flaky ceilings and weak-test inflation', () => {
  for (const pTrue of [0, 0.15, 0.6, 1.0]) {
    for (const flakeFn of [0, 0.25, 0.45]) {
      for (const weakTestFp of [0, 0.1, 0.3]) {
        const res = observedPassAtK({ pTrue, flakeFn, weakTestFp, n: 20, k: 1 });
        const expected = pTrue * (1 - flakeFn) + (1 - pTrue) * weakTestFp;
        assert.ok(Math.abs(res.pObs - expected) < 1e-15);
        assert.ok(Math.abs(res.observed - expected) < 1e-15);
      }
    }
  }

  // Pure flakiness caps pass@1 at pTrue * (1 - f), even for a 100%-capable model
  const capped = observedPassAtK({ pTrue: 1.0, flakeFn: 0.3, weakTestFp: 0, n: 20, k: 1 });
  assert.ok(Math.abs(capped.observed - 0.7) < 1e-15);

  // Weak-test false positives inflate observed pass@k above true capability
  const inflated = observedPassAtK({ pTrue: 0.1, flakeFn: 0, weakTestFp: 0.25, n: 20, k: 8 });
  assert.ok(inflated.observed > inflated.truePass + 0.3);

  // Preallocated curve filler populates valid monotonic curves
  const out = {
    ks: new Float64Array(30),
    unbiased: new Float64Array(30),
    naive: new Float64Array(30),
    trueCap: new Float64Array(30),
    observed: new Float64Array(30),
    verified: new Float64Array(30),
  };
  fillPassKCurves(20, 12, 0.35, 0, out);
  assert.equal(out.ks[0], 1);
  assert.ok(Math.abs(out.observed[0] - 0.6 * 0.65) < 1e-12);
  assert.ok(Number.isNaN(out.ks[20]));
});

test('cohensKappa returns 1 on diagonal, 0 on independence, and drops sharply under class imbalance', () => {
  assert.equal(cohensKappa(50, 0, 0, 50), 1);
  assert.equal(cohensKappa(120, 0, 0, 30), 1);

  // Statistical independence: P(A=1,B=1) = P(A=1)P(B=1) -> kappa = 0
  // N = 1000, p1 = 0.3, p2 = 0.6 => tp = 180, fp = 120, fn = 420, tn = 280
  assert.ok(Math.abs(cohensKappa(180, 120, 420, 280)) < 1e-14);

  // Imbalance paradox: fixed 90% raw accuracy, prevalence drops from 50% down to 2%
  const kappas = [];
  for (const prev of [0.5, 0.25, 0.1, 0.05, 0.02]) {
    const { tp, fp, fn, tn } = confusionFromPrevalenceAccuracy(prev, 0.9, 1000, 0.3);
    const st = kappaStats(tp, fp, fn, tn);
    assert.ok(Math.abs(st.po - 0.9) < 1e-12);
    kappas.push(st.kappa);
  }
  for (let i = 1; i < kappas.length; i++) {
    assert.ok(kappas[i] < kappas[i - 1], `kappa must strictly decrease as prevalence skews: ${kappas}`);
  }
  assert.ok(kappas[0] > 0.75 && kappas.at(-1) < 0.05);

  // Single-class degenerate matrix returns 0 rather than NaN
  assert.equal(cohensKappa(100, 0, 0, 0), 0);
});

test('agentHorizonSuccess follows (1 - eps)^S decay and improves monotonically with verifier recovery', () => {
  const noVerifier = agentHorizonSuccess({ stepErr: 0.05, steps: 20, verifierRecovery: 0 });
  assert.equal(noVerifier.rawSuccess, Math.pow(0.95, 20));
  assert.equal(noVerifier.recoveredSuccess, noVerifier.rawSuccess);
  assert.ok(Math.abs(noVerifier.rawSuccess - 0.3584859224) < 1e-8);

  const partial = agentHorizonSuccess({ stepErr: 0.05, steps: 20, verifierRecovery: 0.5 });
  const strong = agentHorizonSuccess({ stepErr: 0.05, steps: 20, verifierRecovery: 0.85 });
  const full = agentHorizonSuccess({ stepErr: 0.05, steps: 20, verifierRecovery: 1.0 });
  assert.ok(noVerifier.recoveredSuccess < partial.recoveredSuccess);
  assert.ok(partial.recoveredSuccess < strong.recoveredSuccess);
  assert.ok(strong.recoveredSuccess < full.recoveredSuccess);
  assert.ok(Math.abs(strong.recoveredSuccess - Math.pow(1 - strong.effectiveStepErr, 20)) < 1e-14);
  assert.ok(strong.recoveredSuccess > 0.82);

  const out = { steps: new Float64Array(30), raw: new Float64Array(30), recovered: new Float64Array(30) };
  fillAgentHorizonCurves(0.05, 0.85, 30, out);
  assert.equal(out.steps[0], 1);
  assert.equal(out.steps[29], 30);
  assert.ok(Math.abs(out.raw[19] - Math.pow(0.95, 20)) < 1e-12);
  assert.ok(out.recovered[29] > out.raw[29] + 0.5);
});
