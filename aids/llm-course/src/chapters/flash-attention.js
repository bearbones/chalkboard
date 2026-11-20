// Chapter 7: FlashAttention & online softmax.
// The GPU SRAM vs. HBM memory wall, float16 exponential overflow at ln(65504) ≈ 11.09,
// Milakov & Gimelshein's single-pass online softmax rescaling, tiled FlashAttention
// without materialising the N x N matrix in HBM, and IO-complexity bounds.
// Kernel: src/sims/flash.js; tests: tests/llm-course/sims-flash.test.js.

import { mountFlashOverflow } from './flash-attention/overflow.js';
import { mountFlashTiles } from './flash-attention/tiles.js';

export const chapter = {
  id: 'flash-attention',
  title: 'FlashAttention and online softmax',
  short: 'FlashAttention',
  blurb: 'Tiling attention inside fast on-chip SRAM with online softmax rescaling so the quadratic score matrix never touches HBM and float16 exponentials never overflow.',
  minutes: 30,
  html: String.raw`
<p class="lead-in">Standard scaled dot-product attention is simple on paper, yet writing the $N \times N$ score and probability matrices out to GPU high-bandwidth memory forces inference and training down onto the memory-bandwidth ceiling established in <a href="#/kv-cache-roofline">the KV-cache and roofline chapter</a>. At the same time, evaluating unshifted exponentials in 16-bit floating point overflows above $\ln 65504 \approx 11.09$, collapsing softmax into <code>NaN</code>. FlashAttention resolves both constraints simultaneously by fusing matrix multiplication with single-pass online softmax rescaling inside on-chip SRAM, producing bit-exact attention outputs (up to floating-point rounding) while cutting HBM traffic from $O(N^2 + Nd)$ down to $O(N^2 d^2 / M)$.</p>

<h2 id="memory-wall">Why standard attention hits the HBM wall</h2>

<p>A modern GPU pairs massive arithmetic throughput with a sharp two-tier memory hierarchy. Off-chip <dfn data-term="flash-hbm">high-bandwidth memory</dfn> (HBM) holds tens of gigabytes—enough for model weights, KV caches, and activations—at roughly $2\text{–}3\text{ TB/s}$. Immediately beside the tensor cores sits <dfn data-term="flash-sram">on-chip SRAM</dfn> (shared memory and registers), delivering more than $19\text{ TB/s}$ of aggregate bandwidth at only a few hundred kilobytes per streaming multiprocessor.</p>

<p>When a standard implementation evaluates $\operatorname{softmax}\!\left(\mathbf{Q}\mathbf{K}^\top / \sqrt{d}\right)\mathbf{V}$ across sequence length $N$ and head dimension $d$, it executes three separate HBM-backed kernels:</p>

<div class="eq" id="eq-std-attn">$$\mathbf{S} = \frac{\mathbf{Q}\mathbf{K}^\top}{\sqrt{d}} \in \mathbb{R}^{N \times N},\qquad \mathbf{P} = \operatorname{softmax}(\mathbf{S}) \in \mathbb{R}^{N \times N},\qquad \mathbf{O} = \mathbf{P}\mathbf{V} \in \mathbb{R}^{N \times d}$$<span class="eq-tag">(7.1)</span></div>

<p>Even though the inputs $\mathbf{Q}, \mathbf{K}, \mathbf{V}$ and output $\mathbf{O}$ each require only $Nd$ scalars, materialising $\mathbf{S}$ and $\mathbf{P}$ writes and rereads $N^2$ entries across HBM: $2Nd + N^2$ accesses for the first product, $2N^2$ for softmax, and $N^2 + 2Nd$ for the second product, totalling $4Nd + 4N^2$ scalar HBM transfers. For a head with $d = 64$ and context $N = 8{,}192$, the $N^2$ terms outweigh the $Nd$ inputs by more than a hundred to one, leaving the tensor cores idle while waiting on HBM reads and writes.</p>

<aside class="note" data-label="Why fusion looks blocked">Fusing elementwise activation functions into a preceding matrix multiply is straightforward because each output entry depends on a single element. Row-wise softmax appears to block fusion because dividing by $\sum_{j=1}^N \exp(S_{ij})$ couples every column $j$ across the entire row before any entry of $\mathbf{P}$ can multiply $\mathbf{V}$.</aside>

<h2 id="overflow">Naive softmax, float16 overflow, and the safe two-pass trick</h2>

<p>Before tiling across columns, softmax must stay numerically valid in 16-bit precision. IEEE 754 binary16 (<code>float16</code>) devotes 1 sign bit, 5 exponent bits, and 10 significand bits, giving a largest finite representable number of $(2 - 2^{-10}) \times 2^{15} = 65{,}504$. Any intermediate exponential above that ceiling rounds to <code>+Infinity</code>.</p>

<div class="eq" id="eq-fp16-wall">$$\exp(x) > 65{,}504 \iff x > \ln 65{,}504 \approx 11.0899$$<span class="eq-tag">(7.2)</span></div>

<p>In naive unshifted softmax, $p_i = \exp(x_i) / \sum_j \exp(x_j)$, a single attention logit larger than $11.09$ triggers <dfn data-term="flash-fp16-overflow">float16 exponential overflow</dfn>: $\exp(x_{\max})$ becomes $\infty$, the denominator $\sum_j \exp(x_j)$ becomes $\infty$, and dividing $\infty / \infty$ produces <code>NaN</code> for the largest probability (and <code>0</code> for finite entries), corrupting the entire row. Conversely, if every logit lies below $-16.64$, every float16 exponential underflows to zero and $0 / 0$ again yields <code>NaN</code>.</p>

<p>Subtracting the row maximum $m = \max_j x_j$ leaves every exponent non-positive, $x_i - m \le 0$, so every exponential sits inside $(0, 1]$ regardless of logit magnitude:</p>

<div class="eq" id="eq-safe-softmax">$$m = \max_{1 \le j \le N} x_j,\qquad \ell = \sum_{j=1}^N e^{x_j - m},\qquad p_i = \frac{e^{x_i - m}}{\ell}$$<span class="eq-tag">(7.3)</span></div>

<p>Because $\exp(0) = 1$, at least one numerator equals $1$, preventing both overflow above $65{,}504$ and total underflow to zero. Equation (7.3) requires two sweeps over the logits—one pass to find $m$ and a second pass to accumulate $\ell$—before dividing in a third step.</p>

<div data-quiz="q1"></div>

<figure data-widget="flash-overflow" data-preset="fp16-overflow" class="wide"><figcaption>Left: logits against the float16 exponential ceiling $\ln 65{,}504 \approx 11.09$ (top) and resulting probabilities from online single-pass softmax versus naive unshifted float16 softmax (bottom). Right: max probability error across logit scales from $1$ to $1{,}000$.</figcaption></figure>

<div class="try"><ol>
<li>At the initial scale $12.5$, inspect the top bar: one logit clears the dashed $11.09$ ceiling, $\exp(x)$ hits $\infty$, and the naive float16 bars collapse to <code>NaN</code> while online softmax remains exact.</li>
<li>Click <em>Safe (6.0)</em> to see all three schemes agree below the $11.09$ wall, then drag the logit-scale slider slowly across $11.1$ to watch the exact discontinuous break.</li>
<li>Click <em>Extreme (1000)</em>. Even at scale $1{,}000$, online and two-pass safe softmax agree to machine precision ($&lt; 10^{-14}$) and sum to $1$.</li>
<li>Switch the pattern selector to <em>All negative (underflow)</em> to trigger the symmetric $0/0 = \text{NaN}$ failure when all logits drop below $-16.64$.</li>
</ol></div>

<aside class="pitfall">Computing softmax in <code>float16</code> without max-shifting—or casting scores to <code>float16</code> before subtracting the row maximum—can silently turn sharp attention heads into <code>NaN</code> during long-context inference. See <a href="#/pathologies">the pathologies gallery entry</a> on softmax overflow.</aside>

<h2 id="online-softmax">One pass through memory: online softmax</h2>

<p>Two-pass safe softmax solves overflow at the cost of reading the score vector twice—forcing either a full $N$-element buffer in SRAM or a round-trip to HBM. In 2018, Maxim Milakov and Natalia Gimelshein observed that the running normaliser does not have to wait for the global maximum: whenever a new block reveals a larger maximum $m^{(b)} &gt; m^{(b-1)}$, multiplying the earlier partial exponential sum by $e^{m^{(b-1)} - m^{(b)}}$ updates its reference frame retroactively in a single pass.</p>

<p>This <dfn data-term="flash-online-softmax">online softmax</dfn> recurrence maintains just two scalars per row as key-value blocks $B_b$ stream past:</p>

<div class="eq" id="eq-online-softmax">$$m^{(b)} = \max\!\left(m^{(b-1)},\, \max_{j \in B_b} x_j\right),\qquad \ell^{(b)} = e^{m^{(b-1)} - m^{(b)}}\,\ell^{(b-1)} + \sum_{j \in B_b} e^{x_j - m^{(b)}}$$<span class="eq-tag">(7.4)</span></div>

<p>Because both $m^{(b-1)} - m^{(b)} \le 0$ and $x_j - m^{(b)} \le 0$, every exponential in (7.4) stays bounded in $(0, 1]$ at every step—no overflow is possible even before the global maximum has been seen. After the last block, $m^{(T)} = \max_{1 \le j \le N} x_j$ and $\ell^{(T)} = \sum_{j=1}^N e^{x_j - m^{(T)}}$, matching the two-pass denominator exactly.</p>

<details class="deeper"><summary>Go deeper: proof that online rescaling equals two-pass safe softmax</summary>
<p>Factor $e^{-m^{(b)}}$ out of the inductive invariant $\ell^{(b-1)} = \sum_{j \in B_1 \cup \dots \cup B_{b-1}} e^{x_j - m^{(b-1)}}$:</p>
<p>$$e^{m^{(b-1)} - m^{(b)}} \ell^{(b-1)} = \sum_{j \in B_1 \cup \dots \cup B_{b-1}} e^{x_j - m^{(b-1)} + m^{(b-1)} - m^{(b)}} = \sum_{j \in B_1 \cup \dots \cup B_{b-1}} e^{x_j - m^{(b)}}.$$</p>
<p>Adding $\sum_{j \in B_b} e^{x_j - m^{(b)}}$ restores the exact same form over $B_1 \cup \dots \cup B_b$ with shift $m^{(b)}$. By induction across all $T$ blocks, $\ell^{(T)}$ equals the global max-shifted sum without ever storing past logits.</p>
</details>

<h2 id="tiling">Tiled FlashAttention in SRAM</h2>

<p>Online softmax gives the denominator $\ell_i$, yet full attention also multiplies weights $\mathbf{P}$ by values $\mathbf{V}$. <dfn data-term="flash-tiling">IO-aware tiling</dfn> extends the exact same rescaling identity to the output vector itself. Partition the query rows into blocks $\mathbf{Q}_i$ of size $B_r \times d$ and the key/value rows into blocks $\mathbf{K}_j, \mathbf{V}_j$ of size $B_c \times d$, holding an unnormalised SRAM output accumulator $\tilde{\mathbf{O}}_i \in \mathbb{R}^{B_r \times d}$ alongside $(m_i, \ell_i)$.</p>

<aside class="who" data-person="dao-et-al">Tri Dao, Daniel Y. Fu, Stefano Ermon, Atri Rudra, and Christopher Ré fused Milakov and Gimelshein’s online normaliser with SRAM matrix tiling in 2022, cutting attention HBM traffic quadratically in SRAM size and eliminating the $O(N^2)$ memory footprint.</aside>

<p>When processing key-value tile $j$ for query tile $i$ inside SRAM, the kernel executes four local operations before discarding the tile scores:</p>

<div class="eq" id="eq-flash-step">$$\begin{aligned}
\mathbf{S}_{ij} &= \frac{\mathbf{Q}_i \mathbf{K}_j^\top}{\sqrt{d}} \in \mathbb{R}^{B_r \times B_c},\qquad m_i^{\text{new}} = \max\!\left(m_i,\, \operatorname{rowmax}(\mathbf{S}_{ij})\right) \\
\tilde{\mathbf{P}}_{ij} &= \exp\!\left(\mathbf{S}_{ij} - m_i^{\text{new}}\right),\qquad \ell_i^{\text{new}} = e^{m_i - m_i^{\text{new}}}\ell_i + \operatorname{rowsum}(\tilde{\mathbf{P}}_{ij}) \\
\tilde{\mathbf{O}}_i^{\text{new}} &= \operatorname{diag}\!\left(e^{m_i - m_i^{\text{new}}}\right)\tilde{\mathbf{O}}_i + \tilde{\mathbf{P}}_{ij}\mathbf{V}_j
\end{aligned}$$<span class="eq-tag">(7.5)</span></div>

<p><dfn data-term="flash-rescaling">Output accumulator rescaling</dfn> by $\alpha = e^{m_i - m_i^{\text{new}}}$ keeps $\tilde{\mathbf{O}}_i$ strictly equal to $\sum_{b \le j} \exp(\mathbf{S}_{ib} - m_i^{\text{new}})\mathbf{V}_b$ after every key-value tile. Once all $T_c = \lceil N / B_c \rceil$ key-value tiles have streamed through SRAM, a single division $\mathbf{O}_i = \tilde{\mathbf{O}}_i / \ell_i$ writes the final output tile to HBM—avoiding $T_c - 1$ intermediate divisions and without ever writing $\mathbf{S}_{ij}$ or $\tilde{\mathbf{P}}_{ij}$ back to HBM. When $N$ is not divisible by $B_r$ or $B_c$, the final partial tile simply runs with clipped bounds $b_r = \min(B_r, N - r_0)$ and $b_c = \min(B_c, N - c_0)$.</p>

<div data-quiz="q2"></div>

<figure data-widget="flash-tiles" class="wide"><figcaption>Left: step-by-step FlashAttention generator streaming $Q$ tiles ($B_r$) and $K,V$ tiles ($B_c$) through on-chip SRAM. Blue highlights mark HBM/SRAM reads; yellow highlights mark active writes into $S_{ij}$, $(m_i,\ell_i)$, $O_i$, and HBM $O$. Right: HBM traffic versus sequence length $N$.</figcaption></figure>

<div class="try"><ol>
<li>Press <em>Next op</em> five times at $N = 8, B_r = 2, B_c = 2$ to trace one full tile cycle: <code>load K/V</code>, <code>scores Sᵢⱼ</code>, <code>update (m, ℓ)</code>, <code>rescale Oᵢ</code>, and watch the $(0,0)$ tile fade out without touching HBM.</li>
<li>Press <em>Finish pass</em> and inspect the readout <em>max |Flash − Naive|</em>: it stays under $10^{-14}$, confirming exact algebraic equivalence.</li>
<li>Switch $B_r$ to $3$ and $B_c$ to $3$ so $N = 8$ is non-divisible ($3 + 3 + 2$), then run <em>Finish pass</em> again: the final partial blocks still match naive attention to machine precision.</li>
<li>Toggle <em>SRAM M</em> between $32\text{ KiB}$ and $128\text{ KiB}$ on the right plot and observe how larger SRAM shifts the FlashAttention HBM curve downward while standard attention stays locked on its $O(N^2)$ asymptote.</li>
</ol></div>

<h2 id="io-complexity">IO complexity and when tiling wins</h2>

<p>To keep $\mathbf{Q}_i$, $\tilde{\mathbf{O}}_i$, $\mathbf{K}_j$, and $\mathbf{V}_j$ simultaneously inside an SRAM budget of $M$ scalars, FlashAttention sets block width $B_r = B_c \approx \lfloor M / (4d) \rfloor$ (with $M \gtrsim 4d^2$ so score tiles also fit comfortably in SRAM/registers). Reading each $\mathbf{Q}_i$ once and writing each $\mathbf{O}_i$ once moves $2Nd$ scalars, while streaming $\mathbf{K}$ and $\mathbf{V}$ across $T_r = \lceil N / B_r \rceil$ outer query blocks transfers $2 T_r N d$ scalars. Measuring total off-chip memory movement defines the algorithm’s <dfn data-term="flash-io-complexity">IO complexity</dfn>:</p>

<div class="eq" id="eq-io-complexity">$$\text{HBM}_{\text{flash}} = 2Nd\left(1 + \left\lceil \frac{N}{B_r} \right\rceil\right) = \Theta\!\left(\frac{N^2 d^2}{M} + Nd\right),\qquad \text{HBM}_{\text{naive}} = 4N^2 + 4Nd$$<span class="eq-tag">(7.6)</span></div>

<p>Comparing the leading terms shows why SRAM capacity governs speedup: $\frac{N^2 d^2}{M} &lt; N^2$ whenever $M &gt; d^2$. With typical head width $d = 64$ ($d^2 = 4{,}096$ floats) and $M = 32{,}768$ float16 elements ($64\text{ KiB}$ per SM, giving $B_c = 128$), FlashAttention cuts HBM traffic dramatically once $N &gt; B_c$ and eliminates the $O(N^2)$ HBM memory allocation completely:</p>

<div class="table-wrap"><table>
<thead><tr><th class="num">Sequence $N$</th><th class="num">Naive HBM traffic</th><th class="num">Flash HBM traffic</th><th class="num">Traffic reduction</th><th class="num">Peak $S/P$ in HBM</th></tr></thead>
<tbody>
<tr><td class="num">256</td><td class="num">0.63 MiB</td><td class="num">0.19 MiB</td><td class="num">3.3×</td><td class="num">0 B (eliminated)</td></tr>
<tr><td class="num">1,024</td><td class="num">8.50 MiB</td><td class="num">2.25 MiB</td><td class="num">3.8×</td><td class="num">0 B (eliminated)</td></tr>
<tr><td class="num">4,096</td><td class="num">130.0 MiB</td><td class="num">33.0 MiB</td><td class="num">3.9×</td><td class="num">0 B (eliminated)</td></tr>
<tr><td class="num">16,384</td><td class="num">2,056 MiB</td><td class="num">516 MiB</td><td class="num">4.0×</td><td class="num">0 B (eliminated)</td></tr>
</tbody></table></div>

<p>In FlashAttention-2, ordering the loops with $\mathbf{Q}_i$ outer and $\mathbf{K}_j, \mathbf{V}_j$ inner eliminates intermediate writes of $\tilde{\mathbf{O}}_i$ to HBM altogether and raises hardware occupancy across warps, pushing real kernels close to the GPU’s compute roofline rather than its memory-bandwidth wall. For the next stage—turning final hidden states and logits back into sampled tokens—continue to <a href="#/sampling">the decoding and sampling chapter</a>.</p>

<div data-quiz="q3"></div>
<div data-quiz="q4"></div>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>T. Dao, D. Y. Fu, S. Ermon, A. Rudra, and C. Ré, "FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness", <em>Advances in Neural Information Processing Systems (NeurIPS)</em> 35 (2022), arXiv:2205.14135.</li>
<li>T. Dao, "FlashAttention-2: Faster Attention with Better Parallelism and Work Partitioning", <em>ICLR</em> 2024, arXiv:2307.08691.</li>
<li>M. Milakov and N. Gimelshein, "Online normalizer calculation for softmax", arXiv:1805.02867 (2018).</li>
<li>A. Vaswani, N. Shazeer, N. Parmar, J. Uszkoreit, L. Jones, A. N. Gomez, Ł. Kaiser, and I. Polosukhin, "Attention Is All You Need", <em>NeurIPS</em> 2017, arXiv:1706.03762.</li>
<li>IEEE Computer Society, <em>IEEE Standard for Floating-Point Arithmetic (IEEE 754-2008)</em>: binary16 format specification ($e_{\max} = 15$, max normal $65{,}504$).</li>
</ol>
`,
  widgets: {
    'flash-overflow': mountFlashOverflow,
    'flash-tiles': mountFlashTiles,
  },
  quizzes: {
    q1: {
      type: 'predict',
      q: 'Before sliding the scale above $11.1$ in the figure below: what happens to naive unshifted <code>float16</code> softmax when a logit exceeds $\\ln 65504 \\approx 11.09$?',
      choices: [
        'Its probability clamps cleanly to $1.0$ while smaller entries become $0$.',
        '$\\exp(x)$ overflows to $\\infty$, making the sum $\\infty$ and producing $\\infty / \\infty = \\text{NaN}$ for the dominant entry.',
        'It loses 1 decimal digit of precision but still sums to $1.0$.',
      ],
      answer: 1,
      explain: 'Because binary16 saturates above $65504$ to $+\\infty$, both the numerator $\\exp(x_{\\max})$ and the denominator $\\sum_j \\exp(x_j)$ become $\\infty$, and IEEE division returns $\\text{NaN}$. Subtracting the running maximum keeps every exponent $\\le 0$.',
    },
    q2: {
      type: 'mcq',
      q: 'When a new key-value tile yields a larger row maximum $m_i^{\\text{new}} &gt; m_i$, why must FlashAttention multiply its running output accumulator $\\tilde{\\mathbf{O}}_i$ by $e^{m_i - m_i^{\\text{new}}}$?',
      choices: [
        'To apply causal masking across future tiles.',
        'To convert all earlier unnormalised weighted values $\\exp(S_{ib} - m_i)\\mathbf{V}_b$ from base $m_i$ to the new reference $m_i^{\\text{new}}$ before adding the new tile.',
        'To prevent $d$-dimensional dot products from exceeding the L2 cache line width.',
      ],
      answer: 1,
      explain: 'Every previous tile contribution was scaled by $e^{-m_i}$. Multiplying $\\tilde{\\mathbf{O}}_i$ by $e^{m_i - m_i^{\\text{new}}}$ re-bases all earlier terms to $e^{-m_i^{\\text{new}}}$ in one vector multiply, keeping the running sum algebraically exact.',
    },
    q3: {
      type: 'num',
      q: 'A float16 attention kernel uses head width $d = 64$ and an SRAM tile budget of $M = 32{,}768$ scalars ($B_c = B_r = \\lfloor M / (4d) \\rfloor$). How many HBM floats are saved at $N = 1{,}024$? First compute $B_r$: enter the integer value of $B_r$.',
      answer: 128,
      tol: 0.01,
      unit: 'tokens',
      explain: 'With $M = 32{,}768$ and $d = 64$, $4d = 256$, so $B_r = \\lfloor 32768 / 256 \\rfloor = 128$ tokens per tile. At $N = 1024$, that yields $T_r = 1024 / 128 = 8$ outer query blocks.',
    },
    q4: {
      type: 'mcq',
      q: 'Why does FlashAttention avoid writing $\\mathbf{S}_{ij}$ or $\\tilde{\\mathbf{P}}_{ij}$ to HBM even for non-divisible $(N, B_r, B_c)$?',
      choices: [
        'Because online softmax rescaling lets each outer query tile accumulate $\\tilde{\\mathbf{O}}_i$ and $(m_i, \\ell_i)$ solely in SRAM while streaming $\\mathbf{K}_j, \\mathbf{V}_j$ tiles with clipped edge lengths.',
        'Because FlashAttention approximates softmax with a linear kernel when $N$ is not a multiple of $B_c$.',
        'Because $\\mathbf{Q}_i \\mathbf{K}_j^\\top$ is always diagonal on the boundary blocks.',
      ],
      answer: 0,
      explain: 'FlashAttention is exact, not an approximation. Clipping the final tile to $\\min(B_r, N - r_0)$ and $\\min(B_c, N - c_0)$ covers every entry once while keeping all $S_{ij}$ scores strictly inside SRAM.',
    },
  },
  glossary: {
    'flash-hbm': {
      term: 'high-bandwidth memory (HBM)',
      def: 'Off-chip GPU DRAM (tens of GB at $2\\text{–}3\\text{ TB/s}$) where weights, activations, and KV caches reside; far larger than SRAM but roughly an order of magnitude slower.',
      section: 'memory-wall',
    },
    'flash-sram': {
      term: 'on-chip SRAM',
      def: 'Fast memory (shared memory and registers, $\\sim 200\\text{ KiB}$ per SM at $&gt; 19\\text{ TB/s}$) located directly next to GPU tensor cores, used to hold active FlashAttention tiles.',
      section: 'memory-wall',
    },
    'flash-fp16-overflow': {
      term: 'float16 exponential overflow',
      def: 'IEEE 754 binary16 saturates above $65{,}504$, so $\\exp(x)$ becomes $+\\infty$ whenever $x &gt; \\ln 65504 \\approx 11.09$, causing unshifted $\\exp(x) / \\sum \\exp(x)$ to evaluate $\\infty / \\infty = \\text{NaN}$.',
      section: 'overflow',
    },
    'flash-online-softmax': {
      term: 'online softmax',
      def: 'Single-pass softmax algorithm (Milakov & Gimelshein, 2018) that maintains running $(m, \\ell)$ and rescales earlier exponential sums by $e^{m_{\\text{old}} - m_{\\text{new}}}$ whenever a larger logit appears.',
      section: 'online-softmax',
    },
    'flash-tiling': {
      term: 'IO-aware tiling',
      def: 'Partitioning $\\mathbf{Q}, \\mathbf{K}, \\mathbf{V}$ into $(B_r, B_c)$ blocks sized to SRAM capacity $M$ so score tiles stay on-chip and only $O(N^2 d^2 / M)$ floats cross HBM.',
      section: 'tiling',
    },
    'flash-rescaling': {
      term: 'output accumulator rescaling',
      def: 'Multiplying the partial unnormalised SRAM output $\\tilde{\\mathbf{O}}_i$ by $e^{m_i - m_i^{\\text{new}}}$ before adding $\\tilde{\\mathbf{P}}_{ij}\\mathbf{V}_j$, preserving exactness without storing intermediate score matrices.',
      section: 'tiling',
    },
    'flash-io-complexity': {
      term: 'IO complexity',
      def: 'Total bytes transferred between slow off-chip HBM and fast on-chip SRAM; FlashAttention reduces attention IO from $\\Theta(N^2 + Nd)$ to $\\Theta(N^2 d^2 / M + Nd)$.',
      section: 'io-complexity',
    },
  },
  pathologies: [
    {
      id: 'softmax-overflow',
      name: 'Float16 softmax overflow (NaN logits)',
      family: 'numerics',
      symptom: 'Attention weights or output rows suddenly turn into <code>NaN</code> or collapse to zeros as soon as any attention score or logit exceeds $\\approx 11.09$, or underflow to $0/0 = \\text{NaN}$ when all logits lie below $-16.64$.',
      cause: 'IEEE 754 binary16 has a maximum finite value of $65{,}504$. Unshifted $\\exp(x)$ overflows to $+\\infty$ past $\\ln 65504 \\approx 11.09$, turning $\\exp(x_{\\max}) / \\sum_j \\exp(x_j)$ into $\\infty / \\infty = \\text{NaN}$.',
      diagnose: 'Inspect pre-softmax logit extrema ($\\max |S_{ij}|$): any entry above $11.09$ in float16 guarantees overflow without max-shifting; compare against a float32/float64 max-shifted reference.',
      mitigations: [
        'Subtract the running row maximum (2-pass safe softmax or single-pass online softmax) so every exponent satisfies $x_i - m \\le 0$ and $\\exp(x_i - m) \\in (0, 1]$.',
        'Accumulate softmax normalisers $(m, \\ell)$ and output accumulators $\\tilde{\\mathbf{O}}_i$ in <code>float32</code> inside SRAM even when $\\mathbf{Q}, \\mathbf{K}, \\mathbf{V}$ inputs are <code>float16</code> or <code>bfloat16</code>.',
        'Scale dot products by $1/\\sqrt{d}$ (and optionally apply logit soft-capping or QK-norm) to keep raw attention scores bounded.',
      ],
      section: 'overflow',
      demo: { widget: 'flash-overflow', data: { preset: 'fp16-overflow' } },
    },
  ],
};
