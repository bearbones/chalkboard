---
repo: chalkboard
domain: educational-viz
languages: [javascript]
primary_oracle: "timeout 120s npm test && timeout 120s node tools/check-course.mjs"
---

# Standing Autonomous Protocols — `chalkboard`

Durable reference for unsupervised, monotonic-value workflows in `chalkboard`
(zero-dependency vanilla ES module + Canvas animated educational aids where
generator execution *is* the animation). Always preserve `AGENTS.md`
invariants: zero runtime dependencies, zero build step, single source of truth
(never fork a "display copy"), dual light/dark CSS-token palettes, and
phone-width (`390×844`) legibility.

## Protocol: Adversarial Blind & AST Mutation Testing
- **id**: `chalkboard/mutation-blind`
- **category**: `mutation`
- **scope**: `own-code`
- **metric**: `killed-mutants`
- **default_stop**: `cycles=5 | killed-mutants>=3 | indefinite`
- **tier**: `pr-ready`
- **oracle**: `timeout 120s npm test`
- **summary**: Run dual-worktree adversarial blind mutation testing (plus optional Stryker && <-> ||) across numerical generator kernels in aids/ to harden tests/.

### Focus Modules
- `aids/pressure-solver/` (convergence per scenario, mass conservation,
  Jacobian vs finite differences, V-cycle energy reduction, BiCGStab forcing).
- `aids/fluid-course/`, `aids/llm-course/`, and `aids/stretching/` generator
  kernels and trace emitters.
- Follow `references/adversarial-mutation.md`.

## Protocol: Numerical & Trace-Stream Invariant Fuzzing
- **id**: `chalkboard/fuzz-own`
- **category**: `fuzzing`
- **scope**: `own-code`
- **metric**: `invariant-breaks-fixed`
- **default_stop**: `time=15m | failures>=1 | indefinite`
- **tier**: `pr-ready`
- **oracle**: `timeout 120s npm test`
- **summary**: Fuzz randomized grid sizes, boundary conditions, and solver parameters to verify mass conservation, residual decrease, finite outputs, and balanced enter/leave trace events.

### Invariants to Fuzz
- Generator trace protocol (`enter`/`leave`/`op`/`unwind` in
  `aids/pressure-solver/src/linear.js`): strictly balanced `enter`/`leave`
  nesting, zero orphaned scopes, bounded step counts.
- Numerical stability: zero `NaN`/`Inf`, discrete mass conservation, Jacobian
  agreement with finite differences across randomized inputs.
- Theme & responsive check: verify CSS tokens (`readPalette`) and phone width
  via `node tools/screenshot.mjs --width 390 --height 844`.

## Protocol: Zero-Runtime-Dep Static Type & Lint Ratchet (`checkJs`)
- **id**: `chalkboard/warnings`
- **category**: `warnings`
- **scope**: `own-code`
- **metric**: `checkjs-clean-aids`
- **default_stop**: `aids>=1 | warnings=0 | indefinite`
- **tier**: `pr-ready`
- **oracle**: `timeout 120s npm test && timeout 120s node tools/check-course.mjs`
- **summary**: Ratchet dev-only static checking (JSDoc + tsc --allowJs --checkJs --noEmit and theme-token audits) across aids/ without adding any runtime dependencies or build step.

### Constraints
- Keep runtime **100% vanilla ES modules** (zero bundler or runtime deps!).
- Static checks run strictly as dev/CI verification (`npx tsc --allowJs
  --checkJs --noEmit` on JSDoc-annotated modules, plus automated checks for
  hard-coded hex/rgb canvas colors bypassing `readPalette`).

## Protocol: Explorable Explanations & Numerical Pedagogy UX Research
- **id**: `chalkboard/research`
- **category**: `research`
- **scope**: `theory`
- **metric**: `verified-writeups`
- **default_stop**: `notes=1 | indefinite`
- **tier**: `research-doc`
- **oracle**: `web-verified citations + local README.md and aids/fluid-course/AUTHORING.md grounding`
- **summary**: Pull verified interactive-pedagogy, algorithm-visualization, and mobile reading-flow UX theory to guide new aids and improve existing course chapters.

### Research Queue
- Explorable explanation design principles (Bret Victor, Bartosz Ciechanowski,
  Distill.pub, Nicky Case) applied to trace-driven generator visualizations.
- Cognitive load & step-granularity control when visualizing iterative PDE
  solvers (multigrid V-cycles, Krylov methods, fluid advection) and transformer
  mechanics (`aids/llm-course/`).
- Dual-theme whiteboard/chalkboard contrast, colorblind-safe diverging
  colormaps, and phone-width (`390px`) canvas interaction patterns.
