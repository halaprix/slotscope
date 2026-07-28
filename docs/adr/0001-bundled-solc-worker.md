# ADR 0001 — Bundled solc in a classic web worker

**Status:** accepted (v0.1)
**Date:** 2026-07-28

## Decision

SlotScope v0.1 compiles Solidity locally in one long-lived **classic web
worker** that loads the bundled `soljson.js` (solc
`0.8.36+commit.8a079791.Emscripten.clang`) via `importScripts` from a
same-origin static asset. A minimal `cwrap` binding (`solidity_version`,
`solidity_compile` with null callback pointers) replaces the npm `solc/wrapper`.

## Alternatives considered

1. **Main-thread compile** — rejected. A fixture compile takes on the order of
   a second; the release gates require a responsive main thread (heartbeat
   assertion in `e2e/compile.spec.ts`) and an abortable lifecycle, both
   impossible on the main thread.
2. **Remote compile service** — rejected. v0.1 makes no application network
   request (privacy/security rule 20); offline-after-load must work; an exact
   local artifact with SRI-verifiable identity is stronger reproducibility
   than any remote endpoint.
3. **Module worker with soljson bundled through the CJS→ESM transform** —
   attempted first, rejected on evidence: the emscripten module loses `cwrap`
   through Vite/esbuild interop (`u.default.cwrap is not a function` at
   runtime). Even when it works, transforming a 9 MB emscripten artifact slows
   builds and risks subtle breakage on toolchain upgrades.
4. **npm `solc/wrapper` inside the worker** — rejected: `wrapper.js` requires
   node-only modules (`follow-redirects`, `memorystream`), which do not
   browser-bundle. The direct `cwrap` binding is smaller and structurally
   guarantees the no-import-callback rule (null pointers).

## Consequences

- The production bundle contains exactly one compiler payload: the emitted
  `soljson-*.js` asset, loaded only by the worker (`scripts/check-bundle.ts`
  gates this).
- `soljson.js` contains no `eval(`, so a strict CSP remains possible.
- The worker verifies `solidity_version()` equals the locked long version
  before reporting ready; any mismatch is a fatal, user-visible initialization
  error (fail-closed).
- Compilation inside the worker is synchronous; cancellation therefore
  terminates the worker generation and verifies a replacement (T04, ADR scope:
  lifecycle documented in `docs/architecture.md`).
