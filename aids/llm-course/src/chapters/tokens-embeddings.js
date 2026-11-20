// Chapter 2: Subword tokens, embeddings, and cross-entropy.
// Byte-level BPE training and encoding, tokenisation split traps on digits and
// indentation, 2-D embedding cosine geometry and unembedding logits, max-shifted
// softmax and log-sum-exp, Shannon entropy, cross-entropy, and perplexity.
// Kernels: src/sims/bpe.js; tests in tests/llm-course/sims-bpe.test.js.

import { mountBpeStepper } from './tokens-embeddings/bpe-stepper.js';
import { mountCePerplexity } from './tokens-embeddings/ce-perplexity.js';

export const chapter = {
  id: 'tokens-embeddings',
  title: 'Subword tokens, embeddings, and cross-entropy',
  short: 'Tokens & loss',
  blurb: 'Byte Pair Encoding from UTF-8 bytes to subwords, why digit and indentation splits trip up models, and measuring predictions with cross-entropy and perplexity.',
  minutes: 25,
  html: String.raw`
<p class="lead-in">A language model processes arrays of numbers, whereas text arrives as a stream of Unicode characters. Splitting text into <dfn data-term="tok-subword">subword tokens</dfn> bridges that gap: starting from raw UTF-8 bytes guarantees lossless coverage of any string, and greedily merging frequent adjacent pairs compresses common English words and syntax into compact integer IDs. Those integers then index embedding vectors whose dot products yield next-token logits, evaluated against the ground truth by softmax cross-entropy and perplexity.</p>

<h2 id="bpe">Byte Pair Encoding: from bytes to subwords</h2>

<p>Pure byte-level sequences ($V = 256$) represent every possible UTF-8 string without unknown-token collapse, yet they stretch a short paragraph across hundreds of positions—quadrupling the quadratic attention cost in sequence length $T$. Conversely, splitting only on whitespace creates an open vocabulary of millions of rare words, inflections, and identifiers. <dfn data-term="tok-bpe">Byte Pair Encoding (BPE)</dfn> interpolates cleanly between the two by beginning with the 256 single-byte tokens and iteratively replacing the most frequent adjacent token pair $(a, b)$ with a single new merged token $ab$ until the vocabulary reaches a chosen size $V$.</p>

<aside class="who" data-person="sennrich-haddow-birch">Rico Sennrich, Barry Haddow, and Alexandra Birch (ACL 2016) adapted Philip Gage’s 1994 Byte Pair Encoding compression algorithm to segment rare and unseen words into learned subword units, laying the blueprint used by GPT and LLaMA-family tokenisers.</aside>

<p>Before counting pairs, practical tokenisers run a regex <dfn data-term="tok-pretokenisation">pre-tokenisation</dfn> pass that partitions text into contiguous chunks—separating letter words (with at most one leading space), digit runs, punctuation, and indentation runs—so merges never fuse across arbitrary sentence boundaries or newlines. During encoding, any new text is split by the exact same partition into UTF-8 bytes, and learned merges are applied in rank order (lowest merge step first). Because every merge preserves the underlying byte sequence, encoding and decoding remain strictly lossless across prose, indented code, and arbitrary UTF-8 symbols.</p>

<p>That frequency-driven compression creates a subtle failure mode called <dfn data-term="tok-tokenisation-blindness">tokenisation blindness</dfn>. Because BPE merges whatever digit pairs or space runs happened to occur most often in its training corpus, similar-looking strings fracture along uneven boundaries: <code>3847</code> may split into <code>384|7</code> while <code>9125</code> splits into <code>91|25</code> and <code>9126</code> splits into <code>91|2|6</code>, stripping away decimal place alignment before a single Transformer layer runs. Likewise, deep code indentation fragments into arbitrary runs of single or paired spaces unless multi-space merges are frequent in training.</p>

<div data-quiz="q1"></div>

<figure data-widget="bpe-stepper" data-preset="prose" class="wide"><figcaption>Live BPE merge stepper trained on a compact mixed corpus of prose, Python code, and tables. Yellow highlights mark the winning merge rule; blue dashed bars show the runner-up candidate pairs.</figcaption></figure>

<div class="try"><ol>
<li>Start on <strong>English prose</strong> and drag the <em>merges applied</em> slider from $0$ to $64$. Watch raw single-byte tokens coalesce into multi-character fragments (<code>·the</code>, <code>·token</code>, <code>·predict</code>), lifting <em>bytes / token</em> above $1.9$.</li>
<li>Switch the sample to <strong>Python code (4-space indent)</strong> and scrub merges from $0$ upward. Notice how indentation spaces compress into multi-space tokens only once repeated spaces outrank common letter pairs.</li>
<li>Switch to <strong>Split trap (digits + indent)</strong> at full merges. Inspect the dashed digit chips: <code>3847</code> splits <code>384|7</code>, <code>9125</code> splits <code>91|25</code>, and <code>9126</code> splits <code>91|2|6</code>—three numbers of identical four-digit magnitude with three incompatible token boundaries.</li>
</ol></div>

<aside class="pitfall">Tasks that look trivial at character level—counting the letters in a word, reversing a string, or adding multi-digit numbers—fail surprisingly often when a BPE tokeniser hides individual characters inside multi-byte chunks or misaligns digit place values. See <a href="#/pathologies">the rogues’ gallery entry on tokenisation blindness</a>.</aside>

<details class="deeper"><summary>Go deeper: lossless UTF-8 byte fallback and rank-ordered encoding</summary>
<p>Older character-level BPE mapped rare Unicode code points to an irreversible <code>&lt;unk&gt;</code> symbol. Byte-level BPE (introduced in GPT-2, 2019) treats every input string as its UTF-8 byte sequence of integers in $\{0, \dots, 255\}$, ensuring every character—including accented letters like <code>é</code> (<code>0xC3 0xA9</code>), Greek symbols like <code>κ</code>, and four-byte emoji—remains exactly recoverable by concatenating token byte sequences and decoding UTF-8 once at output.</p>
<p>To reproduce training deterministically on unseen text, <code>encodeBpe</code> never chooses merges greedily by local pair frequency inside the test string; instead, at each step it finds the adjacent pair in the chunk whose training merge rank is smallest, guaranteeing identical splits for identical substrings.</p>
</details>

<h2 id="embeddings">Embeddings, cosine geometry, and weight tying</h2>

<p>Once a tokeniser turns text into $T$ integer IDs $t_1, \dots, t_T \in \{0, \dots, V-1\}$, a lookup table $E \in \mathbb{R}^{V \times d}$ maps each ID $i$ to its $d$-dimensional embedding vector $\mathbf{e}_i \in \mathbb{R}^d$ (packing a batch of $B$ sequences into shape $[B, T, d]$). After the Transformer layers refine those representations into a contextual hidden state $\mathbf{h} \in \mathbb{R}^d$ at position $t$, the model projects back to vocabulary <dfn data-term="tok-logits">logits</dfn> $\mathbf{z} \in \mathbb{R}^V$ via an unembedding matrix $W_U \in \mathbb{R}^{d \times V}$, frequently weight-tied to $E^\top$:</p>

<div class="eq" id="eq-unembed">$$z_i = \mathbf{h}^\top \mathbf{e}_i = \|\mathbf{h}\|_2 \|\mathbf{e}_i\|_2 \cos\theta_i$$<span class="eq-tag">(2.1)</span></div>

<p>Because each logit is a dot product, both angular alignment ($\cos\theta_i$) and vector magnitude control preference. Suppose the context <em>“The cat sat on the ___”</em> produces a 2-D hidden state $\mathbf{h} = [3.0,\; 1.3]^\top$ scored against five candidate token embeddings:</p>

<div class="table-wrap"><table>
<thead><tr><th>Candidate token</th><th>Embedding $\mathbf{e}_i$</th><th class="num">$\cos\theta_i$</th><th class="num">Logit $z_i = \mathbf{h}^\top \mathbf{e}_i$</th><th class="num">Softmax $p_i$</th></tr></thead>
<tbody>
<tr><td><code>mat</code></td><td>$[0.92,\; 0.39]$</td><td class="num">1.000</td><td class="num">3.267</td><td class="num">34.9%</td></tr>
<tr><td><code>floor</code></td><td>$[0.78,\; 0.62]$</td><td class="num">0.966</td><td class="num">3.146</td><td class="num">30.9%</td></tr>
<tr><td><code>sofa</code></td><td>$[0.64,\; 0.77]$</td><td class="num">0.892</td><td class="num">2.921</td><td class="num">24.7%</td></tr>
<tr><td><code>roof</code></td><td>$[0.22,\; 0.98]$</td><td class="num">0.589</td><td class="num">1.934</td><td class="num">9.2%</td></tr>
<tr><td><code>orbit</code></td><td>$[-0.85,\; 0.53]$</td><td class="num">−0.568</td><td class="num">−1.861</td><td class="num">0.2%</td></tr>
</tbody></table></div>

<p>Scaling $\|\mathbf{h}\|_2$ up sharpens differences between aligned and unaligned candidates even when their angles stay fixed—the same radial sensitivity that motivates attention scaling in <a href="#/mha-rope">the attention and RoPE chapter</a> and temperature scaling in <a href="#/sampling">the sampling chapter</a>.</p>

<div data-quiz="q2"></div>

<h2 id="cross-entropy">Logits, softmax, and cross-entropy loss</h2>

<p>To turn arbitrary real-valued logits $\mathbf{z} \in \mathbb{R}^V$ into a valid probability distribution over the vocabulary, <dfn data-term="tok-softmax">softmax</dfn> exponentiates and normalises:</p>

<div class="eq" id="eq-softmax">$$p_i = \frac{e^{z_i}}{\sum_{j=1}^V e^{z_j}} = \frac{e^{z_i - m}}{\sum_{j=1}^V e^{z_j - m}}, \qquad m = \max_{1 \le j \le V} z_j$$<span class="eq-tag">(2.2)</span></div>

<p>Subtracting the maximum logit $m$ leaves every ratio unchanged because $e^{-m}$ cancels between numerator and denominator, yet keeps every exponent $z_j - m \le 0$ so $e^{z_j - m} \in (0, 1]$ never overflows floating-point arithmetic. The same shift yields the numerically stable <dfn data-term="tok-log-sum-exp">log-sum-exp</dfn> normaliser:</p>

<div class="eq" id="eq-lse">$$\operatorname{LSE}(\mathbf{z}) = \ln \sum_{j=1}^V e^{z_j} = m + \ln \sum_{j=1}^V e^{z_j - m}$$<span class="eq-tag">(2.3)</span></div>

<p>Given the actual observed next token $y \in \{1, \dots, V\}$, the negative log-likelihood defines the <dfn data-term="tok-cross-entropy">cross-entropy loss</dfn> in nats (or divided by $\ln 2$ in bits):</p>

<div class="eq" id="eq-ce">$$\mathcal{L}_{\mathrm{CE}}(\mathbf{z}, y) = -\ln p_y = \operatorname{LSE}(\mathbf{z}) - z_y$$<span class="eq-tag">(2.4)</span></div>

<p>When a model assigns probability $p_y$ to events distributed with true probabilities $q_y$, the expected cross-entropy decomposes into the true source's <dfn data-term="tok-entropy">Shannon entropy</dfn> $H(q) = -\sum_y q_y \ln q_y$ plus the Kullback–Leibler divergence $D_{\mathrm{KL}}(q \parallel p) \ge 0$, reaching its unique minimum $H(q)$ exactly when $p = q$.</p>

<aside class="who" data-person="claude-shannon">In <em>A Mathematical Theory of Communication</em> (1948), Claude Shannon defined information entropy $H = -\sum p_i \log p_i$ and proved it bounds the shortest average code length; in 1951 he measured the predictability of printed English directly through human next-character prediction.</aside>

<h2 id="perplexity">Perplexity and why tokenisation shapes it</h2>

<p>Exponentiating the mean cross-entropy loss converts log-units back into an effective branching factor called <dfn data-term="tok-perplexity">perplexity</dfn>:</p>

<div class="eq" id="eq-ppl">$$\mathrm{PPL} = \exp\!\big(\mathcal{L}_{\mathrm{CE}}\big) = \frac{1}{p_y}$$<span class="eq-tag">(2.5)</span></div>

<p>For a single prediction, perplexity equals $1/p_y$: assigning $p_y = 0.20$ gives perplexity $5$, meaning the model is exactly as uncertain as choosing uniformly among $5$ equally likely tokens. Across a uniform logit vector $\mathbf{z} = \mathbf{0}$ over vocabulary size $V$, $\mathcal{L}_{\mathrm{CE}} = \ln V$ and $\mathrm{PPL} = V$. Conversely, confident errors suffer steeply: pushing $p_y$ down to $0.01$ lifts $\mathcal{L}_{\mathrm{CE}}$ to $\ln 100 \approx 4.61$ nats and perplexity to $100$.</p>

<p>Because $\mathrm{PPL}$ is exponentiated <em>per-token</em> loss, perplexity numbers cannot be compared directly across models with different tokenisers. Splitting a fixed text into $20\%$ more tokens makes each short subword easier to predict locally, lowering per-token $\mathcal{L}_{\mathrm{CE}}$ and $\mathrm{PPL}$ even when total sequence negative log-likelihood $-\sum_t \ln p(x_t \mid x_{&lt;t})$—measured in bits per UTF-8 byte—stays unchanged. Whenever comparing distinct vocabularies, normalise total cross-entropy by original byte count rather than token count.</p>

<div data-quiz="q3"></div>

<figure data-widget="ce-perplexity" class="wide"><figcaption>Interactive 5-token softmax and cross-entropy explorer. Left: softmax probabilities against the uniform $1/V = 0.20$ baseline. Right: the $-\ln p$ loss wall with the uniform $\ln 5 \approx 1.61$ nat baseline and current operating point.</figcaption></figure>

<div class="try"><ol>
<li>Click <strong>Uniform (z = 0)</strong>. Every candidate sits at $20\%$, cross-entropy equals $\ln 5 \approx 1.609$ nats ($2.322$ bits), and perplexity is exactly $5.00$.</li>
<li>Click <strong>Confident &amp; right</strong>, then push <code>z(“mat”)</code> up to $+5.0$. Cross-entropy falls below $0.05$ nats and perplexity approaches $1.00$—near-certain prediction.</li>
<li>Click <strong>Confident &amp; wrong</strong> (<code>z(“floor”) = 3.6</code> while the true target is <code>“mat”</code> at $-2.0$). The target probability collapses near $0.4\%$, climbing the steep $-\ln p$ wall above $5.6$ nats ($\mathrm{PPL} &gt; 270$).</li>
<li>Shift all five sliders upward by the same constant $+1.0$ (within slider range) and observe that softmax probabilities, loss, and perplexity remain completely invariant while only <em>log-sum-exp</em> shifts by $+1.0$.</li>
</ol></div>

<div data-quiz="q4"></div>

<details class="deeper"><summary>Go deeper: the softmax cross-entropy gradient wrt logits</summary>
<p>Differentiating equation (2.4) with respect to logit $z_i$ connects cross-entropy straight back to <a href="#/autograd">Chapter 1's reverse-mode autograd</a>:</p>
<p>$$\frac{\partial \mathcal{L}_{\mathrm{CE}}}{\partial z_i} = \frac{\partial \operatorname{LSE}(\mathbf{z})}{\partial z_i} - \delta_{i,y} = \frac{e^{z_i}}{\sum_j e^{z_j}} - \delta_{i,y} = p_i - \delta_{i,y}.$$</p>
<p>Every non-target logit receives a positive gradient $+p_i$ pushing it down proportionally to its current probability mass, while the true target logit receives $p_y - 1 \le 0$ pulling it up until $p_y \to 1$ and the gradient vanishes smoothly to zero.</p>
</details>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>P. Gage, "A new algorithm for data compression", <em>C Users Journal</em> 12(2) (1994) 23–38.</li>
<li>R. Sennrich, B. Haddow and A. Birch, "Neural machine translation of rare words with subword units", <em>ACL</em> (2016), arXiv:1508.07909.</li>
<li>A. Radford et al., "Language models are unsupervised multitask learners" (GPT-2 byte-level BPE), OpenAI technical report (2019).</li>
<li>O. Press and L. Wolf, "Using the output embedding to improve language models", <em>EACL</em> (2017), arXiv:1608.05859.</li>
<li>C. E. Shannon, "A mathematical theory of communication", <em>Bell Syst. Tech. J.</em> 27 (1948) 379–423, 623–656; and "Prediction and entropy of printed English", <em>Bell Syst. Tech. J.</em> 30 (1951) 50–64.</li>
<li>F. Jelinek, R. L. Mercer, L. R. Bahl and J. K. Baker, "Perplexity—a measure of the difficulty of speech recognition tasks", <em>J. Acoust. Soc. Am.</em> 62(S1) (1977) S63.</li>
<li>M. Milakov and N. Gimelshein, "Online normalizer calculation for softmax" (2018), arXiv:1805.02867.</li>
</ol>
`,
  widgets: {
    'bpe-stepper': mountBpeStepper,
    'ce-perplexity': mountCePerplexity,
  },
  quizzes: {
    q1: {
      type: 'predict',
      q: 'In the BPE stepper below, you start from raw UTF-8 bytes ($0$ merges) on <code>3847 + 9125</code> vs <code>3848 + 9126</code> and advance to $64$ merges trained on mixed prose and tables. What happens to the four-digit numbers?',
      choices: [
        'Every four-digit number stays split into four individual single-digit tokens.',
        'Every four-digit number merges into one whole four-digit token.',
        'The digits fracture differently according to corpus pair frequencies (such as <code>384|7</code> vs <code>91|25</code> vs <code>91|2|6</code>).',
        'BPE replaces rare numbers with an unknown-token symbol.',
      ],
      answer: 2,
      explain: 'BPE merges the highest-frequency pairs in its training corpus regardless of decimal place alignment. Because pairs like <code>38</code>, <code>384</code>, <code>91</code>, and <code>25</code> occurred at different frequencies during training, <code>3847</code>, <code>9125</code>, and <code>9126</code> receive asymmetric subword boundaries.',
    },
    q2: {
      type: 'mcq',
      q: 'In equation (2.1), suppose the hidden state $\\mathbf{h}$ is scaled to $3\\mathbf{h}$ while keeping its direction fixed. What happens to the cosine similarities $\\cos\\theta_i$ and the unembedding softmax probabilities $p_i$?',
      choices: [
        'Both $\\cos\\theta_i$ and $p_i$ stay unchanged, because softmax normalises out the scale.',
        'Cosine similarities $\\cos\\theta_i$ stay unchanged, while logits scale by $3$ and softmax concentrates more mass on the top-aligned token.',
        'Cosine similarities scale by $3$, while logits stay fixed.',
        'All probabilities flatten towards uniform $1/V$.',
      ],
      answer: 1,
      explain: 'Cosine similarity divides out $\\|\\mathbf{h}\\|_2$, so directional alignment is scale-invariant. However, unembedding logits $z_i = \\mathbf{h}^\\top \\mathbf{e}_i$ scale linearly with $\\|\\mathbf{h}\\|_2$, increasing logit gaps by $3\\times$ and sharpening the resulting softmax distribution.',
    },
    q3: {
      type: 'predict',
      q: 'Suppose the 5-token widget below has all logits equal ($z_i = 0$ for $i = 1 \\dots 5$). Before running it, what are the cross-entropy loss and perplexity?',
      choices: [
        'Loss $= 0$ nats, perplexity $= 1$.',
        'Loss $= \\ln 5 \\approx 1.609$ nats, perplexity $= 5$.',
        'Loss $= 5$ nats, perplexity $= e^5 \\approx 148.4$.',
        'Loss $= 1/5 = 0.2$ nats, perplexity $= e^{0.2} \\approx 1.22$.',
      ],
      answer: 1,
      explain: 'With five equal logits, softmax gives uniform probability $p_y = 1/5$. Thus $\\mathcal{L}_{\\mathrm{CE}} = -\\ln(1/5) = \\ln 5 \\approx 1.609$ nats and $\\mathrm{PPL} = e^{\\ln 5} = 5$, matching the intuition of 5 equally likely choices.',
    },
    q4: {
      type: 'num',
      q: 'A model assigns probability $p_y = 0.125$ ($1/8$) to the true next token. What is the cross-entropy loss in <strong>bits</strong> ($-\\log_2 p_y$)?',
      answer: 3,
      tol: 0.005,
      unit: 'bits',
      explain: 'In base 2, $-\\log_2(1/8) = \\log_2(8) = 3$ bits (equivalently $\\ln(8)/\\ln(2) = 3$), corresponding to perplexity $1/0.125 = 8$.',
    },
  },
  glossary: {
    'tok-subword': {
      term: 'subword token',
      def: 'A variable-length sequence of bytes or characters learned from corpus statistics so frequent words become single tokens while rare words decompose cleanly into smaller pieces.',
      section: 'bpe',
    },
    'tok-bpe': {
      term: 'Byte Pair Encoding (BPE)',
      def: 'A greedy compression-inspired tokenisation algorithm that starts from the 256 UTF-8 bytes and repeatedly merges the most frequent adjacent pair into a new vocabulary symbol.',
      section: 'bpe',
    },
    'tok-pretokenisation': {
      term: 'pre-tokenisation',
      def: 'A deterministic partitioning pass run before BPE merges that prevents merging across boundaries such as newlines, whitespace runs, or punctuation.',
      section: 'bpe',
    },
    'tok-tokenisation-blindness': {
      term: 'tokenisation blindness',
      def: 'Systematic model errors on character-level tasks, multi-digit arithmetic, or code alignment caused by corpus-frequency BPE boundaries hiding characters and decimal place values.',
      section: 'bpe',
    },
    'tok-logits': {
      term: 'logits',
      def: 'Unnormalised real-valued vocabulary scores $\\mathbf{z} = W_U \\mathbf{h} \\in \\mathbb{R}^V$ emitted prior to softmax normalisation.',
      section: 'embeddings',
    },
    'tok-softmax': {
      term: 'softmax',
      def: 'The normalised exponential map $p_i = e^{z_i - m} / \\sum_j e^{z_j - m}$ ($m = \\max_j z_j$) turning real logits into a probability distribution.',
      section: 'cross-entropy',
    },
    'tok-log-sum-exp': {
      term: 'log-sum-exp (LSE)',
      def: 'The smooth maximum normaliser $m + \\ln \\sum_j e^{z_j - m}$, computed with the max-shift $m = \\max_j z_j$ to prevent exponential overflow.',
      section: 'cross-entropy',
    },
    'tok-cross-entropy': {
      term: 'cross-entropy loss',
      def: 'Negative log-probability $\\mathcal{L}_{\\mathrm{CE}} = -\\ln p_y = \\operatorname{LSE}(\\mathbf{z}) - z_y$ assigned to the true next token $y$.',
      section: 'cross-entropy',
    },
    'tok-entropy': {
      term: 'Shannon entropy',
      def: 'Expected self-information $H(p) = -\\sum_i p_i \\ln p_i$, measuring distribution uncertainty and bounding the lowest achievable expected cross-entropy.',
      section: 'cross-entropy',
    },
    'tok-perplexity': {
      term: 'perplexity',
      def: 'Exponentiated mean cross-entropy $\\mathrm{PPL} = \\exp(\\mathcal{L}_{\\mathrm{CE}})$, giving the effective number of equally likely choices at each step; strictly comparable only under the same tokeniser.',
      section: 'perplexity',
    },
  },
  pathologies: [
    {
      id: 'tokenisation-blindness',
      name: 'Tokenisation blindness (split traps)',
      family: 'evaluation',
      symptom: 'A model struggles on multi-digit arithmetic, character counting, spelling, or code whitespace alignment despite scoring low per-token perplexity on prose benchmarks.',
      cause: 'Greedy BPE merges follow training-corpus byte-pair frequencies rather than semantic or decimal boundaries, slicing numbers unevenly (such as <code>384|7</code> vs <code>91|25</code>) and fusing characters inside opaque subword chunks.',
      diagnose: 'Inspect the exact token sequence emitted by the tokeniser on failing prompts: look for multi-digit chunks that misalign across operands, trailing spaces fused onto punctuation, or fragmented indentation runs. Compare bits-per-byte rather than raw per-token perplexity across tokenisers.',
      mitigations: [
        'Constrain digit pre-tokenisation to single digits or fixed 1–3 digit groups (as in GPT-4 / LLaMA-3 style regexes) so decimal place values stay consistent.',
        'Include dedicated whitespace-merge tokens for common code indentations (2, 4, 8 spaces) to preserve context budget on code.',
        'Evaluate cross-tokeniser models using bits-per-UTF-8-byte (BPB) or byte-normalised perplexity rather than raw token perplexity.',
        'Use structured delimiters or character-spaced formatting when tasks require exact character manipulation.',
      ],
      section: 'bpe',
      demo: { widget: 'bpe-stepper', data: { preset: 'split-trap' } },
    },
  ],
};
