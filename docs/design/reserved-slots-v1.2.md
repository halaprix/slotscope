# SlotScope Reserved Reference Slots — design spec (phase v1.2)

**Status:** proposed (awaiting owner review, 2026-07-30)
**Beads:** `slotscope-zvd` (+ `.1`–`.5`). Runtime keccak-derived slots are deferred
to v1.4 as `slotscope-xu8`. The unreadable-tooltip fix `slotscope-73y` rides along
in the same branch.
**Gates:** unchanged from v1.0/v1.1. Identity law from
`docs/design/instrument-identity-v0.15.md` applies verbatim.

## The defect

`uint256 a; mapping(address => uint256) balances; uint256 b;` renders as two rows —
slot 0 and slot 2. Slot 1 is not shown, not marked, not explained. Read the
grid top to bottom and the compiler appears to have skipped an address.

The cause is a single omission. `decodeStorageLayout` turns every non-`inplace`
encoding into a `CollapsedStorageSpan` (`packages/layout/src/decode.ts:113-125`),
`groupCellsBySlot` keeps only `kind: 'value'` items
(`packages/layout/src/group.ts:9`), and `buildRows` derives its slot list purely
from that map (`apps/web/src/storage/buildRows.ts:27-35`). Nothing anywhere
iterates a slot range or checks continuity: "gap" in this codebase means unused
_bytes inside_ one word, never a missing word. The base slot survives only as
prose under the "Not expanded" heading (`StorageGrid.tsx:344-356`).

This is the one place the instrument is silent instead of honest, and it is
silent about the single most-taught fact in Solidity storage: a mapping consumes
a slot that it then never writes, because its entries live at
`keccak(key ‖ slot)`.

## Thesis

**A reserved slot is a fact the compiler reported, so it gets a row.** The grid's
slot sequence becomes gapless by construction, and every slot in it says what
occupies it — a value, padding, a reference head, or an honestly elided range.

**A reserved slot's contents are a fact only the machine can report,** so the
current word appears only once measured, and only in amber. Reservation is
structural and stays graphite; the word inside it is phosphor.

## What occupies a reference head (the reason one label will not do)

| Encoding         | Base slot holds                                     | Honest row copy                                |
| ---------------- | --------------------------------------------------- | ---------------------------------------------- |
| `mapping`        | nothing, ever — solc never writes the head          | reserved · entries at `keccak(key ‖ slot)`     |
| `dynamic_array`  | the length                                          | `name.length` · measured length                |
| `bytes`/`string` | the length **and, under 32 bytes, the data itself** | short form: value inline; long form: `2·len+1` |

The third row is why "reserved — nothing lives here" cannot be the single
sentence: for a short string the base slot is where the characters actually are.
`packages/semantics/src/strings.ts` already distinguishes the two forms
(`decodeStringSlot`, which needs one new line in the package's index to be
reachable), and `chains.ts:315-347` already names array heads `${name}.length`
while returning no value for mappings. This spec surfaces decisions the semantics
layer has already made; it invents nothing.

`string` versus `bytes` is decided by `typeLabel.startsWith('string')`, copying
`resolve.ts:232` verbatim. That is a _display_ choice — which decoder renders the
word — not a placement decision, so it stays inside the convention that forbids
label parsing for facts about where data lives.

## Architecture

Four changes, each in the layer that owns the fact.

### 1. `packages/domain` + `packages/layout` — carry the encoding (`zvd.1`)

`CollapsedStorageSpan` gains one field:

```ts
/** solc-reported encoding of the collapsed type. */
readonly encoding: 'inplace' | 'mapping' | 'dynamic_array' | 'bytes';
```

populated in `decode.ts` from `raw.types[typeId].encoding`, which is already in
hand at the collapse branch. This replaces the current classification by
`typeLabel.startsWith('mapping')` (`StorageGrid.tsx:44-59`) — a heuristic over a
display string, which the project's own convention forbids. `numberOfBytes`
already carries the extent, so no slot-span field is added; the span is derived.

### 2. `apps/web/src/storage/buildRows.ts` — gapless rows (`zvd.2`)

The row shape stays one shape; only the segment vocabulary grows:

```ts
export interface GridRow {
  slot: bigint;
  /** Last slot covered; equals `slot` for every row but an elided range. */
  endSlot: bigint;
  segments: RowSegment[];
}

export type RowSegment =
  | { kind: 'value'; cell: StorageValueCell }
  | { kind: 'gap'; fromByte: number; toByte: number }
  | { kind: 'reference'; span: CollapsedStorageSpan }
  | { kind: 'elided'; spans: readonly CollapsedStorageSpan[] };
```

