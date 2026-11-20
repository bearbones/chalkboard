// Chapter 5: Inside the Transformer block. Pre-RMSNorm vs. Post-LayerNorm
// across depth 48, SwiGLU feed-forward parameter and 2N/6N FLOP accounting,
// cosine warmup schedules, and AdamW's decoupled weight decay on ill-conditioned ravines.
// Kernel: src/sims/optim.js; tests: tests/llm-course/sims-optim.test.js.

import { mountBlockNorm } from './transformer-block/block-norm.js';
import { mountBlockAdamW } from './transformer-block/block-adamw.js';

export const chapter = {
  id: 'transformer-block',
  title: 'Inside the block: norms, SwiGLU, and AdamW',
  short: 'Blocks & AdamW',
  blurb: 'Pre-RMSNorm vs. Post-LayerNorm across 48 blocks, SwiGLU parameter and FLOP accounting, cosine warmup schedules, and why decoupled weight decay separates AdamW from Adam.',
  minutes: 30,
  html: String.raw`
<p class="lead-in">Once <a href="#/mha-rope">multi-head attention and rotary embeddings</a> assemble context across positions, the remaining work of a Transformer happens inside a repeated two-stage residual block: normalisation, sublayer mixing, a gated feed-forward network, and an adaptive optimiser that trains billions of coupled weights without blowing up. At depths of 32 to 96 blocks, three engineering choices decide whether training converges smoothly or collapses: placing RMSNorm ahead of each sublayer rather than across the residual trunk, sizing SwiGLU matrices to balance capacity with $2N$ and $6N$ FLOP budgets, and decoupling weight decay from second-moment scaling in AdamW.</p>

<h2 id="residual-norms">Pre-Norm vs. Post-Norm: keeping 48 blocks alive</h2>

<p>A deep Transformer block adds each sublayer's output back onto a residual stream $\mathbf{x}_\ell \in \mathbb{R}^d$. Without normalisation, passing activations through 48 blocks compounds weight gain multiplicatively, and gated nonlinearities accelerate the blow-up once coordinates exceed unit scale. Normalisation rescales every token's $d$-dimensional vector to a steady amplitude before matrices multiply it.</p>

<p>The original Transformer used <dfn data-term="block-layernorm">LayerNorm</dfn>, which centres each token vector by subtracting its mean $\mu = \frac{1}{d}\sum_{i=1}^d x_i$ and divides by its standard deviation $\sigma$, then applies learned affine parameters $\boldsymbol{\gamma}$ and $\boldsymbol{\beta}$:</p>

<div class="eq" id="eq-layernorm">$$\operatorname{LayerNorm}(\mathbf{x}) = \frac{\mathbf{x} - \mu}{\sqrt{\sigma^2 + \varepsilon}} \odot \boldsymbol{\gamma} + \boldsymbol{\beta}, \qquad \sigma^2 = \frac{1}{d}\sum_{i=1}^d (x_i - \mu)^2$$<span class="eq-tag">(5.1)</span></div>

<p>Because neural network weights already sit inside linear projections before and after normalisation, Zhang and Sennrich (2019) observed that re-centring the mean adds a second reduction pass over memory while contributing little to stabilisation. Dropping mean subtraction and bias gives <dfn data-term="block-rmsnorm">RMSNorm</dfn>, which divides directly by the root-mean-square magnitude:</p>

<div class="eq" id="eq-rmsnorm">$$\operatorname{RMSNorm}(\mathbf{x}) = \frac{\mathbf{x}}{\operatorname{RMS}(\mathbf{x})} \odot \boldsymbol{\gamma}, \qquad \operatorname{RMS}(\mathbf{x}) = \sqrt{\frac{1}{d}\sum_{i=1}^d x_i^2 + \varepsilon}$$<span class="eq-tag">(5.2)</span></div>

<p>Setting $\boldsymbol{\gamma} = \mathbf{1}$ guarantees $\operatorname{RMS}(\mathbf{y}) \to 1$ as $\varepsilon \to 0$, cutting memory traffic on GPU kernels because only one pass over $x_i^2$ is needed before rescaling.</p>

<p>Where normalisation sits relative to the residual addition matters far more than the choice between mean-centring and RMS scaling. In a <dfn data-term="block-post-norm">Post-LayerNorm</dfn> block, normalisation wraps the outside of the residual addition: $\mathbf{x}_{\ell} = \operatorname{LayerNorm}(\mathbf{x}_{\ell-1} + F_\ell(\mathbf{x}_{\ell-1}))$. In a <dfn data-term="block-pre-norm">Pre-RMSNorm</dfn> block, normalisation sits only on the branch input, leaving the residual highway untouched:</p>

<div class="eq" id="eq-pre-post">$$\mathbf{x}_\ell^{\text{Pre}} = \mathbf{x}_{\ell-1} + F_\ell\!\left(\operatorname{RMSNorm}(\mathbf{x}_{\ell-1})\right), \qquad \mathbf{x}_\ell^{\text{Post}} = \operatorname{LayerNorm}\!\left(\mathbf{x}_{\ell-1} + F_\ell(\mathbf{x}_{\ell-1})\right)$$<span class="eq-tag">(5.3)</span></div>

<p>Differentiating equation (5.3) backward through 48 blocks explains the stability gap. In Post-LayerNorm, every normalisation layer sits directly on the skip trunk, so the backward signal passes through $2L$ Jacobian projections $\frac{1}{\sigma_u}(I - \frac{1}{d}\mathbf{1}\mathbf{1}^\top - \hat{\mathbf{u}}\hat{\mathbf{u}}^\top)(I + J_{F_\ell})$ while forward activations remain pinned at $\operatorname{RMS} = 1$. Whenever a sublayer's Jacobian gain exceeds its forward variance ratio, gradients amplify layer by layer toward the input without disturbing forward activation norms. In Pre-RMSNorm, the identity branch $I$ passes $\partial \mathcal{L}/\partial \mathbf{x}_L$ directly down to $\mathbf{x}_0$, while the growing residual norm $\operatorname{RMS}(\mathbf{x}_\ell) \propto \sqrt{\ell}$ automatically scales down the branch Jacobian $\partial \operatorname{RMSNorm}/\partial \mathbf{x}_\ell \propto 1/\operatorname{RMS}(\mathbf{x}_\ell)$ at deeper blocks.</p>

<aside class="who" data-person="vaswani-et-al">The 2017 Transformer introduced Post-LayerNorm blocks at six layers, where carefully tuned learning-rate warmup prevented early divergence. Scaling beyond 24–48 layers pushed language models toward Pre-Norm and Pre-RMSNorm.</aside>

<div data-quiz="q1"></div>

<figure data-widget="block-norm" class="wide"><figcaption>Exact forward activation RMS (left) and reverse-mode backward gradient norm (right, log scale) across a 48-block residual stack with attention-mixing and SwiGLU sublayers. Toggle Pre-RMSNorm, Post-LayerNorm, and No norm, and push the branch initialisation scale $\sigma$ up past 1.0.</figcaption></figure>

<div class="try"><ol>
<li>At $\sigma = 1.00$ in <em>Pre vs Post</em> mode, compare the two curves. Pre-RMSNorm lets forward RMS climb smoothly as $\sqrt{\ell}$ to about 7.6 while keeping the backward gradient spread near $\times 6.5$; Post-LayerNorm pins forward RMS at 1.00 while backward gradients climb by nearly $\times 30$.</li>
<li>Drag <em>Init scale $\sigma$</em> to $1.50$ and switch to <em>Post-LayerNorm</em>. Forward RMS remains flat at 1.00, hiding a $\times 3{,}400$ backward gradient blow-up toward block 0, whereas the dashed Pre-RMSNorm reference stays near $\times 14$.</li>
<li>Tick <em>GPT-2 residual scale $1/\sqrt{2L}$</em> on Pre-RMSNorm. Scaling output projections by $1/\sqrt{2L}$ holds forward RMS near 1.4 and compresses the gradient spread across 48 blocks to nearly $\times 1$.</li>
<li>Switch to <em>No norm</em> at $\sigma = 1.00$. SwiGLU's quadratic gate compounds the residual amplitude past $10^6$ within the first dozen blocks until floating-point numbers overflow.</li>
</ol></div>

<aside class="pitfall">Because Post-LayerNorm resets every block's output variance to 1.0, monitoring only forward activation norms hides gradient blow-up until training diverges or emits NaNs during early steps without warmup. See the <a href="#/pathologies">pathologies gallery</a> entry for Post-Norm instability.</aside>

<details class="deeper"><summary>Go deeper: why RMSNorm skips mean subtraction and how its Jacobian scales</summary>
<p>Write $\mathbf{y} = \mathbf{x} / r$ with $r = \sqrt{\frac{1}{d}\sum_i x_i^2 + \varepsilon}$. Differentiating $r$ gives $\partial r / \partial x_j = x_j / (d\,r) = y_j / d$, so the Jacobian of unit-weight RMSNorm is</p>
<p>$$\frac{\partial \mathbf{y}}{\partial \mathbf{x}} = \frac{1}{r}\left(I - \frac{1}{d}\mathbf{y}\mathbf{y}^\top\right).$$</p>
<p>In Pre-RMSNorm, the residual amplitude $r_\ell$ grows roughly as $\sqrt{1 + c\ell}$ with depth $\ell$, so the $1/r_\ell$ factor attenuates the sublayer Jacobian at upper blocks and stops multiplicative growth along the stack. In Post-LayerNorm, $r_\ell$ is reset to a constant at every sublayer, so the product of $2L$ Jacobians can grow or shrink exponentially in $L$.</p>
</details>

<h2 id="swiglu-accounting">SwiGLU feed-forward blocks and $2N$ vs. $6N$ accounting</h2>

<p>Attention mixes information across token positions, and the feed-forward network (FFN) transforms each token's $d_{\mathrm{model}}$-dimensional vector independently. Classical Transformers used two linear maps separated by ReLU or GELU with hidden width $4\,d_{\mathrm{model}}$, giving $2 \cdot d_{\mathrm{model}} (4\,d_{\mathrm{model}}) = 8\,d_{\mathrm{model}}^2$ parameters per block. Modern language models replace that two-matrix FFN with <dfn data-term="block-swiglu">SwiGLU</dfn> (Shazeer, 2020), a bilinear gate that modulates one linear projection by the smooth SiLU activation of another:</p>

<div class="eq" id="eq-swiglu">$$\operatorname{SwiGLU}(\mathbf{x}) = \left(\operatorname{SiLU}(\mathbf{x} W_1^\top) \odot (\mathbf{x} W_3^\top)\right) W_2^\top, \qquad \operatorname{SiLU}(z) = \frac{z}{1 + e^{-z}}$$<span class="eq-tag">(5.4)</span></div>

<p>Here $W_1, W_3 \in \mathbb{R}^{d_{\mathrm{ffn}} \times d_{\mathrm{model}}}$ and $W_2 \in \mathbb{R}^{d_{\mathrm{model}} \times d_{\mathrm{ffn}}}$ use three matrices instead of two, holding $3\,d_{\mathrm{model}} d_{\mathrm{ffn}}$ parameters per block. To preserve the $8\,d_{\mathrm{model}}^2$ parameter budget of a $4d_{\mathrm{model}}$ two-matrix FFN, architectures set $d_{\mathrm{ffn}} \approx \frac{8}{3}\,d_{\mathrm{model}}$ (often rounded up slightly for tensor-core tile multiples, such as $14{,}336 = 3.5\,d_{\mathrm{model}}$ at $d_{\mathrm{model}} = 4{,}096$).</p>

<p>Counting parameters and arithmetic operations across a Llama-3 8B-class model ($L = 32$, $d_{\mathrm{model}} = 4{,}096$, $d_{\mathrm{ffn}} = 14{,}336$, $H = 32$, $n_{\mathrm{kv}} = 8$, $V = 128{,}256$) reveals where storage and compute actually sit:</p>

<div class="table-wrap"><table>
<thead><tr><th>Component</th><th>Formula</th><th class="num">Params per block</th><th class="num">Total (32 blocks)</th><th class="num">Share of total</th></tr></thead>
<tbody>
<tr><td>Attention ($Q, K, V, O$)</td><td>$L\,(2d_{\mathrm{model}}^2 + 2d_{\mathrm{model}} n_{\mathrm{kv}} d_h)$</td><td class="num">41,943,040</td><td class="num">1,342,177,280</td><td class="num">16.7%</td></tr>
<tr><td>SwiGLU FFN ($W_1, W_3, W_2$)</td><td>$3\,L\,d_{\mathrm{model}} d_{\mathrm{ffn}}$</td><td class="num">176,160,768</td><td class="num">5,637,144,576</td><td class="num">70.2%</td></tr>
<tr><td>RMSNorm weights</td><td>$(2L + 1)\,d_{\mathrm{model}}$</td><td class="num">8,192</td><td class="num">266,240</td><td class="num">&lt; 0.01%</td></tr>
<tr><td>Non-embedding trunk ($N$)</td><td>Attention + FFN + Norms</td><td class="num">218,112,000</td><td class="num">6,979,588,096</td><td class="num">86.9%</td></tr>
<tr><td>Embed + untied <code>lm_head</code></td><td>$2\,V\,d_{\mathrm{model}}$</td><td class="num">—</td><td class="num">1,050,673,152</td><td class="num">13.1%</td></tr>
<tr><td><strong>Total parameters</strong></td><td>Trunk + embeddings</td><td class="num">—</td><td class="num"><strong>8,030,261,248</strong></td><td class="num"><strong>100%</strong></td></tr>
</tbody></table></div>

<p>Notice that the SwiGLU FFN holds 70.2% of all model weights, while grouped-query attention ($n_{\mathrm{kv}} = 8$) holds 16.7%. Every dense matrix multiply $Y = XW$ of $N$ parameters performs one multiply and one add per weight per token—so a forward pass requires $\approx 2N$ floating-point operations per token ($13.96\text{ GFLOP/token}$ on the $6.98\text{B}$ non-embedding trunk, or $15.01\text{ GFLOP/token}$ when including the <code>lm_head</code> projection). During <a href="#/autograd">reverse-mode backpropagation</a>, each linear layer runs twice more: once to compute activation gradients $\nabla_X \mathcal{L} = (\nabla_Y \mathcal{L}) W^\top$ ($2N$ FLOPs) and once to accumulate weight gradients $\nabla_W \mathcal{L} = X^\top (\nabla_Y \mathcal{L})$ ($2N$ FLOPs). Summing forward plus backward yields the standard training cost of $\approx 6N$ FLOPs per token ($41.88\text{ GFLOP/token}$), before adding the sequence-length-dependent $2 L H d_h T$ attention dot-product term that dominates only at very long contexts.</p>

<div data-quiz="q2"></div>

<h2 id="adamw-ravine">AdamW, decoupled weight decay, and cosine warmup</h2>

<p>Training a 48-block network couples stiff, high-curvature directions—such as output norms and common token directions—with flat directions such as rare syntactic heads. On a quadratic ravine $f(\theta_1, \theta_2) = \frac{1}{2}(\kappa \theta_1^2 + \theta_2^2)$ with condition number $\kappa = \lambda_{\max}/\lambda_{\min} \gg 1$, plain gradient descent faces an algebraic trap: stability across the steep $\theta_1$ walls forces $\eta &lt; 2/\kappa$, which leaves the step $\eta \theta_2$ along the flat $\theta_2$ valley $\kappa$ times too slow.</p>

<p>Momentum accumulates velocity $\mathbf{m}_t = \beta_1 \mathbf{m}_{t-1} + \mathbf{g}_t$ to build speed along consistent directions, yet still shares a single scalar learning rate across steep and flat coordinates. Adaptive moment estimation (Kingma and Ba, 2015) rescales every parameter coordinate individually by an exponential moving average of its uncentred squared gradient:</p>

<div class="eq" id="eq-adam">$$\mathbf{m}_t = \beta_1 \mathbf{m}_{t-1} + (1 - \beta_1)\mathbf{g}_t, \qquad \mathbf{v}_t = \beta_2 \mathbf{v}_{t-1} + (1 - \beta_2)\mathbf{g}_t^{\odot 2}$$<span class="eq-tag">(5.5)</span></div>

<p>Because $\mathbf{m}_0 = \mathbf{v}_0 = \mathbf{0}$ bias initial estimates toward zero, Adam divides by $(1 - \beta_1^t)$ and $(1 - \beta_2^t)$ to form $\hat{\mathbf{m}}_t$ and $\hat{\mathbf{v}}_t$, stepping along $\hat{\mathbf{m}}_t / (\sqrt{\hat{\mathbf{v}}_t} + \varepsilon)$. Dividing by $\sqrt{\hat{v}_{t,i}}$ cancels the coordinate-wise gradient scale $\kappa$, letting a single learning rate $\eta$ move across both steep walls and flat valleys at comparable speed.</p>

<aside class="who" data-person="kingma-ba">Introduced Adam in 2015 by pairing momentum with bias-corrected second-moment scaling; Loshchilov and Hutter later isolated why L2 regularisation interacts poorly with $\sqrt{\hat{v}_t}$ and introduced AdamW in 2019.</aside>

<p>In SGD, adding an L2 penalty $\frac{\lambda}{2}\|\boldsymbol{\theta}\|_2^2$ to the loss and multiplying weights directly by $(1 - \eta \lambda)$ are mathematically identical. In Adam they are not. Feeding the regularised gradient $\mathbf{g}_t^{\text{L2}} = \nabla f(\boldsymbol{\theta}_t) + \lambda\boldsymbol{\theta}_t$ into equation (5.5) puts $\lambda\boldsymbol{\theta}_t$ into both $\mathbf{m}_t$ and the denominator $\sqrt{\hat{\mathbf{v}}_t}$:</p>

<div class="eq" id="eq-adam-vs-adamw">$$\begin{aligned}
\text{Adam (coupled L2):}\qquad \boldsymbol{\theta}_{t+1} &= \boldsymbol{\theta}_t - \eta\,\frac{\hat{\mathbf{m}}_t(\nabla f + \lambda\boldsymbol{\theta})}{\sqrt{\hat{\mathbf{v}}_t} + \varepsilon} \;\approx\; \boldsymbol{\theta}_t - \frac{\eta\lambda}{\sqrt{\hat{\mathbf{v}}_t} + \varepsilon}\odot \boldsymbol{\theta}_t - \eta\,\frac{\hat{\mathbf{m}}_t(\nabla f)}{\sqrt{\hat{\mathbf{v}}_t} + \varepsilon}, \\
\text{AdamW (decoupled):}\qquad \boldsymbol{\theta}_{t+1} &= (1 - \eta\lambda)\,\boldsymbol{\theta}_t - \eta\,\frac{\hat{\mathbf{m}}_t(\nabla f)}{\sqrt{\hat{\mathbf{v}}_t} + \varepsilon}.
\end{aligned}$$<span class="eq-tag">(5.6)</span></div>

<p><dfn data-term="block-adamw">AdamW</dfn> keeps $\lambda\boldsymbol{\theta}_t$ out of the gradient moments altogether and shrinks every weight uniformly by $(1 - \eta \lambda)$. In coupled L2 Adam, the effective weight decay coefficient is distorted by $1/(\sqrt{\hat{v}_{t,i}} + \varepsilon)$: parameters with large gradients receive weak regularisation while parameters with small gradients receive aggressive shrinkage.</p>

<p>Because adaptive steps are roughly $\pm\eta$ in magnitude even near the minimum, holding $\eta$ constant causes AdamW to bounce around the valley floor, while early high-variance gradients can destabilise Post-Norm or large-batch starts. Training therefore pairs AdamW with a <dfn data-term="block-cosine-warmup">linear warmup and cosine decay schedule</dfn> over $T_{\text{tot}}$ steps with $T_{\text{warm}}$ warmup steps:</p>

<div class="eq" id="eq-cosine-lr">$$\eta_t = \begin{cases} \eta_{\max}\,\dfrac{t}{T_{\text{warm}}}, & t &lt; T_{\text{warm}}, \\[6pt] \eta_{\min} + \dfrac{1}{2}(\eta_{\max} - \eta_{\min})\!\left(1 + \cos\!\left(\pi\,\dfrac{t - T_{\text{warm}}}{T_{\text{tot}} - T_{\text{warm}}}\right)\right), & T_{\text{warm}} \le t \le T_{\text{tot}}. \end{cases}$$<span class="eq-tag">(5.7)</span></div>

<div data-quiz="q3"></div>

<figure data-widget="block-adamw" class="wide"><figcaption>Left: 2-D ravine loss contours $\frac{1}{2}(\kappa\theta_1^2 + \theta_2^2)$ showing trajectories for SGD, Momentum, Adam (coupled L2), and AdamW (decoupled). Drag anywhere on the contour plot to move the starting point. Right: log-loss convergence and the warmup + cosine learning-rate schedule $\eta_t$.</figcaption></figure>

<div class="try"><ol>
<li>At the default $\eta = 0.032$ and $\kappa = 100$, SGD exceeds the stability threshold $2/\kappa = 0.020$ and oscillates wildly across the steep $\theta_1$ walls, while AdamW cuts straight into the valley and settles near $10^{-5}$.</li>
<li>Lower <em>Peak LR $\eta$</em> to $0.014$ (inside SGD's stability zone) and watch the loss plot: SGD stops blowing up, yet crawls along $\theta_2$ while AdamW reaches a much lower loss in the same 120 steps.</li>
<li>Raise <em>Weight decay $\lambda$</em> to $0.36$ and inspect the <em>Adam L2 decay skew</em> readout: coupled L2 shrinks the flat $\theta_2$ direction over ten times more strongly per step than the steep $\theta_1$ direction, whereas AdamW applies $\eta\lambda$ identically to both axes.</li>
<li>Uncheck <em>Warmup + cosine decay</em> at $\eta = 0.032$: without the cosine tail shrinking $\eta_t$ down toward $0.05\,\eta_{\max}$, Adam and AdamW stall in a $\pm\eta$ limit cycle around the minimum instead of converging into the $10^{-5}$ basin.</li>
</ol></div>

<div data-quiz="q4"></div>

<details class="deeper"><summary>Go deeper: why AdamW breaks the curvature coupling of L2</summary>
<p>Consider a single step from $\boldsymbol{\theta}_0$ with $\beta_1 = 0$ so $\hat{\mathbf{m}}_1 = \mathbf{g}_1$ and $\sqrt{\hat{\mathbf{v}}_1} = |\mathbf{g}_1|$. Under coupled L2, the regularisation contribution to $\Delta\theta_{1,i}$ is $-\eta \lambda \theta_{0,i} / (|g_{1,i} + \lambda\theta_{0,i}| + \varepsilon)$. Along an axis with curvature $\kappa = 100$, $|\mathbf{g}_1|$ is roughly $100\times$ larger than along an axis with curvature $1$, so coupled L2 attenuates decay by roughly $100\times$ on steep parameters. Decoupling applies $-\eta\lambda\boldsymbol{\theta}_0$ directly before adding the scale-normalised gradient step, restoring uniform exponential decay $\theta_t \sim \prod_k (1 - \eta_k\lambda)$ whose half-life depends only on $\eta\lambda$.</p>
</details>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>B. Zhang and R. Sennrich, "Root Mean Square Layer Normalization", <em>NeurIPS 2019</em>, arXiv:1910.07467.</li>
<li>R. Xiong et al., "On Layer Normalization in the Transformer Architecture", <em>ICML 2020</em>, arXiv:2002.04745.</li>
<li>N. Shazeer, "GLU Variants Improve Transformer", 2020, arXiv:2002.05202.</li>
<li>D. P. Kingma and J. Ba, "Adam: A Method for Stochastic Optimization", <em>ICLR 2015</em>, arXiv:1412.6980.</li>
<li>I. Loshchilov and F. Hutter, "Decoupled Weight Decay Regularization", <em>ICLR 2019</em>, arXiv:1711.05101.</li>
<li>A. Vaswani et al., "Attention Is All You Need", <em>NeurIPS 2017</em>, arXiv:1706.03762.</li>
<li>J. Hoffmann et al., "Training Compute-Optimal Large Language Models" (Chinchilla $6N$ FLOP accounting), 2022, arXiv:2203.15556.</li>
</ol>
`,
  widgets: {
    'block-norm': mountBlockNorm,
    'block-adamw': mountBlockAdamW,
  },
  quizzes: {
    q1: {
      type: 'predict',
      q: 'In the 48-block figure below, you will set the branch init scale to $\\sigma = 1.50$ under Post-LayerNorm without warmup. What happens to the forward activation RMS and the backward gradient norm across layers?',
      choices: [
        'Both forward RMS and backward gradients stay near 1.0 because LayerNorm normalises every block.',
        'Forward RMS stays flat at 1.0, masking an exponential blow-up of backward gradients toward the early layers.',
        'Forward RMS grows to $10^6$ while backward gradients vanish to zero.',
        'Both forward RMS and backward gradients decay linearly to zero by layer 48.',
      ],
      answer: 1,
      explain: 'Post-LayerNorm resets forward RMS to 1.0 at every sublayer, so forward activations look completely calm. On the backward pass, however, the Jacobian through each Post-LN block amplifies gradients whenever branch Jacobian gain exceeds forward variance scaling, compounding across 48 layers into a thousand-fold blow-up at layer 0.',
    },
    q2: {
      type: 'num',
      q: 'A dense Transformer has $N = 7\\times 10^9$ non-embedding parameters. Using the standard $6N$ training rule of thumb, how many GFLOPs per token does one forward-plus-backward training step require?',
      answer: 42,
      tol: 0.02,
      unit: 'GFLOP/token',
      explain: 'A dense matmul performs 2 FLOPs per parameter in the forward pass ($2N = 14\\text{ GFLOP/token}$) and 4 FLOPs per parameter in the backward pass ($2N$ for activation gradients plus $2N$ for weight gradients), totalling $6N = 42\\text{ GFLOP/token}$.',
    },
    q3: {
      type: 'predict',
      q: 'In the ravine figure below with $\\kappa = 100$ and peak learning rate $\\eta = 0.032$, what happens to plain SGD compared with AdamW over 120 steps?',
      choices: [
        'SGD converges faster because it has no moment-averaging lag.',
        'Both SGD and AdamW diverge because $\\eta > 2/\\kappa = 0.020$.',
        'SGD blows up across the steep $\\theta_1$ walls since $\\eta > 2/\\kappa$, while AdamW normalises each axis by $\\sqrt{\\hat{v}_t}$ and converges cleanly.',
        'SGD stops early at a higher plateau while AdamW drifts outward due to weight decay.',
      ],
      answer: 2,
      explain: 'Plain SGD becomes unstable along any curvature axis with $\\eta > 2/\\lambda_{\\max} = 0.020$, flipping sign with growing amplitude across $\\theta_1$. AdamW divides $\\hat{m}_t$ by $\\sqrt{\\hat{v}_t}$, keeping effective step sizes near $\\eta$ on both steep and flat directions.',
    },
    q4: {
      type: 'mcq',
      q: 'Why does coupled L2 regularisation behave differently inside Adam than decoupled weight decay in AdamW?',
      choices: [
        'Coupled L2 doubles the learning rate $\\eta$ during cosine warmup.',
        'Coupled L2 enters $\\mathbf{v}_t$, dividing its effective shrinkage by $\\sqrt{\\hat{v}_{t,i}} + \\varepsilon$ so parameters with small gradients are decayed much more strongly than steep ones.',
        'AdamW ignores weight decay on attention weights and applies it only to SwiGLU matrices.',
        'Coupled L2 prevents bias correction $(1 - \\beta_2^t)$ from reaching 1.',
      ],
      answer: 1,
      explain: 'In coupled L2 Adam, the gradient $\\nabla f + \\lambda\\boldsymbol{\\theta}$ feeds directly into $\\mathbf{m}_t$ and $\\mathbf{v}_t$, scaling the weight-decay term by $1/(\\sqrt{\\hat{v}_{t,i}} + \\varepsilon)$. AdamW removes $\\lambda\\boldsymbol{\\theta}$ from the moments and applies $(1 - \\eta\\lambda)\\boldsymbol{\\theta}_t$ uniformly across all parameters.',
    },
  },
  glossary: {
    'block-layernorm': {
      term: 'LayerNorm',
      def: 'Normalisation across the feature dimension $d$ of a single token: subtracts the mean $\\mu$, divides by $\\sqrt{\\sigma^2 + \\varepsilon}$, and applies learned affine parameters $\\boldsymbol{\\gamma}$ and $\\boldsymbol{\\beta}$.',
      section: 'residual-norms',
    },
    'block-rmsnorm': {
      term: 'RMSNorm',
      def: 'Root-mean-square normalisation: divides an activation vector $\\mathbf{x}$ by $\\sqrt{\\frac{1}{d}\\sum_i x_i^2 + \\varepsilon}$ and scales by $\\boldsymbol{\\gamma}$, omitting mean subtraction and bias $\\boldsymbol{\\beta}$ to halve reduction passes.',
      section: 'residual-norms',
    },
    'block-pre-norm': {
      term: 'Pre-RMSNorm',
      def: 'Residual placement $\\mathbf{x}_\\ell = \\mathbf{x}_{\\ell-1} + F_\\ell(\\operatorname{RMSNorm}(\\mathbf{x}_{\\ell-1}))$ that keeps an un-normalised identity path from output back to input, preserving bounded gradient ratios across deep stacks.',
      section: 'residual-norms',
    },
    'block-post-norm': {
      term: 'Post-LayerNorm',
      def: 'Residual placement $\\mathbf{x}_\\ell = \\operatorname{LayerNorm}(\\mathbf{x}_{\\ell-1} + F_\\ell(\\mathbf{x}_{\\ell-1}))$ where normalisation wraps the residual addition, requiring careful warmup to avoid depth-dependent gradient blow-up.',
      section: 'residual-norms',
    },
    'block-swiglu': {
      term: 'SwiGLU',
      def: 'Swish-gated feed-forward block $(\\operatorname{SiLU}(\\mathbf{x}W_1^\\top) \\odot (\\mathbf{x}W_3^\\top))W_2^\\top$ using three matrices sized around $d_{\\mathrm{ffn}} \\approx \\tfrac{8}{3}d_{\\mathrm{model}}$ to match a $4d_{\\mathrm{model}}$ two-layer MLP parameter count.',
      section: 'swiglu-accounting',
    },
    'block-adamw': {
      term: 'AdamW',
      def: 'Adaptive moment estimation with decoupled weight decay: computes $\\hat{\\mathbf{m}}_t$ and $\\hat{\\mathbf{v}}_t$ strictly from task gradients $\\nabla f$ and shrinks weights uniformly via $(1 - \\eta\\lambda)\\boldsymbol{\\theta}_t$.',
      section: 'adamw-ravine',
    },
    'block-cosine-warmup': {
      term: 'Warmup + cosine schedule',
      def: 'Learning-rate schedule that ramps $\\eta_t$ linearly from $0$ to $\\eta_{\\max}$ over $T_{\\text{warm}}$ early steps and then anneals smoothly along half a cosine period to $\\eta_{\\min}$ so adaptive steps settle inside narrow minima.',
      section: 'adamw-ravine',
    },
  },
  pathologies: [
    {
      id: 'postnorm-instability',
      name: 'Post-LayerNorm gradient instability',
      family: 'gradients',
      symptom: 'Deep Post-LayerNorm stacks diverge early in training or emit NaN gradients without long learning-rate warmup, even while forward activation RMS stays fixed at 1.0.',
      cause: 'Wrapping LayerNorm around the residual sum places $2L$ normalisation Jacobians in series on the skip trunk. Whenever sublayer Jacobian gain mismatches forward variance attenuation, backward gradients amplify or vanish exponentially with depth $L$.',
      diagnose: 'Compare $\\max_\\ell \\|\\nabla_{\\mathbf{x}_\\ell}\\mathcal{L}\\|_2 / \\min_\\ell \\|\\nabla_{\\mathbf{x}_\\ell}\\mathcal{L}\\|_2$ across blocks at initialisation; a thousand-fold spread at depth 48 signals Post-Norm conditioning trouble even when forward norms read 1.0.',
      mitigations: [
        'Move normalisation onto the branch input (Pre-RMSNorm or Pre-LayerNorm), leaving an unbroken identity residual highway across all layers.',
        'Apply long linear learning-rate warmup so early high-curvature steps do not destabilise upper and lower blocks simultaneously.',
        'Scale residual-branch output projections ($W_O, W_2$) by $1/\\sqrt{2L}$ or DeepNorm factors to keep block gain bounded.',
      ],
      section: 'residual-norms',
      demo: { widget: 'block-norm', data: { preset: 'postnorm-blowup' } },
    },
  ],
};
