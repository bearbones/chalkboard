// Chapter 6: The KV cache and the roofline wall. Autoregressive state footprint
// across MHA/GQA/MQA, arithmetic intensity vs. the GPU ridge point, why batch-1
// decode is memory-bandwidth-bound while prefill saturates compute, and speculative decoding.
// Kernel: src/sims/inference.js; tests: tests/llm-course/sims-inference.test.js.

import { mountKvRoofline } from './kv-cache-roofline/kv-roofline.js';
import { mountKvMemoryTrace } from './kv-cache-roofline/kv-memory-trace.js';

export const chapter = {
  id: 'kv-cache-roofline',
  title: 'The KV cache and the roofline wall',
  short: 'KV cache & roofline',
  blurb: 'Why autoregressive decoding hits a memory-bandwidth wall at batch size 1, how GQA shrinks the KV cache, and how speculative decoding trades spare compute for latency.',
  minutes: 30,
  html: String.raw`
<p class="lead-in">Once a Transformer finishes <a href="#/transformer-block">training its weights with AdamW</a>, running that model to generate text splits into two sharply different hardware regimes. Processing an entire prompt in parallel (prefill) saturates GPU tensor cores, whereas generating one token at a time (decode) spends almost all its time streaming model weights and cached keys and values out of high-bandwidth memory while arithmetic units sit idle.</p>

<h2 id="kv-footprint">Autoregressive reuse and the KV cache footprint</h2>

<p>Causal self-attention computes queries, keys, and values at every token position. When generating token $t+1$ autoregressively after positions $1 \dots t$, causal masking guarantees that keys $\mathbf{k}_1, \dots, \mathbf{k}_t$ and values $\mathbf{v}_1, \dots, \mathbf{v}_t$ never depend on future tokens. Recomputing those $t$ past vectors from scratch on every new token would multiply decode work quadratically in context length. Storing them in a persistent <dfn data-term="kv-cache">KV cache</dfn> reduces per-step arithmetic to a single query vector $\mathbf{q}_{t+1}$ dot-producted against cached keys, trading compute for GPU memory capacity and memory bandwidth.</p>

<p>Across $L$ Transformer blocks, $n_{\mathrm{kv}}$ key-value heads of width $d_h$, context length $T$, batch size $B$, and element byte width $b$ ($b = 2$ for BF16, $b = 1$ for FP8), storing both $\mathbf{K}$ and $\mathbf{V}$ requires</p>

<div class="eq" id="eq-kv-bytes">$$\mathrm{Bytes}_{\mathrm{KV}} = 2\,L\,n_{\mathrm{kv}}\,d_h\,T\,B\,b$$<span class="eq-tag">(6.1)</span></div>

<p>Early Transformers used multi-head attention (MHA) with $n_{\mathrm{kv}} = H$ separate key-value heads matching the $H$ query heads (<a href="#/mha-rope">multi-head subspaces</a>). Shazeer (2019) showed that sharing a single key-value head across all $H$ query heads—multi-query attention (MQA, $n_{\mathrm{kv}} = 1$)—shrinks the cache $H$-fold. <dfn data-term="kv-gqa">Grouped-query attention (GQA)</dfn> (Ainslie et al., 2023) interpolates between those extremes by dividing $H$ query heads into $n_{\mathrm{kv}}$ groups of $g = H/n_{\mathrm{kv}}$ queries sharing each key-value head, compressing cache memory and bandwidth traffic by an exact factor of $g$.</p>

<div class="table-wrap"><table>
<thead><tr><th>Attention scheme ($L=32, H=32, d_h=128$, BF16)</th><th class="num">$n_{\mathrm{kv}}$</th><th class="num">Query / KV group $g$</th><th class="num">KV at $B=1, T=8{,}192$</th><th class="num">KV at $B=32, T=8{,}192$</th></tr></thead>
<tbody>
<tr><td>MHA (full heads)</td><td class="num">32</td><td class="num">1</td><td class="num">4.29 GB</td><td class="num">137.4 GB (exceeds 80 GB)</td></tr>
<tr><td>GQA-8 (Llama-3 8B)</td><td class="num">8</td><td class="num">4</td><td class="num">1.07 GB</td><td class="num">34.4 GB</td></tr>
<tr><td>GQA-4</td><td class="num">4</td><td class="num">8</td><td class="num">0.54 GB</td><td class="num">17.2 GB</td></tr>
<tr><td>MQA (single KV head)</td><td class="num">1</td><td class="num">32</td><td class="num">0.13 GB</td><td class="num">4.3 GB</td></tr>
</tbody></table></div>

<aside class="who" data-person="dao-et-al">FlashAttention exploits GPU SRAM tiling so prefill avoids writing the $T\times T$ score matrix to HBM. During autoregressive decode, however, the linear-size KV cache still lives in HBM and must be streamed across the memory bus at every generated token.</aside>

<div data-quiz="q1"></div>

<figure data-widget="kv-memory-trace" class="wide"><figcaption>Left: step-by-step trace of parallel prefill (writing $T_p = 6$ slots at once) followed by sequential decode (appending 1 slot in yellow while reading every prior slot in blue). Right: stacked GPU HBM footprint of weights and KV cache under MHA vs. GQA/FP8 against an 80 GB VRAM budget.</figcaption></figure>

<div class="try"><ol>
<li>Press <em>Next step</em> repeatedly on the left panel. Prefill populates all 6 prompt slots in one pass with zero KV reads; decode step 1 appends slot 7 and reads 6 slots, step 2 reads 7 slots, and the per-step read bar grows linearly so total traffic grows quadratically across generated tokens.</li>
<li>On the right panel, set <em>Serving batch $B$</em> to $32$ and <em>Serving context $T$</em> to $8{,}192$ under <em>MHA (32)</em> in <em>BF16</em>: total HBM climbs past 150 GB, nearly double an 80 GB GPU.</li>
<li>Switch <em>KV heads</em> to <em>GQA-8 (4×)</em> and then <em>FP8 (1 B)</em>: the KV cache shrinks first by $4\times$ to 34.4 GB and then by another $2\times$ to 17.2 GB, fitting the entire 32-sequence batch inside 80 GB with room to spare.</li>
</ol></div>

<h2 id="roofline-wall">Arithmetic intensity and the roofline model</h2>

<p>To determine whether a GPU kernel is limited by chip speed or memory wiring, Williams, Waterman, and Patterson (2009) introduced the <dfn data-term="kv-roofline">Roofline model</dfn>. Every kernel has an <dfn data-term="kv-arithmetic-intensity">arithmetic intensity</dfn> $I$ measuring floating-point operations executed per byte transferred between HBM and the compute cores, and every processor has a <dfn data-term="kv-ridge-point">ridge point</dfn> $I^*$ where its memory-bandwidth slope meets its peak compute ceiling:</p>

<div class="eq" id="eq-roofline">$$I = \frac{\mathrm{FLOPs}}{\mathrm{Bytes}_{\mathrm{HBM}}}, \qquad I^* = \frac{\mathrm{Peak\ FLOP/s}}{\mathrm{HBM\ Bandwidth}}, \qquad P_{\text{attained}} = \min\!\left(\mathrm{Peak\ FLOP/s},\; I \cdot \mathrm{Bandwidth}\right)$$<span class="eq-tag">(6.2)</span></div>

<p>On an NVIDIA H100 SXM GPU in BF16 ($\mathrm{Peak} = 989\text{ TFLOP/s}$, $\mathrm{Bandwidth} = 3.35\text{ TB/s}$), the ridge point sits at $I^* = 989 / 3.35 \approx 295\text{ FLOP/byte}$. On an A100 80 GB ($\mathrm{Peak} = 312\text{ TFLOP/s}$, $\mathrm{Bandwidth} = 2.04\text{ TB/s}$), $I^* \approx 153\text{ FLOP/byte}$. Kernels with $I &lt; I^*$ are memory-bandwidth-bound, leaving tensor cores waiting on bytes; kernels with $I \ge I^*$ are compute-bound and run at peak hardware throughput.</p>

<p>Prefill and decode fall on opposite sides of $I^*$. During <strong>prefill</strong> over $B$ prompts of length $T$, all $B\,T$ tokens share a single load of the $N$ active model weights ($N b_w$ bytes) while executing $2 B T N + 2 B L H d_h T^2$ FLOPs. Even at $B = 1$ and $T = 4{,}096$, BF16 prefill achieves $I_{\text{prefill}} \approx 4{,}200\text{ FLOP/byte} \gg 295$, saturating 100% of H100 compute at roughly $61{,}500\text{ tokens/s}$.</p>

<p>During <strong>decode</strong> of one token per sequence at batch size $B$, every weight matrix must still be streamed from HBM along with the entire $T$-token KV cache, yet those bytes multiply only $B$ query vectors:</p>

<div class="eq" id="eq-decode-intensity">$$I_{\text{decode}} = \frac{2 B N + 4 B L H d_h T}{N b_w + 2 L n_{\mathrm{kv}} d_h (T + 1) B b_{\mathrm{kv}}} \;\overset{B = 1}{\approx}\; \frac{2}{b_w} \approx 1\text{ FLOP/byte (BF16)}$$<span class="eq-tag">(6.3)</span></div>

<p>At $B = 1$ in BF16, $I_{\text{decode}} \approx 1.0\text{ FLOP/byte}$ sits nearly $300\times$ below the H100 ridge point, achieving $3.35\text{ TFLOP/s}$ ($0.34\%$ of peak compute) and roughly $180\text{--}215\text{ tokens/s}$. Increasing batch size $B$ amortises the weight read $N b_w$ across $B$ sequences until the KV cache read dominates the denominator, where decode intensity hits the attention-KV bandwidth ceiling:</p>

<div class="eq" id="eq-kv-asymptote">$$\lim_{T \to \infty} I_{\text{attn-kv}} = \frac{4 L H d_h T}{2 L n_{\mathrm{kv}} d_h T b_{\mathrm{kv}}} = \frac{2\,(H / n_{\mathrm{kv}})}{b_{\mathrm{kv}}}$$<span class="eq-tag">(6.4)</span></div>

<p>With MHA ($H/n_{\mathrm{kv}} = 1$) in BF16, attention KV reads cap out at $1\text{ FLOP/byte}$ regardless of batch size. Grouping 4 or 8 queries per KV head (GQA) and quantising KV entries to FP8 ($b_{\mathrm{kv}} = 1$) lifts that ceiling to $8\text{--}16\text{ FLOP/byte}$, allowing larger serving batches to boost throughput before hitting HBM capacity.</p>

<div data-quiz="q2"></div>

<figure data-widget="kv-roofline" class="wide"><figcaption>Log-log GPU roofline plotting the HBM bandwidth ramp, peak tensor-core ceiling, and ridge point $I^*$. Compare the live <strong>Prefill</strong> diamond against the <strong>Decode</strong> dot and dashed batch-scaling sweep as you vary GPU, precision, GQA ratio, batch size $B$, and context $T$.</figcaption></figure>

<div class="try"><ol>
<li>Select <em>MHA (32 KV)</em> at $B = 1$, $T = 4{,}096$ on the H100 in BF16. The decode dot sits at $I = 1.0\text{ FLOP/B}$, using only $0.34\%$ of chip compute while generating $178\text{ tok/s}$, whereas prefill sits on the flat ceiling at $989\text{ TFLOP/s}$.</li>
<li>Drag <em>Batch size $B$</em> from $1$ up to $64$ under <em>MHA</em> vs. <em>GQA-8</em>. Under MHA, VRAM hits $154\text{ GB}$ (OOM on an 80 GB card) and the batch sweep flattens early; under GQA-8, VRAM drops to $49.4\text{ GB}$ and decode throughput climbs past $4{,}300\text{ tok/s}$.</li>
<li>Switch <em>Precision</em> from <em>BF16 (2 B)</em> to <em>FP8 (1 B)</em>: halving weight and KV bytes doubles memory-bound decode throughput immediately, while doubling the hardware ridge point $I^*$ from $295$ to $591\text{ FLOP/B}$.</li>
</ol></div>

<aside class="pitfall">Doubling tensor-core FLOPs on a next-generation GPU accelerates prefill, yet barely speeds up batch-1 decode unless HBM bandwidth or KV compression improves alongside compute. See the <a href="#/pathologies">pathologies gallery</a> entry for the decode memory-bandwidth wall.</aside>

<details class="deeper"><summary>Go deeper: deriving the GQA batch-scaling ceiling</summary>
<p>In a single decode attention step for one KV head over $T$ cached positions, the GPU loads $T$ key vectors and $T$ value vectors of width $d_h$, transferring $2\,d_h\,T\,b_{\mathrm{kv}}$ bytes from HBM. When $g = H / n_{\mathrm{kv}}$ query heads share that single KV head inside SRAM registers, they perform $2 g d_h T$ FLOPs for $\mathbf{q}_h \cdot \mathbf{k}$ scores plus $2 g d_h T$ FLOPs for the weighted sum over $\mathbf{v}$, totalling $4 g d_h T$ FLOPs. Dividing FLOPs by bytes cancels $d_h$ and $T$ cleanly, leaving $I_{\text{attn-kv}} = 2 g / b_{\mathrm{kv}}$.</p>
</details>

<h2 id="speculative">Speculative decoding: trading idle compute for latency</h2>

<p>Batch-1 decode uses less than 1% of GPU arithmetic capacity because loading weights takes hundreds of times longer than multiplying them against a single token vector. <dfn data-term="kv-speculative-decoding">Speculative decoding</dfn> (Leviathan, Kalman, and Matias, 2023) turns that spare compute into lower latency without changing the output distribution.</p>

<p>A fast draft model proposes $K$ candidate future tokens sequentially. The large target model then evaluates all $K + 1$ positions in a single parallel verification pass—acting like a tiny prefill of length $K + 1$ whose weight reads take nearly the same wall-clock time as generating a single token. Modified rejection sampling accepts a prefix of length $j \le K$ while guaranteeing exact equivalence to sampling from the target model alone, and emits one corrected (or bonus) token at position $j + 1$.</p>

<p>If each draft token matches the target with expected acceptance probability $\alpha \in [0, 1]$, the expected number of target-equivalent tokens produced per verification step follows a finite geometric series:</p>

<div class="eq" id="eq-speculative">$$\mathbb{E}[\text{tokens per step}] = 1 + \alpha + \alpha^2 + \dots + \alpha^K = \begin{cases} \dfrac{1 - \alpha^{K+1}}{1 - \alpha}, & 0 \le \alpha &lt; 1, \\[8pt] K + 1, & \alpha = 1. \end{cases}$$<span class="eq-tag">(6.5)</span></div>

<div class="table-wrap"><table>
<thead><tr><th>Acceptance rate $\alpha$</th><th class="num">$K = 4$ expected tokens/step</th><th class="num">$K = 8$ expected tokens/step</th><th class="num">Asymptotic limit $1/(1-\alpha)$</th></tr></thead>
<tbody>
<tr><td>$\alpha = 0.60$</td><td class="num">2.31</td><td class="num">2.47</td><td class="num">2.50</td></tr>
<tr><td>$\alpha = 0.80$</td><td class="num">3.36</td><td class="num">4.33</td><td class="num">5.00</td></tr>
<tr><td>$\alpha = 0.90$</td><td class="num">4.10</td><td class="num">6.13</td><td class="num">10.00</td></tr>
<tr><td>$\alpha = 1.00$</td><td class="num">5.00</td><td class="num">9.00</td><td class="num">—</td></tr>
</tbody></table></div>

<p>Because verifying $K = 4$ tokens stays well below the H100 ridge point ($I \approx 5\text{ FLOP/B} \ll 295$), verification takes almost the same time as one unbatched decode step—yielding $2.3\times$ to $4.1\times$ faster single-stream latency whenever $\alpha \ge 0.6$ and draft overhead is small. Once batch size $B$ grows large enough to approach compute saturation, however, verifying $K+1$ tokens per sequence increases total FLOPs $(K+1)$-fold and loses its speedup.</p>

<div data-quiz="q3"></div>

<div data-quiz="q4"></div>

<details class="deeper"><summary>Go deeper: why rejection sampling keeps exact target distribution</summary>
<p>Given draft probability $q(x)$ and target probability $p(x)$ for the next token $x_t$, speculative verification accepts a proposed token $x \sim q$ with probability $\min(1, p(x)/q(x))$. If rejected, it resamples from the residual distribution $p'(x) \propto \max(0, p(x) - q(x))$. Summing the probability of accepting $x$ directly, $\min(q(x), p(x))$, with the probability of rejecting and drawing $x$ from $p'$ recovers $p(x)$ identically for every vocabulary item—making speculative decoding mathematically lossless, unlike <a href="#/sampling">temperature or nucleus truncation</a>.</p>
</details>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>S. Williams, A. Waterman, and D. Patterson, "Roofline: An Insightful Visual Performance Model for Multicore Architectures", <em>Commun. ACM</em> 52(4) (2009) 65–76.</li>
<li>N. Shazeer, "Fast Transformer Decoding: One Write-Head is All You Need" (MQA), 2019, arXiv:1911.02150.</li>
<li>J. Ainslie et al., "GQA: Training Generalized Multi-Query Transformer Models from Multi-Head Checkpoints", <em>EMNLP 2023</em>, arXiv:2305.13245.</li>
<li>R. Pope et al., "Efficiently Scaling Transformer Inference", <em>MLSys 2023</em>, arXiv:2211.05102.</li>
<li>Y. Leviathan, M. Kalman, and Y. Matias, "Fast Inference from Transformers via Speculative Decoding", <em>ICML 2023</em>, arXiv:2211.17192.</li>
<li>T. Dao et al., "FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness", <em>NeurIPS 2022</em>, arXiv:2205.14135 (see also <a href="#/flash-attention">the FlashAttention chapter</a>).</li>
</ol>
`,
  widgets: {
    'kv-roofline': mountKvRoofline,
    'kv-memory-trace': mountKvMemoryTrace,
  },
  quizzes: {
    q1: {
      type: 'num',
      q: 'Compute the exact KV cache size in GiB ($1\\text{ GiB} = 2^{30}\\text{ bytes}$) for a 32-layer GQA-8 model ($n_{\\mathrm{kv}} = 8$, $d_h = 128$) serving batch $B = 16$ at context length $T = 4{,}096$ in BF16 ($b = 2$).',
      answer: 8,
      tol: 0.01,
      unit: 'GiB',
      explain: '$2 \\times L \\times n_{\\mathrm{kv}} \\times d_h \\times T \\times B \\times b = 2 \\times 32 \\times 8 \\times 128 \\times 4{,}096 \\times 16 \\times 2 = 2^{33}\\text{ bytes} = 8\\text{ GiB}$ ($8.59\\text{ GB}$). Full MHA ($n_{\\mathrm{kv}} = 32$) would require $32\\text{ GiB}$ ($34.4\\text{ GB}$) for the same batch.',
    },
    q2: {
      type: 'predict',
      q: 'In the Roofline figure below, you will run batch-1 decode in BF16 on an H100 ($I^* \\approx 295\\text{ FLOP/byte}$) with MHA at $T = 4{,}096$. Roughly what fraction of the H100 tensor-core peak FLOP/s will decode attain?',
      choices: [
        'Around 50%, because attention only touches cached keys and values.',
        'Around 100%, because dense matrix multiplies saturate tensor cores.',
        'Under 1% (about 0.34%), because $I_{\\text{decode}} \\approx 1\\text{ FLOP/byte}$ sits nearly $300\\times$ below the ridge point.',
        'Around 25%, limited by the $4\\times$ size of the FFN.',
      ],
      answer: 2,
      explain: 'At $B = 1$ in BF16, every weight byte ($2\\text{ bytes}$) produces only 2 FLOPs, giving $I \\approx 1.0\\text{ FLOP/byte}$. Attained compute is $I \\cdot \\mathrm{Bandwidth} = 3.35\\text{ TFLOP/s}$ out of $989\\text{ TFLOP/s}$, or $0.34\\%$ utilisation.',
    },
    q3: {
      type: 'num',
      q: 'Using speculative decoding with draft length $K = 4$ and per-token acceptance probability $\\alpha = 0.8$, what is the exact expected number of tokens produced per verification step?',
      answer: 3.3616,
      tol: 0.005,
      unit: 'tokens/step',
      explain: 'The geometric sum $(1 - \\alpha^{K+1})/(1 - \\alpha) = (1 - 0.8^5)/(1 - 0.8) = 0.67232 / 0.2 = 3.3616$ target-exact tokens per verification step, because 0 to 4 draft tokens are accepted and the target always provides one corrected or bonus token.',
    },
    q4: {
      type: 'mcq',
      q: 'Why does GQA ($H/n_{\\mathrm{kv}} = 8$) lift high-batch decode throughput more effectively than simply buying a GPU with double the peak FLOP/s?',
      choices: [
        'GQA removes the need to load model weights from HBM during decode.',
        'High-batch, long-context decode is capped by the KV-cache arithmetic intensity ceiling $2(H/n_{\\mathrm{kv}})/b_{\\mathrm{kv}}$ far below the GPU ridge point, so shrinking KV traffic increases attained bandwidth efficiency while extra FLOPs sit idle.',
        'Doubling peak FLOP/s lowers HBM bandwidth proportionally.',
        'GQA turns causal attention into an $O(1)$-memory recurrent layer.',
      ],
      answer: 1,
      explain: 'Once batch size $B$ amortises model weight reads, HBM traffic is dominated by streaming the KV cache. GQA shrinks KV bytes per query by $H/n_{\\mathrm{kv}}$, raising both the arithmetic intensity ceiling and maximum batch capacity inside 80 GB VRAM.',
    },
  },
  glossary: {
    'kv-cache': {
      term: 'KV cache',
      def: 'Cached key and value tensors from past tokens stored across layers in GPU HBM ($2 L n_{\\mathrm{kv}} d_h T B b$ bytes), turning autoregressive decode into $O(T)$ work per step at the cost of linear memory growth and full-cache HBM reads.',
      section: 'kv-footprint',
    },
    'kv-gqa': {
      term: 'Grouped-query attention (GQA)',
      def: 'Attention layout sharing $n_{\\mathrm{kv}} < H$ key-value heads across groups of $g = H/n_{\\mathrm{kv}}$ query heads, shrinking KV cache footprint and bandwidth traffic by an exact factor of $g$.',
      section: 'kv-footprint',
    },
    'kv-arithmetic-intensity': {
      term: 'Arithmetic intensity',
      def: 'Ratio $I = \\mathrm{FLOPs}/\\mathrm{Bytes}_{\\mathrm{HBM}}$ of arithmetic operations performed to bytes transferred from memory; determines whether a kernel is bandwidth-bound or compute-bound.',
      section: 'roofline-wall',
    },
    'kv-ridge-point': {
      term: 'Hardware ridge point',
      def: 'Ratio $I^* = \\mathrm{Peak\\ FLOP/s} / \\mathrm{Bandwidth}$ (about $295\\text{ FLOP/byte}$ on an H100 in BF16): the minimum arithmetic intensity needed to saturate peak chip compute.',
      section: 'roofline-wall',
    },
    'kv-roofline': {
      term: 'Roofline model',
      def: 'Log-log performance bound $P = \\min(\\mathrm{Peak},\\; I \\cdot \\mathrm{Bandwidth})$ plotting attained compute against arithmetic intensity to separate bandwidth-starved from compute-saturated kernels.',
      section: 'roofline-wall',
    },
    'kv-speculative-decoding': {
      term: 'Speculative decoding',
      def: 'Draft-and-verify decoding in which a small draft model proposes $K$ tokens and the target model verifies all $K+1$ positions in one parallel pass via lossless rejection sampling, returning $(1 - \\alpha^{K+1})/(1 - \\alpha)$ expected tokens per step.',
      section: 'speculative',
    },
  },
  pathologies: [
    {
      id: 'decode-bandwidth-wall',
      name: 'Decode memory-bandwidth wall',
      family: 'memory',
      symptom: 'Batch-1 autoregressive generation crawls at ~1% of GPU tensor-core FLOPs (around 170–220 tok/s on an 8B BF16 model on H100), and upgrading to faster compute barely moves tokens/sec.',
      cause: 'Generating one token per sequence performs ~2 FLOPs per weight byte and streams the entire model plus all cached KV entries from HBM, pinning arithmetic intensity at $I \\approx 1\\text{ FLOP/byte}$ against a hardware ridge point of $295\\text{ FLOP/byte}$.',
      diagnose: 'Compute $I = \\mathrm{FLOPs}/\\mathrm{Bytes}$ and check whether $I \\ll I^*$ and GPU memory bandwidth utilisation approaches 100% while SM compute stays under 5%.',
      mitigations: [
        'Increase serving batch size $B$ (continuous batching) to amortise weight reads across concurrent sequences until VRAM or latency budgets saturate.',
        'Use Grouped-Query Attention (GQA) or Multi-Query Attention (MQA) to shrink KV cache bytes by $H/n_{\\mathrm{kv}}$ and lift the attention-KV intensity ceiling.',
        'Quantise weights and KV cache to FP8/INT8 or INT4 to cut HBM bytes moved per step in half or by $4\\times$.',
        'For low-batch latency, use speculative decoding to verify $K$ draft tokens in one memory-bound pass, trading idle compute for $(1 - \\alpha^{K+1})/(1 - \\alpha)$ tokens per step.',
      ],
      section: 'roofline-wall',
      demo: { widget: 'kv-roofline', data: { preset: 'decode-starved' } },
    },
  ],
};