A discriminated _row_ union was the obvious alternative and is the wrong trade:
roving focus, pinning, React keys and `aria-rowcount` all index rows through
`row.slot` and `row.segments` (`StorageGrid.tsx:130-136,212,219,228`). Adding
`endSlot` plus two full-width segment kinds leaves every one of those untouched,
because `gridColumn(0, 32)` already spans a whole row.

The split is decided by encoding, and it is provably non-overlapping:

- **`mapping` | `dynamic_array` | `bytes`** — always exactly one 32-byte word,
  always alone in its slot. Each becomes a row whose single segment is a
  full-width `reference` covering bytes 31–0.
- **`inplace`** collapses (oversized leaf at `decode.ts:152-164`,
  `unsupported-length`, `materialization-limit`) — extent is arbitrary and may
  be thousands of slots, so these become one `elided` banner row over
  `startSlot … startSlot + ceil(numberOfBytes / 32) - 1`. One row, never one per
  slot.

A static array of mappings expands to one reference row per element, because
`decode.ts` already recurses through static arrays before reaching the encoding
check.

**Gapless by construction, not by assertion.** `buildRows` walks a sorted list of
slot _claims_ (never the integers between them — a materialization-limit span can
cover 100 000 slots) and emits an `elided` row with `spans: []` for any run of
slots nothing claims. So an unforeseen layout produces an honest
`slots N–M · no declared variable` banner instead of either a thrown error or a
silent hole. The property suite then asserts the invariant holds for every
generated layout.

### 3. `apps/web/src/storage/runtimeView.ts` — the measured word (`zvd.3`)

`StorageGrid` is presently a pure function of the compiled layout and takes no
trace data — but `ProbePane` already holds `trace`, `resolutions` and `cursor` in
scope at the exact mount point (`ProbePane.tsx:45,102`), so this needs one new
prop and no lifting.

A new pure module, unit-tested in isolation:

```ts
export interface StorageRuntimeView {
  /** decimal slot → last observed 32-byte word at or before the cursor. */
  readonly wordsBySlot: ReadonlyMap<string, string>;
  /** base variable name → count of distinct derived entries observed this run. */
  readonly derivedCountByBase: ReadonlyMap<string, number>;
}

export function buildRuntimeView(
  trace: TraceBundle | null,
  resolutions: readonly SemanticResolution[],
  cursor: number,
): StorageRuntimeView;
```

`wordsBySlot` is one pass over `trace.observations.storage`: persistent kinds
only (`tload`/`tstore` excluded), `stepIndex <= cursor`, last non-null `valueHex`
wins. Using observations rather than `replayToCursor` means a slot that was only
**read** also yields a value — which is exactly what makes pre-existing state
visible — and it reuses the `lastValueBySlot` semantics `resolve.ts` already
applies internally. Keys are decimal slot strings, matching `groupCellsBySlot`,
so hex normalization happens once at the boundary.

`derivedCountByBase` counts distinct `label`s per `baseVariable` (so repeated
writes to one mapping entry count once), giving the mapping
row a `N entries seen` chip — the visible link between the reserved slot and the
keccak-derived slots listed in `RuntimeStorage` directly below it.

**Honest limit, to be documented in `docs/limitations-v1.0.md`:** these are the
last words _observed_, not post-revert final state. An SSTORE inside a frame
that later reverted still appears. `LiveStorageStrip` already has this property;
the row label says "observed", never "final".

### 4. `StorageGrid` + `app.css` — the face (`zvd.4`)

- **Never the hatch.** `.storage-gap`'s hatch means "padding the compiler left
  behind" (caption at `StorageGrid.tsx:338-342`). A reserved slot is not padding,
  so the reference band gets its own class, `.storage-cell.is-reference`,
  borrowing the vocabulary the live strip already established for derived slots:
  `--ss-color-border-strong` on `--ss-color-chip-bg` (cf.
  `.ss-live-cell.is-derived`, `app.css:756`).
- **Graphite until measured.** The band shows the variable name in `ink` and an
  eyebrow `RESERVED · mapping` in `dim`. When `wordsBySlot` has the slot, the
  decoded value renders in `.ss-measured` amber — the only amber added, and only
  on a machine-measured number. Identity law intact.
- **A nonzero mapping head is an anomaly, not a value.** solc never writes it, so
  if a word is observed there it is assembly or a collision, and the row says so
  in `warning` rather than presenting it as normal contents. Cheap to implement,
  and the kind of fact the instrument exists to expose.
