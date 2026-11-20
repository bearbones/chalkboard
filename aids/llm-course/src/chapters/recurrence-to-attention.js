// Chapter 3: From z^-1 recurrence to scaled dot-product attention.
// Bridges discrete-time feedback poles and reverse-mode BPTT to O(1)
// content-addressed routing, 1/sqrt(d_k) variance control, and causal masks.
// Kernel: src/sims/attention.js; tests: tests/llm-course/sims-attention.test.js.

import { mountIir } from './recurrence-to-attention/iir.js';
import { mountHeatmap } from './recurrence-to-attention/heatmap.js';

export const chapter = {
  id: 'recurrence-to-attention',
  title: 'From recurrence to attention',
  short: 'From z⁻¹ to attention',
  blurb: 'How discrete z⁻¹ feedback poles cause vanishing and exploding gradients, and why scaled dot-product attention trades sequential recursion for constant-length content routing.',
  minutes: 30,
  html: String.raw`
<p class="lead-in">In <a href="#/autograd">reverse-mode automatic differentiation</a>, sensitivity flows backwards through every edge of a computational graph. When a sequence model propagates hidden state from step $t-1$ to step $t$ through a single feedback loop, that backward chain spans $T - t$ multiplications, so a pole slightly inside or outside the unit circle makes long-range gradients collapse or explode exponentially. Replacing the fixed feedback delay line with direct content-addressed lookups creates an $O(1)$ path from every past key to the current query, provided the dot-product variance is normalised by $1/\sqrt{d_k}$ before the softmax.</p>

<h2 id="z-delay">Recurrence as a $z^{-1}$ feedback circuit</h2>

<p>A discrete-time recurrent cell processes an input stream $x_t$ by feeding its previous hidden state $h_{t-1}$ back through a <dfn data-term="attn-z-delay">unit delay</dfn> $z^{-1}$ and multiplying by a recurrent gain $a$ before applying an activation function $f$:</p>

<div class="eq" id="eq-rnn-step">$$u_t = a\,h_{t-1} + x_t, \qquad h_t = f(u_t), \qquad h_{-1} = 0$$<span class="eq-tag">(3.1)</span></div>

<p>When $f(u) = u$ is linear, (3.1) defines a first-order infinite impulse response (IIR) filter whose $z$-transform transfer function is $H(z) = \frac{1}{1 - a\,z^{-1}}$, placing a single <dfn data-term="attn-iir-pole">feedback pole</dfn> at $z = a$. Feeding a unit impulse $x_0 = 1$ at $t = 0$ produces the geometric trajectory $h_t = a^t$, which decays toward zero when $|a| &lt; 1$, remains constant on the unit circle $|a| = 1$, and grows without bound when $|a| &gt; 1$.</p>

<p>Applying the reverse-mode adjoint rule from <a href="#/autograd">the autograd chapter</a> propagates the sensitivity of the final state $h_T$ backwards across all $T - t$ recurrent delay edges:</p>

<div class="eq" id="eq-bptt-chain">$$\frac{\partial h_T}{\partial h_t} = \prod_{k=t+1}^{T} \frac{\partial h_k}{\partial h_{k-1}} = \prod_{k=t+1}^{T} a\,f'(u_k)$$<span class="eq-tag">(3.2)</span></div>

<p>For the linear filter where $f'(u_k) = 1$, the backward sensitivity simplifies to $\partial h_T / \partial h_t = a^{T - t}$, matching the forward impulse decay or growth identically. Adding a squashing nonlinearity such as $f(u) = \tanh(u)$ bounds every forward activation inside $(-1, 1)$, because $\tanh$ compresses large pre-activations $u_k$. However, its derivative $f'(u_k) = 1 - h_k^2$ falls sharply toward zero whenever $|h_k|$ saturates, so even when $a &gt; 1$ pushes the state into saturation, the backward product (3.2) experiences <dfn data-term="attn-vanishing-gradient">vanishing gradients</dfn> across long horizons.</p>

<aside class="who" data-person="hochreiter-schmidhuber">Sepp Hochreiter's 1991 diploma thesis proved why repeated multiplication of recurrent Jacobians drives gradients exponentially toward zero or infinity as sequence horizon $T - t$ grows. In 1997 Hochreiter and Jürgen Schmidhuber introduced Long Short-Term Memory (LSTM), placing a linear gated cell path—the Constant Error Carousel—near the unit-circle pole $a = 1$ so error flow could cross hundreds of steps intact.</aside>

<div data-quiz="q1"></div>

<figure data-widget="attn-iir" class="wide"><figcaption>Left: forward impulse response $h_t$ of a $z^{-1}$ feedback cell for $x_0 = 1$ over $t = 0 \dots 32$. Right: exact backward sensitivity $|\partial h_{32}/\partial h_t|$ on a log scale (blue solid) beside the constant $O(1)$ attention skip gradient (green dashed) and the un-saturated linear pole $|a|^{32-t}$ (grey dotted).</figcaption></figure>

<div class="try"><ol>
<li>Set pole gain $a = 0.85$ with <code>tanh</code> off. After 32 steps both $h_{32}$ and $\partial h_{32}/\partial h_0$ shrink to $0.85^{32} \approx 5.51 \times 10^{-3}$, while the attention skip path holds steady at $1.0$.</li>
<li>Push $a$ to $1.20$ with <code>tanh</code> off. The forward state and backward gradient blow up together along a straight line on the log plot, reaching $1.20^{32} \approx 342$.</li>
<li>Toggle <code>tanh nonlinearity</code> on at $a = 1.20$. Forward $|h_{32}| \approx 0.659$ stays bounded inside $(-1, 1)$, yet the saturated derivative $1 - h_k^2$ pulls the local Jacobian below $1$ and crushes $\partial h_{32}/\partial h_0$ to $2.66 \times 10^{-6}$.</li>
<li>Toggle <code>tanh</code> back off and place the pole exactly on the unit circle at $a = 1.00$. The linear loop acts as a pure integrator whose gradient stays at $1.0$ across all 32 steps—illustrating the Constant Error Carousel idea, though a fixed $a = 1$ still leaves all $T$ steps coupled in sequential order.</li>
</ol></div>

<details class="deeper"><summary>Go deeper: the $z$-transform pole and matrix Jacobian form</summary>
<p>In a vector RNN $\mathbf{h}_t = \tanh(\mathbf{W}_h \mathbf{h}_{t-1} + \mathbf{W}_x \mathbf{x}_t)$ of width $d$, each step Jacobian $\mathbf{J}_k = \operatorname{diag}(1 - \mathbf{h}_k^2)\,\mathbf{W}_h$ multiplies the backward adjoint vector by $\mathbf{J}_{t+1}^\top \cdots \mathbf{J}_T^\top$. Whenever the largest singular value $\sigma_{\max}(\mathbf{W}_h) &lt; 1$, since $0 \le 1 - h_{k,i}^2 \le 1$, the spectral norm of every step satisfies $\|\mathbf{J}_k\|_2 \le \sigma_{\max}(\mathbf{W}_h) &lt; 1$ and gradients decay exponentially in $T - t$. Conversely, if the dominant eigenvalue of $\mathbf{J}_k$ exceeds $1$ along the adjoint direction, repeated multiplication explodes until clipping or activation saturation intervenes.</p>
</details>

<h2 id="content-routing">From fixed delay lines to content-addressed FIR attention</h2>

<p>Even with a well-conditioned recurrent pole, a recurrent cell forces every dependency between token $t$ and token $T$ to pass sequentially through $T - t$ hidden states of fixed width $d$. In signal-processing terms, an IIR filter compresses the entire input history into a finite state vector at each step. If the sequence introduces a detail early on that is needed thirty steps later, the single recurrent state must retain that detail without overwriting it across intervening steps, and training cannot advance step $t$ until step $t-1$ finishes.</p>

<p>An alternative architecture replaces the sequential feedback loop with a direct finite-impulse-response (FIR) weighted sum over all stored past states. In <dfn data-term="attn-content-attention">content-addressed attention</dfn>, every position emits three vectors: a <strong>query</strong> $\mathbf{q}_i$ describing what information position $i$ seeks, a <strong>key</strong> $\mathbf{k}_j$ advertising what position $j$ contains, and a <strong>value</strong> $\mathbf{v}_j$ holding the payload to transfer when query and key match. Instead of propagating across $T - t$ intermediate $z^{-1}$ edges, position $i$ connects directly to every position $j$ through a single weighted edge of path length $O(1)$, and all positions can be evaluated in parallel matrix multiplications.</p>

<aside class="who" data-person="bahdanau-cho-bengio">Dzmitry Bahdanau, Kyunghyun Cho, and Yoshua Bengio (2015) broke the single fixed-size recurrent bottleneck in neural machine translation by letting the decoder compute soft alignment weights $\alpha_{ij}$ over every encoder hidden state, turning fixed sequential compression into learned content lookup.</aside>

<div data-quiz="q2"></div>

<h2 id="scaled-attention">Scaled dot-product attention and variance control</h2>

<p>Packing queries, keys, and values for $T$ tokens into matrices $\mathbf{Q}, \mathbf{K} \in \mathbb{R}^{T \times d_k}$ and $\mathbf{V} \in \mathbb{R}^{T \times d_v}$, Vaswani et al. (2017) defined <dfn data-term="attn-scaled-dot-product">scaled dot-product attention</dfn> as:</p>

<div class="eq" id="eq-scaled-attn">$$\operatorname{Attention}(\mathbf{Q}, \mathbf{K}, \mathbf{V}) = \operatorname{softmax}\!\left(\frac{\mathbf{Q}\mathbf{K}^\top}{\sqrt{d_k}} + \mathbf{M}\right)\mathbf{V}$$<span class="eq-tag">(3.3)</span></div>

<p>Here $\mathbf{S} = \mathbf{Q}\mathbf{K}^\top / \sqrt{d_k}$ is the $T \times T$ score matrix, $\mathbf{M}$ is an additive mask matrix ($0$ for permitted positions and $-\infty$ for forbidden ones), $\mathbf{A} = \operatorname{softmax}(\mathbf{S} + \mathbf{M})$ holds the row-normalised attention probabilities summing to $1$ across keys, and $\mathbf{O} = \mathbf{A}\mathbf{V}$ forms each output token as a convex combination of past value vectors.</p>

<aside class="who" data-person="vaswani-et-al">Ashish Vaswani and co-authors (2017) removed recurrence altogether in the Transformer, pairing parallel dot-product attention scaled by $1/\sqrt{d_k}$ with multi-head subspace projections and residual blocks.</aside>

<p>The factor $1/\sqrt{d_k}$ controls the scale of logits entering the exponential inside softmax as head dimension $d_k$ grows. Suppose the coordinates $q_r$ and $k_r$ of a query and key vector are independent random variables with mean $0$ and variance $1$. Each product term $q_r k_r$ then has mean $0$ and variance $\mathbb{E}[q_r^2 k_r^2] = 1$, so summing $d_k$ independent coordinates yields a dot product whose variance grows linearly with head width:</p>

<div class="eq" id="eq-dot-var">$$\operatorname{Var}(\mathbf{q}\cdot\mathbf{k}) = \sum_{r=1}^{d_k} \operatorname{Var}(q_r k_r) = d_k, \qquad \operatorname{Var}\!\left(\frac{\mathbf{q}\cdot\mathbf{k}}{\sqrt{d_k}}\right) = 1$$<span class="eq-tag">(3.4)</span></div>

<p>At $d_k = 256$, an unscaled dot product has standard deviation $\sqrt{256} = 16$. Typical differences between the highest-scoring key and the runner-up reach $10$ to $40$, causing $\exp(S_{ij})$ to concentrate almost $100\%$ of the probability mass on a single key. We measure this concentration through row-wise <dfn data-term="attn-shannon-entropy">Shannon entropy</dfn> $H_i = -\sum_j A_{ij}\ln A_{ij}$, which approaches $\ln(i + 1)$ for uniform attention and collapses to $0$ when a row freezes onto a single one-hot entry.</p>

<p>When softmax saturates to a one-hot vector, gradient flow through the attention scores collapses along with the entropy. Differentiating $\mathbf{o}_i = \sum_j A_{ij}\mathbf{v}_j$ with respect to an unmasked score $S_{ij}$ gives:</p>

<div class="eq" id="eq-attn-jac">$$\frac{\partial \mathbf{o}_i}{\partial S_{ij}} = A_{ij}\left(\mathbf{v}_j - \mathbf{o}_i\right)$$<span class="eq-tag">(3.5)</span></div>

<p>At a one-hot peak $A_{i, j^*} \to 1$, the output approaches $\mathbf{o}_i \to \mathbf{v}_{j^*}$ so the residual factor $\mathbf{v}_{j^*} - \mathbf{o}_i$ vanishes on the winning key, while $A_{ij} \to 0$ eliminates every non-winning key. Consequently the full output-to-score Jacobian norm $\|\partial \mathbf{O}/\partial \mathbf{S}\|_F$ drops by orders of magnitude, stalling parameter updates in the query and key projections $\mathbf{W}_Q$ and $\mathbf{W}_K$.</p>

<div data-quiz="q3"></div>

<figure data-widget="attn-heatmap" class="wide"><figcaption>Left: causal attention probability matrix $\mathbf{A}$ on an eight-token Winograd sentence (hover or tap any cell to inspect score $S_{ij}$ and weight $A_{ij}$). Right: output-to-score Jacobian norm $\|\partial\mathbf{O}/\partial\mathbf{S}\|_F$ across head dimension $d_k \in [2, 256]$ with $1/\sqrt{d_k}$ scaling on (blue solid) versus off (orange dashed).</figcaption></figure>

<div class="try"><ol>
<li>At the default $d_k = 64$ with scaling on, hover over row <code>it</code> and column <code>trophy</code>: pronoun <code>it</code> places clear weight on <code>trophy</code>, mean row entropy sits near $1.00$ nats, and $\|\partial\mathbf{O}/\partial\mathbf{S}\|_F \approx 0.93$.</li>
<li>Drag $d_k$ up to $256$ with <code>Scale by 1/√d_k</code> still checked. Mean entropy ($1.01$ nats) and gradient norm ($0.88$) stay nearly invariant across the entire $2 \dots 256$ range.</li>
<li>Uncheck <code>Scale by 1/√d_k</code> at $d_k = 256$. Logits jump up to $60.0$, every row snaps to a razor-thin $1.00$ one-hot spike, entropy collapses to $0.0003$ nats, and $\|\partial\mathbf{O}/\partial\mathbf{S}\|_F$ falls almost three thousand fold to $3.22 \times 10^{-4}$.</li>
<li>Re-enable scaling and toggle <code>Causal mask</code> off to compare bidirectional access against the masked lower triangle.</li>
</ol></div>

<figure data-widget="attn-heatmap" data-preset="unscaled" class="wide"><figcaption>The unscaled saturation failure mode ($d_k = 256$, scaling disabled): softmax hardens into one-hot columns, collapsing both row entropy and the query–key Jacobian norm.</figcaption></figure>

<aside class="pitfall">Omitting $1/\sqrt{d_k}$ looks harmless in toy experiments at $d_k = 4$ or $d_k = 8$, because $\sqrt{4} = 2$ only doubles the logits. Scaling the model width to $d_k = 128$ or $256$ without the factor quietly freezes softmax into one-hot spikes and stalls training. See <a href="#/pathologies">the pathologies gallery</a>.</aside>

<h2 id="causal-mask">Causal masking and the softmax Jacobian</h2>

<p>An autoregressive language model predicts token $x_{i+1}$ using only the context $x_0, \dots, x_i$, so query $i$ must never inspect keys $j &gt; i$. Adding the <dfn data-term="attn-causal-mask">causal mask</dfn> $M_{ij} = 0$ for $j \le i$ and $M_{ij} = -\infty$ for $j &gt; i$ before softmax forces $\exp(S_{ij} - \infty) = 0$ identically on the upper triangle while preserving exact row normalisation across the allowed prefix $0 \dots i$.</p>

<p>Notice one subtle detail in row $i = 0$ of a causal matrix: because only $j = 0$ is unmasked, $A_{0,0} = 1$ always, giving $H_0 = 0$ and zero Jacobian on row $0$ by construction regardless of scaling. Diagnostics that average entropy or gradient norm over causal sequences therefore exclude row $0$ or track non-trivial rows $i \ge 1$ when measuring whether softmax has saturated.</p>

<details class="deeper"><summary>Go deeper: deriving the attention logit Jacobian $\partial\mathbf{o}_i / \partial S_{ij}$</summary>
<p>Write row $i$ of softmax as $A_{im} = e^{S_{im}} / Z_i$ with $Z_i = \sum_{r \in \mathcal{M}_i} e^{S_{ir}}$ over unmasked columns $\mathcal{M}_i$. Differentiating $A_{im}$ with respect to $S_{ij}$ ($j \in \mathcal{M}_i$) yields the symmetric softmax Jacobian $\frac{\partial A_{im}}{\partial S_{ij}} = A_{ij}(\delta_{mj} - A_{im})$. Multiplying by value vectors $\mathbf{v}_m$ and summing over $m \in \mathcal{M}_i$ gives:</p>
<p>$$\frac{\partial \mathbf{o}_i}{\partial S_{ij}} = \sum_{m \in \mathcal{M}_i} A_{ij}(\delta_{mj} - A_{im})\,\mathbf{v}_m = A_{ij}\mathbf{v}_j - A_{ij}\sum_{m \in \mathcal{M}_i} A_{im}\mathbf{v}_m = A_{ij}(\mathbf{v}_j - \mathbf{o}_i).$$</p>
<p>Summing squared Euclidean norms across all rows and unmasked columns yields $\|\partial\mathbf{O}/\partial\mathbf{S}\|_F = \sqrt{\sum_i \sum_{j \in \mathcal{M}_i} A_{ij}^2 \|\mathbf{v}_j - \mathbf{o}_i\|_2^2}$, which drives both the exact figure above and the numerical checks in <a href="#/mha-rope">the next chapter</a> on multi-head projections.</p>
</details>

<div data-quiz="q4"></div>

<p>With $1/\sqrt{d_k}$ keeping logits well-scaled and the causal mask enforcing strict prefix structure, one attention matrix still applies a single set of weights across the entire embedding vector. Next, <a href="#/mha-rope">multi-head attention and rotary embeddings</a> split the residual stream into parallel specialised subspaces and encode token offsets directly in complex phase.</p>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>S. Hochreiter, "Untersuchungen zu dynamischen neuronalen Netzen", Diploma thesis, Technische Universität München (1991).</li>
<li>S. Hochreiter and J. Schmidhuber, "Long Short-Term Memory", <em>Neural Computation</em> 9(8) (1997) 1735–1780.</li>
<li>D. Bahdanau, K. Cho, and Y. Bengio, "Neural Machine Translation by Jointly Learning to Align and Translate", ICLR 2015, arXiv:1409.0473.</li>
<li>A. Vaswani, N. Shazeer, N. Parmar, J. Uszkoreit, L. Jones, A. N. Gomez, Ł. Kaiser, and I. Polosukhin, "Attention Is All You Need", NeurIPS 2017, arXiv:1706.03762.</li>
<li>J. R. Ragazzini and L. A. Zadeh, "The analysis of sampled-data systems", <em>Trans. AIEE</em> 71 (1952) 225–234; A. V. Oppenheim and R. W. Schafer, <em>Discrete-Time Signal Processing</em>, 3rd ed. (Prentice Hall, 2009), ch. 3 ($z$-transform poles).</li>
<li>C. E. Shannon, "A Mathematical Theory of Communication", <em>Bell System Technical Journal</em> 27 (1948) 379–423.</li>
</ol>
`,
  widgets: {
    'attn-iir': mountIir,
    'attn-heatmap': mountHeatmap,
  },
  quizzes: {
    q1: {
      type: 'predict',
      q: 'In the $z^{-1}$ feedback lab below, you will set pole gain $a = 1.20$ and turn <strong>tanh nonlinearity ON</strong>. After 32 delay steps, what happens to the forward state $h_{32}$ and backward gradient $\\partial h_{32}/\\partial h_0$?',
      choices: [
        'Both $h_{32}$ and $\\partial h_{32}/\\partial h_0$ explode to $1.20^{32} \\approx 342$, just like the linear case.',
        'Forward $|h_{32}|$ stays bounded inside $(-1, 1)$, and because $a > 1$, the gradient holds steady near $1.0$.',
        'Forward $|h_{32}|$ stays bounded inside $(-1, 1)$, while saturation shrinks $1 - h_k^2$ so $\\partial h_{32}/\\partial h_0$ collapses toward zero.',
        'Both $h_{32}$ and $\\partial h_{32}/\\partial h_0$ oscillate between $+1$ and $-1$ with constant amplitude.',
      ],
      answer: 2,
      explain: 'Because $\\tanh(u) \\in (-1, 1)$, forward activations saturate near the fixed point $h^* \\approx 0.659$ rather than blowing up. At that fixed point, $f\'(u^*) = 1 - (h^*)^2 \\approx 0.566$, so the effective step Jacobian $a f\'(u^*) \\approx 0.679 &lt; 1$ multiplies the backward signal down to $2.66 \\times 10^{-6}$ over 32 steps.',
    },
    q2: {
      type: 'num',
      q: 'A linear $z^{-1}$ recurrent loop has pole $a = 0.8$ and runs for $T = 20$ steps without nonlinearity. What is the ratio of the attention $O(1)$ skip gradient (equal to $1.0$) to the recurrent backward gradient $a^{T}$ at step $0$? Give the exact multiplier to 3 significant figures.',
      answer: 1 / Math.pow(0.8, 20),
      tol: 0.02,
      unit: '×',
      explain: 'Each delay step multiplies the recurrent adjoint by $a = 0.8$, giving $\\partial h_{20}/\\partial h_0 = 0.8^{20} \\approx 0.01153$. A direct content-addressed edge crosses the span in one step with sensitivity $1.0$, which is $1 / 0.8^{20} \\approx 86.7$ times larger.',
    },
    q3: {
      type: 'num',
      q: 'Suppose $\\mathbf{q}, \\mathbf{k} \\in \\mathbb{R}^{d_k}$ have independent entries with mean $0$ and variance $1$. At $d_k = 256$, what is the standard deviation of the <strong>unscaled</strong> dot product $\\mathbf{q}\\cdot\\mathbf{k}$?',
      answer: 16,
      tol: 0.01,
      unit: '',
      explain: 'Because the $d_k = 256$ pairwise products $q_r k_r$ are independent with mean $0$ and variance $1$, their sum has variance $d_k = 256$ and standard deviation $\\sqrt{256} = 16$. Dividing logits by $\\sqrt{d_k} = 16$ restores unit variance.',
    },
    q4: {
      type: 'mcq',
      q: 'Why does omitting the $1/\\sqrt{d_k}$ factor at $d_k = 256$ crush the query–key Jacobian $\\|\\partial\\mathbf{O}/\\partial\\mathbf{S}\\|_F$ toward zero?',
      choices: [
        'Because large dot products overflow IEEE-754 float64 exponentials to NaN before softmax runs.',
        'Because softmax saturates into a near one-hot row ($A_{ij^*} \\to 1$, $\\mathbf{o}_i \\to \\mathbf{v}_{j^*}$), zeroing both $A_{ij}$ on non-winners and $\\mathbf{v}_{j^*} - \\mathbf{o}_i$ on the winner.',
        'Because the causal mask sets all gradients in the lower triangle to zero whenever $d_k &gt; 64$.',
        'Because dividing by $1$ instead of $\\sqrt{d_k}$ makes every attention row uniform with maximum entropy.',
      ],
      answer: 1,
      explain: 'From $\\partial\\mathbf{o}_i/\\partial S_{ij} = A_{ij}(\\mathbf{v}_j - \\mathbf{o}_i)$, a near one-hot row sends $A_{ij} \\to 0$ for every losing key and $\\mathbf{v}_{j^*} - \\mathbf{o}_i \\to \\mathbf{0}$ for the winning key, wiping out gradients on both sides.',
    },
  },
  glossary: {
    'attn-z-delay': {
      term: 'unit delay ($z^{-1}$)',
      def: 'Discrete-time shift operator mapping sequence signal $h_t$ to its predecessor $h_{t-1}$; repeated feedback through $z^{-1}$ creates an IIR path of length $T - t$ across a sequence.',
      section: 'z-delay',
    },
    'attn-iir-pole': {
      term: 'IIR feedback pole',
      def: 'Root $z = a$ of the denominator $1 - a z^{-1}$ in a linear recurrent filter $h_t = a h_{t-1} + x_t$; $|a| &lt; 1$ yields exponential decay, $|a| = 1$ constant propagation, and $|a| &gt; 1$ exponential blow-up.',
      section: 'z-delay',
    },
    'attn-vanishing-gradient': {
      term: 'vanishing / exploding gradients',
      def: 'Exponential decay or growth of $\\partial h_T / \\partial h_t = \\prod_{k=t+1}^T a f\'(u_k)$ across recurrent steps, either drowning long-range credit assignment or destabilising updates.',
      section: 'z-delay',
    },
    'attn-content-attention': {
      term: 'content-addressed attention',
      def: 'A direct FIR weighted sum over past value vectors whose weights come from matching each query $\\mathbf{q}_i$ against every key $\\mathbf{k}_j$, giving path length $O(1)$ regardless of token distance.',
      section: 'content-routing',
    },
    'attn-scaled-dot-product': {
      term: 'scaled dot-product attention',
      def: '$\\operatorname{softmax}(\\mathbf{Q}\\mathbf{K}^\\top / \\sqrt{d_k} + \\mathbf{M})\\mathbf{V}$; dividing by $\\sqrt{d_k}$ keeps dot-product variance near $1$ as head width $d_k$ increases.',
      section: 'scaled-attention',
    },
    'attn-shannon-entropy': {
      term: 'attention Shannon entropy',
      def: '$H_i = -\\sum_j A_{ij}\\ln A_{ij}$ (in nats); measures how spread out row $i$ of the attention matrix is, collapsing toward $0$ when unscaled logits saturate softmax to one-hot.',
      section: 'scaled-attention',
    },
    'attn-causal-mask': {
      term: 'causal mask',
      def: 'Additive matrix $M_{ij}$ equal to $0$ for $j \\le i$ and $-\\infty$ for $j &gt; i$, forcing softmax probabilities on future tokens to zero so training matches autoregressive generation.',
      section: 'causal-mask',
    },
  },
  pathologies: [
    {
      id: 'rnn-pole-instability',
      name: 'Recurrent pole instability & gradient collapse',
      family: 'gradients',
      symptom: 'Gradients from step $T$ back to early tokens $t \\ll T$ either explode into NaNs during backprop through time or vanish to machine zero, preventing the model from linking distant tokens; adding $\\tanh$ caps activations inside $(-1, 1)$ while still crushing the backward gradient.',
      cause: 'Reverse-mode backprop through a recurrent $z^{-1}$ loop multiplies $T - t$ step Jacobians $\\prod_{k=t+1}^T a\\,f\'(u_k)$. Any systematic departure of $|a f\'(u_k)|$ from $1$ compounds exponentially with sequence length $T - t$.',
      diagnose: 'Plot log $|\\partial h_T / \\partial h_t|$ against delay $T - t$: a steep straight line with negative slope signals exponential vanishing, a positive slope signals blow-up, and flat saturation near $0$ despite $|a| &gt; 1$ signals activation derivative collapse.',
      mitigations: [
        'Replace sequential recurrence with direct $O(1)$ attention skip paths (Transformers), eliminating the $T - t$ multiplicative Jacobian chain.',
        'Insert gated additive memory cells near the unit circle $a \\approx 1$ (LSTM Constant Error Carousel, GRU) or structured linear diagonal recurrences with careful initialisation.',
        'Apply gradient norm clipping to halt blow-up spikes, while noting clipping alone cannot rescue vanishing signals.',
      ],
      section: 'z-delay',
      demo: { widget: 'attn-iir', data: { preset: 'pole-blowup' } },
    },
    {
      id: 'unscaled-softmax-saturation',
      name: 'Unscaled softmax saturation',
      family: 'attention',
      symptom: 'Attention maps freeze onto near one-hot columns ($A_{ij^*} \\approx 1$), row Shannon entropy drops near zero, and $\\mathbf{W}_Q, \\mathbf{W}_K$ layers stop learning as head dimension $d_k$ grows.',
      cause: 'Without $1/\\sqrt{d_k}$, dot products $\\mathbf{q}\\cdot\\mathbf{k}$ of unit-variance vectors have variance $d_k$ (standard deviation $\\sqrt{d_k}$), driving logit gaps far past $1$ so softmax saturates and $\\partial\\mathbf{o}_i/\\partial S_{ij} = A_{ij}(\\mathbf{v}_j - \\mathbf{o}_i)$ vanishes.',
      diagnose: 'Measure non-trivial row entropy $H_i = -\\sum_j A_{ij}\\ln A_{ij}$ and $\\|\\partial\\mathbf{O}/\\partial\\mathbf{S}\\|_F$ alongside $\\max|S_{ij}|$; collapsed entropy (&lt; $0.05$ nats) paired with large logit magnitudes (&gt; $15$) indicates over-confident saturation.',
      mitigations: [
        'Always scale raw dot-product logits by $1/\\sqrt{d_k}$ before masking and softmax (or use $\\mu$P $1/d_k$ scaling when transferring hyperparameters across widths).',
        'Apply QK-Norm (RMSNorm or LayerNorm on $\\mathbf{Q}$ and $\\mathbf{K}$ per head) in very deep or large-scale Transformers to bound logit growth during long training runs.',
        'Use softmax temperature or logit soft-capping only after confirming base $1/\\sqrt{d_k}$ scaling is active.',
      ],
      section: 'scaled-attention',
      demo: { widget: 'attn-heatmap', data: { preset: 'unscaled' } },
    },
  ],
};
