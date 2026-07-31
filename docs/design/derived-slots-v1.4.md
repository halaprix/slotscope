# SlotScope Derived Slots — design spec (phase v1.4)

**Status:** approved (owner greenlight, 2026-07-30)
**Beads:** `slotscope-xu8` (+ `.1`, `.2`)
**Depends on:** `slotscope-zvd` (reserved rows) and `slotscope-02a` (nested heads),
both merged.
**Gates:** unchanged. Identity law from `docs/design/instrument-identity-v0.15.md`
applies verbatim.

## Thesis

`slotscope-zvd` gave every reserved slot a row. It could not show what actually
lives in a mapping, because those entries sit at `keccak(key ‖ slot)` — a number
near 2^256, nowhere near the declared sequence.

**The teaching payload is the derivation, not the number.** So a derived entry's
address is written the way the EVM computes it: `keccak(0xaa…, 5)`. That string
goes in the slot rail, which is the address column everywhere in this instrument
(line numbers, PCs, slot numbers). The raw 32-byte slot is a hover detail, not the
identity.

## Where a child comes from (machine facts only)

Every derived slot is reconstructed from Layer-1 observations, never from parsing a
display label:

- `KeccakObservation` carries `inputHex` (the exact hashed bytes) and `hashHex`.
- A mapping entry's preimage is 64 bytes: `key ‖ baseSlot`. Split it and you have
  both halves exactly.
- An array element or long-string data word is `keccak(baseSlot) + delta`, so a
  bounded scan over recorded hashes finds the parent and the offset.
- A nested mapping hop (`allowance[a][b]`) has `key_b ‖ innerHash` as its preimage,
  where `innerHash` is itself a recorded hash. Recurse until the tail is a declared
  slot.

**This means parent linkage is slot arithmetic, not name matching.** The base slot
that falls out of the preimage is compared against the reserved row's own slot. A
mapping nested inside a struct therefore attaches correctly with no special case,
and the `derivedCountByBase` name-matching gap from v1.2 disappears rather than
being patched.

## Architecture

### 1. `apps/web/src/storage/derivedRows.ts` (`xu8.1`)

A new pure module. `buildRows` stays compiler-only — the moment it reads runtime
data the gapless invariant stops meaning anything — so children attach at the view
layer:

```ts
export interface DerivedChild {
  /** Decimal slot, for value lookup. */
  readonly slot: string;
  /** The derivation, e.g. `keccak(0xaa…, 5)` or `keccak(6)+2`. */
  readonly rail: string;
  /** Resolved name when semantics grounded it, else the short slot hex. */
  readonly title: string;
  readonly valueDisplay: string | null;
  readonly status: 'exact' | 'inferred' | 'unresolved';
  /** First step that touched it: the ordering key. */
  readonly firstStep: number;
  readonly readOnly: boolean;
}

export function buildDerivedChildren(
  observations: TraceObservations | null,
  resolutions: readonly SemanticResolution[],
  /** Slots the compiler declared, so a plain slot is never mistaken for an orphan. */
  declaredSlots: ReadonlySet<string>,
): DerivedChildren;
```

Decisions baked in:

- **Frozen child set.** Children come from the whole run, not from `stepIndex <=
cursor`. `focusPos` is `[rowIndex, cellIndex]`, so a row appearing mid-scrub would
  move focus under the reader. The cursor changes _values_, never row positions.
- **Reads included.** `sload`-only entries appear, marked read-only. Nothing in the
  product surfaces them today, and "this was read but never written" is a fact
  worth teaching.
- **First-touch order**, matching `LiveStorageStrip` and preserving replay
  determinism.
- **Orphans are never dropped.** A touched slot whose parent cannot be reconstructed
  is returned separately and rendered under its own honest heading.

### 2. `StorageGrid` rendering (`xu8.1`)

Children render inside their parent's rowgroup, after the reserved band, with an
explicit break so nobody reads one as the next slot: an indent, a dashed leader,
and the words `derived · not the next slot` on the group.

The roving-focus model generalizes from "rows" to a flat list of navigable rows, so
arrow keys reach a child and `Enter` opens its details. A child contributes one
full-width cell. `aria-label` states the derivation, the name, and the value.

### 3. `RuntimeStorage` becomes a write log (`xu8.2`)

Once the grid owns the per-variable map, `RuntimeStorage` must stop being a second
one. It becomes writes in observation order with step numbers, keeping the three
things that have no other home: the resolution status pill, the migration badge,
and the constructor-origin heading.

## Out of scope

- Mapping-key probing (entering a key to compute a slot without executing).
- Any change to `buildRows`, the collapse policy, or the keccak grounding in
  `packages/semantics`.
- Retiring `ObservationList` or `LiveStorageStrip`.