- **The elided banner** is dim throughout: rail reads `slots N–M`, one cell
  carries the existing `collapsedReason` sentence. No amber.
- **"Not expanded" retires.** Every collapsed span is now either a reference row
  or an elided banner, so the list is redundant. Its teaching copy
  (`collapsedReason`, `StorageGrid.tsx:44-59`) is not lost — it moves onto the
  rows and into the per-slot record list, which is where a reader already looks
  for the sentence version of a band.
- **A11y:** `segmentAria` extends to
  `Slot 1, bytes 31–0: balances, mapping(address => uint256), reserved base slot;
entries live at keccak-derived slots` plus `; last observed word 0x…` when
  measured. An elided row's header names a range (`slots 1–1000`) and its single
  `gridcell` carries every collapsed reason it covers. No `aria-colspan` is
  declared: the grid sets no `aria-colcount`, and existing full-width cells span
  visually through `gridColumn`, so a colspan claim would be unanchored. Both new
  row kinds join the roving-focus model unchanged, and `.ss-emphasis` already
  supplies the forced-colors border via `[role='gridcell']`
  (`packages/ui/src/tokens.css:155-160`).

## Testing

| Level    | Where                                             | Covers                                                                                                                                                                     |
| -------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit     | `packages/layout/src/decode.test.ts`              | exact `encoding` for mapping, dynamic array, `bytes`, `string`, oversized inplace leaf                                                                                     |
| unit     | `apps/web/src/storage/buildRows.test.ts`          | mapping between two values; each reference encoding; static array of mappings; materialization-limit range                                                                 |
| property | `apps/web/src/storage/buildRows.property.test.ts` | no hole between min and max slot for any sequentially-allocated layout (adds `fast-check@4.9.0`, already the pinned version in `packages/compiler` and `packages/session`) |
| unit     | `apps/web/src/storage/runtimeView.test.ts`        | last-write-wins, sload baseline, transient excluded, cursor bound                                                                                                          |
| unit     | `apps/web/src/storage/referenceValue.test.ts`     | per-encoding copy and value: zero vs nonzero mapping head, array length, short/long/invalid string and bytes forms                                                         |
| e2e      | `apps/web/e2e/storage.spec.ts`                    | rows 0–4 for `uint256 a; mapping balances; uint256 b; uint256[] history; string note;`; reserved labels; axe; 200% zoom; roving focus                                      |
| e2e      | `apps/web/e2e/execute.spec.ts`                    | constructor sets array length + short string → measured values on the reserved rows                                                                                        |

`storage.spec.ts:131-149` currently asserts the mapping appears **only** under
`[data-testid="collapsed-spans"]`. That assertion encodes the defect and is
replaced deliberately with this spec, as the identity spec's gate clause requires.

**No new golden fixture, but one deliberate change to the existing one.** Adding a
fixture would mean a new contract, manifest, golden extract, registration in
`fixtures.test.ts:90` and a Forge cross-check — cost with no coverage this change
needs. Instead `zvd.5` appends the three reference types plus a small constructor
to `PackedInheritance.sol`, because the editor seeds its document from that file
(`App.tsx:16`) and a first-time visitor would otherwise never see a reserved row.
The append is safe by position: every existing fixture and storage assertion covers
slots 0–4, and the new variables take slots 5–7. It goes through the sanctioned
`node scripts/verify-fixtures.ts --update` path in the same reviewed commit, and
only `sourceHash` and `expectedLayoutHash` may move.

## Out of scope

- **Decoded current values on ordinary value cells.** The `runtime` prop is
  shaped to serve it (slot → word is all it needs), and it is the obvious next
  step, but it changes the character of every row in the grid and deserves its
  own decision. Separate bead when wanted.
- **Keccak-derived slots as grid rows — deferred to v1.4 (`slotscope-xu8`).** A
  mapping entry sits at `keccak(key ‖ slot)`, a number near 2^256. A row for it
  drawn after slot 7 would claim an adjacency it does not have, and the gapless
  walk would have to emit an elided range roughly 10^76 slots wide to reach it. So
  `buildRows` takes its claims only from the compiled layout and never reads the
  runtime view. Until v1.4, `RuntimeStorage` and `LiveStorageStrip` keep naming
  those slots, and the reserved row links to them by count.
- Mapping-key probing.
- Any change to `decodeStorageLayout`'s collapse policy, limits, or the
  keccak-grounding in `semantics`.
