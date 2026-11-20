// Chapter 1: Automatic differentiation and gradient flow.
// Reverse-mode autograd on computational DAGs, adjoint accumulation across
// fan-out and residual skips, vanishing/exploding gradients across 64 layers,
// and how Pre-RMSNorm with residual connections preserves gradient flow.
// Kernels: src/sims/autograd.js; tests in tests/llm-course/sims-autograd.test.js.

import { mountAutogradDag } from './autograd/dag.js';
import { mountAutogradDepth } from './autograd/depth.js';

export const chapter = {
  id: 'autograd',
  title: 'Automatic differentiation and gradient flow',
  short: 'Autograd',
  blurb: 'Reverse-mode automatic differentiation on a computational graph, adjoint accumulation across fan-out edges, and why deep chains need residual skips and Pre-RMSNorm.',
  minutes: 25,
  html: String.raw`
<p class="lead-in">Training a language model requires the gradient of a single scalar loss $L$ with respect to millions or billions of parameters. <dfn data-term="autograd-reverse-mode">Reverse-mode automatic differentiation</dfn> computes all of those partial derivatives simultaneously in one backward pass whose arithmetic cost is a small constant multiple of evaluating $L$ itself. This chapter builds reverse-mode differentiation on an explicit computational graph, shows why fan-out and skip connections require accumulating adjoints, and demonstrates how deep chains attenuate gradients exponentially unless residual highways and Pre-RMSNorm keep the backward Jacobian bounded.</p>

<h2 id="graphs">Functions as directed acyclic graphs</h2>

<p>Any numerical program without unbounded loops unrolls into a <dfn data-term="autograd-computational-graph">computational graph</dfn>—a directed acyclic graph (DAG) whose source nodes hold inputs and parameters, whose internal nodes apply elementary operations such as addition, multiplication, or $\sigma(z)$, and whose sink node outputs the scalar loss or objective $y$. Writing a composite function as a sequence of simple intermediate assignments $v_1, v_2, \dots, v_K$ turns differentiation into a local bookkeeping problem: every edge $(u \to v)$ carries an elementary partial derivative $\partial v / \partial u$ that depends only on the operands at node $v$.</p>

<p>Two traversal orders follow from the chain rule. Forward-mode differentiation seeds $\dot{x}_i = 1$ at one input and propagates directional derivatives $\dot{v} = \partial v / \partial x_i$ from inputs to output, which recovers one column of the Jacobian per pass and therefore needs $P$ separate passes for $P$ parameters. Reverse-mode differentiation fixes the single scalar output $y$ and propagates sensitivities backward from $y$ to every earlier node in a single sweep, returning the entire gradient vector $\nabla_{\mathbf{x}} y \in \mathbb{R}^P$ at once.</p>

<aside class="who" data-person="seppo-linnainmaa">In his 1970 University of Helsinki M.Sc. thesis and 1976 <em>BIT Numerical Mathematics</em> paper, Seppo Linnainmaa formulated discrete reverse accumulation on computational graphs to track how local rounding errors propagate to an algorithm's output. Paul Werbos (1974) subsequently proposed applying the same reverse graph rule to neural network training.</aside>

<aside class="who" data-person="rumelhart-hinton-williams">In their 1986 <em>Nature</em> paper, David Rumelhart, Geoffrey Hinton, and Ronald Williams demonstrated that reverse-mode error propagation learns structured internal representations in multi-layer networks, turning backpropagation into the standard training loop for deep architectures.</aside>

<h2 id="reverse-mode">Reverse accumulation and the fan-out rule</h2>

<p>For any intermediate node $v$ in the graph, its <dfn data-term="autograd-adjoint">adjoint</dfn> (written $\bar{v}$) measures how sensitive the final scalar output $y$ is to a small perturbation in $v$:</p>

<div class="eq" id="eq-adjoint">$$\bar{v} = \frac{\partial y}{\partial v}, \qquad \bar{y} = 1$$<span class="eq-tag">(1.1)</span></div>

<p>Because node $u$ can influence $y$ only through the nodes $v$ that directly consume $u$, the multivariable chain rule sums the local derivative contributions across every outgoing edge from $u$:</p>

<div class="eq" id="eq-fanout">$$\bar{u} = \sum_{v \in \operatorname{children}(u)} \bar{v}\,\frac{\partial v}{\partial u}$$<span class="eq-tag">(1.2)</span></div>

<p>Equation (1.2) explains why a reverse-mode engine uses an additive accumulation operator (<code>u.grad += ...</code>) rather than assignment (<code>u.grad = ...</code>). Whenever a variable fans out to multiple consumers—for example $x$ feeding both branches of a residual skip $y = x + \sigma(wx)$, or the pre-gate $u$ feeding both $s = \sigma(u)$ and the product $u \cdot s$ in $\operatorname{SiLU}(u) = u\,\sigma(u)$—each backward edge contributes one additive term to $\bar{u}$ as the pass walks reverse topological order.</p>

<div class="table-wrap"><table>
<thead><tr><th>Operation</th><th>Forward value</th><th>Local backward rule(s)</th></tr></thead>
<tbody>
<tr><td>Addition $c = a + b$</td><td>$c = a + b$</td><td>$\bar{a} \leftarrow \bar{a} + \bar{c},\quad \bar{b} \leftarrow \bar{b} + \bar{c}$</td></tr>
<tr><td>Product $c = a \cdot b$</td><td>$c = a\,b$</td><td>$\bar{a} \leftarrow \bar{a} + b\,\bar{c},\quad \bar{b} \leftarrow \bar{b} + a\,\bar{c}$</td></tr>
<tr><td>Logistic sigmoid $c = \sigma(a)$</td><td>$c = (1 + e^{-a})^{-1}$</td><td>$\bar{a} \leftarrow \bar{a} + c(1 - c)\,\bar{c}$</td></tr>
</tbody></table></div>

<div data-quiz="q1"></div>

<figure data-widget="autograd-dag" class="wide"><figcaption>Interactive computational DAG running <code>traceAutograd</code>. Yellow outlines mark the node currently being written; blue dashed outlines and arrows mark the nodes and edges being read. In the backward pass, watch fan-out nodes receive multiple additive updates.</figcaption></figure>

<div class="try"><ol>
<li>Start on <strong>Sigmoid neuron</strong> and press <strong>Step</strong> through the forward pass, then through the backward pass. Notice that $\sigma'(z) = y(1 - y)$ is reused directly from the stored forward value $y$.</li>
<li>Switch to <strong>Residual block $x + \sigma(wx)$</strong> and drag $x$ to $4.0$ with $w = 1.2$, then press <strong>Finish pass</strong>. The sigmoid branch saturates ($h \approx 0.992$, $\sigma' \approx 0.008$), yet $\bar{x}$ stays just above $1$ because the skip edge $y = x + h$ passes $\bar{y} = 1$ straight back to $x$.</li>
<li>Switch to <strong>SwiGLU-like gate</strong> and step through the backward pass from $y = g \cdot v$ back to $u$. Node $u$ receives two separate backward updates—one direct from $g = u \cdot s$ and one through $s = \sigma(u)$—reproducing $\operatorname{SiLU}'(u) = \sigma(u) + u\,\sigma(u)(1 - \sigma(u))$ purely from elementary rules.</li>
</ol></div>

<div data-quiz="q2"></div>

<details class="deeper"><summary>Go deeper: vector–Jacobian products and activation memory</summary>
<p>When each node holds a vector $\mathbf{u} \in \mathbb{R}^d$ rather than a scalar, a layer $\mathbf{v} = f(\mathbf{u})$ has Jacobian matrix $J = \partial \mathbf{v} / \partial \mathbf{u} \in \mathbb{R}^{m \times d}$. Reverse mode never needs to materialise the full matrix $J$ explicitly: given the downstream adjoint column $\bar{\mathbf{v}} = \nabla_{\mathbf{v}} y$, it computes the <dfn data-term="autograd-vjp">vector–Jacobian product</dfn> (VJP) $\bar{\mathbf{u}} = J^\top \bar{\mathbf{v}}$ directly from stored forward activations.</p>
<p>That storage requirement creates the characteristic memory footprint of training: nonlinear operations such as multiplication ($a \cdot b$) and activations ($\sigma(z)$) need their forward values during the backward pass, so activations must stay in memory (or be recomputed via activation checkpointing) until their backward node executes.</p>
</details>

<h2 id="vanishing">Deep chains: why gradients vanish or explode</h2>

<p>In a $D$-layer network where layer $\ell$ maps $\mathbf{x}_{\ell-1} \to \mathbf{x}_\ell$ with Jacobian $J_\ell = \partial \mathbf{x}_\ell / \partial \mathbf{x}_{\ell-1}$, the backward pass multiplies transposed Jacobians back from layer $D$ to layer $0$:</p>

<div class="eq" id="eq-chain">$$\frac{\partial L}{\partial \mathbf{x}_0} = J_1^\top J_2^\top \cdots J_D^\top \frac{\partial L}{\partial \mathbf{x}_D}$$<span class="eq-tag">(1.3)</span></div>

<p>Repeated multiplication causes <dfn data-term="autograd-vanishing-gradients">vanishing gradients</dfn> whenever every layer's Jacobian contracts vectors below unit length. For the logistic sigmoid $\sigma(z)$, the derivative $\sigma'(z) = \sigma(z)(1 - \sigma(z))$ attains its global maximum of $1/4$ at $z = 0$ and falls exponentially towards zero in both tails. Across $D$ layers with orthogonal projections ($\|Q_\ell\|_2 = 1$) and unit weight scale, each step shrinks the gradient norm by at least $4\times$:</p>

<div class="eq" id="eq-sigbound">$$\left\|\frac{\partial L}{\partial \mathbf{x}_0}\right\|_2 \le \left(\frac{1}{4}\right)^{D} \left\|\frac{\partial L}{\partial \mathbf{x}_D}\right\|_2$$<span class="eq-tag">(1.4)</span></div>

<p>At $D = 20$, $(1/4)^{20} \approx 9.1 \times 10^{-13}$, and by $D = 64$, $(1/4)^{64} \approx 2.9 \times 10^{-39}$—below the smallest positive normal number in 32-bit IEEE floating point ($\approx 1.18 \times 10^{-38}$). Increasing the weight scale cannot rescue a deep sigmoid chain either, because larger pre-activations push $\sigma(z)$ into the flat saturation tails where $\sigma'(z) \to 0$ even faster.</p>

<p>Piecewise-linear and smooth non-saturating activations behave differently. For $\operatorname{ReLU}(z) = \max(0, z)$, every active coordinate passes gradient with slope $1$, while negative coordinates drop to $0$. Because roughly half the coordinates of a centred random projection are negative, unit-scale ReLU layers halve activation variance at every layer; scaling weights by $\sqrt{2}$ (He initialisation) restores expected norm preservation, whereas larger scales compound exponentially into gradient explosion. Smooth gates such as $\operatorname{GELU}(z) = z\,\Phi(z)$ and $\operatorname{SiLU}(z) = z\,\sigma(z)$ avoid dead zero gradients near zero while maintaining slope near $1$ on positive inputs.</p>

<aside class="pitfall">An unnormalised deep network can look benign in its forward pass while learning nothing in its early layers: sigmoid activations remain neatly bounded in $(0, 1)$ even when $\|\partial L / \partial \mathbf{x}_1\|_2$ has collapsed to $10^{-40}$. See <a href="#/pathologies">the rogues’ gallery entry on vanishing gradients</a>.</aside>

<h2 id="residuals">Residual highways and Pre-RMSNorm</h2>

<p>Adding a <dfn data-term="autograd-residual-connection">residual connection</dfn> turns each layer into an additive update $\mathbf{x}_{\ell} = \mathbf{x}_{\ell-1} + f_\ell(\mathbf{x}_{\ell-1})$. Its Jacobian gains an identity matrix alongside the branch derivative:</p>

<div class="eq" id="eq-res-jac">$$J_\ell = I + \frac{\partial f_\ell}{\partial \mathbf{x}_{\ell-1}}$$<span class="eq-tag">(1.5)</span></div>

<p>Multiplying $D$ such Jacobians expands into $I$ plus higher-order cross terms. Even if a nonlinear branch $f_\ell$ saturates and its derivative vanishes locally, the identity skip path carries backward gradients across all $D$ layers without attenuation, keeping $\|\partial L / \partial \mathbf{x}_{\ell}\|_2 \ge 1$ for symmetric non-negative branches such as $Q_\ell^\top \sigma(s Q_\ell \mathbf{x})$.</p>

<p>Residual additions alone still suffer a complementary failure when branch gains exceed zero-mean noise: both forward activations and backward gradients grow as products of $(1 + c)$ across depth, reaching $10^{12}$ or more in 64 layers with unnormalised ReLU or GELU branches. Modern language models pair the residual highway with Pre-RMSNorm, applying <dfn data-term="autograd-rmsnorm">RMSNorm</dfn> to the branch input before $f_\ell$:</p>

<div class="eq" id="eq-prenorm">$$\mathbf{x}_\ell = \mathbf{x}_{\ell-1} + f_\ell\!\big(\operatorname{RMSNorm}(\mathbf{x}_{\ell-1})\big), \qquad \operatorname{RMSNorm}(\mathbf{x}) = \frac{\mathbf{x}}{\sqrt{\frac{1}{d}\sum_{j=1}^d x_j^2 + \varepsilon}}$$<span class="eq-tag">(1.6)</span></div>

<p>Because $\operatorname{RMSNorm}$ divides $\mathbf{x}$ by its root-mean-square magnitude $r_\ell$, every branch receives a unit-RMS vector regardless of how large the residual stream grows, and the normalisation Jacobian scales branch derivatives by $1/r_\ell$. That $1/r_\ell$ self-damping keeps both forward RMS and backward gradient norms tightly controlled across all 64 layers—a pattern explored further in <a href="#/transformer-block">the Transformer block chapter</a>.</p>

<div data-quiz="q3"></div>

<figure data-widget="autograd-depth" data-preset="vanishing" class="wide"><figcaption>Exact backward gradient norm $\|\partial L / \partial \mathbf{x}_\ell\|_2$ (left) and forward activation RMS (right) across 64 layers of width $d = 8$, compared against a dashed Pre-RMSNorm SiLU residual baseline.</figcaption></figure>

<div class="try"><ol>
<li>Start at the default <strong>vanishing</strong> preset (Sigmoid, no residual, no RMSNorm, weight scale $1.0$). Notice that forward RMS stays calmly near $0.5$, yet the backward gradient drops below $10^{-8}$ within 14 layers and reaches $10^{-41}$ at layer $1$.</li>
<li>Toggle <strong>Residual skip $x + f(x)$</strong> on. Layer-1 gradient jumps forty orders of magnitude from $\sim 10^{-41}$ to above $50$ (every layer stays $\ge 1$).</li>
<li>Switch activation to <strong>ReLU</strong> with Residual on and weight scale at $1.5$ (RMSNorm off). Both forward RMS and backward gradient blow up past $10^{10}$.</li>
<li>Now toggle <strong>Pre-RMSNorm</strong> on at that same weight scale $1.5$. Forward RMS drops from above $10^{16}$ to modest linear growth (below $50$), and the backward gradient stays bounded across all 64 layers.</li>
</ol></div>

<div data-quiz="q4"></div>

<details class="deeper"><summary>Go deeper: the Jacobian of RMSNorm</summary>
<p>Let $\mathbf{y} = \mathbf{x}/r$ with $r = \sqrt{\frac{1}{d}\sum_{j=1}^d x_j^2 + \varepsilon}$. Differentiating $r$ gives $\partial r / \partial \mathbf{x} = \mathbf{x}/(d\,r)$, so applying the quotient rule yields</p>
<p>$$\frac{\partial \mathbf{y}}{\partial \mathbf{x}} = \frac{1}{r}\left(I - \frac{1}{d}\,\mathbf{y}\mathbf{y}^\top\right).$$</p>
<p>Geometrically, the matrix $I - \frac{1}{d}\mathbf{y}\mathbf{y}^\top$ projects out any gradient component parallel to $\mathbf{x}$ (since rescaling $\mathbf{x}$ leaves $\operatorname{RMSNorm}(\mathbf{x})$ unchanged for small $\varepsilon$), while the prefactor $1/r$ automatically shrinks branch sensitivity as the residual stream norm $r$ grows with depth.</p>
</details>

<h2 id="sources">Sources and further reading</h2>
<ol class="refs">
<li>S. Linnainmaa, <em>The representation of the cumulative rounding error of an algorithm as a Taylor expansion of the local rounding errors</em>, M.Sc. thesis, University of Helsinki (1970); published as "Taylor expansion of the accumulated rounding error", <em>BIT Numer. Math.</em> 16 (1976) 146–160.</li>
<li>P. J. Werbos, <em>Beyond Regression: New Tools for Prediction and Analysis in the Behavioral Sciences</em>, Ph.D. thesis, Harvard University (1974).</li>
<li>D. E. Rumelhart, G. E. Hinton and R. J. Williams, "Learning representations by back-propagating errors", <em>Nature</em> 323 (1986) 533–536.</li>
<li>A. Griewank and A. Walther, <em>Evaluating Derivatives: Principles and Techniques of Algorithmic Differentiation</em>, 2nd ed. (SIAM, 2008).</li>
<li>A. G. Baydin, B. A. Pearlmutter, A. A. Radul and J. M. Siskind, "Automatic differentiation in machine learning: a survey", <em>J. Mach. Learn. Res.</em> 18(153) (2018) 1–43.</li>
<li>K. He, X. Zhang, S. Ren and J. Sun, "Delving deep into rectifiers: surpassing human-level performance on ImageNet classification", <em>ICCV</em> (2015); and "Deep residual learning for image recognition", <em>CVPR</em> (2016).</li>
<li>D. Hendrycks and K. Gimpel, "Gaussian error linear units (GELUs)" (2016), arXiv:1606.08415.</li>
<li>S. Elfwing, E. Uchibe and K. Doya, "Sigmoid-weighted linear units for neural network function approximation in reinforcement learning", <em>Neural Networks</em> 107 (2018) 3–11.</li>
<li>B. Zhang and R. Sennrich, "Root mean square layer normalization", <em>NeurIPS</em> (2019), arXiv:1910.07467.</li>
</ol>
`,
  widgets: {
    'autograd-dag': mountAutogradDag,
    'autograd-depth': mountAutogradDepth,
  },
  quizzes: {
    q1: {
      type: 'predict',
      q: 'In the residual block $y = x + \\sigma(wx)$ below, suppose $wx$ is large enough that $\\sigma(wx) \\approx 0.99$ and $\\sigma\'(wx) \\approx 0.01$. Before running the DAG, what happens to $\\bar{x} = \\partial y / \\partial x$?',
      choices: [
        'It shrinks towards $0.01w$, because the sigmoid saturates.',
        'It stays close to $1 + 0.01w \\approx 1$, because the skip edge adds $\\partial x / \\partial x = 1$ directly to the branch contribution.',
        'It drops to $0$, because reverse mode overwrites $\\bar{x}$ with the second consumer visited.',
        'It doubles to $2$, because $x$ has two outgoing edges.',
      ],
      answer: 1,
      explain: 'Equation (1.2) sums over all outgoing edges from $x$: the direct skip edge contributes $\\bar{y}\\cdot 1 = 1$, and the nonlinear branch contributes $\\bar{y}\\cdot w\\,\\sigma\'(wx) \\approx 0.01w$. Accumulating rather than overwriting ensures the skip gradient survives sigmoid saturation.',
    },
    q2: {
      type: 'num',
      q: 'Consider the residual block $y = x + \\sigma(wx)$ evaluated at $x = 0$ and $w = 2$. Since $\\sigma(0) = 0.5$ and $\\sigma\'(0) = 0.25$, what is the exact adjoint $\\bar{x} = \\partial y / \\partial x$?',
      answer: 1.5,
      tol: 0.005,
      explain: 'The skip branch contributes $1$, and the sigmoid branch contributes $w\\,\\sigma\'(0) = 2 \\times 0.25 = 0.5$, giving $\\bar{x} = 1 + 0.5 = 1.5$.',
    },
    q3: {
      type: 'predict',
      q: 'The 64-layer experiment below starts with a deep sigmoid chain at weight scale $1.0$ and no residual skip. Where will the gradient norm $\\|\\partial L / \\partial \\mathbf{x}_1\\|_2$ sit?',
      choices: [
        'Near $1$, because the orthogonal projection $Q_\\ell$ preserves norms.',
        'Near $0.25$, attenuated once by the output sigmoid.',
        'Far below $10^{-8}$ (around $10^{-41}$), decaying exponentially by at most $1/4$ at every layer.',
        'Above $10^6$, because 64 matrices multiply together.',
      ],
      answer: 2,
      explain: 'Because $\\sigma\'(z) \\le 1/4$ everywhere and $\\|Q_\\ell\\|_2 = 1$, each layer contracts the gradient by at least a factor of $4$. Across 64 layers, $(1/4)^{64} \\approx 2.9 \\times 10^{-39}$, completely starving early layers of learning signal.',
    },
    q4: {
      type: 'mcq',
      q: 'In a 64-layer network with residual skips $x_\\ell = x_{\\ell-1} + f_\\ell(\\operatorname{RMSNorm}(x_{\\ell-1}))$, why does Pre-RMSNorm prevent the gradient explosion seen with unnormalised ReLU residuals?',
      choices: [
        'RMSNorm zeros out negative activations on every layer.',
        'RMSNorm keeps branch inputs at unit RMS and introduces a $1/r_\\ell$ Jacobian factor inversely proportional to the growing residual stream norm.',
        'RMSNorm removes the identity matrix $I$ from the residual Jacobian.',
        'RMSNorm clamps every weight matrix eigenvalue strictly below $1/4$.',
      ],
      answer: 1,
      explain: 'As the residual stream accumulates additions across depth, its RMS norm $r_\\ell$ grows. Pre-RMSNorm divides the branch input by $r_\\ell$, preventing exponential gain in the forward pass and attenuating the branch Jacobian by $1/r_\\ell$ in the backward pass while the identity skip continues carrying gradient $1$.',
    },
  },
  glossary: {
    'autograd-computational-graph': {
      term: 'computational graph',
      def: 'A directed acyclic graph (DAG) decomposing a composite function into elementary operations so local values and partial derivatives can be evaluated systematically.',
      section: 'graphs',
    },
    'autograd-reverse-mode': {
      term: 'reverse-mode automatic differentiation',
      def: 'Evaluation of derivatives by sweeping backward from a scalar output to all inputs and parameters in a single pass whose cost is proportional to one forward evaluation.',
      section: 'graphs',
    },
    'autograd-adjoint': {
      term: 'adjoint',
      def: 'The scalar sensitivity $\\bar{v} = \\partial y / \\partial v$ of output $y$ with respect to intermediate node $v$, accumulated additively across all children of $v$.',
      section: 'reverse-mode',
    },
    'autograd-vjp': {
      term: 'vector–Jacobian product (VJP)',
      def: 'The linear map $\\bar{\\mathbf{u}} = J^\\top \\bar{\\mathbf{v}}$ propagating a downstream adjoint vector backward across a vector-valued operation without forming the full Jacobian $J$.',
      section: 'reverse-mode',
    },
    'autograd-vanishing-gradients': {
      term: 'vanishing gradients',
      def: 'Exponential decay of backward sensitivities $\\|\\partial L / \\partial \\mathbf{x}_\\ell\\|_2$ with depth when repeated layer Jacobians have singular values strictly below $1$, as in deep sigmoid chains.',
      section: 'vanishing',
    },
    'autograd-residual-connection': {
      term: 'residual connection',
      def: 'An additive skip path $\\mathbf{x}_\\ell = \\mathbf{x}_{\\ell-1} + f_\\ell(\\mathbf{x}_{\\ell-1})$ whose Jacobian $I + \\partial f_\\ell / \\partial \\mathbf{x}_{\\ell-1}$ preserves an unimpeded identity gradient path across depth.',
      section: 'residuals',
    },
    'autograd-rmsnorm': {
      term: 'RMSNorm',
      def: 'Root-mean-square normalisation $\\mathbf{x} / \\sqrt{\\frac{1}{d}\\sum_j x_j^2 + \\varepsilon}$, stabilising branch input scale and introducing a $1/r$ Jacobian damping factor.',
      section: 'residuals',
    },
  },
  pathologies: [
    {
      id: 'vanishing-gradients',
      name: 'Vanishing (and exploding) gradients',
      family: 'gradients',
      symptom: 'Early layers stop updating and loss plateaus near random chance, even though forward activations look bounded and finite; or with large unnormalised gains, loss jumps to NaN as norms blow up exponentially.',
      cause: 'Backward sensitivities multiply $D$ layer Jacobians $J_1^\\top \\cdots J_D^\\top$. With $\\sigma\'(z) \\le 1/4$, a 20-layer sigmoid chain shrinks gradients below $10^{-12}$, while unnormalised residual branches with gain $> 1$ compound exponentially.',
      diagnose: 'Plot layer-wise gradient norm $\\|\\partial L / \\partial \\mathbf{x}_\\ell\\|_2$ on a logarithmic axis from output to input: a straight downward slope indicates exponential vanishing, and an upward slope past $10^3$ indicates explosion.',
      mitigations: [
        'Add residual skip connections $\\mathbf{x} + f(\\mathbf{x})$ paired with Pre-RMSNorm so the identity path preserves gradient magnitude near unity.',
        'Replace saturating sigmoids in hidden layers with non-saturating activations (SiLU, GELU, or ReLU).',
        'Use variance-preserving weight initialisation (He $\\sqrt{2/d}$ for ReLU, $1/\\sqrt{2L}$ scaling on residual output projections).',
        'Apply global gradient-norm clipping to bound isolated exploding spikes.',
      ],
      section: 'vanishing',
      demo: { widget: 'autograd-depth', data: { preset: 'vanishing' } },
    },
  ],
};
