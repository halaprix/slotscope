# SlotScope v0.1 — honest limitations

SlotScope v0.1 is a static, entirely local Solidity inspection tool. What it
shows is exact; what it does not do is listed here so nothing is implied.

## One file, one compiler, one environment

- One UTF-8 source presented as `Main.sol`. No imports, no dependencies, no
  multi-file projects, no filesystem workspaces.
- Exactly solc `0.8.36+commit.8a079791.Emscripten.clang`, `evmVersion:
cancun`, optimizer **off**, via-IR **off**. There is no version picker and
  no remote compiler download; a bundled-compiler version mismatch is a fatal
  startup error, never a fallback.

## Assembly

- The assembly pane shows decoded **deployed/runtime** bytecode only.
  Constructor/creation assembly is not decoded in v0.1.
- Abstract or interface artifacts have no deployed bytecode and are shown as
  explicitly unavailable — never as an empty successful listing.
- Instructions whose source map points at `-1` or at solc's internal
  generated utility sources are labeled "No Solidity source range".
- The instruction list displays at most 4,096 rows, with an explicit
  truncation notice beyond that.

## Storage

- Static layout only: compiler-reported slots for value types, packed
  structs, and literal-length static arrays, with inheritance attribution
  from AST ids.
- No runtime values, no semantic provenance, no mapping or dynamic-array
  contents, no strings, no transient storage. Non-inplace encodings render
  as honest typed spans with their exact compiler-reported extent and an
  "expansion unavailable in v0.1" label.
- Untrusted input is guarded: at most 256 slots / 4,096 cells materialize;
  larger exact spans collapse with start, extent, and reason.

## Execution (v0.2 Stepper — what it does and does not do)

Local only: the contract is deployed into an in-memory EthereumJS EVM pinned
to Cancun and called through `EVM.runCall`. There are no transactions, no
signing, no wallets, no RPC, and no network of any kind.

- **One frame in focus.** Nested calls execute and are recorded (each step
  carries `frameId`/`depth`), but the UI presents a single stream — there is
  no call tree in v0.2.
- **Semantic storage labels (v0.5) are session-local and honest.** Accesses
  resolve to names (`allowance[k1][k2]`, `mp[k].b`, `arr[i]`, string forms)
  only when every hop is grounded in recorded keccak bytes plus the static
  layout. Custom assembly hash schemes, ERC-7201 namespaces, and multi-stage
  schemes stay `unresolved` (raw slot + value); shadow-only shapes are at
  most `inferred`. Standard solc layouts only; KeccakFlow collapses after
  three levels; no real-chain mapping probe.
- **Shadow stack tracks stack-resident arithmetic only.** Unaligned or
  byte-wise memory round-trips degrade the expression to `unknown` instead of
  guessing.
- **Raw gas only.** `gasLeft` per step; no gas model, cost breakdown, or
  refund accounting.
- **No revert decoder.** A failed call shows the EVM's exception; revert
  reasons and custom errors are not decoded.
- **Static ABI types only in call forms** (uintN, intN, bool, address,
  bytesN). Dynamic types disable the form with a stated reason.
- **Traces are capped** at 200,000 recorded steps; beyond that the inspector
  says exactly how many steps were dropped.
- **Aborting drops executor state** by design (the worker generation is
  terminated), so the contract must be redeployed. The pane says so.

## Sharing and persistence

- Share links carry session schema **version 1** — the only schema that
  exists. Unknown versions are rejected with a clear message; there are no
  migrations because there is nothing older to migrate.
- The URL contains the source, the locked environment, the selected
  contract, and at most one pin. It never carries motion, theme, or focus
  state, and it never overrides the recipient's accessibility preferences.
- No local persistence, no analytics, no accounts, no application network
  requests. After the page loads, compilation works offline.

## Numbers reported, not claimed

- The share-URL length for the public fixture is reported (~1.2k characters);
  v0.1 makes no 2,000-character compliance claim.
