# Changelog

All notable changes to SlotScope. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow the
[roadmap](.resources/slotscope-final-scope-roadmap-v2.0.md) release plan.

## [1.0.0] — 2026-07-29 · Launch

The instrument becomes a complete public teaching product (roadmap v1.0).

### Added

- Optimizer + via-IR toggles (solc stays pinned); the header echoes the
  environment the latched result actually compiled with.
- Session schema v2: settings, deterministic call sequence, and trace
  cursor in every share; deterministic replay on open; `.slotscope.json`
  import/export; live share-size feedback against the 2,000-char budget.
- Revert forensics v1: Error/Panic/custom-selector/raw/halt decode with
  the reverting step and jump-to-step.
- Event/log panel: LOG0–4 from real operands, honest ABI decode, links
  to the emitting step.
- Challenge engine + six challenges (Layout & Derivation tracks, one
  deliberately UNRESOLVED), comprehension checks, local-first progress.
- First-run onboarding tour, empty-state guidance, Ctrl/⌘K command
  palette, Ctrl/⌘⏎ compile.
- Gates: token-discipline check, 300 KB gzip main-entry budget,
  fixtures-fit-URL-budget test; Lighthouse 93/100/100/100 recorded.

### Changed

- KISS/DRY audit #2: shared hex/word primitives in domain, test compiles
  routed through the locked-environment builder, TracePane split into
  focused components, analyzeCapture split into named passes, single
  contract-AST walk, resolution/collapsed-span factories, App/SourceEditor
  hook extraction. Zero behavior change, proven by unmodified suites.

## [0.5.0] — 2026-07-28 · Semantics

Honest semantic storage provenance — the product moat.

### Added

- `packages/semantics`: a pure Layer-3 resolver over the frozen v0.2
  observations plus the static layout. Exact resolutions for static/packed
  slots, mappings, nested mappings, struct fields inside mapping values,
  dynamic-array elements via stride (including packed index ranges), array
  base slots (`.length`), and string forms — every hop grounded in recorded
  keccak bytes; ungrounded schemes stay `unresolved` with raw slot/value.
- String short/long decoding with migration detection (in-slot ↔ derived
  storage) flagged on the exact write.
- Cancun cold/warm access-cost display facts.
- Semantic UI: labels + EXACT/INFERRED/UNRESOLVED pills, expandable
  reasoning chains rendered as KeccakFlow (three levels, then collapsed),
  old→new byte diffs on writes, migration badges, transient-clearing note,
  and the runtime storage group beside the static grid.
- Correctness corpus with deliberate unresolved cases (custom assembly hash).

### Fixed

- Contracts embedding 32+ byte constants (long strings) failed normalization
  since v0.1: solc's trailing data section was decoded as instructions. The
  source map now dictates the instruction count; the remainder is data.

## [0.2.0] — 2026-07-28 · Stepper

The execution substrate. Local EVM, recorded traces, and honest storage
provenance — no semantic labels yet (v0.5).

### Added

- `ExecutorAdapter` seam plus `packages/executor`: EthereumJS 10.1.2 pinned to
  Cancun, deterministic create/message calls via `EVM.runCall` (no
  transactions, no signing), stable step identity
  (`stepIndex`/`frameId`/`pc`/`opcode`/`gasLeft`/`depth`).
- Trace schema with keyframe/delta encoding and `replayToCursor`, property-
  tested against direct re-execution at every cursor.
- Execution worker + client mirroring the compiler lifecycle: progress events,
  cancel-by-termination with verified replacement, bounded crash recovery,
  reset.
- Local deployment and ABI call forms (static types; unsupported types disable
  with a reason) with a hand-rolled codec and vector tests.
- Trace inspector: stack/memory/calldata/storage panes, step in/back/over/out,
  keyboard-native scrubber, and assembly + source synchronization at the
  cursor.
- Keccak and storage-access observations with per-run cold/warm flags and
  shadow-stack `SlotExpr` provenance (`keccak(key ‖ p)`,
  `keccak(key ‖ p) + fieldOffset`, `keccak(p) + index`), degrading to
  `unknown` rather than inventing.
- Trace benchmarks gating the roadmap budgets (5k-step record < 1 s, 50k-step
  worst-case replay < 150 ms, heap ≤ 512 MB) plus a 200k-step memory guard
  that reports dropped steps explicitly.
- ADR 0003: v0.2 architecture freeze for trace, observation, and executor
  contracts.

## [0.15.0] — 2026-07-28 · Instrument Identity

The design phase: SlotScope now looks like the measurement instrument it is.
No behavior changed without a gate proving it; every v0.1 gate stayed green.

### Added

- Instrument design system (graphite chassis, amber phosphor for measured
  values only, cyan pins, violet focus ring) with self-hosted Spline Sans
  Mono + Archivo — zero external requests preserved.
- Instrument header: lens glyph, compiler/target/bytecode/solve-time
  readouts, and a READY / COMPILING / LATCHED / CANCELLING / FAILED status
  chip.
- The address-rail signature: one treatment for editor line numbers,
  assembly program counters, and storage slot labels.
- Editor owner spine: per-line strips showing the declaring contract, from
  AST contract spans.
- Storage byte ruler (31 → 0, LSB emphasized), datasheet field cells
  (`name` / `CHIP · type · N B`), labeled hatched padding, and per-slot PIN
  bookmarks.
- The latch: one orchestrated 130 ms reveal on each result, 0 ms with
  identical final state under reduced motion.
- Solidity syntax highlighting (presentation-only lezer grammar; solc/AST
  remain the only semantic truth).
- Full-viewport instrument chassis on wide screens with per-pane scrolling.
- App icon/favicon derived from the lens glyph.

### Changed

- Dark-only (`color-scheme: dark`); several text tiers brightened to
  _measured_ WCAG AA ratios after axe disagreed with the design annotations.

## [0.1.0] — 2026-07-28 · Compile Spine

The smallest shippable truth: open one Solidity file, compile it locally
with exactly `solc 0.8.36+commit.8a079791` (cancun, optimizer off, via-IR
off), and inspect the result.

### Added

- In-browser compiler worker with a fail-closed exact-version gate,
  cancellation by generation termination with a verified replacement, and
  bounded crash recovery (one automatic retry, then explicit Retry).
- Deterministic normalization: ordered diagnostics, decoded instructions
  (PUSH immediates, metadata/`0xfe` separator handling), source-map
  carry-forward decoding, exactly one relation per instruction.
- CodeMirror editor with solc lint markers that never float on edited text;
  UTF-8 byte ↔ UTF-16 code-unit index so compiler offsets never reach the
  editor raw.
- Bidirectional hover/focus/pin between source ranges and instructions with
  complete-set highlighting and live-region announcements.
- Byte-accurate static storage grid: cross-inheritance packing, packed
  structs, static arrays, declaring-contract attribution, materialization
  guards, honest collapsed spans; roving keyboard focus; axe-clean in both
  motion modes.
- Share-URL session schema v1 (`#s=`): canonical JSON → deflate → base64url,
  bounded tamper-rejecting decode, clean-context restore.
- Public fixture corpus with reviewed byte-level ground truth and an
  independent Foundry `forge inspect` cross-check.
- Blocking CI (SHA-pinned actions, zero retries) and a reference benchmark
  with hard 2,000 ms p95 gates (measured baseline: 141.9 ms action-to-paint,
  665.6 ms cold start).
- Vercel production deployment of the locally gate-verified artifact
  (Build Output API; Git deployments disabled by design).
