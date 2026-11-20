# chalkboard

Animated educational aids. Each aid runs the real algorithm, written as a
generator that yields a trace event for every read and write. So the animation
*is* the execution, and the tests drain the same code headlessly.

There are no dependencies and no build step: plain ES modules and a canvas.

```
npm run serve          # python3 -m http.server 8765
open http://localhost:8765/
npm test               # node --test
```

## Aids

### [The pressure solver, cell by cell](aids/pressure-solver/)

This aid steps through a nonlinear pressure solver on a 16×16 grid
of 1 mm cells. You can stop at an interval, a Newton step, a stage, a Krylov
iteration or line-search candidate, a V-cycle, a grid level, a sweep, or a
single cell. Cells are colour-coded:

- yellow: what the current step writes;
- blue, dashed: what it reads;
- a fading trail: recent writes, which shows the sweep order when it plays fast.

Panels show the pseudo-code with the active line highlighted, a cell inspector
with the 5-point Jacobian row drawn as a stencil, Newton and linear convergence
plots, and dt-halving retries.

The linear plot also runs all three linear methods headless on the *same*
Newton system. It draws them as ghost curves against work measured in fine-grid
passes.

Scenarios:

| Scenario | What it shows |
|---|---|
| Still water | Cold start. Three seed guesses are evaluated and the best one wins. |
| Sudden heating | A trapped air pocket gets +150 K. R jumps to +0.5 in the pocket. The first three attempts are rejected (a cell would lose 95% of its volume against the 0.125 CFL limit) until dt drops to 62.5 µs. A V-cycle alone stalls on the pocket mode; BiCGStab fixes it in about 5 iterations. |
| Sudden chill | Humid air under a cup with 290 K walls. Conduction in the prepass, condensation, and a negative residual. |
| Boiling pot | Water on a burner at 373.1 K. Vapour is born in gas-free cells, and the source slope dO/dp lights up the Jacobian diagonal. |
| Steam collapse | A submerged steam pocket cools below saturation and collapses; phase-change compliance dominates the diagonal until liquid fills the pocket. |

The solver lab can swap the linear solver (BiCGStab + V-cycle, mirrored MIC(0)-PCG, V-cycles alone, or Jacobi alone), turn
off the line search, or turn off the warm start, so you can see what breaks.

#### What's in the code

| File | What it holds |
|---|---|
| `src/physics.js` | Units (mm, 1/60 s, mg, 3.6 Pa), IAPWS-IF97 saturation, `phaseSplit` (bisection on p_sat(T) = p·x_vap) and analytic `phaseSplitSlope` |
| `src/solver.js` | `PressureSolver`: `evaluate` / `assemble` / `linearSolve` / `lineSearch` / `seed` / `transaction`, and `interval` (dt halving, CFL 0.125, growth ≤ 2×) |
| `src/linear.js` | `Stencil5` (up/left/centre/right/down), `aggregateOf`, `buildHierarchy`, `vcycle`, `bicgstab`, `micpcg` (mirrored wavefront MIC(0)-PCG), lab alternatives |
| `src/scenarios.js` | The five scenarios |
| `src/trace.js` | Span stack, stop granularity, work counting, ghost runs |
| `src/board.js`, `src/plots.js`, `src/docs.js`, `src/app.js` | Rendering (with optional cell value & material overlays), plots, narration, wiring |

#### Simplifications

The *structure* is a production solver's: a frozen-enthalpy prepass, a
local-equilibrium source, backward-Euler face kicks, a 5-point Jacobian (diag < 0, off-diag ≥ 0,
solids kept in the aggregates), right-preconditioned BiCGStab with a 2×2
aggregation V-cycle (weighted Jacobi ω = 2/3, 2 + 2 sweeps) or mirrored-wavefront MIC(0)-PCG, forcing η = 0.01,
a merit-decrease line search with the p_sat(273.15 K) floor, and
warm/EOS/atmosphere/hydrostatic seeds.

It leaves out or changes:

- **Physics left out:** heat recovery, capillarity, viscosity (a uniform drag
  stands in for it), momentum advection, and fluid–fluid conduction.
  Conduction exists only to held walls.
