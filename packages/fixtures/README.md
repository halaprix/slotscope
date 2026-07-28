# @slotscope/fixtures

Public fixture corpus and ground truth for SlotScope v0.1. Compiler output from
the exact bundled solc (`0.8.36+commit.8a079791.Emscripten.clang`, cancun,
optimizer off, via-IR off) is the layout authority; Forge and the hand
arithmetic below are cross-checks. A disagreement blocks release.

## Fixtures

| Fixture                  | Purpose                                                                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `PackedInheritance.sol`  | Public end-to-end fixture: three contracts, cross-inheritance packing, packed struct, static array, mapped runtime view function.         |
| `BranchingSourceMap.sol` | Repeated/carry-forward/unmapped source-map ranges plus a Unicode comment (UTF-8 byte offsets ≠ UTF-16 code units).                        |
| `InvalidDiagnostic.sol`  | Stable type error (code 9574) at a stable position for diagnostic UI and stale-result clearing. Skipped by Forge (`foundry.toml` `skip`). |

## Why each PackedInheritance declaration exists

Every compile presents the source as `Main.sol`; hand-checked expected layout
of `Main.sol:PackedInheritance` (`is BaseA, BaseB` → linearized BaseA vars,
then BaseB, then derived):

| Variable                       | Declared in | Slot | Bytes     | Why                                                                                                        |
| ------------------------------ | ----------- | ---- | --------- | ---------------------------------------------------------------------------------------------------------- |
| `baseAValue` (`uint128`)       | BaseA       | 0    | 0–15      | fills half of slot 0                                                                                       |
| `baseAStamp` (`uint64`)        | BaseA       | 0    | 16–23     | leaves 8 bytes free in slot 0                                                                              |
| `baseBCounter` (`uint32`)      | BaseB       | 0    | 24–27     | **cross-inheritance packing** into BaseA's slot                                                            |
| `baseBFlag` (`bool`)           | BaseB       | 0    | 28        | second cross-base packed value                                                                             |
| `position` (`struct Position`) | derived     | 1    | 0–24 used | structs always start a fresh slot; members `amount` (0–15), `openedAt` (16–23), `active` (24) pack inside  |
| `checkpoints` (`uint128[3]`)   | derived     | 2–3  | 64 bytes  | static arrays start fresh and pack 2×`uint128` per slot: `[0]`,`[1]` in slot 2, `[2]` in slot 3 bytes 0–15 |
| `derivedTail` (`uint32`)       | derived     | 4    | 0–3       | arrays occupy whole slots, so the next variable starts fresh                                               |

`positionValue(uint128)` provides a branching runtime view function so the
deployed source map contains useful, distinguishable instruction ranges.

Note: solc's raw `storageLayout` entries carry `contract` = the layout owner
(always `Main.sol:PackedInheritance` here). The declaring base contract is
recovered from each entry's `astId` via the file AST — that derivation is
asserted in `fixtures.test.ts` and implemented for the product in T08.

## Ground-truth refresh procedure

1. Change a fixture source only in a reviewed commit.
2. Run `node scripts/verify-fixtures.ts --update` (from the repo root). The
   command prints a semantic diff of every golden it rewrites — review those
   facts, do not approve only a hash.
3. Re-run `pnpm test:fixtures` (solc assertions + Forge cross-check) and
   commit sources, manifests, and extracts together.

CI runs verify mode only and never updates goldens.

## Hash definitions (manifests/)

All hashes are SHA-256 over the canonical JSON (`canonicalJson`: recursively
sorted object keys) of:

- `sourceHash` — the UTF-8 fixture source text.
- `expectedLayoutHash` — map of FQN → raw solc `storageLayout`.
- `expectedInstructionHash` — map of FQN → **normalized** instruction list
  (decoded through `@slotscope/compiler`'s `normalize`, T05).
- `expectedRelationHash` — map of FQN → **normalized** source relations
  (one per instruction, carry-forward decoded, T05).
- `expectedDiagnosticsHash` — the normalized diagnostic list.

`expectedStatuses` is `[]` (no semantic confidence labels in v0.1) and
`expectedTraceHash` is absent (no execution in v0.1).
