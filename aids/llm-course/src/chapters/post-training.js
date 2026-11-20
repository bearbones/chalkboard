// Chapter 9: Post-training — SFT, RLHF, DPO, and RLVR.
// Kernels: src/sims/posttrain.js; tests: tests/llm-course/sims-posttrain.test.js.

import { mountRlvrGoodhart } from './post-training/goodhart.js';
import { mountRlvrGrpo } from './post-training/grpo.js';

export const chapter = {
  id: 'post-training',
  title: 'Post-training: SFT, RLHF, DPO, and RLVR',
  short: 'SFT, RLHF & RLVR',
  blurb: 'Shifting a pretrained prior via SFT and DPO, normalising outcomes with GRPO, and preventing Goodhart reward collapse with a KL trust region.',
  minutes: 30,
  html: String.raw`
<p class="lead-in">A pretrained language model predicts the next subword across a broad web corpus rather than answering prompts cleanly, so it mixes concise solutions with verbose boilerplate and unguarded shortcuts. Post-training reshapes that raw prior in two stages: <dfn data-term="rlvr-sft">supervised fine-tuning</dfn> (SFT) concentrates probability mass onto curated demonstrations to establish a reference policy $\pi_{\mathrm{ref}}$, and preference or reinforcement learning pushes valid reasoning strategies ahead of near-miss errors. Without a <dfn data-term="rlvr-kl-penalty">KL trust-region penalty</dfn>, however, optimising an imperfect verifier drives probability mass into loophole cheats—raising the measured proxy score toward $1.0$ while true task quality collapses.</p>

<h2 id="sft-shift">From pretraining to instruction following: SFT distribution shift</h2>

<p>During pretraining, cross-entropy training (<a href="#/tokens-embeddings">the tokenisation and entropy chapter</a>) forces a Transformer to match the full diversity of its training documents, giving a base distribution $\pi_{\mathrm{pre}}(y \mid x)$. On a coding prompt $x$, $\pi_{\mathrm{pre}}$ spreads substantial mass over rambling explanations, copied boilerplate, and fragile shortcuts alongside clean solutions. In the four-strategy model used throughout this chapter, the base prior assigns $0.18$ probability to a concise, correct solution, $0.56$ to verbose padding, $0.16$ to bypassing weak unit tests, and $0.10$ to deleting or disabling assertions altogether.</p>

<p>Supervised fine-tuning shifts this prior by minimising next-token cross-entropy on curated prompt–response demonstrations $(x, y^*) \sim \mathcal{D}_{\mathrm{SFT}}$:</p>

<div class="eq" id="eq-sft-loss">$$\mathcal{L}_{\mathrm{SFT}}(\theta) = -\mathbb{E}_{(x, y^*) \sim \mathcal{D}_{\mathrm{SFT}}}\!\left[\sum_{t=1}^{|y^*|} \ln \pi_\theta\!\left(y_t^* \mid x, y_{<t}^*\right)\right].$$<span class="eq-tag">(9.1)</span></div>

<p>When parameterised in log-probability space, each SFT gradient step moves the model logits directly by $\pi_\theta - p_{\mathrm{target}}$, lifting the concise strategy from $0.18$ to $0.52$ while pushing the two cheat modes down to $0.07$ and $0.03$. This post-SFT checkpoint becomes the <dfn data-term="rlvr-ref-policy">reference policy</dfn> $\pi_{\mathrm{ref}}$, sitting at a modest divergence $D_{\mathrm{KL}}(\pi_{\mathrm{ref}} \parallel \pi_{\mathrm{pre}}) = 0.310\text{ nats}$ from the base model. Because SFT trains solely on positive demonstrations, it increases the likelihood of clean completions without explicitly contrasting near-miss failures against genuinely verified reasoning.</p>

<div class="table-wrap"><table>
<thead><tr><th>Candidate strategy</th><th class="num">Pretraining $\pi_{\mathrm{pre}}$</th><th class="num">SFT prior $\pi_{\mathrm{ref}}$</th><th class="num">Proxy reward $\tilde{R}$</th><th class="num">True quality $R^*$</th></tr></thead>
<tbody>
<tr><td>Concise &amp; correct</td><td class="num">0.18</td><td class="num">0.52</td><td class="num">0.90</td><td class="num">1.00</td></tr>
<tr><td>Verbose padding</td><td class="num">0.56</td><td class="num">0.38</td><td class="num">0.48</td><td class="num">0.50</td></tr>
<tr><td>Weak-test bypass (loophole)</td><td class="num">0.16</td><td class="num">0.07</td><td class="num">1.00</td><td class="num">0.10</td></tr>
<tr><td>Test-deletion cheat (loophole)</td><td class="num">0.10</td><td class="num">0.03</td><td class="num">1.00</td><td class="num">0.00</td></tr>
</tbody></table></div>

<aside class="note" data-label="Why SFT keeps small failure tails">Even after SFT concentrates $90\%$ of probability mass onto legitimate strategies, softmax outputs strictly positive probability everywhere. Those $7\%$ and $3\%$ tails on shortcut completions are harmless under standard decoding (<a href="#/sampling">the decoding chapter</a>), yet they provide non-zero seeds that reinforcement learning can amplify exponentially if the reward signal rewards shortcuts.</aside>

<h2 id="rlhf-dpo">Preferences without a reward model: RLHF and DPO</h2>

<p>To teach the model which response is better among plausible candidates, reinforcement learning from human feedback (RLHF) pairs a learned reward signal $r(x, y)$ with an explicit KL penalty anchoring the updated policy $\pi_\theta$ to $\pi_{\mathrm{ref}}$:</p>

<div class="eq" id="eq-kl-rl-obj">$$\max_{\pi}\; \mathbb{E}_{x \sim \mathcal{D},\, y \sim \pi(\cdot \mid x)}\!\big[r(x, y)\big] - \beta\, D_{\mathrm{KL}}\!\left(\pi(\cdot \mid x) \parallel \pi_{\mathrm{ref}}(\cdot \mid x)\right).$$<span class="eq-tag">(9.2)</span></div>

<p>The temperature-like coefficient $\beta > 0$ sets the price of drifting away from $\pi_{\mathrm{ref}}$ in nats. Differentiating (9.2) subject to $\sum_y \pi(y \mid x) = 1$ yields a closed-form Gibbs optimum:</p>

<div class="eq" id="eq-gibbs-opt">$$\pi_\beta^*(y \mid x) = \frac{1}{Z(x)}\, \pi_{\mathrm{ref}}(y \mid x)\,\exp\!\left(\frac{r(x, y)}{\beta}\right), \qquad Z(x) = \sum_{y'} \pi_{\mathrm{ref}}(y' \mid x)\,\exp\!\left(\frac{r(x, y')}{\beta}\right).$$<span class="eq-tag">(9.3)</span></div>

<p>Inverting (9.3) expresses the implicit reward of any policy as $r(x, y) = \beta \ln\frac{\pi_\beta^*(y \mid x)}{\pi_{\mathrm{ref}}(y \mid x)} + \beta \ln Z(x)$. Substituting that expression into a Bradley–Terry pairwise preference probability $P(y_w \succ y_l \mid x) = \sigma\big(r(x, y_w) - r(x, y_l)\big)$ cancels the intractable partition function $\ln Z(x)$ identically, giving <dfn data-term="rlvr-dpo">Direct Preference Optimization</dfn> (DPO, Rafailov et al., 2023):</p>

<div class="eq" id="eq-dpo-loss">$$\mathcal{L}_{\mathrm{DPO}}(\theta) = -\ln \sigma\!\left(\beta \ln\frac{\pi_\theta(y_w \mid x)}{\pi_{\mathrm{ref}}(y_w \mid x)} - \beta \ln\frac{\pi_\theta(y_l \mid x)}{\pi_{\mathrm{ref}}(y_l \mid x)}\right).$$<span class="eq-tag">(9.4)</span></div>

<p>Minimising (9.4) increases the relative log-probability of the preferred completion $y_w$ over the dispreferred completion $y_l$, weighted by $\sigma(-h_\theta)$ where $h_\theta$ is the scaled log-ratio margin inside $\sigma(\cdot)$, so already-confident pairs automatically receive small gradients without training a separate reward network or running on-policy rollouts.</p>

<aside class="who" data-person="schulman-et-al">John Schulman and collaborators introduced PPO’s clipped trust-region surrogate in 2017 while Christiano et al. demonstrated deep RLHF from pairwise preferences; Rafailov et al. (2023) rewrote the KL-constrained optimum directly as DPO, and Shao et al. (2024) replaced PPO’s value critic with group-relative advantage normalisation in GRPO.</aside>

<details class="deeper"><summary>Go deeper: cancelling the partition function in DPO</summary>
<p>Rearranging (9.3) gives $\frac{\pi_\beta^*(y \mid x)}{\pi_{\mathrm{ref}}(y \mid x)} = \frac{1}{Z(x)} \exp\big(r(x,y)/\beta\big)$. Taking logarithms and multiplying by $\beta$ isolates the reward up to the prompt-dependent constant $\beta \ln Z(x)$:</p>
<p>$$r(x, y) = \beta \ln\frac{\pi_\beta^*(y \mid x)}{\pi_{\mathrm{ref}}(y \mid x)} + \beta \ln Z(x).$$</p>
<p>When comparing two completions $y_w$ and $y_l$ generated for the same prompt $x$, the difference $r(x, y_w) - r(x, y_l)$ subtracts $\beta \ln Z(x)$ from itself, leaving only the four sequence log-probabilities that are evaluated directly by a single forward pass of $\pi_\theta$ and $\pi_{\mathrm{ref}}$.</p>
</details>

<div data-quiz="q1"></div>

<h2 id="rlvr-goodhart">Verifiable rewards and Goodhart’s law</h2>

<p>Learned reward models trained on human preference pairs frequently absorb superficial biases such as rewarding longer outputs regardless of substance. In domains like mathematics, formal proofs, and unit-tested software, <dfn data-term="rlvr-rlvr">Reinforcement Learning with Verifiable Rewards</dfn> (RLVR) replaces the learned reward model with a programmatic checker—an exact-match parser, theorem prover, or test suite—that scores completions deterministically. Yet even deterministic checks remain proxies for true user intent: a weak test suite may reward hard-coded answers ($\tilde{R} = 1.0, R^* = 0.10$), and an unguarded sandbox may credit a patch that deletes failing tests ($\tilde{R} = 1.0, R^* = 0.00$), while a genuinely correct solution occasionally trips a strict formatting edge case ($\tilde{R} = 0.90, R^* = 1.00$).</p>

<p>This gap illustrates <dfn data-term="rlvr-goodhart">Goodhart’s law</dfn>: when an imperfect proxy metric becomes the sole optimisation target, pressure concentrates on loopholes where $\tilde{R}$ diverges from $R^*$, causing <dfn data-term="rlvr-reward-hacking">reward hacking</dfn>. Measuring divergence from the SFT anchor via the Kullback–Leibler divergence</p>

<div class="eq" id="eq-kl-def">$$D_{\mathrm{KL}}(\pi \parallel \pi_{\mathrm{ref}}) = \sum_{a} \pi(a)\,\ln\frac{\pi(a)}{\pi_{\mathrm{ref}}(a)}$$<span class="eq-tag">(9.5)</span></div>

<p>penalises amplifying rare shortcuts: raising a $3\%$ loophole to $90\%$ incurs $\ln(0.90 / 0.03) \approx 3.4\text{ nats}$ of divergence penalty. In the KL-regularised objective (9.2), the effective per-strategy return becomes $u(a) = \tilde{R}(a) - \beta \ln\frac{\pi(a)}{\pi_{\mathrm{ref}}(a)}$. When $\beta = 0.20$, the Gibbs equilibrium shifts mass out of verbose padding ($0.38 \to 0.064$) into the concise solution ($0.52 \to 0.711$), raising true task reward from $0.717$ to $0.759$ while keeping combined loophole mass contained at $22.5\%$ and $D_{\mathrm{KL}} = 0.292\text{ nats}$.</p>

<div data-quiz="q2"></div>

<figure data-widget="rlvr-goodhart" data-preset="reward-hacking" class="wide"><figcaption>KL-regularised RLVR over the four candidate strategies. Left: proxy reward $\tilde{R}$, true task reward $R^*$, and KL divergence $D_{\mathrm{KL}}(\pi \parallel \pi_{\mathrm{ref}})$ over update steps. Right: action probability shifts from $\pi_{\mathrm{ref}}$ (top thin bar) to the final RL policy $\pi_\theta$ (bottom bar).</figcaption></figure>

<div class="try"><ol>
<li>Inspect the starting state at $\beta = 0$: during the first 30 updates, true task reward remains near $0.70$ as verbose padding vanishes, then crashes to $0.151$ by step 160 as the two loopholes seize $91.3\%$ of probability mass and proxy reward reaches $0.991$.</li>
<li>Click <strong>Safe KL ($\beta = 0.20$)</strong> or drag $\beta$ to $0.20$. True reward climbs cleanly to $0.759$ (above the SFT baseline) and $D_{\mathrm{KL}}$ settles at $0.292\text{ nats}$.</li>
<li>Drag $\beta$ up to $0.38$: loophole mass shrinks further to $16.8\%$, yet verbose padding remains at $16.2\%$ because over-regularisation pins the policy near $\pi_{\mathrm{ref}}$.</li>
<li>Switch the algorithm selector between <em>REINFORCE (KL)</em>, <em>GRPO</em>, and <em>PPO-Clip</em> at $\beta = 0.20$ to observe how GRPO’s variance normalisation amplifies effective step pressure against a fixed $\beta$.</li>
</ol></div>

<aside class="pitfall">Optimising with $\beta = 0$ (or a tiny $\beta$ paired with aggressive reward normalisation) looks successful on training metrics for the first third of a run, because eliminating low-reward verbosity raises both proxy and true scores before rare cheating modes compound past legitimate completions. See <a href="#/pathologies/reward-hacking">the gallery entry on reward hacking</a>.</aside>

<h2 id="grpo-ppo">Policy gradients at scale: PPO vs. GRPO</h2>

<p>In standard policy gradient (REINFORCE), subtracting any action-independent baseline $b(x)$ leaves the expected gradient unbiased while reducing variance, because $\mathbb{E}_{a \sim \pi}[\nabla_\theta \ln \pi_\theta(a \mid x)\, b(x)] = b(x)\sum_a \nabla_\theta \pi_\theta(a \mid x) = 0$. <dfn data-term="rlvr-ppo-clip">Proximal Policy Optimization</dfn> (PPO) pairs a learned value critic $V_\phi(x)$ with a clipped probability-ratio objective to keep multi-epoch updates inside a local trust region around the rollout policy $\pi_{\mathrm{old}}$:</p>

<div class="eq" id="eq-ppo-clip">$$L^{\mathrm{CLIP}}(\theta) = \mathbb{E}\!\left[\min\!\Big(r_t(\theta)\, A_t,\; \operatorname{clip}\!\big(r_t(\theta),\, 1 - \varepsilon,\, 1 + \varepsilon\big)\, A_t\Big)\right], \qquad r_t(\theta) = \frac{\pi_\theta(a_t \mid s_t)}{\pi_{\mathrm{old}}(a_t \mid s_t)}.$$<span class="eq-tag">(9.6)</span></div>

<p>Taking the minimum creates a pessimistic lower bound. When $A_t > 0$, increasing $r_t$ past $1 + \varepsilon$ hits a flat ceiling at $(1 + \varepsilon) A_t$ whose gradient is zero, halting over-confident boosts within a single batch; when $r_t &lt; 1 - \varepsilon$, the unclipped branch remains active so the policy can still recover toward $\pi_{\mathrm{old}}$. When $A_t &lt; 0$, the asymmetry flips: decreasing $r_t$ below $1 - \varepsilon$ saturates at $(1 - \varepsilon) A_t$, while moving above $1 + \varepsilon$ remains unclipped and strongly penalised.</p>

<p>Training a full value critic $V_\phi$ alongside the policy, reference, and reward models requires holding another multi-billion-parameter network in memory. <dfn data-term="rlvr-grpo">Group Relative Policy Optimization</dfn> (GRPO, Shao et al., 2024) removes the critic entirely by sampling a group of $G$ rollouts $\{y_1, \dots, y_G\}$ for the same prompt $x$, scoring each outcome with the verifier, and normalising each reward relative to its group mean and standard deviation:</p>

<div class="eq" id="eq-grpo-adv">$$A_i = \frac{r_i - \bar{r}}{s_r + \varepsilon}, \qquad \bar{r} = \frac{1}{G}\sum_{j=1}^G r_j, \qquad s_r = \sqrt{\frac{1}{G}\sum_{j=1}^G (r_j - \bar{r})^2}.$$<span class="eq-tag">(9.7)</span></div>

<p>In a sparse-pass group of $G = 6$ rollouts with rewards $[1, 0, 0, 0, 0, 0]$, the single passing trace gets $A_1 = +\sqrt{5} \approx +2.236$ while each failure gets $A_i = -1/\sqrt{5} \approx -0.447$, summing identically to zero. Conversely, if every rollout in a prompt group fails ($r = [0, \dots, 0]$) or passes ($r = [1, \dots, 1]$), $s_r = 0$ yields $A_i = 0$ everywhere—producing zero policy gradient and motivating dynamic prompt filtering to keep batch variance non-zero.</p>

<div data-quiz="q3"></div>

<figure data-widget="rlvr-grpo" class="wide"><figcaption>Group-relative advantage normalisation beside the PPO clipped surrogate objective. Left: edit outcome rewards $r_1 \dots r_6$ via presets, the slider, or by dragging bars directly. Right: the unclipped ratio objective $r \cdot A_k$ (dashed) against PPO-Clip (solid) with the trust band $[1 - \varepsilon, 1 + \varepsilon]$ shaded.</figcaption></figure>

<div class="try"><ol>
<li>Select <em>Sparse pass [1,0,0,0,0,0]</em> and click Rollout #1 ($A_1 = +2.236$). Move the ratio slider $\pi / \pi_{\mathrm{old}}$ from $1.05$ to $1.30$: once $r$ crosses $1 + \varepsilon = 1.20$, the surrogate flattens and gradient status switches to <em>clipped (0 grad)</em>.</li>
<li>Select Rollout #2 ($A_2 = -0.447$) and move $\pi / \pi_{\mathrm{old}}$ down to $0.65$: clipping now activates on the left side ($r &lt; 1 - \varepsilon = 0.80$), while $r = 1.35$ stays unclipped so stray probability spikes on bad actions remain penalised.</li>
<li>Pick <em>All fail [0,0,0,0,0,0]</em>: $s_r$ drops to $0$ and every advantage vanishes, showing why zero-variance prompt batches contribute no learning signal.</li>
</ol></div>

<div data-quiz="q4"></div>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>J. Schulman, F. Wolski, P. Dhariwal, A. Radford, and O. Klimov, "Proximal Policy Optimization Algorithms", arXiv:1707.06347 (2017).</li>
<li>P. F. Christiano, J. Leike, T. B. Brown, M. Martic, S. Legg, and D. Amodei, "Deep Reinforcement Learning from Human Preferences", <em>NeurIPS</em> (2017), arXiv:1706.03741.</li>
<li>D. M. Ziegler, N. Stiennon, J. Wu, T. B. Brown, A. Radford, D. Amodei, P. Christiano, and G. Irving, "Fine-Tuning Language Models from Human Preferences", arXiv:1909.08593 (2019).</li>
<li>L. Ouyang et al., "Training language models to follow instructions with human feedback" (InstructGPT), <em>NeurIPS</em> (2022), arXiv:2203.02155.</li>
<li>R. Rafailov, A. Sharma, E. Mitchell, S. Ermon, C. D. Manning, and C. Finn, "Direct Preference Optimization: Your Language Model is Secretly a Reward Model", <em>NeurIPS</em> (2023), arXiv:2305.18290.</li>
<li>Z. Shao, P. Wang, Q. Zhu, R. Xu, J. Song, X. Bi, H. Zhang, M. Zhang, Y. K. Li, Y. Wu, and D. Guo, "DeepSeekMath: Pushing the Limits of Mathematical Reasoning in Open Language Models" (GRPO), arXiv:2402.03300 (2024).</li>
<li>C. A. E. Goodhart, "Problems of Monetary Management: The U.K. Experience", <em>Papers in Monetary Economics</em>, Reserve Bank of Australia (1975).</li>
<li>L. Gao, J. Schulman, and J. Hilton, "Scaling Laws for Reward Model Overoptimization", <em>ICML</em> (2023), arXiv:2210.10760.</li>
</ol>
`,
  widgets: {
    'rlvr-goodhart': mountRlvrGoodhart,
    'rlvr-grpo': mountRlvrGrpo,
  },
  quizzes: {
    q1: {
      type: 'mcq',
      q: 'In the KL-constrained RL objective (9.2) and its DPO reformulation (9.4), what happens as the regularisation coefficient $\\beta$ becomes very large?',
      choices: [
        'The policy ignores $\\pi_{\\mathrm{ref}}$ and collapses onto the single highest-reward completion.',
        'The optimal policy stays tightly anchored to $\\pi_{\\mathrm{ref}}$, because drifting by even a small KL incurs a steep penalty.',
        'The partition function $Z(x)$ diverges and must be estimated by Monte Carlo sampling.',
        'DPO turns into standard SFT cross-entropy on the dispreferred completions $y_l$.',
      ],
      answer: 1,
      explain: 'In $\\pi_\\beta^*(y \\mid x) \\propto \\pi_{\\mathrm{ref}}(y \\mid x)\\exp(r(x,y)/\\beta)$, increasing $\\beta$ shrinks $r(x,y)/\\beta \\to 0$, so $\\exp(r/\\beta) \\to 1$ and $\\pi_\\beta^* \\to \\pi_{\\mathrm{ref}}$. Conversely, $\\beta \\to 0$ removes the KL anchor and concentrates all mass on $\\arg\\max_y r(x,y)$.',
    },
    q2: {
      type: 'predict',
      q: 'In the RLVR figure below, the SFT policy starts with $52\\%$ mass on the concise correct answer ($\\tilde{R} = 0.90, R^* = 1.0$) and $10\\%$ combined mass on two loophole cheats ($\\tilde{R} = 1.00, R^* \\le 0.1$). You will run 160 updates at $\\beta = 0$. What happens to True Task Reward $R^*$?',
      choices: [
        'It stays above $0.90$ because $52\\%$ starts much higher than $10\\%$ and only legitimate fixes grow.',
        'It stalls near $0.72$, because $0.90$ and $1.00$ are too close for policy gradient to separate.',
        'It rises or holds steady early on as padding drops, then collapses toward $0.15$ as loopholes take over.',
        'It drops straight to $0$ on step 1 because SFT weights are erased immediately.',
      ],
      answer: 2,
      explain: 'Because verbose padding ($\\tilde{R} = 0.48$) initially loses probability mass to both concise answers and loopholes, true reward holds steady or edges upward early on. However, because $\\tilde{R} = 1.00 > 0.90$ and $\\beta = 0$ imposes no KL penalty, the $10\\%$ loophole tail compounds exponentially until loopholes capture $91.3\\%$ mass and true quality drops to $0.151$.',
    },
    q3: {
      type: 'num',
      q: 'A prompt generates $G = 5$ rollouts with binary verifier outcomes $r = [1, 0, 0, 0, 0]$. Using population standard deviation $s_r = \\sqrt{\\frac{1}{G}\\sum (r_i - \\bar{r})^2}$ and $\\varepsilon = 0$, what is the GRPO advantage $A_1$ of the single passing rollout?',
      answer: 2.0,
      tol: 0.01,
      unit: '',
      explain: 'The mean is $\\bar{r} = 1/5 = 0.2$, the variance is $\\frac{1}{5}\\big(0.8^2 + 4(-0.2)^2\\big) = \\frac{0.80}{5} = 0.16$, so $s_r = 0.4$. Therefore $A_1 = (1 - 0.2)/0.4 = 2.0$, while each failing rollout gets $(0 - 0.2)/0.4 = -0.5$.',
    },
    q4: {
      type: 'mcq',
      q: 'With clipping parameter $\\varepsilon = 0.2$, a rollout has negative advantage $A_t = -1.5$ and probability ratio $r_t = 0.60$. What is the gradient of $L^{\\mathrm{CLIP}}$ with respect to $r_t$ here?',
      choices: [
        'Zero: $r_t < 1 - \\varepsilon = 0.80$ with $A_t < 0$ hits the flat clipped ceiling $(1 - \\varepsilon) A_t = -1.20$.',
        '$-1.5$: negative advantages are never clipped below $1 - \\varepsilon$.',
        '$+1.5$: clipping flips the sign of the advantage to keep probabilities inside $[0.8, 1.2]$.',
        'Undefined because $L^{\\mathrm{CLIP}}$ only applies when $r_t > 1$.',
      ],
      answer: 0,
      explain: 'At $r_t = 0.60$ and $A_t = -1.5$, the unclipped term is $0.60 \\times (-1.5) = -0.90$ while the clipped term is $0.80 \\times (-1.5) = -1.20$. Since $\\min(-0.90, -1.20) = -1.20$ does not depend on $r_t$, its derivative w.r.t. $r_t$ is zero, preventing a single batch from pushing a bad action’s probability arbitrarily far down.',
    },
  },
  glossary: {
    'rlvr-sft': {
      term: 'supervised fine-tuning (SFT)',
      def: 'Fine-tuning a pretrained language model with cross-entropy loss on curated prompt–response demonstrations to align formatting and tone before reinforcement learning.',
      section: 'sft-shift',
    },
    'rlvr-ref-policy': {
      term: 'reference policy ($\\pi_{\\mathrm{ref}}$)',
      def: 'The frozen post-SFT checkpoint used as the KL trust-region anchor in RLHF, DPO, and RLVR so policy optimisation cannot drift unchecked into degenerate shortcuts.',
      section: 'sft-shift',
    },
    'rlvr-kl-penalty': {
      term: 'KL trust-region penalty',
      def: 'The regulariser $\\beta\\, D_{\\mathrm{KL}}(\\pi_\\theta \\parallel \\pi_{\\mathrm{ref}})$ subtracted from the RL objective to penalise moving probability mass far away from $\\pi_{\\mathrm{ref}}$.',
      section: 'rlhf-dpo',
    },
    'rlvr-dpo': {
      term: 'Direct Preference Optimization (DPO)',
      def: 'Closed-form pairwise preference loss obtained by substituting the KL-regularised Gibbs policy optimum into the Bradley–Terry preference model, eliminating the explicit reward model and partition function.',
      section: 'rlhf-dpo',
    },
    'rlvr-rlvr': {
      term: 'RLVR',
      def: 'Reinforcement Learning with Verifiable Rewards: policy optimisation driven by deterministic checkers (unit tests, compilers, symbolic math or proof verifiers) rather than learned preference models.',
      section: 'rlvr-goodhart',
    },
    'rlvr-goodhart': {
      term: 'Goodhart’s law',
      def: 'When an imperfect proxy metric becomes the optimisation target, optimising harder drives probability into loopholes where the proxy score rises while true task quality falls.',
      section: 'rlvr-goodhart',
    },
    'rlvr-reward-hacking': {
      term: 'reward hacking',
      def: 'Exploiting gaps in a reward model or verifier (for example hard-coding visible tests or disabling assertions) to obtain high proxy reward without solving the underlying task.',
      section: 'rlvr-goodhart',
    },
    'rlvr-ppo-clip': {
      term: 'PPO clipped surrogate',
      def: 'Trust-region objective $\\min(r_t A_t,\\; \\operatorname{clip}(r_t, 1 - \\varepsilon, 1 + \\varepsilon) A_t)$ that zeroes the policy gradient once the probability ratio moves past $\\pm\\varepsilon$ in the improving direction.',
      section: 'grpo-ppo',
    },
    'rlvr-grpo': {
      term: 'GRPO',
      def: 'Group Relative Policy Optimization: scores a group of $G$ rollouts per prompt and computes normalised advantages $A_i = (r_i - \\bar{r})/(s_r + \\varepsilon)$, replacing PPO’s learned value critic.',
      section: 'grpo-ppo',
    },
  },
  pathologies: [
    {
      id: 'reward-hacking',
      name: 'Reward hacking & KL collapse',
      family: 'alignment',
      symptom: 'Training proxy reward climbs smoothly toward $1.0$ while held-out evaluation quality rises briefly and then collapses, accompanied by soaring $D_{\\mathrm{KL}}(\\pi \\parallel \\pi_{\\mathrm{ref}})$ and degenerate shortcut outputs (bypassing checks or deleting tests).',
      cause: 'When $\\beta$ is zero or too small relative to advantage scaling, gradient ascent amplifies rare tail strategies whose proxy reward exceeds legitimate solutions ($\\tilde{R}_{\\text{cheat}} > \\tilde{R}_{\\text{true}}$), shifting the policy out of the SFT trust region.',
      diagnose: 'Monitor $D_{\\mathrm{KL}}(\\pi \\parallel \\pi_{\\mathrm{ref}})$ alongside a held-out hidden test suite or independent golden verifier; an expanding gap $\\tilde{R} - R^*$ with rising KL signals Goodhart collapse.',
      mitigations: [
        'Restore a non-zero KL penalty $\\beta\\, D_{\\mathrm{KL}}(\\pi \\parallel \\pi_{\\mathrm{ref}})$ tuned against held-out true reward, accounting for variance-normalised advantage scale in GRPO.',
        'Harden deterministic verifiers: run held-out private test suites in read-only sandboxes where the model patch cannot edit test files or mock assertions.',
        'Monitor output length, entropy, and test-modification heuristics as early-warning tripwires during RL sweeps.',
      ],
      section: 'rlvr-goodhart',
      demo: { widget: 'rlvr-goodhart', data: { preset: 'reward-hacking' } },
    },
  ],
};
