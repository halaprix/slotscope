# SlotScope architecture (v0.1)

_See `docs/adr/` for recorded decisions and `docs/limitations-v0.1.md` for
the honest cut-line._

## Shape

A static React/Vite application. Compilation and normalization happen
locally in the browser; the release makes **no** application network request
(asserted in e2e). The single future-facing seam is the versioned URL
session schema (ADR 0002).

## Packages and dependency rules

```text
domain  <── compiler
  ▲           ▲
  │           │
layout        │
  ▲           │
  └──── web ──┤
  ▲       ▲   │
  │       │   │
 ui     session

fixtures imports domain/compiler and exercises layout/session in tests.
domain imports no product package.  compiler, layout, session import no React.
web composes packages and owns no compiler/layout algorithms.
ui receives explicit view state and never invents Solidity semantics.
```

| Package               | Responsibility                                                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@slotscope/domain`   | Locked environment constants, immutable normalized models, `Utf8IndexMap` (solc UTF-8 byte offsets ↔ editor UTF-16 code units), canonical JSON, deep-freeze |
| `@slotscope/compiler` | Worker protocol/client/worker (ADR 0001), fixed Standard JSON input, instruction decoder, source-map decoder, `normalize()`                                 |
| `@slotscope/layout`   | `decodeStorageLayout`: solc storageLayout → exact bigint slot/cell model with honest collapses                                                              |
| `@slotscope/session`  | Session schema v1 + bounded codec (ADR 0002)                                                                                                                |
| `@slotscope/ui`       | Design tokens, focus ring, motion contract (`tokens.css`)                                                                                                   |
| `@slotscope/fixtures` | Public fixture corpus, goldens, manifests, verify script                                                                                                    |
| `@slotscope/web`      | Composition: editor, assembly pane, relation index, storage grid, sharing                                                                                   |

## Data flow

Editor text → Compile (job id + locked environment) → worker (exact-version
verified soljson) → raw Standard JSON output → pure `normalize()` →
immutable `CompilationResult` → assembly view + relation index + storage
decode → UI state (selection + one pin) → session schema v1 → `#s=` URL.
Transient hover/focus/pin state never mutates the compiled model.

## Execution and trace substrate (v0.2)

Deployment and calls run in a second worker holding one long-lived EthereumJS
executor per generation; the client mirrors the compiler lifecycle
(generation/job ids, cancel-by-termination with verified replacement, one
automatic crash recovery, then explicit retry). Termination drops executor
state by design — the UI redeploys rather than pretending state survived.

Capture is opt-in per execution: full machine snapshots before each step are
encoded as keyframes (512-step cadence) plus deltas, so any cursor replays in
sub-millisecond time. A post-hoc pure analysis derives keccak and storage
observations plus shadow-stack `SlotExpr` provenance, degrading to `unknown`
wherever it cannot follow. All of these shapes are frozen — see
[ADR 0003](adr/0003-v0.2-architecture-freeze.md).

## Compiler worker lifecycle

Compilation runs in one long-lived classic web worker per generation
(ADR 0001). Because solc compiles synchronously inside its worker, active
cancellation is termination of that generation plus a verified replacement.

```text
uninitialized → starting → ready → compiling → ready
                     │          │       │
                     │          │       ├─ cancel → replacing → ready
                     │          │       └─ crash  → replacing → ready
                     │          └─ fatal version mismatch → failed
                     └─ startup error → failed (Retry)
```

Rules (enforced by `packages/compiler/src/client.ts`, tested in
`lifecycle.test.ts` and `apps/web/e2e/lifecycle.spec.ts`):

- Every request carries a monotonically increasing `jobId`; every worker has a
  `generationId`. Only a message matching the **current** pair may enter app
  state — a terminated generation can never leak stale output, including in
  the completion race where a result lands just before termination.
- Normal recompiles reuse the ready worker (`workersCreated` stays 1).
- A cancelled job settles exactly once with typed `cancelled`; it never
  becomes a diagnostic.
- A replacement worker must verify the exact solc long version before status
  returns to `ready`; a mismatch parks the client in `failed` (fail closed).
- One unexpected crash earns one automatic replacement. A second consecutive
  crash parks the client in `failed` with a user-controlled Retry. A healthy
  compile result re-arms automatic recovery.
- Starting a new compile while one is in flight supersedes the old job
  (typed `superseded`); stale output is never rendered for new source.
- Unmount/disposal terminates the worker and rejects all outstanding
  promises (`disposed`); the pending-job registry must be empty afterwards.

## User-visible failure modes

| State       | UI                                                  |
| ----------- | --------------------------------------------------- |
| `starting`  | Compile disabled, "Starting compiler…"              |
| `compiling` | Cancel button visible                               |
| `replacing` | "Cancelling — verifying replacement worker…"        |
| `failed`    | Retry button plus alert text; no silent retry loops |