- **Derivatives:** the source slope dO/dp uses the analytic phase-split compliance slope in the two-phase regime and falls back to a one-sided finite-difference probe near phase boundaries.
- **Line search:** one pass only. There is no bracket, derivative refinement,
  or damping escalation.
- **Linear solve:** there is no fallback solver (such as GMRES with ILU) and no
  dense path for tiny systems.
- **Inertia:** it is frozen at the start of the interval.
- **Temperature:** IAPWS-IF97 saturation is extended below the triple point
  and above 640 K, so that trial splits stay bracketed.

### [Fluids by the Numbers](aids/fluid-course/)

An interactive course on simulating fluids, in fifteen chapters and four parts.
It covers the physics and the people who worked it out, including how the
notation came to look the way it does. Most of all it covers every way the
arithmetic goes wrong and what practitioners do about it. Each figure runs a
real, tested numerical kernel, so you can break a scheme and then fix it:

- push a Courant number past 1;
- starve a pressure solve of iterations;
- take the relaxation time of a lattice Boltzmann run down to ½;
- switch off dealiasing.

| Part | Chapters |
|---|---|
| I · The physics, and how it was written down | What is a fluid? · Two ways of watching a flow · Conservation laws · How the equations got their shape · Reynolds and similarity |
| II · From equations to numbers | From calculus to arithmetic · Advection · Shocks · Diffusion and stiffness |
| III · Incompressible flow | The pressure puzzle · Solving for pressure · A fluid you can stir |
| IV · Other roads, and trust | Lattice Boltzmann and particles · Turbulence · Can you trust the numbers? |

Reference pages:

- **People:** a lifelines chart and a card for each person, with a "Myth check" where the usual story is wrong.
- **Milestones:** in computing flows, filed by the numerical difficulty each one exposed or tamed.
- **Symbols:** an atlas of the notation, showing how each symbol was first written.
- **Pathologies:** a rogues' gallery. For each failure it gives the symptom, the cause, how to diagnose it and what to do, with a live demo.
- **Glossary.**

The history was researched from public sources and then checked by an
independent pass. Each claim carries a confidence and its sources. Contested
attributions (who named the Reynolds number, what really sank Richardson's
1922 forecast, whether Gauss used Gauss–Seidel) are flagged rather than
smoothed over.

#### What's in the code

| Path | What it holds |
|---|---|
| `src/app.js`, `src/course.js` | Hash router (`#/chapter/section`), table of contents, home page; parts, chapter order and the cross-chapter glossary, pathology and widget indexes |
| `src/chapters/<id>.js` | One module per chapter: prose (HTML with `$…$` TeX), widgets, quizzes, glossary terms, pathology entries |
| `src/kit/` | TeX-subset → MathML converter, controls and animation loop, plots, field views, quizzes, colour tokens for canvas |
| `src/reference/` | People, milestones, symbols, pathologies and glossary pages; `*-data.js` are generated from the research files |
| `src/sims/` | The numerical kernels (below): pure ES modules, no DOM, tested under `node --test` |
| `dev/` | Kit sampler; `dev/?m=../src/chapters/<id>.js` previews one chapter; `import-research.mjs` regenerates the reference data |
| `AUTHORING.md` | The contract for chapters, widgets and kernels |

#### Numerical kernels

