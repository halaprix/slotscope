# Changelog

All notable changes to SlotScope. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow the
[roadmap](.resources/slotscope-final-scope-roadmap-v2.0.md) release plan.

## [1.5.0] — 2026-07-31 · Transient Storage

### Added

- **Transient storage is a first-class address space.** Contracts that declare
  `transient` variables get their own tab with their own grid. It is never merged
  with persistent storage, because both spaces number from 0 and slot 0 means two
  different things depending on which one you are in — keeping them apart is the
  lesson. The declared slots are visible before any run, since the layout is
  compiler truth even when nothing has executed; after a call the observed values
  stay on screen carrying the fact that transient storage was discarded when the
  transaction ended.
- Transient accesses are now **named**. `tload`/`tstore` resolve against the
  contract's own `transientStorageLayout`, so a transient write shows its variable
  instead of a bare slot.

### Changed

- `ContractArtifact` carries `transientStorageLayout`, and the Standard JSON input
  requests it. The locked-input snapshot moved deliberately; fixture goldens verify
  unchanged, confirming the added selection changes what solc reports rather than
  what it compiles.
- `docs/limitations-v1.0.md` no longer says transient accesses cannot resolve. They
  resolve against the transient layout, and only a contract that declares none
  leaves them honestly unresolved.

### Fixed

- An independent Codex + Gemini review caught the transient-naming feature
  shipping unreachable from the app: `useExecutionSession` never passed the
  transient layout into the resolver, so every `tload`/`tstore` stayed
  unresolved in the real UI despite passing at the unit level. Wired through.
- The same review surfaced a value-history leak: persistent and transient
  storage share slot numbers starting at 0, but `previousValueHex` was tracked
  in one map keyed by slot alone, so a persistent write could hand a transient
  access at the same slot number its word as a false "previous value." The
  history is now keyed by address space plus slot.
- Trace → State rendered hex words unclipped, bleeding across the
  Stack/Memory/Calldata columns. The CSS targeted an ancestor class,
  `.ss-trace`, that the v1.1 cockpit redesign never applied to any element —
  retargeted the four affected selectors to `.ss-trace-panes`, the wrapper
  that actually exists.

## [1.4.0] — 2026-07-31 · Keccak-Derived Slots

### Added

- **Keccak-derived slots are visible, written as derivations.** A mapping entry or
  array element the run touched now appears as a child row under its reserved
  slot, and its address is written the way the EVM computes it —
  `keccak(0xaa…, 1)`, or `keccak(0xbb…, keccak(0xaa…, 2))` for a nested hop, or
  `keccak(3)+2` for an array element. The raw 32-byte slot is a hover detail; the
  derivation is the identity, because that is the thing worth learning.
  Entries that were only read are marked read-only — a fact no surface showed
  before. Parent linkage is slot arithmetic over recorded keccak preimages, never
  name matching, so a head nested inside a struct attaches with no special case.

### Changed

- **`RuntimeStorage` is now a write log, not a second map.** It lists every write
  in the order it happened, with step numbers. The grid above is the map; two maps
  of the same state, ordered differently, only made a reader decide which to
  believe.
- Roving focus in the storage grid indexes a flat list of navigable rows, so arrow
  keys reach a derived child exactly like a declared slot.

### Fixed

- A mapping, dynamic array or `bytes`/`string` declared inside a struct or array
  element resolved as `unresolved`: the semantics index knew only top-level heads,
  so `keccak(key ‖ slot)` could not be grounded for a nested one.
- The "N entries seen" chip on a reserved row double-counted: a dynamic array's
  own length-slot access (read on entry, rewritten on exit) was counted as a
  derived entry alongside the actual new element, so one `push` always read one
  higher than the true count. The chip now reads the same list that drives the
  derived child rows, which already excludes a variable's own declared slot.

## [1.2.0] — 2026-07-30 · Reserved Reference Slots

### Added

- **Reserved reference slots are visible.** The slot a mapping, dynamic array,
  `bytes` or `string` reserves now gets its own labeled row instead of leaving a
  silent hole in the slot sequence, and the row shows what the machine was
  observed to put there: an array or long-string length, a short string's inline
  data, and nothing at all for a mapping head — which solc never writes, so a
  value there is flagged as an anomaly. Rows are gapless by construction; an
  unexpanded multi-slot span becomes one honest elided range instead of thousands
  of rows.

### Changed

- `CollapsedStorageSpan` carries solc's `encoding`, so the UI classifies spans by
  compiler output instead of by parsing display labels. An encoding solc does not
  emit now fails loudly rather than being treated as one of the four.
- The "Not expanded" prose list is retired; its teaching copy moved onto the rows
  and the per-slot record.

### Fixed

- CodeMirror tooltips, diagnostics and the search panel were rendering with the
  library's light-theme defaults under the app's light text, which made them
  effectively unreadable. They are themed through an `EditorView.theme` marked
  `dark`, so the cascade is correct by construction rather than by specificity.

## [1.1.0] — 2026-07-29 · Cockpit workbench

A post-launch UX pass: the full measure loop — compile → deploy → call →
step the trace → read named accesses — now works on one screen at ≥75rem,
and initialized storage values are visible the moment you deploy.

### Added

- **Variant B cockpit-bar workbench.** The three-pane face (Source ·
  Assembly · the new Probe pane) drops to 56dvh to fund a full-width
  cockpit bar (steppers, scrubber, cursor facts, outcome) and a slim
  execute strip, both fixed height and visible in both probe modes. The
  Probe pane switches between `Storage` and `Trace`; Trace auto-enters
  when a call completes and auto-selects Forensics on a revert.
- **Live storage strip.** Pinned above the trace detail tabs at every
  cursor position: one mini 32-byte band per slot the call touched,
  owner-hued static cells, hatched padding, and the bytes actually
  written up to the cursor filled amber with a caption naming the slot,
  the proven changed byte range (from the old→new diff — a first-touch
  write honestly claims the whole word), the resolved label, and the new
  value. Keccak-derived slots render as labeled derived bands.
- **Initialized storage values are visible immediately after deploy.**
  The constructor is an execution like any other: deploying now captures
  its trace exactly like a call, so `Runtime storage` shows every
  initializer's actual byte value the moment "Deploy locally" succeeds —
  labeled "from the constructor" — with no source parsing or heuristics,
  purely what the constructor measurably wrote. A zero-valued initializer
  needs no `SSTORE` (storage is already zero) and honestly shows nothing.
- Diagnostics and the contract picker dock into the Source pane header
  (`DIAG · n` toggle, auto-opens on an error-severity diagnostic); the
  share URL field is now permanently rendered at a fixed height, closing
  a layout-shift.
- Storage grid v2: the band is the map (cells carry text only when wide
  enough), a per-slot record list beneath it names every field, and
  resolution status is carried by border treatment and a mark
  (`=`/`≈`/`?`) with a legend, never by hue.

### Fixed

- Two reserved-hue violations caught in design review: the `= exact`
  pill wore the owner-b hue (read as ownership next to an owner-b chip)
  and `COLD` access chips wore pin cyan (read as pinned). Both moved to
  neutral tiers — status stays border-treatment-only, cyan stays
  pin-only.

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
