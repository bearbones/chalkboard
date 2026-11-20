// Chapter 4: Multi-Head Attention (MHA), Causal Masking, and Rotary Position
// Embeddings (RoPE).
// Kernel: src/sims/rope.js; tests: tests/llm-course/sims-rope.test.js.

import { mountMhaCausal } from './mha-rope/causal.js';
import { mountRopePhasors } from './mha-rope/phasors.js';

export const chapter = {
  id: 'mha-rope',
  title: 'Multi-head attention and rotary embeddings',
  short: 'MHA & RoPE',
  blurb: 'Splitting residual width into parallel subspace heads, enforcing autoregressive prefix invariance with causal masks, and encoding relative token offsets as complex-plane rotations.',
  minutes: 30,
  html: String.raw`
<p class="lead-in">In <a href="#/recurrence-to-attention">the previous chapter</a>, single-head attention produced one probability matrix $\mathbf{A}$ across the entire sequence. Yet a single token often needs to track multiple relationships at once—matching the previous token, linking an argument to a function header, and balancing nested brackets—and pure dot products have no awareness of token order. Multi-head attention splits the residual stream into $H$ parallel subspaces so specialised heads run side by side, while causal masking guarantees prefix invariance and Rotary Position Embeddings (RoPE) turn relative distance $m - n$ into complex-plane phase shifts.</p>

<h2 id="multi-head">Multi-head attention: parallel subspace specialists</h2>

<p>A single attention map averages all $d$ feature dimensions into one scalar similarity score per token pair, forcing every syntactic and semantic cue to compete for the same weights. <dfn data-term="rope-multi-head">Multi-head attention (MHA)</dfn> resolves this bottleneck by projecting the $T \times d$ hidden activations into $H$ smaller <dfn data-term="rope-subspace">head subspaces</dfn> of dimension $d_h = d / H$:</p>

<div class="eq" id="eq-mha">$$\mathbf{O}_h = \operatorname{Attention}\!\left(\mathbf{X}\mathbf{W}_Q^{(h)},\, \mathbf{X}\mathbf{W}_K^{(h)},\, \mathbf{X}\mathbf{W}_V^{(h)}\right), \qquad \operatorname{MHA}(\mathbf{X}) = \operatorname{Concat}(\mathbf{O}_1, \dots, \mathbf{O}_H)\,\mathbf{W}_O$$<span class="eq-tag">(4.1)</span></div>

<p>Here each per-head projection matrix $\mathbf{W}_Q^{(h)}, \mathbf{W}_K^{(h)}, \mathbf{W}_V^{(h)} \in \mathbb{R}^{d \times d_h}$ extracts a $d_h$-dimensional slice, scaled dot-product attention runs independently inside each head using $1/\sqrt{d_h}$, and the concatenated $T \times (H d_h) = T \times d$ matrix is mixed back into the residual stream by $\mathbf{W}_O \in \mathbb{R}^{d \times d}$.</p>

<p>Factoring width $d$ into $H$ heads leaves the parameter count and linear-projection FLOPs identical to single-head attention at the same $d$. Storing all $H$ query projections side by side forms a single $d \times d$ matrix $\mathbf{W}_Q = [\mathbf{W}_Q^{(1)} \mid \dots \mid \mathbf{W}_Q^{(H)}]$, so the four linear projections $\mathbf{W}_Q, \mathbf{W}_K, \mathbf{W}_V, \mathbf{W}_O$ require $4d^2$ parameters and $8Td^2$ multiply–add FLOPs regardless of $H$, while each head learns its own distinct routing pattern.</p>

<aside class="who" data-person="vaswani-et-al">Vaswani et al. (2017) introduced multi-head projections ($H = 8$, $d_h = 64$, $d = 512$) so that attention layers could attend simultaneously to information from different representation subspaces at different positions without multiplying linear projection cost.</aside>

<div data-quiz="q1"></div>

<h2 id="causal-masking">Causal masking and autoregressive invariance</h2>

<p>During parallel training, all $T$ tokens of a sequence sit in memory at once, so every head can compute its full $T \times T$ score matrix $\mathbf{Q}_h \mathbf{K}_h^\top / \sqrt{d_h}$ in a single matrix multiply. At autoregressive inference time, however, token $i$ is generated when only prefix tokens $0 \dots i$ exist. Setting the upper triangle ($j &gt; i$) of each head's score matrix to $-\infty$ enforces <dfn data-term="rope-prefix-invariance">autoregressive prefix invariance</dfn>: row $i$ of the parallel training pass produces the exact same output vector as feeding only prefix $\mathbf{X}_{0:i}$ step by step during generation.</p>

<p>Omitting or misaligning the causal mask produces an immediate train–test failure. When $j &gt; i$ remains unmasked during training, attention heads shortcut next-token prediction by copying features directly from future positions $i + 1$ or later tokens, driving training loss down artificially. Once deployed causally where future tokens are absent, every head's activations drift from their training distribution and generation collapses.</p>

<div data-quiz="q2"></div>

<figure data-widget="mha-causal" class="wide"><figcaption>Four specialised attention heads ($H = 4$, $d_h = 8$, $d = 32$) evaluated on the code snippet <code>def f ( x ) : f (</code>. Left: zoomed matrix for the active head (hover or tap cells to inspect weights; red borders highlight future-token leakage when the mask is off). Right: all four heads side by side (click any quadrant to focus it).</figcaption></figure>

<div class="try"><ol>
<li>With <code>Causal mask</code> on, click through <code>H1 Prev</code>, <code>H2 Syntax</code>, <code>H3 Induct</code>, and <code>H4 Delim</code>. Each head computes a different alignment pattern on the same 8 tokens, and <code>prefix drift</code> reads exactly $0$ because upper-triangle weights are strictly zero.</li>
<li>Focus on <code>H3 Induct</code> and inspect row $6$ (the second <code>f</code>) and column $2$ (the <code>(</code> after the first <code>f</code>): the induction head predicts the upcoming delimiter by recalling what followed the earlier occurrence of <code>f</code>.</li>
<li>Toggle <code>Causal mask</code> off. Across all four heads, $50.1\%$ of attention probability spills into $j &gt; i$ (outlined in red)—including <code>H1 Prev</code> peeking at $i + 1$ and <code>H3 Induct</code> reading pos $6$/$7$ directly from pos $1$—driving autoregressive prefix drift up to $7.52$.</li>
</ol></div>

<aside class="pitfall">Mask polarity and off-by-one padding masks are among the most common silent bugs in custom attention kernels. Comparing full-sequence outputs against prefix-truncated outputs in a unit test catches any future leak immediately, because causal masking forces prefix drift to zero. See <a href="#/pathologies">the pathologies gallery</a>.</aside>

<h2 id="rope">Rotary position embeddings: encoding lag in complex phase</h2>

<p>Without positional information, self-attention is permutation-equivariant: permuting the input rows of $\mathbf{X}$ simply permutes the output rows identically. Early Transformers added fixed sinusoidal or learned position vectors once to the token embeddings at layer $0$. <dfn data-term="rope-rotary-embedding">Rotary Position Embeddings (RoPE)</dfn> take a multiplicative geometric approach inside every attention head by rotating consecutive 2-D pairs $(x_{2i}, x_{2i+1})$ of each query and key vector in the complex plane by an angle proportional to token index $m$:</p>

<div class="eq" id="eq-rope-block">$$\begin{pmatrix} x'_{2i} \\ x'_{2i+1} \end{pmatrix} = \begin{pmatrix} \cos(m\theta_i) &amp; -\sin(m\theta_i) \\ \sin(m\theta_i) &amp; \cos(m\theta_i) \end{pmatrix} \begin{pmatrix} x_{2i} \\ x_{2i+1} \end{pmatrix}, \qquad i = 0, \dots, \frac{d_h}{2} - 1$$<span class="eq-tag">(4.2)</span></div>

<aside class="who" data-person="su-et-al">Jianlin Su, Yu Lu, Shengfeng Pan, Ahmed Murtadha, Bo Wen, and Yunfeng Liu (2021) introduced RoFormer and Rotary Position Embedding, encoding absolute position via block-diagonal 2-D rotations so query–key inner products depend strictly on relative separation $m - n$.</aside>

<p>Each $2 \times 2$ rotation block is orthogonal, so rotating a query or key preserves its Euclidean norm identically, $\|\mathbf{R}_m \mathbf{x}\|_2 = \|\mathbf{x}\|_2$, and leaves the magnitude scale controlled by $1/\sqrt{d_h}$ untouched. More importantly, taking the inner product between a query rotated at position $m$ and a key rotated at position $n$ produces exact <dfn data-term="rope-shift-invariance">relative-lag invariance</dfn>:</p>

<div class="eq" id="eq-rope-dot">$$\langle \mathbf{R}_m \mathbf{q},\, \mathbf{R}_n \mathbf{k} \rangle = \mathbf{q}^\top \mathbf{R}_m^\top \mathbf{R}_n \mathbf{k} = \mathbf{q}^\top \mathbf{R}_{n - m} \mathbf{k} = \langle \mathbf{R}_{m + \Delta} \mathbf{q},\, \mathbf{R}_{n + \Delta} \mathbf{k} \rangle$$<span class="eq-tag">(4.3)</span></div>

<p>Shifting an entire passage by any offset $\Delta$ rotates every query and key phasor by the same angle $\Delta\theta_i$, leaving the relative phase difference $(m - n)\theta_i$ and every attention score completely unchanged.</p>

<details class="deeper"><summary>Go deeper: complex-plane proof of RoPE shift invariance</summary>
<p>Identify each 2-D coordinate pair $(x_{2i}, x_{2i+1})$ with a complex number $z_i = x_{2i} + \mathrm{i} x_{2i+1}$ (and similarly $q^{(i)}, k^{(i)} \in \mathbb{C}$). Multiplying by $e^{\mathrm{i} m \theta_i} = \cos(m\theta_i) + \mathrm{i}\sin(m\theta_i)$ performs the exact $2 \times 2$ rotation (4.2). The real dot product of two rotated 2-D vectors equals $\operatorname{Re}\!\left((e^{\mathrm{i} m\theta_i} q^{(i)})\,\overline{(e^{\mathrm{i} n\theta_i} k^{(i)})}\right)$. Because $\overline{e^{\mathrm{i} n\theta_i}} = e^{-\mathrm{i} n\theta_i}$, the phases combine into $e^{\mathrm{i}(m - n)\theta_i}$, cancelling any common shift $\Delta$ added to both $m$ and $n$.</p>
</details>

<div data-quiz="q3"></div>

<h2 id="rope-spectrum">Frequency bands, base $\theta$, and context extrapolation</h2>

<p>Just like the multi-scale sinusoidal clocks in Fourier analysis, RoPE assigns its $d_h / 2$ coordinate pairs a geometric ladder of angular frequencies controlled by a <dfn data-term="rope-base-frequency">base frequency parameter</dfn> $\theta_{\mathrm{base}}$:</p>

<div class="eq" id="eq-rope-theta">$$\theta_i = \theta_{\mathrm{base}}^{-2i / d_h}, \qquad \lambda_i = \frac{2\pi}{\theta_i}, \qquad i = 0, \dots, \frac{d_h}{2} - 1$$<span class="eq-tag">(4.4)</span></div>

<p>Pair $i = 0$ spins fastest at $\theta_0 = 1$ radian per token ($\lambda_0 = 2\pi \approx 6.28$ tokens per full cycle), discriminating adjacent tokens at short range. Higher pair indices spin progressively more slowly, reaching $\lambda_{31} \approx 47{,}117$ tokens in a $d_h = 64$ head at the original $\theta_{\mathrm{base}} = 10{,}000$. When a model is trained on a $4{,}096$-token window, $9$ of the $32$ pairs have wavelengths exceeding $4{,}096$ and trace only a partial arc during training.</p>

<p>Evaluating a RoPE model beyond its training context length pushes both relative lags and slow-phasor angles into regimes the network never saw, producing <dfn data-term="rope-aliasing">extrapolation aliasing</dfn> as medium-frequency phasors wrap through $2\pi$ and collide with shorter lags. Raising $\theta_{\mathrm{base}}$ from $10{,}000$ to $500{,}000$ (used in modern long-context models) leaves the fast local clock $\lambda_0 = 6.28$ intact while stretching $\lambda_{16}$ from $628$ to $4{,}443$ tokens and $\lambda_{31}$ past $2.08$ million tokens, smoothing long-range lag decay before wraparound occurs.</p>

<figure data-widget="rope-phasors" class="wide"><figcaption>Left: three complex-plane phasor dials ($i = 0$ high frequency, $i = 16$ mid, $i = 31$ low in a $d_h = 64$ head) showing shifted query $\mathbf{R}_{m+\Delta}\mathbf{q}$ (blue) and key $\mathbf{R}_{n+\Delta}\mathbf{k}$ (orange) with the relative lag arc $(m - n)\theta_i$ (yellow). Right: normalised inner product $\langle \mathbf{R}_m \mathbf{q}, \mathbf{R}_n \mathbf{k} \rangle$ versus lag $m - n$ for $\theta_{\mathrm{base}} = 10{,}000$ and $500{,}000$.</figcaption></figure>

<div class="try"><ol>
<li>With $m = 18$, $n = 6$, and $\theta_{\mathrm{base}} = 10{,}000$, note $\langle \mathbf{R}_{18}\mathbf{q}, \mathbf{R}_6\mathbf{k}\rangle = 0.666576$. Drag <code>global shift Δ</code> across $0 \dots 200$: all three phasor hands spin around their circles while the yellow lag arc stays locked in angular width and <code>shift error</code> remains $0$ to floating-point precision.</li>
<li>Switch <code>lag window</code> to <code>0–8,192</code> and compare the two curves on the right. Base $10{,}000$ oscillates strongly across large lags, whereas base $500{,}000$ decays smoothly without rapid phase aliasing.</li>
<li>Toggle <code>base θ</code> between <code>10,000</code> and <code>500,000</code> and compare the readouts: $\lambda_{31}$ grows from $47{,}117$ tokens to $2.08 \times 10^6$ tokens, and the count of slow pairs longer than a $4{,}096$-token window increases from $9/32$ to $16/32$.</li>
</ol></div>

<div data-quiz="q4"></div>

<p>Notice one subtle hardware consequence when storing past keys across decoding steps: because RoPE multiplies each key by $\mathbf{R}_n$ at its absolute position $n$, rotating keys once before caching them lets later steps compare $\mathbf{R}_m \mathbf{q}$ against cached $\mathbf{R}_n \mathbf{k}$ directly. How multi-head layers combine with normalisation and feed-forward MLPs is the subject of <a href="#/transformer-block">the Transformer block chapter</a>, and how those cached keys saturate GPU memory bandwidth is covered in <a href="#/kv-cache-roofline">KV caching and the roofline wall</a>.</p>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>A. Vaswani et al., "Attention Is All You Need", NeurIPS 2017, arXiv:1706.03762.</li>
<li>J. Su, Y. Lu, S. Pan, A. Murtadha, B. Wen, and Y. Liu, "RoFormer: Enhanced Transformer with Rotary Position Embedding", <em>Neurocomputing</em> (2024; preprint 2021), arXiv:2104.09864.</li>
<li>C. Olsson, N. Elhage, N. Nanda, N. Joseph, et al., "In-context Learning and Induction Heads", <em>Transformer Circuits Thread</em> (2022), arXiv:2209.11895.</li>
<li>W. Xiong, J. Liu, I. Molybog, H. Zhang, et al., "Effective Long-Context Scaling of Foundation Models", NAACL 2024 (preprint 2023), arXiv:2309.16039.</li>
<li>B. Peng, J. Quesnelle, H. Fan, and E. Shippole, "YaRN: Efficient Context Window Extension of Large Language Models", ICLR 2024 (preprint 2023), arXiv:2309.00071.</li>
</ol>
`,
  widgets: {
    'mha-causal': mountMhaCausal,
    'rope-phasors': mountRopePhasors,
  },
  quizzes: {
    q1: {
      type: 'num',
      q: 'A Transformer has residual width $d_{\\mathrm{model}} = 4{,}096$ and $H = 32$ attention heads. What is the per-head dimension $d_h$?',
      answer: 128,
      tol: 0.001,
      unit: '',
      explain: 'Multi-head attention partitions the residual width across $H$ heads so $d_{\\mathrm{model}} = H\\,d_h$, giving $d_h = 4{,}096 / 32 = 128$. Total projection dimensions across all heads remain $32 \\times 128 = 4{,}096$.',
    },
    q2: {
      type: 'predict',
      q: 'In the four-head attention lab below, you will uncheck <strong>Causal mask</strong> on the snippet <code>def f ( x ) : f (</code>. What happens to the output vectors when compared against autoregressive prefix-by-prefix decoding?',
      choices: [
        'Prefix drift stays zero because the softmax weights still sum to $1$ across every row.',
        'Upper-triangle weights ($j &gt; i$) become positive, letting heads read future tokens during training and causing non-zero prefix drift at generation time.',
        'Only Head 1 changes because syntax and induction heads ignore future tokens.',
        'The output dimension changes from $d = 32$ to $d_h = 8$.',
      ],
      answer: 1,
      explain: 'Removing the causal mask sets $M_{ij} = 0$ instead of $-\\infty$ for $j &gt; i$, letting every head place substantial weight ($50.1\\%$ on average here) onto future tokens. Since future tokens do not exist during autoregressive decoding, outputs drift sharply ($7.52$ here) from parallel training.',
    },
    q3: {
      type: 'mcq',
      q: 'Which statement accurately describes Rotary Position Embedding (RoPE) applied to vectors of even dimension $d_h$?',
      choices: [
        'It adds a fixed sinusoid to every hidden state, increasing vector norm as sequence position $m$ grows.',
        'It rotates each 2-D pair by $m\\theta_i$, preserving $\\|\\mathbf{R}_m \\mathbf{x}\\|_2 = \\|\\mathbf{x}\\|_2$ identically and making $\\langle \\mathbf{R}_m \\mathbf{q}, \\mathbf{R}_n \\mathbf{k}\\rangle$ depend only on $m - n$.',
        'It scales queries by $1/\\sqrt{m}$ and keys by $1/\\sqrt{n}$ so later tokens receive smaller weights.',
        'It enforces causal masking automatically without needing $-\\infty$ in the upper triangle.',
      ],
      answer: 1,
      explain: 'Because each $2\\times 2$ block is an orthogonal rotation matrix, $\\|\\mathbf{R}_m\\mathbf{x}\\|_2 = \\|\\mathbf{x}\\|_2$ holds to machine precision, and $\\mathbf{R}_m^\\top\\mathbf{R}_n = \\mathbf{R}_{n-m}$ cancels any global offset $\\Delta$ added to both positions.',
    },
    q4: {
      type: 'mcq',
      q: 'In RoPE with $d_h = 64$, why do long-context models raise $\\theta_{\\mathrm{base}}$ from $10{,}000$ to $500{,}000$?',
      choices: [
        'To speed up high-frequency pair $i = 0$ so its wavelength drops below $1$ token.',
        'To reduce the number of coordinate pairs from $d_h / 2$ to $d_h / 4$ and shrink KV cache size.',
        'To lengthen the mid- and low-frequency wavelengths $\\lambda_i = 2\\pi / \\theta_i$, avoiding premature phase wraparound and aliasing across long lags while keeping $\\lambda_0 = 2\\pi$.',
        'To remove the $1/\\sqrt{d_h}$ scaling factor from scaled dot-product attention.',
      ],
      answer: 2,
      explain: 'At $i = 0$, $\\theta_0 = \\theta_{\\mathrm{base}}^0 = 1$ regardless of base, preserving fine single-token resolution ($\\lambda_0 = 2\\pi \\approx 6.28$). Larger $\\theta_{\\mathrm{base}}$ stretches slower pairs ($i &gt; 0$) so long contexts stay below one full rotation without oscillatory aliasing.',
    },
  },
  glossary: {
    'rope-multi-head': {
      term: 'multi-head attention (MHA)',
      def: 'Running $H$ scaled dot-product attention heads in parallel on $d_h = d/H$ dimensional projections $\\mathbf{W}_Q^{(h)}, \\mathbf{W}_K^{(h)}, \\mathbf{W}_V^{(h)}$, concatenating their outputs, and projecting by $\\mathbf{W}_O$.',
      section: 'multi-head',
    },
    'rope-subspace': {
      term: 'head subspace',
      def: 'One of the $H$ independent $d_h$-dimensional slices of width $d = H d_h$, allowing separate heads to specialise in local offsets, syntax anchors, induction, or delimiters.',
      section: 'multi-head',
    },
    'rope-prefix-invariance': {
      term: 'autoregressive prefix invariance',
      def: 'The property that position $i$ computed in parallel over tokens $0\\dots T-1$ equals the exact output obtained from feeding only prefix $0\\dots i$, guaranteed by a causal mask.',
      section: 'causal-masking',
    },
    'rope-rotary-embedding': {
      term: 'Rotary Position Embedding (RoPE)',
      def: 'Positional encoding that multiplies consecutive 2-D coordinate pairs $(x_{2i}, x_{2i+1})$ of $\\mathbf{q}$ and $\\mathbf{k}$ by $2\\times 2$ rotation matrices of angle $m\\theta_i$, preserving vector norms.',
      section: 'rope',
    },
    'rope-shift-invariance': {
      term: 'RoPE shift invariance',
      def: 'Exact trigonometric identity $\\langle \\mathbf{R}_m \\mathbf{q}, \\mathbf{R}_n \\mathbf{k}\\rangle = \\langle \\mathbf{R}_{m+\\Delta} \\mathbf{q}, \\mathbf{R}_{n+\\Delta} \\mathbf{k}\\rangle = \\mathbf{q}^\\top \\mathbf{R}_{n-m} \\mathbf{k}$, making attention scores depend strictly on lag $m - n$.',
      section: 'rope',
    },
    'rope-base-frequency': {
      term: 'RoPE base frequency ($\\theta_{\\mathrm{base}}$)',
      def: 'Base constant in $\\theta_i = \\theta_{\\mathrm{base}}^{-2i/d_h}$; raising it from $10{,}000$ to $500{,}000$ stretches low-frequency wavelengths to cover longer context windows.',
      section: 'rope-spectrum',
    },
    'rope-aliasing': {
      term: 'RoPE extrapolation aliasing',
      def: 'Oscillatory interference and attention degradation when lags $m - n$ exceed trained context windows, pushing under-trained slow phasors or wrapping mid-frequency phasors past $2\\pi$.',
      section: 'rope-spectrum',
    },
  },
  pathologies: [
    {
      id: 'causal-mask-leak',
      name: 'Causal mask leak (future-token cheating)',
      family: 'attention',
      symptom: 'Training cross-entropy drops suspiciously fast toward near-zero loss, yet autoregressive text generation collapses immediately at test time or produces gibberish past the first token.',
      cause: 'Omitting, transposing, or mis-broadcasting the causal mask leaves upper-triangle entries $j &gt; i$ unmasked, so attention heads read future target tokens directly during parallel training while those tokens do not exist during sequential decoding.',
      diagnose: 'Run an autoregressive prefix invariance test: compare row $i$ of full-sequence attention output against the final row obtained from feeding prefix $\\mathbf{X}_{0:i}$ alone; any drift above rounding noise (&gt; $10^{-10}$) or non-zero upper-triangle weight ($A_{ij} &gt; 0$ for $j &gt; i$) proves a mask leak.',
      mitigations: [
        'Verify strict $A_{ij} = 0$ for all $j &gt; i$ and prefix invariance $\\|\\mathbf{O}_{\\mathrm{full}} - \\mathbf{O}_{\\mathrm{prefix}}\\|_F \\approx 0$ in unit tests whenever writing or modifying attention kernels or FlashAttention masks.',
        'Check additive mask broadcast shapes $[B, H, T_q, T_k]$ and KV-cache offset indices when $T_q &lt; T_k$ during chunked prefill.',
        'Inspect attention heatmaps on short known prompts to verify the upper triangle stays strictly blank.',
      ],
      section: 'causal-masking',
      demo: { widget: 'mha-causal', data: { preset: 'mask-leak' } },
    },
  ],
};
