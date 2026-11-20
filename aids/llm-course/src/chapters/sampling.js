// Chapter 8: Decoding & sampling.
// Logit temperature scaling, Shannon entropy & effective choices e^H,
// top-k, nucleus (top-p), and min-p truncation, and decoding degeneration
// (greedy repetition loops, beam cliché bias, and high-temperature tail noise).
// Kernel: src/sims/sampling.js; tests: tests/llm-course/sims-sampling.test.js.

import { mountSampDist } from './sampling/dist.js';
import { mountSampRollout } from './sampling/rollout.js';

export const chapter = {
  id: 'sampling',
  title: 'Decoding and sampling: from logits to text',
  short: 'Sampling',
  blurb: 'How temperature, top-k, nucleus top-p, and min-p shape a vocabulary distribution—and why greedy loops, beam clichés, and hot tails each fail in distinct ways.',
  minutes: 25,
  html: String.raw`
<p class="lead-in">Once <a href="#/flash-attention">attention</a> and the final projection produce a logit vector $\mathbf{z} \in \mathbb{R}^V$ over all $V$ subword tokens (introduced in <a href="#/tokens-embeddings">the tokens and embeddings chapter</a>), the language model still has to emit one concrete token. Simply taking the highest-probability continuation locks text into degenerate repetition loops, while sampling uniformly from the raw softmax over $V \approx 10^5$ tokens repeatedly hits low-probability tail noise. Every practical decoder solves that trade-off with a pipeline of logit rescaling, adaptive tail truncation, and renormalisation.</p>

<h2 id="from-logits">From logits to probabilities: temperature and entropy</h2>

<p>A language model’s output head supplies unnormalised log-odds $z_1, \ldots, z_V$. Dividing by a positive <dfn data-term="samp-temperature">temperature</dfn> $\tau &gt; 0$ before softmax rescales every pairwise log-odds difference $z_i - z_j$ uniformly:</p>

<div class="eq" id="eq-temperature">$$p_i(\tau) = \frac{\exp(z_i / \tau)}{\sum_{j=1}^V \exp(z_j / \tau)}$$<span class="eq-tag">(8.1)</span></div>

<p>At $\tau = 1$, $p_i(1)$ reproduces the distribution optimised under cross-entropy training. Lowering $\tau \to 0^+$ amplifies small logit gaps exponentially until almost all probability mass concentrates on $\arg\max_i z_i$ (greedy decoding). Raising $\tau &gt; 1$ compresses logit gaps and flattens the distribution toward uniform $1/V$, giving rare tail tokens non-negligible weight.</p>

<aside class="who" data-person="claude-shannon">Claude Shannon’s 1948 source coding theorem defined entropy $H$ as the minimum expected bits per symbol and introduced the 1951 human prediction experiment on English text—providing the direct information-theoretic gauge used to measure next-token uncertainty.</aside>

<p>To measure how spread out the candidate distribution is at a given step, compute its <dfn data-term="samp-entropy">Shannon entropy</dfn> $H$ (in nats using $\ln$, or in bits using $\log_2$) and its exponential, the <dfn data-term="samp-effective-choices">effective choice count</dfn> $e^H$:</p>

<div class="eq" id="eq-entropy">$$H_{\text{nats}} = -\sum_{i=1}^V p_i \ln p_i,\qquad H_{\text{bits}} = \frac{H_{\text{nats}}}{\ln 2},\qquad N_{\text{eff}} = e^{H_{\text{nats}}} = 2^{H_{\text{bits}}}$$<span class="eq-tag">(8.2)</span></div>

<p>When a model has $N_{\text{eff}} = 1$, it is completely certain of a single token ($H = 0$); when all $V$ tokens are equally likely, $H_{\text{nats}} = \ln V$ and $N_{\text{eff}} = V$. On real English text, a calibrated model moves continuously between low-entropy syntactic constraints ($N_{\text{eff}} \approx 1.2$, such as closing a parenthesis) and genuine semantic branching ($N_{\text{eff}} \approx 15\text{–}50$ at the start of a sentence).</p>

<h2 id="truncation">Shaping the tail: top-$k$, nucleus top-$p$, and min-$p$</h2>

<p>Temperature alone preserves support across all $V$ tokens: even when $98\%$ of probability mass belongs to five sensible words, the remaining $2\%$ spread across tens of thousands of irrelevant subwords guarantees an off-distribution slip every few dozen tokens. Modern decoders trim that tail using three complementary rules over probabilities $p_{(1)} \ge p_{(2)} \ge \dots \ge p_{(V)}$ sorted in descending order, followed by renormalising the kept set $S$:</p>

<div class="eq" id="eq-filters">$$S_{\text{top-}k} = \{1, \ldots, k\},\qquad S_{\text{top-}p} = \{1, \ldots, m\} \text{ with minimal } m \text{ such that } \sum_{r=1}^m p_{(r)} \ge p_{\text{nuc}},\qquad S_{\text{min-}p} = \{i : p_i \ge p_{\min}\,p_{\max}\}$$<span class="eq-tag">(8.3)</span></div>

<p><dfn data-term="samp-top-k">Top-$k$ truncation</dfn> (Fan, Lewis, and Dauphin, 2018) keeps a fixed budget of $k$ candidates. Because real distributions vary wildly in entropy, a fixed $k = 40$ is too narrow at an open sentence start and far too wide when one answer holds $95\%$ probability—letting $39$ near-zero junk tokens remain eligible.</p>

<p><dfn data-term="samp-top-p">Nucleus (top-$p$) sampling</dfn> (Holtzman et al., 2020) keeps the smallest prefix whose cumulative mass meets $p_{\text{nuc}} \in (0, 1]$, automatically collapsing to $1$ or $2$ tokens when the model is confident while expanding to dozens when uncertainty is genuine. <dfn data-term="samp-min-p">Min-$p$ truncation</dfn> (Nguyen et al., 2024) sets a relative floor proportional to the top candidate $p_{\max}$, keeping tokens whose probability stays within a factor $p_{\min}$ of the best choice and remaining stable even when temperature is raised above $1$.</p>

<div data-quiz="q1"></div>

<figure data-widget="samp-dist" class="wide"><figcaption>Left: sorted token probabilities after temperature scaling, showing kept candidates in blue and truncated tail tokens muted below the filter line. Right: cumulative pre-truncation probability mass against token rank $r$ with the nucleus $p_{\text{nuc}}$ threshold.</figcaption></figure>

<div class="try"><ol>
<li>Start in <em>Ambiguous branch</em> with $\tau = 0.90$ and <code>top-p = 0.90</code>: eight tokens form the nucleus while the three tail-noise tokens (<code>??</code>, <code>mango</code>, <code>999</code>) are trimmed cleanly to $0.00\%$ probability.</li>
<li>Click <em>Hot tail ($\tau = 2.4$)</em> (which removes truncation and raises temperature): tail noise jumps above $9\%$, lifting effective choices $e^H$ toward the full vocabulary.</li>
<li>Switch <em>context</em> to <em>Confident peak</em> at $\tau = 1.0$, set <code>top-p</code> off ($1.00$), and set <code>top-k = 10</code>: ten tokens survive even though one token holds $86\%$ mass. Turn <code>top-p</code> back to $0.90$ or set <code>min-p = 0.10</code> to watch the kept set snap down automatically to two tokens.</li>
<li>Slide <code>temperature</code> down to $0.05$ on any context: probability concentrates above $99.9\%$ on the single top logit and entropy collapses near zero.</li>
</ol></div>

<details class="deeper"><summary>Go deeper: why renormalisation after truncation matters</summary>
<p>If $M_{\text{kept}} = \sum_{i \in S} p_i(\tau) &lt; 1$, the discarded tail mass is $1 - M_{\text{kept}}$. Dividing each kept probability by $M_{\text{kept}}$ yields $p'_i = p_i(\tau) / M_{\text{kept}}$ so $\sum_{i \in S} p'_i = 1$. In top-$p$ sampling with $p_{\text{nuc}} = 0.9$, at most $10\%$ of the original tail mass is pruned—preserving relative ratios among plausible tokens while eliminating the long flat tail.</p>
</details>

<h2 id="decoding-traps">Why greedy, beam, and hot tails all break</h2>

<p>Generating a multi-token sequence amplifies single-step flaws over time. Deterministic maximisation at every step suffers from <dfn data-term="samp-repetition-loop">repetition degeneration</dfn>: once a phrase raises the conditional probability of its own continuation, greedy decoding enters an absorbing limit cycle (<code>repeat-2</code> or <code>repeat-3</code>) from which argmax can never branch away.</p>

<p>Beam search widens the search to the top $B$ partial sequences scored by cumulative log-probability $\sum_{t=1}^T \ln p(x_t \mid x_{&lt;t})$. Rather than producing human-like prose, maximising total sequence probability systematically favours short, high-probability, generic clichés (Stahlberg and Byrne, 2019; Holtzman et al., 2020): dull phrases like <em>“keeps it .”</em> pay smaller per-step log-probability penalties than richer informative sentences, so beams collapse onto bland safe loops. Conversely, turning temperature up without nucleus or min-$p$ filtering floods the trajectory with off-distribution tail tokens.</p>

<div data-quiz="q2"></div>

<figure data-widget="samp-rollout" class="wide"><figcaption>Live 24-step decoding stepper over a 16-token bigram transition graph. Top: generated token sequence highlighting repeated cycle phrases in yellow and tail-noise tokens in red. Bottom: step-by-step Shannon entropy (bits) and effective choices $e^H$.</figcaption></figure>

<div class="try"><ol>
<li>Leave <em>mode</em> on <strong>Greedy</strong> and press <em>Finish</em>: the decoder enters a deterministic 3-token loop (<code>the tile and the tile and …</code>) with high <code>rep-3</code> and zero branching entropy.</li>
<li>Switch to <strong>Beam (w=3)</strong> and press <em>Finish</em>: beam search looks ahead past the 3-cycle trap only to lock onto the lower-perplexity cliché <code>The solver keeps it .</code> over and over.</li>
<li>Switch to <strong>Top-p (0.9)</strong> and try several seeds ($1\text{–}10$): stochastic sampling inside the nucleus escapes the cycle, produces varied sentences, and emits $0$ tail-noise tokens.</li>
<li>Switch to <strong>Hot tail ($\tau=2.2$)</strong> and step through: entropy climbs above $3$ bits per step and off-distribution tokens (<code>??</code>, <code>mango</code>, <code>999</code>) interrupt the text.</li>
</ol></div>

<aside class="pitfall">Diagnosing incoherent output by lowering temperature alone can swing straight from tail noise into repetition loops; pair moderate temperature ($\tau \in [0.6, 1.0]$) with <code>top-p</code> or <code>min-p</code> truncation. See <a href="#/pathologies">the pathologies gallery entry</a> on decoding degeneration.</aside>

<h2 id="calibration">Choosing decoding settings in practice</h2>

<p>Different downstream tasks shift where a decoder should sit between deterministic extraction and open-ended synthesis:</p>

<div class="table-wrap"><table>
<thead><tr><th>Decoder regime</th><th>Typical settings</th><th>Strength</th><th>Primary failure mode</th></tr></thead>
<tbody>
<tr><td>Greedy / argmax</td><td>$\tau = 0$</td><td>Reproducible; exact for short verifiable answers</td><td>Locks into self-reinforcing $n$-gram repetition loops on long outputs</td></tr>
<tr><td>Beam search</td><td>$B = 3\text{–}8$, length penalty</td><td>Finds high cumulative log-probability paths for translation</td><td>Generic phrasing bias and short-sequence early stopping</td></tr>
<tr><td>Top-$k$ sampling</td><td>$\tau \approx 0.8, k = 40$</td><td>Simple hard bound on candidate count</td><td>Truncates broad branches or admits junk tail when confident</td></tr>
<tr><td>Nucleus (top-$p$)</td><td>$\tau \in [0.7, 1.0], p \in [0.85, 0.95]$</td><td>Adapts candidate count dynamically to step entropy</td><td>Small flat tails can survive if $p$ approaches $1.0$</td></tr>
<tr><td>Min-$p$ + temperature</td><td>$\tau \in [0.8, 1.4], p_{\min} \in [0.05, 0.1]$</td><td>Scales cutoff relative to $p_{\max}$; robust at high $\tau$</td><td>Can become overly narrow if $p_{\min}$ exceeds $0.2$ on peaked steps</td></tr>
</tbody></table></div>

<p>In <a href="#/post-training">the post-training chapter</a>, these same calibrated stochastic rollouts become the exploration engine for preference learning and reinforcement learning over verifiable rewards.</p>

<div data-quiz="q3"></div>
<div data-quiz="q4"></div>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>C. E. Shannon, "A Mathematical Theory of Communication", <em>Bell System Technical Journal</em> 27 (1948) 379–423, 623–656; and "Prediction and Entropy of Printed English", <em>Bell System Technical Journal</em> 30 (1951) 50–64.</li>
<li>D. H. Ackley, G. E. Hinton, and T. J. Sejnowski, "A learning algorithm for Boltzmann machines", <em>Cognitive Science</em> 9(1) (1985) 147–169 (temperature parameter $\tau$ in softmax/Boltzmann distributions).</li>
<li>A. Fan, M. Lewis, and Y. Dauphin, "Hierarchical Neural Story Generation", <em>ACL</em> 2018, arXiv:1805.04833 (top-$k$ sampling).</li>
<li>A. Holtzman, J. Buys, L. Du, M. Forbes, and Y. Choi, "The Curious Case of Neural Text Degeneration", <em>ICLR</em> 2020, arXiv:1904.09751 (nucleus top-$p$ sampling and repetition loops).</li>
<li>F. Stahlberg and B. Byrne, "On NMT Search Errors and Model Errors: Cat Got Your Tongue?", <em>EMNLP</em> 2019, arXiv:1908.10090 (beam search length and probability biases).</li>
<li>M. Nguyen, A. Baker, C. Neo, A. Roush, A. Kirsch, and R. Shwartz-Ziv, "Turning Up the Heat: Min-$p$ Sampling for Creative and Coherent LLM Outputs", arXiv:2407.01082 (2024).</li>
</ol>
`,
  widgets: {
    'samp-dist': mountSampDist,
    'samp-rollout': mountSampRollout,
  },
  quizzes: {
    q1: {
      type: 'predict',
      q: 'Suppose the model is highly confident on the next token ($p_{(1)} = 0.88$, $p_{(2)} = 0.08$, and 14 tail tokens share the remaining $0.04$). Before trying it in the figure below: how many tokens survive <code>top-p = 0.90</code> versus <code>top-k = 10</code>?',
      choices: [
        'Both keep 10 tokens because 0.90 covers 90% of the vocabulary.',
        '<code>top-p = 0.90</code> keeps only 2 tokens ($0.88 + 0.08 = 0.96 \\ge 0.90$), whereas <code>top-k = 10</code> still admits 8 tail tokens.',
        '<code>top-p = 0.90</code> keeps 1 token because $0.88$ rounds up to $0.90$.',
      ],
      answer: 1,
      explain: 'Nucleus sampling stops at the minimal prefix whose cumulative probability reaches $p_{\\text{nuc}}$: token 1 alone sums to $0.88 &lt; 0.90$, so adding token 2 reaches $0.96 \\ge 0.90$ and stops immediately at 2 tokens. Fixed <code>top-k = 10</code> blindly keeps 8 low-probability tail entries.',
    },
    q2: {
      type: 'mcq',
      q: 'Why does beam search often generate bland, repetitive clichés rather than rich prose even though it finds higher total probability sequences than greedy decoding?',
      choices: [
        'Because beam search ignores temperature and forces uniform sampling.',
        'Because high-probability short generic sequences incur smaller negative log-probability penalties per token than diverse, lower-probability content words.',
        'Because beam search sets $\\tau &gt; 2$ on every step.',
      ],
      answer: 1,
      explain: 'Natural informative text routinely assigns moderate probabilities (say $0.1\\text{–}0.3$) to surprising content words. Maximising $\\sum \\ln p_t$ prefers predictable filler loops whose step probabilities stay above $0.6$.',
    },
    q3: {
      type: 'num',
      q: 'A vocabulary of $V = 16$ tokens has uniform probability $p_i = 1/16$ at very high temperature ($\\tau \\to \\infty$). What is the Shannon entropy $H_{\\text{bits}}$ in bits?',
      answer: 4,
      tol: 0.01,
      unit: 'bits',
      explain: 'For $V = 16$ equally likely outcomes, $H_{\\text{bits}} = -\\sum_{i=1}^{16} \\frac{1}{16} \\log_2(1/16) = \\log_2(16) = 4$ bits, and $N_{\\text{eff}} = 2^4 = 16$.',
    },
    q4: {
      type: 'mcq',
      q: 'What distinguishes <code>min-p</code> ($p_i \\ge p_{\\min}\\,p_{\\max}$) from <code>top-p</code> when you raise sampling temperature $\\tau$ above $1.0$?',
      choices: [
        '<code>min-p</code> always keeps the same fixed integer $k$ tokens regardless of distribution shape.',
        '<code>min-p</code> anchors the cutoff relative to the top token’s probability $p_{\\max}$, preventing flat tails from swelling the candidate set when $\\tau$ flattens the head.',
        '<code>min-p</code> disables renormalisation so probabilities sum to less than $1$.',
      ],
      answer: 1,
      explain: 'Because raising $\\tau$ shifts mass from the head into a long flat tail, <code>top-p</code> can end up keeping many noisy low-probability tokens just to reach $p_{\\text{nuc}}$. Scaling the threshold against $p_{\\max}$ keeps only candidates genuinely competitive with the top choice.',
    },
  },
  glossary: {
    'samp-temperature': {
      term: 'temperature ($\\tau$)',
      def: 'Positive scalar dividing raw logits before softmax ($z_i / \\tau$): $\\tau &lt; 1$ sharpens toward argmax, $\\tau = 1$ preserves trained calibration, and $\\tau &gt; 1$ flattens probabilities toward uniform.',
      section: 'from-logits',
    },
    'samp-entropy': {
      term: 'Shannon entropy ($H$)',
      def: 'Expected surprise $H = -\\sum_i p_i \\log p_i$ (in bits with $\\log_2$ or nats with $\\ln$), measuring next-token uncertainty from $0$ (deterministic) to $\\log V$ (uniform).',
      section: 'from-logits',
    },
    'samp-effective-choices': {
      term: 'effective choice count ($e^H$)',
      def: 'Perplexity of a single-step distribution ($e^{H_{\\text{nats}}} = 2^{H_{\\text{bits}}}$): the number of equally likely tokens that would produce the same entropy.',
      section: 'from-logits',
    },
    'samp-top-k': {
      term: 'top-$k$ truncation',
      def: 'Decoding filter that keeps only the $k$ highest-probability tokens before renormalising, regardless of whether the distribution is sharp or spread out.',
      section: 'truncation',
    },
    'samp-top-p': {
      term: 'nucleus (top-$p$) sampling',
      def: 'Adaptive truncation (Holtzman et al., 2020) keeping the smallest ranked token prefix whose cumulative probability meets or exceeds $p_{\\text{nuc}}$ before renormalising.',
      section: 'truncation',
    },
    'samp-min-p': {
      term: 'min-$p$ truncation',
      def: 'Relative probability filter keeping tokens with $p_i \\ge p_{\\min}\\,p_{\\max}$, tying admission directly to the model’s confidence in its top prediction.',
      section: 'truncation',
    },
    'samp-repetition-loop': {
      term: 'repetition degeneration',
      def: 'Self-reinforcing $n$-gram cycle (<code>repeat-2</code>, <code>repeat-3</code>) produced when greedy or poorly regularised decoding follows high-probability local loops indefinitely.',
      section: 'decoding-traps',
    },
  },
  pathologies: [
    {
      id: 'decoding-degeneration',
      name: 'Decoding degeneration (repetition loops and tail noise)',
      family: 'decoding',
      symptom: 'Generated text either locks into verbatim <code>repeat-2</code>/<code>repeat-3</code> phrase loops (at low temperature) or erupts into incoherent off-topic tokens and punctuation bursts (at high temperature without tail truncation).',
      cause: 'Greedy argmax always picks the highest local continuation, trapping trajectories in self-reinforcing $n$-gram loops, whereas high $\\tau$ without truncation inflates thousands of near-zero tail logits whose aggregate mass overwhelms plausible words.',
      diagnose: 'Track $n$-gram repetition rates (<code>rep-2</code>, <code>rep-3</code>) alongside per-step entropy $H_t$ and truncated tail mass: collapsed $H_t$ with rising <code>rep-3</code> signals greedy/beam loops, while spiking $H_t$ and high tail mass signal unfiltered hot sampling.',
      mitigations: [
        'Use nucleus (<code>top-p</code> in $[0.85, 0.95]$) or <code>min-p</code> ($[0.05, 0.1]$) truncation paired with calibrated temperature ($\\tau \\in [0.6, 1.0]$).',
        'Apply mild repetition or frequency penalties only if domain loops persist, avoiding over-penalisation that forces ungrammatical synonyms.',
        'Reserve $\\tau = 0$ (greedy) strictly for short deterministic extractions or verifiable reasoning steps rather than open-ended prose.',
      ],
      section: 'decoding-traps',
      demo: { widget: 'samp-dist', data: { preset: 'high-temp-noise' } },
    },
  ],
  css: `
.chapter[data-chapter="sampling"] .samp-tokens {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 10px 12px;
  background: var(--board);
  border: 1px solid var(--line);
  border-radius: 10px;
  min-height: 54px;
  align-items: center;
}
.chapter[data-chapter="sampling"] .samp-tok {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--line);
  background: var(--surface);
  font-family: var(--font-mono);
  font-size: 0.86rem;
  color: var(--ink);
}
.chapter[data-chapter="sampling"] .samp-tok.is-cycle {
  border-color: var(--write);
  background: var(--hl);
  font-weight: 700;
}
.chapter[data-chapter="sampling"] .samp-tok.is-noise {
  border-color: var(--bad);
  background: var(--wrong);
  color: var(--bad);
  font-weight: 700;
}
`,
};