| File | What it holds |
|---|---|
| `flows.js` | Analytic 2-D flows (vortices, cylinder with circulation, Taylor–Green, double gyre…); particle integrators; path, stream and streak lines; material derivative; material-loop area |
| `molecules.js` | Poisson-gas density sampling, a soft-disk molecular dynamics box with coarse-graining, mean free path and Knudsen regimes |
| `similarity.js` | Dimension matrices and Buckingham Π groups in exact rational arithmetic; named dimensionless numbers; friction-factor and drag correlations (Colebrook as an iteration) |
| `verification.js` | Derivative error against h (with the complex step); cancellation, Kahan summation, Float32 drift; Richardson extrapolation and GCI; a manufactured-solution study with bug toggles |
| `advection.js` | Linear advection: upwind, FTCS, Lax–Friedrichs, Lax–Wendroff, Beam–Warming, leapfrog, Fromm, flux-limited schemes, WENO5; amplification factors, modified-equation coefficients, convergence studies |
| `burgers.js`, `euler1d.js`, `riemann.js` | Burgers and 1-D Euler finite volumes (Godunov, Rusanov, HLL, HLLC, Roe ± entropy fix, Lax–Wendroff, MUSCL-Hancock); the exact Euler Riemann solver as a generator |
| `diffusion.js`, `stiff.js` | Heat equation (FTCS, BTCS, Crank–Nicolson, θ, DuFort–Frankel); the Thomas algorithm as a generator; cell-Péclet boundary layers; stability functions, regions and stiff test problems |
| `grid2d.js`, `poisson.js`, `projection.js` | MAC and collocated grids; Jacobi, Gauss–Seidel, red–black, SOR, CG, PCG (Jacobi, IC(0), MIC(0)), multigrid; projection, Helmholtz–Hodge, the checkerboard |
| `stablefluids.js` | A stirrable Stable Fluids solver: semi-Lagrangian, BFECC and MacCormack advection; vorticity confinement; buoyancy; obstacles |
| `lbm.js` | D2Q9 lattice Boltzmann: BGK and TRT, bounce-back, inlets and outlets, Guo forcing; cylinder, cavity, Poiseuille, Taylor–Green and the vortex-street hero; a health check |
| `sph.js` | Weakly compressible SPH: cubic and Wendland kernels, cell-list neighbours, Tait EOS, artificial viscosity, wall particles, tensile-instability fixes |
| `fft.js`, `spectral.js`, `turbulence.js` | FFTs; spectral differentiation and pseudo-spectral Burgers with the 2/3 rule; 2-D turbulence; the Sabra shell model; Kolmogorov scales, DNS cost and Pope's model spectrum |
| `ch-<chapter>*.js` | Small kernels that belong to one chapter (lattice gases, Cholesky fill, a thread-count summation demo, benchmark checks…), each tested in `tests/fluid-course/ch-<chapter>.test.js` |

Each kernel's header cites the published scheme it implements. Each kernel's
test file measures the claims the chapters make: orders of accuracy, stability
thresholds, conservation, damping factors and exact solutions.

#### Simplifications

- **Dimensions:** everything is 1-D or 2-D. Three-dimensional effects
  (vortex stretching, the 3-D cascade) are described, and the shell model
  stands in for them.
- **Boundaries:** grids are uniform and Cartesian. Solid bodies are
  staircased masks, except in the potential-flow and Lagrangian
  demonstrations, which use analytic geometry.
- **Lattice Boltzmann and SPH:** both run weakly compressible at
  phone-friendly sizes (about 200×80 lattice nodes, about 1,500 particles;
  the stirrable Stable Fluids box runs at about 64×64).
  Their errors are part of the lesson, not hidden.
- **Turbulence models:** RANS and LES models are explained with model
  spectra and cost estimates, not run as solvers.

### [What one stretch does, and why two are never nothing](aids/stretching/)

An interactive biomechanics and physiology aid that models what happens inside
a muscle-tendon unit, its fascial gliding layer, its spinal reflex loop, and
its capillary bed during a single stretch—and shows why the concave
dose–response curves of stretching mean that doing **1 or 2 stretches for 30
seconds** captures the majority of the benefit rather than being "all or
nothing".

Workspaces on the board:

- **Micro-session builder:** pick a 30–90 s preset or toggle any 1–3 stretches
  to compute the whole-body postural bottleneck coverage, L4–L5 lumbar and C7
  cervical load reduction, and post-stretch capillary hyperemia surge.
- **Anatomical atlas & bony lever rig:** covers 10 high-leverage stretches down
  to primary muscles, origins, insertions, peripheral nerves, sarcomere
  excursion (µm), perimysial collagen crimp, and downstream unloaded joints.
