// Contributors and foundational papers behind large language models.
// Strictly published, publicly verifiable work; team records without a single
// birth year plot across their dated contributions on the timeline chart.

export const PEOPLE = [
  {
    id: 'claude-shannon',
    name: 'Claude E. Shannon',
    born: '1916',
    died: '2001',
    places: 'Bell Telephone Laboratories; MIT',
    tags: ['theory', 'evaluation'],
    summary: 'Formulated information entropy, cross-entropy coding limits, and bits-per-character empirical estimation on English text—the direct ancestor of next-token cross-entropy loss and perplexity.',
    contributions: [
      {
        year: '1948',
        what: 'Introduced information entropy H = -Σ p log p and proved the source coding theorem bounding average message length.',
        work: 'A Mathematical Theory of Communication, Bell System Technical Journal 27 (1948)',
        confidence: 'high',
      },
      {
        year: '1951',
        what: 'Estimated the entropy of printed English experimentally by having human predictors guess successive characters.',
        work: 'Prediction and Entropy of Printed English, Bell System Technical Journal 30 (1951)',
        confidence: 'high',
      },
    ],
    notation: ['H (entropy)', 'bits / nats'],
    contested: 'Shannon himself credited Ralph Hartley (1928) for logarithmic information measure and noted Boltzmann’s earlier H-function in statistical mechanics.',
    chapters: ['tokens-embeddings', 'sampling'],
    sources: [
      'https://people.math.harvard.edu/~ctm/home/text/others/shannon/entropy/entropy.pdf',
      'https://ieeexplore.ieee.org/document/6773263',
    ],
  },
  {
    id: 'seppo-linnainmaa',
    name: 'Seppo Linnainmaa',
    born: '1945',
    died: '',
    places: 'University of Helsinki',
    tags: ['theory', 'optimisation'],
    summary: 'Wrote down the reverse accumulation algorithm for evaluating partial derivatives of arbitrary compositions of elementary operations—now known as reverse-mode automatic differentiation.',
    contributions: [
      {
        year: '1970',
        what: 'Derived the reverse-mode automatic differentiation recurrence on directed computational graphs in his master’s thesis.',
        work: 'The representation of the cumulative rounding error of an algorithm as a Taylor expansion of the local rounding errors (M.Sc. thesis, University of Helsinki, 1970)',
        confidence: 'high',
      },
      {
        year: '1976',
        what: 'Published the Taylor-expansion rounding error analysis and reverse derivative accumulation in journal form.',
        work: 'BIT Numerical Mathematics 16 (1976), pp. 146–160',
        confidence: 'high',
      },
    ],
    notation: ['reverse-mode AD / adjoint graph'],
    contested: 'Backpropagation is frequently dated to 1986, although Linnainmaa (1970) gave the general discrete reverse-mode graph algorithm and Paul Werbos (1974) proposed applying it to neural networks before Rumelhart, Hinton, and Williams popularised it.',
    chapters: ['autograd'],
    sources: [
      'https://link.springer.com/article/10.1007/BF01931367',
      'https://people.idsia.ch/~juergen/who-invented-backpropagation.html',
    ],
  },
  {
    id: 'rumelhart-hinton-williams',
    name: 'Rumelhart, Hinton & Williams',
    born: '',
    died: '',
    places: 'UC San Diego; Carnegie Mellon University',
    tags: ['theory', 'optimisation'],
    summary: 'Demonstrated that reverse-mode error propagation trains hidden internal representations in multilayer neural networks reliably enough to become the field’s standard training loop.',
    contributions: [
      {
        year: '1986',
        what: 'Showed multi-layer networks learn useful internal representations by backpropagating error signals via the chain rule.',
        work: 'Learning representations by back-propagating errors, Nature 323 (1986), pp. 533–536',
        confidence: 'high',
      },
    ],
    notation: ['δ_j = ∂E/∂z_j'],
    contested: 'The 1986 Nature paper did not invent the reverse chain rule, rather it crystallised and empirically proved its utility for training multi-layer representations.',
    chapters: ['autograd'],
    sources: [
      'https://www.nature.com/articles/323533a0',
    ],
  },
  {
    id: 'hochreiter-schmidhuber',
    name: 'Hochreiter & Schmidhuber',
    born: '',
    died: '',
    places: 'TU Munich; IDSIA',
    tags: ['architecture', 'theory'],
    summary: 'Diagnosed exponential decay/blow-up across recurrent z⁻¹ steps and introduced the Constant Error Carousel (LSTM) to preserve gradient paths across long sequences.',
    contributions: [
      {
        year: '1991',
        what: 'Sepp Hochreiter’s diploma thesis proved mathematically why repeated Jacobian multiplication in vanilla RNNs vanishes or explodes exponentially with horizon.',
        work: 'Untersuchungen zu dynamischen neuronalen Netzen (Diploma thesis, TU Munich, 1991)',
        confidence: 'high',
      },
      {
        year: '1997',
        what: 'Introduced Long Short-Term Memory (LSTM) with additive gated memory cells to keep recurrent error flow near unity.',
        work: 'Long Short-Term Memory, Neural Computation 9(8) (1997), pp. 1735–1780',
        confidence: 'high',
      },
    ],
    notation: ['c_t = f_t ⊙ c_{t-1} + i_t ⊙ g_t'],
    chapters: ['recurrence-to-attention'],
    sources: [
      'https://direct.mit.edu/neco/article-abstract/9/8/1735/6109/Long-Short-Term-Memory',
    ],
  },
  {
    id: 'bahdanau-cho-bengio',
    name: 'Bahdanau, Cho & Bengio',
    born: '',
    died: '',
    places: 'Jacobs University Bremen; Université de Montréal',
    tags: ['architecture'],
    summary: 'Replaced the single fixed-size recurrent bottleneck vector with learned content-based attention weights over all source hidden states.',
    contributions: [
      {
        year: '2015',
        what: 'Introduced additive neural attention so a decoder queries every encoder state directly rather than squeezing a whole sentence into one hidden vector.',
        work: 'Neural Machine Translation by Jointly Learning to Align and Translate, ICLR 2015 (arXiv:1409.0473)',
        confidence: 'high',
      },
    ],
    notation: ['α_{ij} = softmax(e_{ij})'],
    chapters: ['recurrence-to-attention'],
    sources: [
      'https://arxiv.org/abs/1409.0473',
    ],
  },
  {
    id: 'kingma-ba',
    name: 'Kingma & Ba',
    born: '',
    died: '',
    places: 'University of Amsterdam; University of Toronto',
    tags: ['optimisation'],
    summary: 'Combined adaptive per-parameter RMS scaling with momentum and bias correction in Adam; Loshchilov & Hutter later separated weight decay cleanly in AdamW.',
    contributions: [
      {
        year: '2015',
        what: 'Proposed Adam (Adaptive Moment Estimation) with bias-corrected first and second moment estimates m_t and v_t.',
        work: 'Adam: A Method for Stochastic Optimization, ICLR 2015 (arXiv:1412.6980)',
        confidence: 'high',
      },
      {
        year: '2019',
        what: 'Loshchilov and Hutter showed L2 regularisation interacts poorly with adaptive scaling and proposed decoupled weight decay (AdamW).',
        work: 'Decoupled Weight Decay Regularization, ICLR 2019 (arXiv:1711.05101)',
        confidence: 'high',
      },
    ],
    notation: ['m_t, v_t, θ_t'],
    chapters: ['transformer-block'],
    sources: [
      'https://arxiv.org/abs/1412.6980',
      'https://arxiv.org/abs/1711.05101',
    ],
  },
  {
    id: 'sennrich-haddow-birch',
    name: 'Sennrich, Haddow & Birch',
    born: '',
    died: '',
    places: 'University of Edinburgh',
    tags: ['architecture', 'theory'],
    summary: 'Adapted Philip Gage’s 1994 Byte Pair Encoding data-compression algorithm into subword tokenisation so language models represent open vocabularies without unknown-word collapse.',
    contributions: [
      {
        year: '1994',
        what: 'Philip Gage published Byte Pair Encoding as a fixed-dictionary byte-level data compression scheme.',
        work: 'A New Algorithm for Data Compression, C Users Journal 12(2) (1994)',
        confidence: 'high',
      },
      {
        year: '2016',
        what: 'Adapted BPE merges to open-vocabulary neural translation, establishing the template used by GPT/LLaMA-family tokenisers.',
        work: 'Neural Machine Translation of Rare Words with Subword Units, ACL 2016 (arXiv:1508.07909)',
        confidence: 'high',
      },
    ],
    notation: ['BPE merge table V'],
    chapters: ['tokens-embeddings'],
    sources: [
      'https://arxiv.org/abs/1508.07909',
    ],
  },
  {
    id: 'vaswani-et-al',
    name: 'Vaswani et al.',
    born: '',
    died: '',
    places: 'Google Brain & Google Research',
    tags: ['architecture', 'systems'],
    summary: 'Eliminated recurrent z⁻¹ steps entirely in the Transformer, replacing them with parallel Multi-Head Scaled Dot-Product Attention and sinusoidal positional signals.',
    contributions: [
      {
        year: '2017',
        what: 'Introduced the Transformer architecture, scaled dot-product attention (1/√d_k), multi-head subspaces, and residual/LayerNorm blocks.',
        work: 'Attention Is All You Need, NeurIPS 2017 (arXiv:1706.03762)',
        confidence: 'high',
      },
    ],
    notation: ['Attention(Q, K, V) = softmax(QK^T / √d_k) V'],
    chapters: ['recurrence-to-attention', 'mha-rope', 'transformer-block'],
    sources: [
      'https://arxiv.org/abs/1706.03762',
    ],
  },
  {
    id: 'schulman-et-al',
    name: 'Schulman et al.',
    born: '',
    died: '',
    places: 'OpenAI; DeepMind; Stanford; DeepSeek',
    tags: ['alignment', 'optimisation'],
    summary: 'Formulated Proximal Policy Optimization (PPO) with clipped probability ratios, providing the core RL update later paired with preference models (RLHF), direct preference loss (DPO), and group-relative verifiable rewards (GRPO).',
    contributions: [
      {
        year: '2017',
        what: 'Introduced PPO’s clipped surrogate objective and Christiano et al. demonstrated RLHF from pairwise human preferences.',
        work: 'Proximal Policy Optimization Algorithms (arXiv:1707.06347); Deep RL from Human Preferences (NeurIPS 2017)',
        confidence: 'high',
      },
      {
        year: '2023',
        what: 'Rafailov et al. derived Direct Preference Optimization (DPO), expressing the KL-constrained reward optimum directly in policy log-ratios.',
        work: 'Direct Preference Optimization, NeurIPS 2023 (arXiv:2305.18290)',
        confidence: 'high',
      },
      {
        year: '2024',
        what: 'Shao et al. introduced Group Relative Policy Optimization (GRPO), replacing the learned critic network with within-group baseline normalisation on verifiable outcomes.',
        work: 'DeepSeekMath / GRPO (arXiv:2402.03300)',
        confidence: 'high',
      },
    ],
    notation: ['L^{CLIP}', 'β D_{KL}(π || π_{ref})'],
    chapters: ['post-training'],
    sources: [
      'https://arxiv.org/abs/1707.06347',
      'https://arxiv.org/abs/2305.18290',
      'https://arxiv.org/abs/2402.03300',
    ],
  },
  {
    id: 'su-et-al',
    name: 'Su et al.',
    born: '',
    died: '',
    places: 'Zhuiyi Technology',
    tags: ['architecture', 'theory'],
    summary: 'Encoded token position by rotating query/key 2-D pairs in complex phase space so dot products depend strictly on relative token separation m − n.',
    contributions: [
      {
        year: '2021',
        what: 'Proposed Rotary Position Embedding (RoPE), unifying multiplicative complex phase rotation with exact relative distance invariance.',
        work: 'RoFormer: Enhanced Transformer with Rotary Position Embedding (arXiv:2104.09864)',
        confidence: 'high',
      },
    ],
    notation: ['R_{Θ,m} x'],
    chapters: ['mha-rope'],
    sources: [
      'https://arxiv.org/abs/2104.09864',
    ],
  },
  {
    id: 'chen-et-al',
    name: 'Chen et al. & Cohen',
    born: '',
    died: '',
    places: 'OpenAI; NYU',
    tags: ['evaluation'],
    summary: 'Derived the unbiased pass@k estimator for stochastic code-generation evaluations, paired in human-rater calibration with Jacob Cohen’s chance-corrected agreement statistic κ.',
    contributions: [
      {
        year: '1960',
        what: 'Jacob Cohen introduced κ to separate true inter-rater agreement from chance agreement under skewed base rates.',
        work: 'A Coefficient of Agreement for Nominal Scales, Educational and Psychological Measurement 20 (1960)',
        confidence: 'high',
      },
      {
        year: '2021',
        what: 'Derived the numerically stable unbiased pass@k = 1 − C(n − c, k) / C(n, k) estimator and released HumanEval for functional code synthesis.',
        work: 'Evaluating Large Language Models Trained on Code (arXiv:2107.03374)',
        confidence: 'high',
      },
    ],
    notation: ['pass@k', 'κ'],
    chapters: ['evals-agents'],
    sources: [
      'https://arxiv.org/abs/2107.03374',
    ],
  },
  {
    id: 'dao-et-al',
    name: 'Dao et al.',
    born: '',
    died: '',
    places: 'Stanford University; Princeton University',
    tags: ['systems', 'architecture'],
    summary: 'Turned Milakov & Gimelshein’s online softmax rescaling into FlashAttention: exact tiled attention computed inside fast GPU SRAM without materialising the N × N attention matrix in HBM.',
    contributions: [
      {
        year: '2018',
        what: 'Maxim Milakov and Natalia Gimelshein derived a single-pass online normaliser keeping a running max and scale factor for softmax.',
        work: 'Online normalizer calculation for softmax (arXiv:1805.02867)',
        confidence: 'high',
      },
      {
        year: '2022',
        what: 'Published FlashAttention, fusing tiled matrix multiplies with online softmax rescaling to cut HBM traffic from O(N²) to O(N²d/M).',
        work: 'FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness, NeurIPS 2022 (arXiv:2205.14135)',
        confidence: 'high',
      },
    ],
    notation: ['m^{(b)}, ℓ^{(b)}, SRAM tiles'],
    chapters: ['flash-attention', 'kv-cache-roofline'],
    sources: [
      'https://arxiv.org/abs/1805.02867',
      'https://arxiv.org/abs/2205.14135',
    ],
  },
];

export const PEOPLE_BY_ID = Object.fromEntries(PEOPLE.map((p) => [p.id, p]));

export function lifespan(p) {
  if (!p.born && !p.died) return '';
  return `(${p.born ? yearLabel(p.born) : '?'}–${p.died ? yearLabel(p.died) : ''})`;
}

export function initials(name) {
  const words = name.replace(/\(.*?\)/g, '').split(/[\s-]+/).filter((w) => /^[A-ZÀ-Ž]/.test(w));
  if (!words.length) return name.slice(0, 2);
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}

const YEAR = /(c\.\s*)?\b(\d{3,4})\b(\s*(?:BCE?|B\.C\.))?/;
export function parseYear(s) {
  const m = YEAR.exec(String(s ?? ''));
  if (!m) return null;
  return m[3] ? -Number(m[2]) : Number(m[2]);
}

export function yearLabel(s) {
  const m = YEAR.exec(String(s ?? ''));
  return m ? `${m[1] ? 'c. ' : ''}${m[2]}${m[3] ? ' BC' : ''}` : String(s ?? '');
}

export function startYear(p) {
  return parseYear(p.born) ?? Math.min(...(p.contributions || []).map((c) => parseYear(c.year) ?? Infinity));
}
