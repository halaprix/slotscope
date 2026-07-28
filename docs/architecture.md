# SlotScope architecture (v0.1)

_Started in T04; completed through T14. See `docs/adr/` for recorded decisions._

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