- **Live 4-layer tissue microscope (`simulateHoldTrace`):** a generator-driven
  simulation of a single hold + release window comparing Static, PNF
  contract–relax, and Ballistic entry across four coupled layers:
  1. Sarcomere actin–myosin overlap and PEVK titin spring unfolding;
  2. Two-mode Prony viscoelastic stress relaxation (Taylor et al. 1990) and
     fascial hyaluronan shear-thinning thixotropy (Stecco et al. 2011);
  3. Muscle-spindle Ia adaptation, Golgi tendon organ Ib recruitment, and
     spinal Hoffmann (H) reflex suppression (Guissard et al. 2001);
  4. Capillary compression during the hold, endothelial eNOS nitric-oxide
     release, and the 2.3–2.8× post-stretch reactive hyperemia surge that
     flushes stagnant H⁺ and bradykinin upon release (Kruse & Scheuermann 2017).
- **Diminishing-returns & sagittal posture chain:** plots the Bandy & Irion
  (1994) 15–30–60 s hold curve, the Taylor et al. (1990) 1–4 set curve, a
  28-day daily micro-habit vs occasional marathon binge simulation (Thomas et
  al. 2018; Wisdom et al. 2015), and a 2-D sagittal segmental posture solver.

#### What's in the code

| File | What it holds |
|---|---|
| `src/anatomy.js` | Anatomical database for 10 stretches (`STRETCHES` and `TISSUE_ATLAS`: bones, cartilage/discs/bursae, ligaments, tendons/aponeuroses, muscles, nerves, downstream relief chains), micro-session presets, and peer-reviewed citations |
| `src/diagrams.js` | Detailed multi-tissue anatomical illustration & articulation engine: whole-body musculoskeletal map and 10 regional dissection plates (`bone`, `cartilage`, `ligament`, `tendon`, `muscle`, `nerve`) with interactive leader-line callouts |
| `src/model.js` | Pure physiological kernels: `simulateHoldTrace` generator, two-mode Prony viscoelasticity, collagen crimp toe region, hyaluronan shear-thinning, spindle/GTO H-reflex adaptation, eNOS reactive hyperemia, `holdDurationResponse`, `repetitiveSetsResponse`, `evaluateMicroSession`, `solvePostureChain`, and `simulateWeeklyHabit` |
| `src/canvas.js` | DPR-aware canvas views using CSS palette tokens: anatomical map + dissection host, 4-layer tissue microscope, synchronized hold curves, 3-panel dose–response plots, and sagittal posture solver |
| `src/app.js` | Interactive wiring, milestone playback loop, body-map hit testing, and headless screenshot hook |

#### Simplifications

- **Viscoelasticity:** passive muscle-tendon tension is modelled with a
  toe-region collagen uncrimping exponential followed by a two-mode Prony
  series ($\tau_1 \approx 5\text{–}6\text{ s}$, $\tau_2 \approx 22\text{–}31\text{ s}$)
  integrated exactly per step, omitting 3-D pennation-angle rotation.
- **Microcirculation:** capillary lumen compression and endothelial nitric-oxide
  vasodilation are lumped into a 1-D compartment model rather than a branching
  microvascular network.
- **Posture chain:** sagittal alignment (ankle, knee, pelvis, L4–L5, thorax,
  C7/cranium) is solved as a quasi-static 2-D kinematic chain calibrated to
  published lumbar disc and cervical lever-arm moments.

### [Transformers by the Numbers](aids/llm-course/)

An interactive course on large language models in ten chapters and four parts,
bridging reverse-mode calculus and discrete $z^{-1}$ feedback loops to scaled
dot-product attention, rotary embeddings, KV caches across the roofline wall,
IO-aware tiled FlashAttention, sampling, RLVR, and evaluation harnesses. Each
figure runs a pure tested kernel in the browser, so you can disable
$1/\sqrt{d_k}$ scaling, break a causal mask, overflow `fp16` softmax, drop the
KL penalty until a policy reward-hacks, or inject test flakiness into
`pass@k`.

| Part | Chapters |
|---|---|
| I · Circuits & calculus | Autograd on a DAG · Tokens, embeddings & loss · From $z^{-1}$ loops to attention |
| II · Inside the block | Multi-head attention & RoPE · The full block & AdamW |
| III · Hardware reality | KV cache & the roofline wall · Online softmax & FlashAttention · Sampling & decoding |
| IV · Alignment & evals | Pretraining, SFT, RLHF & RLVR · Benchmarks, `pass@k` & agent failure modes |

