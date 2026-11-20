// Chapter 10: Evaluation & long-horizon agents — pass@k, harness flakiness, Cohen's kappa, and compounding error.
// Kernels: src/sims/evals.js; tests: tests/llm-course/sims-evals.test.js.

import { mountEvalPassk } from './evals-agents/passk.js';
import { mountEvalKappa } from './evals-agents/kappa.js';

export const chapter = {
  id: 'evals-agents',
  title: 'Evaluation & long-horizon agents',
  short: 'Evals & agents',
  blurb: 'Unbiased pass@k without overflow, flaky and weak-test harness distortion, Cohen’s κ under class imbalance, and agent reliability across long horizons.',
  minutes: 30,
  html: String.raw`
<p class="lead-in">Post-training methods from <a href="#/post-training">the post-training chapter</a> improve whatever metric the pipeline trusts, so evaluation errors translate directly into silent model regressions. Reliable measurement requires three safeguards: an unbiased <dfn data-term="eval-passk">pass@k</dfn> estimator that avoids both finite-sample bias and factorial overflow, test harnesses free of false-negative flakiness and weak-test loopholes, and chance-corrected rater calibration via <dfn data-term="eval-cohens-kappa">Cohen’s κ</dfn>. Together, these determine whether multi-step agents compound per-step errors exponentially or recover reliably through deterministic verification loops.</p>

<h2 id="pass-at-k">Stochastic generation and unbiased pass@k</h2>

<p>Because stochastic decoding (<a href="#/sampling">the sampling chapter</a>) draws diverse candidate solutions from a model, measuring only greedy single-shot accuracy understates capability on reasoning and code synthesis. Instead, practitioners draw $n \ge k$ independent completions per problem, verify each one, count $c$ passing samples, and estimate $\operatorname{pass@}k$: the probability that at least one of $k$ randomly drawn samples passes all checks.</p>

<p>A common shortcut plugs the empirical pass rate $\hat{p} = c/n$ into the infinite-population formula, giving the <dfn data-term="eval-naive-passk">naive plug-in estimator</dfn> $1 - (1 - c/n)^k$. Because sampling $k$ distinct candidates from a finite pool of $n$ occurs <em>without replacement</em>, the naive formula introduces systematic finite-sample bias: at $n = 10, c = 1, k = 10$, any subset of all 10 draws is guaranteed to contain the single passing completion ($\operatorname{pass@}10 = 1.000$), yet the plug-in predicts $1 - 0.9^{10} \approx 0.651$. Chen et al. (2021) gave the exact unbiased estimator over all subsets of size $k$:</p>

<div class="eq" id="eq-passk">$$\operatorname{pass@}k = \mathbb{E}\!\left[1 - \frac{\begin{pmatrix} n - c \\ k \end{pmatrix}}{\begin{pmatrix} n \\ k \end{pmatrix}}\right] = 1 - \prod_{i=0}^{k-1} \frac{n - c - i}{n - i}, \qquad (n - c \ge k).$$<span class="eq-tag">(10.1)</span></div>

<p>When $n - c &lt; k$, every subset of $k$ samples must contain at least one passing draw, so $\operatorname{pass@}k = 1$ exactly. Crucially, computing the binomial ratio $\begin{pmatrix} n - c \\ k \end{pmatrix} / \begin{pmatrix} n \\ k \end{pmatrix}$ via separate factorials or binomial coefficients overflows IEEE 754 double precision ($\approx 1.8 \times 10^{308}$) once $n$ reaches roughly $1030$, yielding <code>Infinity / Infinity = NaN</code>. Cancelling terms algebraically into the product $\prod_{i=0}^{k-1} \frac{n - c - i}{n - i}$ multiplies factors that each lie strictly in $[0, 1]$, staying numerically stable for arbitrarily large $n$ (for example, $n = 1000, c = 200, k = 100$ evaluates cleanly to $1 - 4.42 \times 10^{-11}$).</p>

<aside class="who" data-person="chen-et-al">Mark Chen and co-authors (2021) derived the numerically stable unbiased $\operatorname{pass@}k$ product form alongside HumanEval for functional code synthesis, building on Jacob Cohen’s (1960) chance-corrected agreement coefficient $\kappa$ for human judge calibration.</aside>

<details class="deeper"><summary>Go deeper: why naive $(1 - c/n)^k$ stays strictly below unbiased pass@k</summary>
<p>For any $0 &lt; c &lt; n$ and integer $i \in \{1, \dots, k - 1\}$ with $n - c \ge k$, cross-multiplying $(n - c - i) n = n^2 - cn - in$ against $(n - c)(n - i) = n^2 - cn - in + ci$ shows that</p>
<p>$$\frac{n - c - i}{n - i} = \frac{n - c}{n} - \frac{c\,i}{n(n - i)} &lt; \frac{n - c}{n}.$$</p>
<p>Every factor after $i = 0$ is strictly smaller than the replacement failure factor $1 - c/n$, because each failing draw removes one failure from the finite pool. Consequently, $1 - \prod_{i=0}^{k-1} \frac{n - c - i}{n - i} \ge 1 - (1 - c/n)^k$ whenever $n - c \ge k$, with strict inequality for $k \ge 2$ and $0 &lt; c &lt; n$.</p>
</details>

<div data-quiz="q1"></div>

<h2 id="flaky-harnesses">Flaky harnesses, false passes, and ceiling distortion</h2>

<p>Unbiased subset counting assumes the test runner itself is noise-free. In real execution sandboxes, however, two opposing harness defects corrupt the pass signal: a <dfn data-term="eval-flaky-harness">flaky false-negative rate</dfn> $f \in [0, 1]$ (timeouts, container OOMs, or race conditions that fail a genuinely valid solution) and a <dfn data-term="eval-false-positive">weak-test false-positive rate</dfn> $g \in [0, 1]$ (incomplete edge-case assertions that mark a broken patch as passing). On any single sample drawn from a model with true capability $p_{\mathrm{true}}$, the observed pass probability reported by the harness is</p>

<div class="eq" id="eq-noisy-pass">$$p_{\mathrm{obs}} = p_{\mathrm{true}}(1 - f) + (1 - p_{\mathrm{true}})\,g.$$<span class="eq-tag">(10.2)</span></div>

<p>When $g = 0$, test flakiness caps single-sample accuracy at $p_{\mathrm{true}}(1 - f)$: even an oracle model ($p_{\mathrm{true}} = 1$) scores only $1 - f$ on $\operatorname{pass@}1$. Worse, drawing $k$ independent samples lets a broken environment pass eventually ($1 - (1 - p_{\mathrm{true}}(1 - f))^k$), inflating the $\operatorname{pass@}k / \operatorname{pass@}1$ ratio so retry noise looks like reasoning diversity. Conversely, when $f = 0$ and $g &gt; 0$, weak tests generate an evaluation mirage: a model with only $p_{\mathrm{true}} = 0.15$ capability under $g = 0.25$ reports $p_{\mathrm{obs}} = 0.363$ at $k = 1$ and climbs to $0.895$ at $k = 5$ (against true five-sample capability $0.556$).</p>

<div data-quiz="q2"></div>

<figure data-widget="eval-passk" data-preset="flaky-ceiling" class="wide"><figcaption>Finite-sample $\operatorname{pass@}k$ bias and noisy harness distortion. Left: unbiased $\operatorname{pass@}k$ (solid) against naive replacement plug-in (dashed) over $k = 1 \dots n$. Right: true capability (dotted-dashed) compared with harness-observed $\operatorname{pass@}k$ (solid) and genuinely solved-and-verified completions (dotted).</figcaption></figure>

<div class="try"><ol>
<li>Inspect the starting <strong>Flaky ceiling</strong> preset ($n = 20, c = 12 \implies p_{\mathrm{true}} = 0.60$, $f = 0.35, g = 0.00$): single-shot $\operatorname{pass@}1$ falls from $0.600$ to $0.390$, while retrying $k = 5$ samples hides the missing $21$ points by climbing to $0.916$.</li>
<li>Click <strong>Weak-test mirage</strong> ($p_{\mathrm{true}} = 0.15, f = 0, g = 0.25, k = 10$): the harness reports $98.9\%$ observed $\operatorname{pass@}10$ even though true capability is $80.3\%$ at $k = 10$ (and only $15\%$ single-shot).</li>
<li>Click <strong>Clean small-$n$</strong> ($n = 10, c = 1, k = 10$): observe the finite-sample gap on the left plot where unbiased $\operatorname{pass@}10 = 1.000$ while the naive plug-in reads $0.651$.</li>
</ol></div>

<aside class="pitfall">Reporting large multi-sample gains from $\operatorname{pass@}1$ to $\operatorname{pass@}k$ on an unpinned test harness often measures infrastructure flakiness ($f &gt; 0$) or weak assertion coverage ($g &gt; 0$) rather than model search capability. See <a href="#/pathologies/flaky-eval-bias">the gallery entry on flaky-eval bias</a>.</aside>

<h2 id="inter-rater-kappa">LLM judges and Cohen’s $\kappa$: the accuracy paradox</h2>

<p>Open-ended tasks such as code review, safety refusal, and summarisation often lack unit tests, so evaluation pipelines compare an automated LLM judge against human annotations across $N$ examples in a $2 \times 2$ confusion matrix $(\mathrm{TP}, \mathrm{FP}, \mathrm{FN}, \mathrm{TN})$. Raw percent agreement $p_o = (\mathrm{TP} + \mathrm{TN}) / N$ treats every agreement equally, allowing a rubber-stamp classifier on an imbalanced dataset to score $90\%$ accuracy while missing almost every rare event.</p>

<p>Jacob Cohen (1960) corrected raw agreement by subtracting the <dfn data-term="eval-chance-agreement">expected chance agreement</dfn> $p_e$ implied by the two raters’ marginal positive rates $p_{1+} = (\mathrm{TP} + \mathrm{FP}) / N$ and $p_{2+} = (\mathrm{TP} + \mathrm{FN}) / N$:</p>

<div class="eq" id="eq-kappa">$$\kappa = \frac{p_o - p_e}{1 - p_e}, \qquad p_e = p_{1+}\, p_{2+} + (1 - p_{1+})(1 - p_{2+}).$$<span class="eq-tag">(10.3)</span></div>

<p>When both raters agree everywhere off a trivial single class, $p_o = 1 \implies \kappa = 1$; when their predictions are statistically independent, $p_o = p_e \implies \kappa = 0$. Under strong class skew, raw accuracy masks severe disagreement—the Feinstein–Cicchetti paradox (1990). At $N = 1000$ examples and fixed $90\%$ raw agreement ($100$ total disagreements), a balanced $50\%$ positive split gives $p_e = 0.500$ and $\kappa = 0.800$, whereas lowering positive prevalence to $5\%$ ($50$ true positives, $30$ false negatives, $70$ false positives) raises $p_e$ to $0.869$ and drops $\kappa$ to $0.237$.</p>

<div data-quiz="q3"></div>

<h2 id="agent-horizons">Long-horizon agents and deterministic verification</h2>

<p>Single-turn accuracy masks a steeper cliff when an LLM operates as a multi-step tool-using agent editing files, invoking shells, and interpreting outputs across $S$ sequential decisions. If each step fails independently with probability $\epsilon$, completing an $S$-step trajectory without an unrecovered mistake requires all $S$ steps to succeed, causing <dfn data-term="eval-horizon-decay">compounding horizon decay</dfn>:</p>

<div class="eq" id="eq-horizon">$$P_{\mathrm{success}}(S) = (1 - \epsilon)^S.$$<span class="eq-tag">(10.4)</span></div>

<p>Even $95\%$ per-step reliability ($\epsilon = 0.05$) falls to $0.95^{20} = 35.8\%$ over $20$ steps and $21.5\%$ over $30$ steps (a half-life of just $13.5$ steps). Wrapping each action inside a <dfn data-term="eval-verifier-loop">deterministic verifier loop</dfn>—type-checkers, compilers, linters, schema validators, or fast local unit checks—breaks that exponential collapse. When a verifier catches fraction $\rho$ of mistakes immediately and allows a local retry ($r = 1$), the effective unrecovered step error rate falls to $\epsilon_{\mathrm{eff}} = \epsilon\big((1 - \rho) + \rho\,\epsilon\big)$, turning $35.8\%$ end-to-end reliability at $S = 20$ into $82.4\%$ when $\rho = 0.85$ (extending the half-life from $13.5$ steps to $71.7$ steps).</p>

<figure data-widget="eval-kappa" class="wide"><figcaption>Left: $2 \times 2$ confusion matrix and comparison bars for raw agreement $p_o$, chance agreement $p_e$, and Cohen’s $\kappa$. Right: agent trajectory success across $S = 1 \dots 30$ steps without verification (dashed) versus deterministic verifier recovery (solid).</figcaption></figure>

<div class="try"><ol>
<li>Fix <strong>raw agreement $p_o$</strong> at $0.90$ and click <strong>Balanced (50%)</strong>: $\kappa$ reads $0.800$. Now click <strong>Skewed (5% rare)</strong> or drag <strong>positive prevalence</strong> down toward $2\%$: raw $p_o$ remains $0.900$ while $p_e$ climbs past $0.86$ and $\kappa$ plunges below $0.25$ (even going negative at $2\%$).</li>
<li>On the right plot, inspect $S = 20$ steps at $\epsilon = 0.05$: unverified decay sits at $35.8\%$, while deterministic verifier recovery $\rho = 0.85$ lifts trajectory reliability to $82.4\%$.</li>
<li>Click <strong>No verifier ($\rho = 0$)</strong> and raise horizon $S$ to $30$: observe the compounding decay drop to $21.5\%$, then raise $\rho$ back toward $0.95$ to see why local deterministic checks unlock long horizons.</li>
</ol></div>

<div data-quiz="q4"></div>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>M. Chen et al., "Evaluating Large Language Models Trained on Code" (HumanEval &amp; unbiased $\operatorname{pass@}k$), arXiv:2107.03374 (2021).</li>
<li>J. Cohen, "A Coefficient of Agreement for Nominal Scales", <em>Educational and Psychological Measurement</em> 20(1) (1960) 37–46.</li>
<li>A. R. Feinstein and D. V. Cicchetti, "High agreement but low kappa: I. The problems of two paradoxes", <em>Journal of Clinical Epidemiology</em> 43(6) (1990) 543–549.</li>
<li>L. Zheng et al., "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena", <em>NeurIPS</em> (2023), arXiv:2306.05685.</li>
<li>C. E. Jimenez, J. Yang, A. Wettig, S. Yao, K. Pei, O. Press, and K. Narasimhan, "SWE-bench: Can Language Models Resolve Real-World GitHub Issues?", <em>ICLR</em> (2024), arXiv:2310.06770.</li>
<li>S. Kapoor, B. Stroebl, Z. S. Siegel, N. Nadgir, and A. Narayanan, "AI Agents That Matter", arXiv:2407.01502 (2024).</li>
</ol>
`,
  widgets: {
    'eval-passk': mountEvalPassk,
    'eval-kappa': mountEvalKappa,
  },
  quizzes: {
    q1: {
      type: 'num',
      q: 'From $n = 10$ independent samples of a problem, $c = 2$ pass the test suite. What is the exact unbiased $\\operatorname{pass@}2$ score?',
      answer: 0.3777777778,
      tol: 0.01,
      unit: '',
      explain: 'Using (10.1), $\\operatorname{pass@}2 = 1 - \\frac{8}{10}\\cdot\\frac{7}{9} = 1 - \\frac{56}{90} = \\frac{34}{90} \\approx 0.378$. Notice the naive plug-in $1 - 0.8^2 = 0.360$ slightly underestimates it because drawing one failure reduces the remaining failures from $8$ to $7$.',
    },
    q2: {
      type: 'predict',
      q: 'In the figure below, a model with true capability $p_{\\mathrm{true}} = 0.60$ ($n = 20, c = 12$) is evaluated on a flaky runner whose false-negative rate is $f = 0.35$ ($g = 0$). Before adjusting any slider, what happens to the observed $\\operatorname{pass@}1$ and $\\operatorname{pass@}5$?',
      choices: [
        'Both $\\operatorname{pass@}1$ and $\\operatorname{pass@}5$ stay near $0.60$, because flakiness cancels across samples.',
        'Observed $\\operatorname{pass@}1$ drops to $0.390$, while retrying $5$ times brings observed $\\operatorname{pass@}5$ back up to $0.916$, masking the flaky runner.',
        'Observed $\\operatorname{pass@}1$ rises to $0.95$, because false negatives only reject failing code.',
        'Observed $\\operatorname{pass@}5$ drops lower than $\\operatorname{pass@}1$ as more retries accumulate timeouts.',
      ],
      answer: 1,
      explain: 'Each true pass survives the flaky runner with probability $1 - f = 0.65$, so single-sample $\\operatorname{pass@}1$ falls to $0.60 \\times 0.65 = 0.390$. With $k = 5$ draws, $1 - (1 - 0.39)^5 \\approx 0.916$, creating an artificial $2.35\\times$ lift over $\\operatorname{pass@}1$ purely from retrying flaky tests.',
    },
    q3: {
      type: 'mcq',
      q: 'An LLM judge agrees with human labels $90\\%$ of the time ($p_o = 0.90$) on both Dataset A ($50\\%$ positive) and Dataset B ($5\\%$ positive). How does Cohen’s $\\kappa$ behave?',
      choices: [
        'It equals $0.90$ on both datasets because raw accuracy is identical.',
        'It stays above $0.75$ on both datasets whenever $p_o \\ge 0.90$.',
        'It drops sharply on Dataset B because skewed marginal prevalence makes chance agreement $p_e$ much larger.',
        'It increases on Dataset B because rare positives are harder to hit by luck.',
      ],
      answer: 2,
      explain: 'On balanced Dataset A, $p_e \\approx 0.50$, giving $\\kappa = (0.90 - 0.50)/0.50 = 0.80$. On $5\\%$ skewed Dataset B, two raters who mostly predict negative agree by chance roughly $87\\%$ of the time ($p_e \\approx 0.869$), collapsing $\\kappa$ to $(0.90 - 0.869)/(1 - 0.869) \\approx 0.237$.',
    },
    q4: {
      type: 'num',
      q: 'An unverified agent makes an independent error with probability $\\epsilon = 0.05$ on each step. Over an $S = 20$-step trajectory, what is its end-to-end success probability $(1 - \\epsilon)^{20}$?',
      answer: 0.3585,
      tol: 0.01,
      unit: '',
      explain: 'Each step succeeds with probability $0.95$, so $20$ independent steps succeed with probability $0.95^{20} \\approx 0.3585$ ($35.8\\%$). Adding a deterministic verifier that catches $85\\%$ of errors for one local retry lifts 20-step success to $82.4\\%$.',
    },
  },
  glossary: {
    'eval-passk': {
      term: 'pass@k',
      def: 'Probability that at least one of $k$ randomly chosen samples passes verification, estimated unbiasedly from $n$ draws and $c$ passes via $1 - \\prod_{i=0}^{k-1}(n - c - i)/(n - i)$.',
      section: 'pass-at-k',
    },
    'eval-naive-passk': {
      term: 'naive plug-in pass@k',
      def: 'Biased estimator $1 - (1 - c/n)^k$ that treats finite $n$ draws as infinite-population sampling with replacement, systematically underestimating finite-pool $\\operatorname{pass@}k$ when $k$ approaches $n$.',
      section: 'pass-at-k',
    },
    'eval-flaky-harness': {
      term: 'flaky-harness false negative ($f$)',
      def: 'Probability $f$ that an unstable sandbox (timeout, race condition, OOM) fails a genuinely correct model output, capping observed $\\operatorname{pass@}1$ at $p_{\\mathrm{true}}(1 - f)$.',
      section: 'flaky-harnesses',
    },
    'eval-false-positive': {
      term: 'weak-test false positive ($g$)',
      def: 'Probability $g$ that an incomplete or easily gamed test suite accepts an incorrect model output, inflating observed scores above true task capability.',
      section: 'flaky-harnesses',
    },
    'eval-cohens-kappa': {
      term: 'Cohen’s κ',
      def: 'Chance-corrected inter-rater agreement $\\kappa = (p_o - p_e)/(1 - p_e)$, measuring agreement above what marginal label distributions predict by independence.',
      section: 'inter-rater-kappa',
    },
    'eval-chance-agreement': {
      term: 'chance agreement ($p_e$)',
      def: 'Probability $p_{1+}p_{2+} + (1 - p_{1+})(1 - p_{2+})$ that two raters agree purely from their marginal base rates; approaches $1$ under extreme class skew.',
      section: 'inter-rater-kappa',
    },
    'eval-horizon-decay': {
      term: 'compounding horizon decay',
      def: 'Exponential fall $(1 - \\epsilon)^S$ in end-to-end agent trajectory success as per-step mistake probability $\\epsilon$ compounds across $S$ sequential actions.',
      section: 'agent-horizons',
    },
    'eval-verifier-loop': {
      term: 'deterministic verifier loop',
      def: 'Execution gate (compiler, type-checker, linter, or unit test) catching fraction $\\rho$ of step errors before they propagate, cutting effective step failure to $\\epsilon((1 - \\rho) + \\rho\\epsilon^r)$.',
      section: 'agent-horizons',
    },
  },
  pathologies: [
    {
      id: 'flaky-eval-bias',
      name: 'Flaky-harness and weak-test evaluation bias',
      family: 'evaluation',
      symptom: 'Single-shot $\\operatorname{pass@}1$ sits mysteriously below expected model skill while $\\operatorname{pass@}k$ jumps steeply on retries, or benchmark scores surge into the $90\\%$ range without corresponding real-world reliability.',
      cause: 'False-negative harness flakiness $f$ caps single-sample pass rate at $p_{\\mathrm{true}}(1 - f)$, while weak-test false positives $g$ credit invalid outputs at rate $(1 - p_{\\mathrm{true}})g$ and get magnified by multi-sample $\\operatorname{pass@}k$.',
      diagnose: 'Re-run identical fixed outputs multiple times to measure runner variance $f$, and run adversarial mutations or strengthened edge-case tests to bound false-pass rate $g$.',
      mitigations: [
        'Pin deterministic execution environments (hermetic containers, seeded PRNGs, generous CPU/memory limits) and fix resource contention to drive $f \\to 0$.',
        'Audit failing and passing traces against hidden edge-case tests and enforce invariant checks to eliminate $g > 0$ shortcuts.',
        'Compute unbiased $\\operatorname{pass@}k$ via multiplicative cancellation rather than naive $(1 - c/n)^k$ or unverified best-of-$n$ selection.',
      ],
      section: 'flaky-harnesses',
      demo: { widget: 'eval-passk', data: { preset: 'flaky-ceiling' } },
    },
  ],
};
