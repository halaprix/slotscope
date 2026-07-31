# Honest limitations — v1.0

The cut-line, stated plainly. Everything here is a deliberate scope
decision, not an accident.

## The status contract (read this first)

Every runtime storage access carries one of three statuses, and they mean
exactly this:

- **EXACT** — every derivation hop is grounded in recorded Layer-1 keccak
  bytes plus the solc storage layout. The label is a measurement.
- **INFERRED** — only the symbolic shadow stack suggests the shape; no
  recorded hash grounds it. Treat it as a strong hint, never a fact.
- **UNRESOLVED** — naming it would be a guess, so SlotScope shows the raw
  slot and value instead. A recorded hash that grounds to no solc layout
  scheme (custom assembly, ERC-7201 namespaces) is _definitively_
  unresolved — that is the honest answer, not a failure.

## Compiler and language

- One solc version: `0.8.36+commit.8a079791`, EVM `cancun`. Optimizer and
  via-IR are toggles; the version matrix is deferred.
- One file (`Main.sol`), no imports, no Yul pane (deferred to v1.1).

## Execution

- Local EthereumJS EVM only: no RPC, no forking, no real-chain state.
- Fixed sender/value/gas; static-typed ABI call forms only (no dynamic
  arguments in the call panel).
- Cross-frame accesses (nested CALL frames) stay UNRESOLVED against the
  outer layout — other contracts' storage is never named with this
  contract's variables.
- Transient storage accesses resolve against the contract's own
  `transientStorageLayout`, never against the persistent one: the two are
  separate address spaces that both number from 0. A contract that declares no
  transient variables leaves its transient accesses honestly unresolved.
- Reserved-slot values in the storage grid are the last words _observed_ in
  the current trace, not post-revert final state: a write inside a frame that
  later reverted still shows. The row says "last observed", never "final".
- A keccak-derived slot is never a grid row (it would claim an adjacency near
  2^256 that it does not have); the runtime panels name those slots instead.

## Semantics

- Session-local provenance only; no mapping-key probe.
- KeccakFlow renders three levels, then collapses.
- Event data with dynamic non-indexed parameters renders raw (offsets
  would be a guess); indexed dynamic parameters show their keccak topic.

## Platform

- Sessions: 2,000-character URL budget, `.slotscope.json` beyond that.
  No hosted sharing, no backend, no analytics — nothing leaves the page.
- Challenges 7–12, author mode, and cohort mode are deferred.
- PWA/offline polish deferred (static hosting works offline-ish after
  first load, but it is not installable).