Reference pages: **People** (lifelines chart and primary-paper cards), **Symbols** (tensor shapes $[B, T, H, d_h]$ and mathematical conventions), **Pathologies** (rogues' gallery with live failure demos), and **Glossary**.

#### What's in the code

| Path | What it holds |
|---|---|
| `src/app.js`, `src/course.js` | Hash router (`#/chapter/section`), table of contents, home page; parts, chapters, and cross-chapter indexes |
| `src/chapters/<id>.js` | One module per chapter (prose with `$…$` TeX, widgets, quizzes, glossary terms, pathologies) |
| `src/kit/` | TeX-subset → MathML converter, controls and animation loop, plots, field views, quizzes, palette tokens |
| `src/reference/` | People timeline, symbols/tensor-shape atlas, pathologies gallery, glossary |
| `src/sims/` | Pure DOM-free numerical kernels tested under `node --test` |

#### Numerical kernels

| File | What it holds |
|---|---|
| `autograd.js` | Reverse-mode DAG trace generator (`traceAutograd`) and 64-layer activation/residual/RMSNorm gradient-flow simulator |
| `bpe.js` | Deterministic byte-level BPE merge generator (`traceBpeMerges`), lossless UTF-8 `encodeBpe`/`decodeBpe`, softmax, cross-entropy, perplexity |
| `attention.js` | Discrete $z^{-1}$ IIR pole recurrence vs. scaled dot-product attention (`scaledAttention`), analytic logit Jacobian norm |
| `rope.js` | Multi-head subspace attention, causal mask leak evaluator, and Rotary Position Embedding (`applyRope`, `ropeDotProduct`) |
| `optim.js` | `rmsNorm`, `layerNorm`, `swiglu`, $2N/6N$ FLOP accounting, 48-block Pre- vs. Post-Norm simulator, and SGD/Momentum/Adam/AdamW trajectories |
| `inference.js` | KV-cache byte accounting (MHA/GQA/MQA), Roofline arithmetic intensity (Prefill vs. Decode), speculative decoding expectation, `traceKvSteps` |
| `flash.js` | Float16 overflow comparator (`fp16OverflowCompare`), single-pass online softmax, and tiled FlashAttention generator (`traceFlashAttention`) |
| `sampling.js` | Temperature, top-$k$, nucleus top-$p$, min-$p$, Shannon entropy, and deterministic rollout simulator (`simulateRollout`) |
| `posttrain.js` | DPO pairwise loss, RLVR/Goodhart proxy-vs-true optimisation (`simulateRlOptimization`), GRPO advantages, and PPO clipping |
| `evals.js` | Numerically stable unbiased `pass@k`, flaky-test ceiling distortion (`observedPassAtK`), Cohen's $\kappa$, and agent horizon decay |

#### Simplifications

- **Scale:** kernels operate on tiny 1–64 element vectors, 8-token snippets, 4-strategy policy spaces, and analytic hardware/parameter formulas rather than billion-parameter weights.
- **Precision:** float16 overflow in `flash.js` is emulated in IEEE 754 `float64` via explicit range clamping against $65{,}504$ rather than WebGPU half-float hardware instructions.
- **RL & Decoding:** `posttrain.js` and `sampling.js` study exact tabular/bigram policy dynamics so every probability mass shift, KL penalty, and repetition cycle is analytically inspectable.

## Layout

```
index.html                     landing page
aids/<aid>/index.html          one self-contained aid per folder
aids/pressure-solver/src/      physics, solver, linear, trace, board, plots, docs, app
aids/fluid-course/             the fluids course (see its AUTHORING.md)
aids/llm-course/               the LLM & Transformer course (10 chapters, 4 parts)
aids/stretching/src/           anatomy, physiological kernels, canvas views, app
tests/                         node --test
tools/screenshot.mjs           headless Chromium screenshot after N stops
tools/check-course.mjs         load course pages headless: errors, overflow, slow frames, monkey test
tools/bundle.mjs               one-file build (CSS + modules inlined) → dist/
```

Screenshots need Playwright: `npm i -D playwright && npx playwright install
chromium`, or point `PLAYWRIGHT=/path/to/node_modules/playwright` at an
existing copy.
