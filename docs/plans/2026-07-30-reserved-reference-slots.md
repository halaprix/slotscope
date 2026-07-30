# Reserved Reference Slots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A mapping, a dynamic array, `bytes` and `string` each reserve one slot.
Show that slot as its own labeled row in the storage grid. Show the word the
machine put in that slot, if a run measured one. The grid must not skip a slot
number.

**Architecture:** Each layer keeps its own fact.

1. `packages/domain` gets one new field, `CollapsedStorageSpan.encoding`. The UI
   then classifies a span by compiler output instead of by display label.
2. `apps/web/src/storage/buildRows.ts` gets two full-width segment kinds,
   `reference` and `elided`. It walks a sorted list of slot claims. The row list
   therefore has no hole in it.
3. A new pure module `runtimeView.ts` folds trace observations into `slot → word`.
4. A new pure module `referenceValue.ts` converts `(span, word)` into the row's
   copy and its one measured value.
5. `StorageGrid` shows these rows. Do not change the component's focus model, its
   pin model, or its React keys.

**Tech Stack:** TypeScript, React 19, Vite, Vitest, fast-check 4.9.0, Playwright,
pnpm workspace on Node 24.18.0 / pnpm 11.17.0.

**Spec:** `docs/design/reserved-slots-v1.2.md`

**Beads:** Tasks 1 to 5 are `slotscope-zvd.1` to `slotscope-zvd.5`. Task 6 is
`slotscope-73y`, a separate bug that rides along in this branch. Runtime
keccak-derived slots are **out of scope**: bead `slotscope-xu8` holds them for
v1.4.

## Global Constraints

- **Beads, not TODOs.** `bd update <id> --claim` before starting a task,
  `bd close <id>` when its gate passes. Never TodoWrite/markdown checklists.
- **Do not commit. Do not push.** The owner must approve each commit first. The
  repository profile is conservative. Branch protection guards `master`: a pull
  request must pass all five CI jobs. The commit steps below use the branch
  `feat/reserved-reference-slots`.
- **Use exact dependency versions.** The `deps:policy` gate rejects a range and it
  rejects a tag. Add `fast-check` as exactly `"4.9.0"`.
- **Compiler output is the only truth.** Do not parse Solidity source. Do not
  infer placement from a display label. `typeLabel` can decide only _display_ —
  which decoder renders a word. `typeLabel` must not decide placement.
  `typeLabel` must not decide classification.
- **Use amber only for measured values**
  (`docs/design/instrument-identity-v0.15.md`). Show the structure of a reserved
  slot in graphite: `--ss-color-border-strong` on `--ss-color-chip-bg`. Only an
  observed word can use the `.ss-measured` class.
- **Do not use the padding hatch** (`.storage-gap`) for a reserved slot. The grid
  caption defines the hatch as "unused padding the compiler left behind".
- **Give every animated state a permanent equivalent**: a border, an icon, or
  text. The keyboard e2e suite and the reduced-motion e2e suite must pass.
- **Change the goldens in Task 5 only.** Task 5 edits the fixture contract, so it
  must regenerate the goldens with `node scripts/verify-fixtures.ts --update` and
  review the semantic diff that command prints. No other task may change a file in
  `packages/fixtures/`.
- **Byte convention:** offset 0 is the least-significant byte. It is the rightmost
  byte. `gridColumn` puts byte 31 at the left.

Quality gate for every task unless stated otherwise:

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:unit
```

---

### Task 1: Carry the solc encoding on collapsed spans

**Bead:** `slotscope-zvd.1`

**Files:**

- Modify: `packages/domain/src/static-layout.ts:26-38` (add field + exported type)
- Modify: `packages/domain/src/index.ts` (export the new type)
- Modify: `packages/layout/src/decode.ts:72-88, 113-125, 152-164, 200-211, 222-231, 261-273`
- Modify: `packages/layout/src/decode.test.ts:244-264` (assert the new field)
- Modify: `apps/web/src/storage/buildRows.test.ts:49-60` (literal needs the field)

**Interfaces:**

- Consumes: nothing from earlier tasks.
- Produces: `StorageEncoding = 'inplace' | 'mapping' | 'dynamic_array' | 'bytes'`
  exported from `@slotscope/domain`, and `CollapsedStorageSpan.encoding:
StorageEncoding`. Task 2 branches on it; Task 3 and Task 4 read it.

- [ ] **Step 1: Claim the bead**

```bash
bd update slotscope-zvd.1 --claim
```

- [ ] **Step 2: Write the failing test**

Do these two things in `packages/layout/src/decode.test.ts`:

1. Add `encoding: 'mapping'` to the assertion at line 258.
2. Add the two new tests after it.

The other tests in this file use `toMatchObject`. A new field therefore fails no
other test.

```ts
it('collapses mappings as unsupported encoding with their exact extent', () => {
  const raw: RawStorageLayout = {
    storage: [
      { astId: 1, contract: 'C', label: 'balances', offset: 0, slot: '7', type: 't_mapping' },
    ],
    types: {
      t_mapping: {
        encoding: 'mapping',
        label: 'mapping(address => uint256)',
        numberOfBytes: '32',
      },
    },
  };
  const model = decodeStorageLayout(raw, () => null);
  expect(model.items[0]).toMatchObject({
    kind: 'collapsed',
    reason: 'unsupported-encoding',
    encoding: 'mapping',
    startSlot: 7n,
    numberOfBytes: 32n,
  });
});

it('reports the compiler encoding for dynamic arrays, bytes and string', () => {
  const raw: RawStorageLayout = {
    storage: [
      { astId: 1, contract: 'C', label: 'arr', offset: 0, slot: '0', type: 't_arr' },
      { astId: 2, contract: 'C', label: 'blob', offset: 0, slot: '1', type: 't_bytes' },
      { astId: 3, contract: 'C', label: 'name', offset: 0, slot: '2', type: 't_string' },
    ],
    types: {
      t_arr: { encoding: 'dynamic_array', label: 'uint256[]', numberOfBytes: '32' },
      t_bytes: { encoding: 'bytes', label: 'bytes', numberOfBytes: '32' },
      t_string: { encoding: 'bytes', label: 'string', numberOfBytes: '32' },
    },
  };
  const model = decodeStorageLayout(raw, () => null);
  expect(model.items.map((item) => item.kind === 'collapsed' && item.encoding)).toEqual([
    'dynamic_array',
    'bytes',
    'bytes',
  ]);
});

it('marks an oversized inplace leaf as inplace, not as a reference type', () => {
  const raw: RawStorageLayout = {
    storage: [{ astId: 1, contract: 'C', label: 'wide', offset: 0, slot: '0', type: 't_wide' }],
    types: { t_wide: { encoding: 'inplace', label: 'ufixed', numberOfBytes: '64' } },
  };
  const model = decodeStorageLayout(raw, () => null);
  expect(model.items[0]).toMatchObject({
    kind: 'collapsed',
    reason: 'unsupported-encoding',
    encoding: 'inplace',
    numberOfBytes: 64n,
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `pnpm --filter @slotscope/layout exec vitest run src/decode.test.ts`
Expected: FAIL — the three new/changed assertions report `encoding` missing from
the received object (and `tsc` would reject `item.encoding`).

- [ ] **Step 4: Add the field to the domain model**

In `packages/domain/src/static-layout.ts`, add the exported type above
`CollapsedStorageSpan` and the field inside it:

```ts
/**
 * solc's `storageLayout.types[*].encoding`, verbatim. Carried on collapsed
 * spans so consumers classify by compiler output instead of by display label.
 */
export type StorageEncoding = 'inplace' | 'mapping' | 'dynamic_array' | 'bytes';
```

```ts
export interface CollapsedStorageSpan {
  readonly kind: 'collapsed';
  readonly path: string;
  readonly typeId: string;
  readonly typeLabel: string;
  readonly startSlot: bigint;
  readonly byteOffset: number;
  /** Exact compiler-reported byte extent of the whole region. */
  readonly numberOfBytes: bigint;
  /** solc-reported encoding of the collapsed type. */
  readonly encoding: StorageEncoding;
  readonly reason: 'unsupported-encoding' | 'unsupported-length' | 'materialization-limit';
  readonly declaringContract: string | null;
  readonly astId: number | null;
}
```

Then export the type. `packages/domain/src/index.ts` already has one
`export type { ... } from './static-layout.ts';` block. Add `StorageEncoding` to
that block, in alphabetical order:

```ts
export type {
  CollapsedStorageSpan,
  StaticLayoutItem,
  StaticStorageLayoutModel,
  StorageEncoding,
  StorageValueCell,
} from './static-layout.ts';
```

- [ ] **Step 5: Populate it at all five collapse sites in the decoder**

In `packages/layout/src/decode.ts`, add the field to `CollapsedSite` (line 72):

```ts
interface CollapsedSite {
  path: string;
  typeId: string;
  typeLabel: string;
  startSlot: bigint;
  numberOfBytes: bigint;
  encoding: StorageEncoding;
  declaringContract: string | null;
  astId: number | null;
  byteOffset?: number;
}
```

Import the type at the top of the file (add `StorageEncoding` to the existing
`import type { ... } from '@slotscope/domain';`).

Then pass `encoding` at each `pushCollapsed` call:

- Line ~113 is the non-inplace branch. The local variable `encoding` is already in
  scope there, but its type is `string`. Narrow the type once, at line 110, where
  the function computes the value:

```ts
const encoding = normalizeEncoding(type.encoding);
```

and add this module-level helper next to `parseSlot` at the bottom of the file:

```ts
/**
 * solc emits exactly four encodings. A fifth would mean the compiler shape
 * changed under us, and every placement decision downstream keys off this
 * value — so it fails loudly here rather than being silently treated as one of
 * the four, which is how the decoder already handles a missing type or a cycle.
 */
function normalizeEncoding(raw: string | undefined): StorageEncoding {
  if (raw === undefined) return 'inplace';
  if (raw === 'inplace' || raw === 'mapping' || raw === 'dynamic_array' || raw === 'bytes') {
    return raw;
  }
  throw new LayoutDecodeError('malformed', `unknown storage encoding "${raw}"`);
}
```

The `undefined` branch keeps the previous default of
`type.encoding ?? 'inplace'`.

- Line ~114, `unsupported-encoding`, the non-inplace branch: add `encoding,`.
- Line ~153, the oversized inplace leaf: add `encoding,`. The local value is
  always `'inplace'` here. Execution reaches this branch only after the inplace
  check passes.
- Line ~201, `unsupported-length`: add `encoding: 'inplace',`. Only an inplace
  static array reaches `expandStaticArray`.
- Line ~222, `materialization-limit` in `expandStaticArray`: add
  `encoding: 'inplace',`.
- Line ~262, `materialization-limit` in `pushCell`: add `encoding: 'inplace',`.
  A cell exists only for an inplace leaf.

- [ ] **Step 6: Fix the one broken test literal**

`apps/web/src/storage/buildRows.test.ts:49-60` builds a `CollapsedStorageSpan`
literal that now misses a required field. Add it:

```ts
        {
          kind: 'collapsed',
          path: 'big',
          typeId: 't_big',
          typeLabel: 'big[1000]',
          startSlot: 1n,
          byteOffset: 0,
          numberOfBytes: 32000n,
          encoding: 'inplace',
          reason: 'materialization-limit',
          declaringContract: null,
          astId: null,
        },
```

- [ ] **Step 7: Run the gate**

Run: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:unit`
Expected: PASS. `typecheck` can flag another `CollapsedStorageSpan` literal. Add
`encoding` to that literal in the same way. Such an error is correct behavior: the
compiler found one more consumer of the type.

- [ ] **Step 8: Commit (only with the owner's approval — see Global Constraints)**

```bash
git add packages/domain/src/static-layout.ts packages/domain/src/index.ts \
  packages/layout/src/decode.ts packages/layout/src/decode.test.ts \
  apps/web/src/storage/buildRows.test.ts
git commit -m "feat(layout): carry solc encoding on collapsed storage spans"
bd close slotscope-zvd.1
```

---

### Task 2: Gapless rows — reference heads and elided ranges

**Bead:** `slotscope-zvd.2`

**Files:**

- Rewrite: `apps/web/src/storage/buildRows.ts`
- Modify: `apps/web/src/storage/buildRows.test.ts` (existing two tests + new cases)
- Create: `apps/web/src/storage/buildRows.property.test.ts`
- Modify: `apps/web/package.json` (add `fast-check` devDependency)
- Modify: `pnpm-lock.yaml` (regenerated by `pnpm install`)

**Interfaces:**

- Consumes: `CollapsedStorageSpan.encoding` from Task 1.
- Produces:

```ts
export interface GridRow {
  slot: bigint;
  endSlot: bigint;
  segments: RowSegment[];
}
export type RowSegment =
  | { kind: 'value'; cell: StorageValueCell }
  | { kind: 'gap'; fromByte: number; toByte: number }
  | { kind: 'reference'; span: CollapsedStorageSpan }
  | { kind: 'elided'; spans: readonly CollapsedStorageSpan[] };
export function buildRows(model: StaticStorageLayoutModel): {
  rows: GridRow[];
  collapsed: CollapsedStorageSpan[];
};
```

`buildRows` keeps returning `collapsed` (every span, unfiltered) so Task 4 can
retire the "Not expanded" list without changing this signature again. Tasks 3
and 4 consume `RowSegment` and `GridRow`.

- [ ] **Step 1: Claim the bead**

```bash
bd update slotscope-zvd.2 --claim
```

- [ ] **Step 2: Add fast-check to the web workspace**

`fast-check@4.9.0` is already the pinned version in `packages/compiler` and
`packages/session`; the `deps:policy` gate requires the exact same form. Add it to
the `devDependencies` block of `apps/web/package.json`, keeping the block's
alphabetical order:

```json
    "fast-check": "4.9.0",
```

Then:

```bash
pnpm install
```

- [ ] **Step 3: Write the failing unit tests**

Do these three things in `apps/web/src/storage/buildRows.test.ts`, in this order:

1. Add `CollapsedStorageSpan` to the existing `import type { ... } from
'@slotscope/domain';` statement.
2. Add the `span` helper below, next to the existing `cell` and `model` helpers.
3. Replace the body of `describe('buildRows', ...)` with the seven tests below.
   The first test is the existing test plus one `endSlot` assertion. The other six
   tests are new.

The `span` helper:

```ts
function span(
  path: string,
  startSlot: bigint,
  encoding: 'inplace' | 'mapping' | 'dynamic_array' | 'bytes',
  numberOfBytes: bigint,
  reason: CollapsedStorageSpan['reason'] = 'unsupported-encoding',
  typeLabel = 'x',
): CollapsedStorageSpan {
  return {
    kind: 'collapsed',
    path,
    typeId: `t_${path}`,
    typeLabel,
    startSlot,
    byteOffset: 0,
    numberOfBytes,
    encoding,
    reason,
    declaringContract: null,
    astId: null,
  };
}
```

The seven tests:

```ts
it('groups by slot ascending and fills gaps to cover bytes 0..31', () => {
  const { rows } = buildRows(
    model([cell('b', 1n, 0, 32), cell('a1', 0n, 0, 16), cell('a2', 0n, 24, 4)]),
  );
  expect(rows.map((r) => r.slot)).toEqual([0n, 1n]);
  expect(rows.map((r) => r.endSlot)).toEqual([0n, 1n]);
  expect(rows[0]?.segments).toEqual([
    { kind: 'value', cell: expect.objectContaining({ path: 'a1' }) },
    { kind: 'gap', fromByte: 16, toByte: 23 },
    { kind: 'value', cell: expect.objectContaining({ path: 'a2' }) },
    { kind: 'gap', fromByte: 28, toByte: 31 },
  ]);
});

it('gives a mapping between two variables its own reserved row', () => {
  const balances = span(
    'balances',
    1n,
    'mapping',
    32n,
    'unsupported-encoding',
    'mapping(address => uint256)',
  );
  const { rows } = buildRows(model([cell('a', 0n, 0, 32), balances, cell('b', 2n, 0, 32)]));
  expect(rows.map((r) => r.slot)).toEqual([0n, 1n, 2n]);
  expect(rows[1]?.segments).toEqual([{ kind: 'reference', span: balances }]);
});

it('gives each reference encoding a reserved row', () => {
  const items = [
    span('arr', 0n, 'dynamic_array', 32n),
    span('blob', 1n, 'bytes', 32n),
    span('name', 2n, 'bytes', 32n, 'unsupported-encoding', 'string'),
  ];
  const { rows } = buildRows(model(items));
  expect(rows.map((r) => r.slot)).toEqual([0n, 1n, 2n]);
  expect(rows.every((r) => r.segments[0]?.kind === 'reference')).toBe(true);
});

it('gives a static array of mappings one reserved row per element', () => {
  const { rows } = buildRows(
    model([
      span('m[0]', 0n, 'mapping', 32n),
      span('m[1]', 1n, 'mapping', 32n),
      span('m[2]', 2n, 'mapping', 32n),
    ]),
  );
  expect(rows.map((r) => r.slot)).toEqual([0n, 1n, 2n]);
});

it('collapses a multi-slot inplace span into one elided range row', () => {
  const big = span('big', 1n, 'inplace', 32000n, 'materialization-limit', 'uint256[1000]');
  const { rows, collapsed } = buildRows(model([cell('a', 0n, 0, 32), big]));
  expect(rows).toHaveLength(2);
  expect(rows[1]).toEqual({
    slot: 1n,
    endSlot: 1000n,
    segments: [{ kind: 'elided', spans: [big] }],
  });
  expect(collapsed).toHaveLength(1);
});

it('reports an unclaimed slot run as an elided range with no spans', () => {
  const { rows } = buildRows(model([cell('a', 0n, 0, 32), cell('z', 4n, 0, 32)]));
  expect(rows.map((r) => [r.slot, r.endSlot])).toEqual([
    [0n, 0n],
    [1n, 3n],
    [4n, 4n],
  ]);
  expect(rows[1]?.segments).toEqual([{ kind: 'elided', spans: [] }]);
});

it('never leaves a hole between the first and last slot', () => {
  const { rows } = buildRows(
    model([
      cell('a', 0n, 0, 32),
      span('m', 1n, 'mapping', 32n),
      span('big', 2n, 'inplace', 320n, 'materialization-limit'),
      cell('tail', 12n, 0, 32),
    ]),
  );
  for (let i = 1; i < rows.length; i += 1) {
    expect(rows[i]?.slot).toBe((rows[i - 1]?.endSlot ?? -1n) + 1n);
  }
});
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `pnpm --filter @slotscope/web exec vitest run src/storage/buildRows.test.ts`
Expected: FAIL — `endSlot` is missing and the reference/elided rows are not built.

- [ ] **Step 5: Rewrite `buildRows`**

Replace the whole of `apps/web/src/storage/buildRows.ts`:

```ts
import { groupCellsBySlot } from '@slotscope/layout';
import type {
  CollapsedStorageSpan,
  StaticStorageLayoutModel,
  StorageValueCell,
} from '@slotscope/domain';

const SLOT_BYTES = 32n;

export type RowSegment =
  | { kind: 'value'; cell: StorageValueCell }
  | { kind: 'gap'; fromByte: number; toByte: number }
  | { kind: 'reference'; span: CollapsedStorageSpan }
  | { kind: 'elided'; spans: readonly CollapsedStorageSpan[] };

export interface GridRow {
  slot: bigint;
  /** Last slot covered; equals `slot` for every row but an elided range. */
  endSlot: bigint;
  /** Segments ordered by ascending byte offset; gaps fill unused bytes. */
  segments: RowSegment[];
}

/** How many whole slots a byte extent occupies (at least one). */
function slotSpan(numberOfBytes: bigint): bigint {
  if (numberOfBytes <= SLOT_BYTES) return 1n;
  const whole = numberOfBytes / SLOT_BYTES;
  return numberOfBytes % SLOT_BYTES === 0n ? whole : whole + 1n;
}

type Claim =
  | { start: bigint; end: bigint; kind: 'cells'; cells: StorageValueCell[] }
  | { start: bigint; end: bigint; kind: 'reference'; span: CollapsedStorageSpan }
  | { start: bigint; end: bigint; kind: 'elided'; spans: CollapsedStorageSpan[] };

function byStart(a: Claim, b: Claim): number {
  return a.start < b.start ? -1 : a.start > b.start ? 1 : 0;
}

/** Bytes 0..31 of one slot, with explicit gaps for what no cell covers. */
function cellSegments(cells: StorageValueCell[]): RowSegment[] {
  const segments: RowSegment[] = [];
  let cursor = 0;
  for (const cell of [...cells].sort((a, b) => a.byteOffset - b.byteOffset)) {
    if (cell.byteOffset > cursor) {
      segments.push({ kind: 'gap', fromByte: cursor, toByte: cell.byteOffset - 1 });
    }
    segments.push({ kind: 'value', cell });
    cursor = cell.byteOffset + cell.byteLength;
  }
  if (cursor < 32) segments.push({ kind: 'gap', fromByte: cursor, toByte: 31 });
  return segments;
}

/**
 * One row per slot the compiler accounted for, in ascending slot order, with
 * no hole between the first and last row.
 *
 * A reference type (mapping, dynamic array, bytes/string) reserves exactly one
 * slot it may never fill, so it earns its own row rather than vanishing from
 * the sequence. An inplace span the decoder did not expand can cover thousands
 * of slots, so it becomes a single elided range row instead of thousands of
 * rows — and any run of slots nothing claims becomes an elided range with no
 * spans, which is honest about the hole rather than hiding it.
 *
 * Collapsed spans are still returned in full: announced, never dropped.
 */
export function buildRows(model: StaticStorageLayoutModel): {
  rows: GridRow[];
  collapsed: CollapsedStorageSpan[];
} {
  const bySlot = groupCellsBySlot(model.items);
  const collapsed = model.items.filter(
    (item): item is CollapsedStorageSpan => item.kind === 'collapsed',
  );

  const claims: Claim[] = [];
  for (const [slotKey, cells] of bySlot) {
    const slot = BigInt(slotKey);
    claims.push({ start: slot, end: slot, kind: 'cells', cells: [...cells] });
  }
  for (const span of collapsed) {
    // A reference head is exactly one word and never shares its slot with a
    // materialized cell; anything else keeps its exact compiler-reported extent.
    if (span.encoding !== 'inplace' && !bySlot.has(span.startSlot.toString())) {
      claims.push({ start: span.startSlot, end: span.startSlot, kind: 'reference', span });
      continue;
    }
    const end = span.startSlot + slotSpan(span.numberOfBytes) - 1n;
    claims.push({ start: span.startSlot, end, kind: 'elided', spans: [span] });
  }
  if (claims.length === 0) return { rows: [], collapsed };

  claims.sort(byStart);

  const rows: GridRow[] = [];
  let cursor = claims[0]!.start;
  let index = 0;
  while (index < claims.length) {
    const claim = claims[index]!;
    if (claim.end < cursor) {
      // Already covered by a wider elided range emitted before it.
      index += 1;
      continue;
    }
    if (claim.start > cursor) {
      rows.push({
        slot: cursor,
        endSlot: claim.start - 1n,
        segments: [{ kind: 'elided', spans: [] }],
      });
      cursor = claim.start;
      continue;
    }
    if (claim.kind === 'cells') {
      rows.push({ slot: claim.start, endSlot: claim.start, segments: cellSegments(claim.cells) });
    } else if (claim.kind === 'reference') {
      rows.push({
        slot: claim.start,
        endSlot: claim.start,
        segments: [{ kind: 'reference', span: claim.span }],
      });
    } else {
      // Merge every elided claim that overlaps this one into a single range.
      const spans = [...claim.spans];
      let end = claim.end;
      let next = index + 1;
      while (next < claims.length) {
        const other = claims[next]!;
        if (other.kind !== 'elided' || other.start > end) break;
        spans.push(...other.spans);
        if (other.end > end) end = other.end;
        next += 1;
      }
      rows.push({ slot: claim.start, endSlot: end, segments: [{ kind: 'elided', spans }] });
      index = next - 1;
    }
    cursor = rows[rows.length - 1]!.endSlot + 1n;
    index += 1;
  }
  return { rows, collapsed };
}
```

- [ ] **Step 6: Run the unit tests to verify they pass**

Run: `pnpm --filter @slotscope/web exec vitest run src/storage/buildRows.test.ts`
Expected: PASS, all seven tests.

- [ ] **Step 7: Write the property test**

Create `apps/web/src/storage/buildRows.property.test.ts`. The generator mirrors
how solc allocates: a sequence of declarations, each consuming whole slots from a
running cursor, so it never produces an impossible overlap.

```ts
import type { CollapsedStorageSpan, StaticLayoutItem } from '@slotscope/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildRows } from './buildRows';

type Declaration =
  | { kind: 'value'; slots: number }
  | { kind: 'reference'; encoding: 'mapping' | 'dynamic_array' | 'bytes' }
  | { kind: 'inplaceCollapse'; slots: number };

const declaration = fc.oneof(
  fc.record({ kind: fc.constant('value' as const), slots: fc.integer({ min: 1, max: 4 }) }),
  fc.record({
    kind: fc.constant('reference' as const),
    encoding: fc.constantFrom('mapping' as const, 'dynamic_array' as const, 'bytes' as const),
  }),
  fc.record({
    kind: fc.constant('inplaceCollapse' as const),
    slots: fc.integer({ min: 1, max: 1000 }),
  }),
);

/** Lay declarations out sequentially, exactly as solc allocates top-level slots. */
function layout(declarations: readonly Declaration[]): StaticLayoutItem[] {
  const items: StaticLayoutItem[] = [];
  let slot = 0n;
  declarations.forEach((declaration, index) => {
    if (declaration.kind === 'value') {
      for (let i = 0; i < declaration.slots; i += 1) {
        items.push({
          kind: 'value',
          path: `v${index}_${i}`,
          typeId: 't_uint256',
          typeLabel: 'uint256',
          slot: slot + BigInt(i),
          byteOffset: 0,
          byteLength: 32,
          declaringContract: null,
          astId: null,
        });
      }
      slot += BigInt(declaration.slots);
      return;
    }
    const span: CollapsedStorageSpan = {
      kind: 'collapsed',
      path: `c${index}`,
      typeId: `t_c${index}`,
      typeLabel: 'collapsed',
      startSlot: slot,
      byteOffset: 0,
      numberOfBytes: declaration.kind === 'reference' ? 32n : BigInt(declaration.slots) * 32n,
      encoding: declaration.kind === 'reference' ? declaration.encoding : 'inplace',
      reason: declaration.kind === 'reference' ? 'unsupported-encoding' : 'materialization-limit',
      declaringContract: null,
      astId: null,
    };
    items.push(span);
    slot += declaration.kind === 'reference' ? 1n : BigInt(declaration.slots);
  });
  return items;
}

describe('buildRows invariants', () => {
  it('covers every slot from the first to the last with no hole and no overlap', () => {
    fc.assert(
      fc.property(fc.array(declaration, { minLength: 1, maxLength: 12 }), (declarations) => {
        const items = layout(declarations);
        const { rows } = buildRows({
          items,
          materializedCellCount: 0,
          materializedSlotCount: 0,
        });
        expect(rows.length).toBeGreaterThan(0);
        expect(rows[0]?.slot).toBe(0n);
        for (const row of rows) {
          expect(row.endSlot).toBeGreaterThanOrEqual(row.slot);
        }
        for (let i = 1; i < rows.length; i += 1) {
          expect(rows[i]?.slot).toBe((rows[i - 1]?.endSlot ?? -1n) + 1n);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('accounts for every collapsed span in a reference or elided row', () => {
    fc.assert(
      fc.property(fc.array(declaration, { minLength: 1, maxLength: 12 }), (declarations) => {
        const items = layout(declarations);
        const { rows, collapsed } = buildRows({
          items,
          materializedCellCount: 0,
          materializedSlotCount: 0,
        });
        const shown = new Set<string>();
        for (const row of rows) {
          for (const segment of row.segments) {
            if (segment.kind === 'reference') shown.add(segment.span.path);
            if (segment.kind === 'elided') for (const span of segment.spans) shown.add(span.path);
          }
        }
        expect([...shown].sort()).toEqual(collapsed.map((span) => span.path).sort());
      }),
      { numRuns: 300 },
    );
  });
});
```

- [ ] **Step 8: Run the property test**

Run: `pnpm --filter @slotscope/web exec vitest run src/storage/buildRows.property.test.ts`
Expected: PASS. A fast-check counterexample is a real hole in the row list. Fix
`buildRows`. Do not weaken the generator.

- [ ] **Step 9: Make the app compile again**

`StorageGrid.tsx` now fails `typecheck`. The `row.segments.map` callback receives
two segment kinds that its ternary expressions do not handle. Add a placeholder
branch for each one, so that the gate passes. Task 4 replaces these placeholders
with the real rendering.

Treat both new kinds as one full-width cell. Change the `style` ternary at line
~237 and the `cls` ternary at line ~250:

```tsx
const style =
  segment.kind === 'value'
    ? {
        gridColumn: gridColumn(segment.cell.byteOffset, segment.cell.byteLength),
        gridRow: 1,
      }
    : segment.kind === 'gap'
      ? {
          gridColumn: gridColumn(segment.fromByte, segment.toByte - segment.fromByte + 1),
          gridRow: 1,
        }
      : { gridColumn: gridColumn(0, 32), gridRow: 1 };
```

```tsx
const cls =
  segment.kind === 'value'
    ? `storage-cell ss-emphasis ${
        segment.cell.declaringContract !== null
          ? (ownerClass.get(segment.cell.declaringContract) ?? '')
          : ''
      }`
    : segment.kind === 'gap'
      ? 'storage-cell storage-gap'
      : 'storage-cell';
```

In `segmentAria` (line 16), add the two branches:

```ts
function segmentAria(segment: RowSegment, slot: bigint): string {
  if (segment.kind === 'gap') {
    return `Slot ${slot}, bytes ${segment.fromByte}–${segment.toByte}: unused`;
  }
  if (segment.kind === 'reference') {
    return `Slot ${slot}, bytes 31–0: ${segment.span.path}, type ${segment.span.typeLabel}`;
  }
  if (segment.kind === 'elided') {
    return `Slot ${slot}: not expanded`;
  }
  const cell = segment.cell;
  const end = cell.byteOffset + cell.byteLength - 1;
  return `Slot ${cell.slot}, bytes ${cell.byteOffset}–${end}: ${cell.path}, type ${cell.typeLabel}${
    cell.declaringContract !== null ? `, declared in ${cell.declaringContract}` : ''
  }`;
}
```

Two more places use these segments:

- The value-cell body at line ~283 and the record filter at line ~214 already test
  `segment.kind === 'value'`. Do not change them.
- Change the gap body at line ~291 to `segment.kind === 'gap' ? (...) : null`.
  TypeScript then narrows the type of `segment.toByte`.

- [ ] **Step 10: Run the full gate**

Run: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:unit`
Expected: PASS.

- [ ] **Step 11: Commit (only with the owner's approval)**

```bash
git add apps/web/package.json pnpm-lock.yaml apps/web/src/storage/ \
  && git commit -m "feat(web): gapless storage rows with reference and elided ranges"
bd close slotscope-zvd.2
```

---

### Task 3: The measured word for a reserved slot

**Bead:** `slotscope-zvd.3`

**Files:**

- Create: `apps/web/src/storage/runtimeView.ts`
- Create: `apps/web/src/storage/runtimeView.test.ts`
- Create: `apps/web/src/storage/referenceValue.ts`
- Create: `apps/web/src/storage/referenceValue.test.ts`
- Modify: `packages/semantics/src/index.ts` (export `decodeStringSlot`)
- Modify: `apps/web/src/storage/StorageGrid.tsx:7-12` (accept the `runtime` prop)
- Modify: `apps/web/src/probe/ProbePane.tsx:102-107` (pass it)

**Interfaces:**

- Consumes: `RowSegment`/`GridRow` from Task 2; `CollapsedStorageSpan.encoding`
  from Task 1.
- Produces:

```ts
export interface StorageRuntimeView {
  readonly wordsBySlot: ReadonlyMap<string, string>; // decimal slot → 64-char hex
  readonly derivedCountByBase: ReadonlyMap<string, number>;
}
export function buildRuntimeView(
  trace: { observations: TraceObservations | null } | null,
  resolutions: readonly SemanticResolution[],
  cursor: number,
): StorageRuntimeView;

export interface ReferenceReading {
  readonly eyebrow: string; // e.g. 'RESERVED · mapping'
  readonly sentence: string; // full honest sentence for aria + record
  readonly measured: string | null; // amber text, or null when unobserved
  readonly anomaly: boolean; // observed word contradicts the encoding
}
export function readReference(span: CollapsedStorageSpan, word: string | null): ReferenceReading;
```

Task 4 renders `ReferenceReading` and consumes `StorageGridProps.runtime`.

- [ ] **Step 1: Claim the bead**

```bash
bd update slotscope-zvd.3 --claim
```

- [ ] **Step 2: Write the failing runtimeView test**

Create `apps/web/src/storage/runtimeView.test.ts`:

```ts
import type { SemanticResolution, StorageAccessObservation } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { buildRuntimeView } from './runtimeView';

const SLOT_1 = '1'.padStart(64, '0');

function access(
  stepIndex: number,
  kind: StorageAccessObservation['kind'],
  slotHex: string,
  valueHex: string | null,
): StorageAccessObservation {
  return { stepIndex, kind, slotHex, valueHex, cold: false, slotExpr: { kind: 'unknown' } };
}

function trace(storage: StorageAccessObservation[]) {
  return { observations: { keccak: [], storage } };
}

function resolution(partial: Partial<SemanticResolution>): SemanticResolution {
  return {
    accessId: 'step-0',
    stepIndex: 0,
    kind: 'sstore',
    status: 'exact',
    label: null,
    decodedValues: [],
    reasoning: [],
    baseVariable: null,
    accessCostNote: null,
    migration: null,
    previousValueHex: null,
    ...partial,
  };
}

describe('buildRuntimeView', () => {
  it('is empty without a trace', () => {
    const view = buildRuntimeView(null, [], 0);
    expect(view.wordsBySlot.size).toBe(0);
    expect(view.derivedCountByBase.size).toBe(0);
  });

  it('keys words by decimal slot and lets the last observation win', () => {
    const view = buildRuntimeView(
      trace([
        access(0, 'sstore', SLOT_1, `${'0'.repeat(63)}1`),
        access(1, 'sstore', SLOT_1, `${'0'.repeat(63)}7`),
      ]),
      [],
      5,
    );
    expect(view.wordsBySlot.get('1')).toBe(`${'0'.repeat(63)}7`);
  });

  it('takes a value from a read, so pre-existing state is visible', () => {
    const view = buildRuntimeView(trace([access(0, 'sload', SLOT_1, `${'0'.repeat(63)}9`)]), [], 5);
    expect(view.wordsBySlot.get('1')).toBe(`${'0'.repeat(63)}9`);
  });

  it('ignores observations past the cursor and transient storage', () => {
    const view = buildRuntimeView(
      trace([
        access(0, 'sstore', SLOT_1, `${'0'.repeat(63)}1`),
        access(3, 'sstore', SLOT_1, `${'0'.repeat(63)}2`),
        access(1, 'tstore', SLOT_1, `${'0'.repeat(63)}3`),
      ]),
      [],
      2,
    );
    expect(view.wordsBySlot.get('1')).toBe(`${'0'.repeat(63)}1`);
  });

  it('skips observations with no derivable value', () => {
    const view = buildRuntimeView(
      trace([access(0, 'sstore', SLOT_1, `${'0'.repeat(63)}4`), access(1, 'sload', SLOT_1, null)]),
      [],
      9,
    );
    expect(view.wordsBySlot.get('1')).toBe(`${'0'.repeat(63)}4`);
  });

  it('counts distinct derived entries per base variable', () => {
    const view = buildRuntimeView(
      trace([]),
      [
        resolution({ baseVariable: 'balances', label: 'balances[0x01]' }),
        resolution({ baseVariable: 'balances', label: 'balances[0x01]' }),
        resolution({ baseVariable: 'balances', label: 'balances[0x02]' }),
        resolution({ baseVariable: null, label: 'raw' }),
      ],
      9,
    );
    expect(view.derivedCountByBase.get('balances')).toBe(2);
    expect(view.derivedCountByBase.has('raw')).toBe(false);
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm --filter @slotscope/web exec vitest run src/storage/runtimeView.test.ts`
Expected: FAIL — `Failed to resolve import "./runtimeView"`.

- [ ] **Step 4: Implement `runtimeView.ts`**

Create `apps/web/src/storage/runtimeView.ts`:

```ts
import type { SemanticResolution, TraceObservations } from '@slotscope/domain';

export interface StorageRuntimeView {
  /** Decimal slot → the last 32-byte word observed at or before the cursor. */
  readonly wordsBySlot: ReadonlyMap<string, string>;
  /** Base variable → how many distinct derived entries this run has named. */
  readonly derivedCountByBase: ReadonlyMap<string, number>;
}

const EMPTY: StorageRuntimeView = {
  wordsBySlot: new Map(),
  derivedCountByBase: new Map(),
};

/**
 * What the machine has said about persistent slots so far, folded for the
 * static grid.
 *
 * Observations rather than a state replay, deliberately: a slot that was only
 * READ still yields a value here, which is the only way pre-existing state
 * becomes visible. Reads and writes are both "last one at or before the cursor
 * wins", matching the bookkeeping the semantics resolver already performs.
 *
 * Honest limit: these are last-OBSERVED words, not post-revert final state. A
 * write inside a frame that later reverted still appears, so callers must say
 * "observed", never "final".
 */
export function buildRuntimeView(
  trace: { observations: TraceObservations | null } | null,
  resolutions: readonly SemanticResolution[],
  cursor: number,
): StorageRuntimeView {
  if (trace === null && resolutions.length === 0) return EMPTY;

  const wordsBySlot = new Map<string, string>();
  const observations = trace?.observations ?? null;
  if (observations !== null) {
    for (const access of observations.storage) {
      if (access.kind === 'tload' || access.kind === 'tstore') continue;
      if (access.stepIndex > cursor) continue;
      if (access.valueHex === null) continue;
      wordsBySlot.set(BigInt(`0x${access.slotHex}`).toString(), access.valueHex);
    }
  }

  const derivedLabels = new Map<string, Set<string>>();
  for (const resolution of resolutions) {
    const base = resolution.baseVariable;
    if (base === null) continue;
    const labels = derivedLabels.get(base) ?? new Set<string>();
    labels.add(resolution.label ?? resolution.accessId);
    derivedLabels.set(base, labels);
  }
  const derivedCountByBase = new Map<string, number>();
  for (const [base, labels] of derivedLabels) derivedCountByBase.set(base, labels.size);

  return { wordsBySlot, derivedCountByBase };
}
```

- [ ] **Step 5: Run it to verify it passes**

Run: `pnpm --filter @slotscope/web exec vitest run src/storage/runtimeView.test.ts`
Expected: PASS, six tests.

- [ ] **Step 6: Export `decodeStringSlot` from semantics**

In `packages/semantics/src/index.ts`, add the export block (keep the file's
existing style — one `export {...} from './<file>.ts';` per module):

```ts
export { decodeStringSlot, type StringForm } from './strings.ts';
```

- [ ] **Step 7: Write the failing referenceValue test**

Create `apps/web/src/storage/referenceValue.test.ts`:

```ts
import type { CollapsedStorageSpan } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { readReference } from './referenceValue';

function span(encoding: CollapsedStorageSpan['encoding'], typeLabel: string): CollapsedStorageSpan {
  return {
    kind: 'collapsed',
    path: 'v',
    typeId: 't_v',
    typeLabel,
    startSlot: 1n,
    byteOffset: 0,
    numberOfBytes: 32n,
    encoding,
    reason: 'unsupported-encoding',
    declaringContract: null,
    astId: null,
  };
}

const word = (value: bigint) => value.toString(16).padStart(64, '0');

describe('readReference', () => {
  it('says a mapping head is reserved and has no value of its own', () => {
    const reading = readReference(span('mapping', 'mapping(address => uint256)'), null);
    expect(reading.eyebrow).toBe('RESERVED · mapping');
    expect(reading.measured).toBeNull();
    expect(reading.anomaly).toBe(false);
    expect(reading.sentence).toContain('keccak');
  });

  it('treats an all-zero mapping head as the expected reserved state', () => {
    expect(
      readReference(span('mapping', 'mapping(address => uint256)'), word(0n)).measured,
    ).toBeNull();
  });

  it('flags a nonzero mapping head as an anomaly rather than a value', () => {
    const reading = readReference(span('mapping', 'mapping(address => uint256)'), word(5n));
    expect(reading.anomaly).toBe(true);
    expect(reading.measured).toContain('0x');
    expect(reading.sentence).toContain('not written by the compiler');
  });

  it('reads a dynamic array head as its length', () => {
    const reading = readReference(span('dynamic_array', 'uint256[]'), word(3n));
    expect(reading.eyebrow).toBe('LENGTH · array');
    expect(reading.measured).toBe('length = 3');
    expect(reading.anomaly).toBe(false);
  });

  it('reads a short string from the head, where the data actually lives', () => {
    // 'hi' left-aligned, 2·len = 4 in the low byte.
    const short = `${Buffer.from('hi').toString('hex').padEnd(62, '0')}04`;
    const reading = readReference(span('bytes', 'string'), short);
    expect(reading.eyebrow).toBe('LENGTH + DATA · string');
    expect(reading.measured).toBe('"hi" · 2 bytes');
  });

  it('reads a long string head as a length marker only', () => {
    const reading = readReference(span('bytes', 'string'), word(97n));
    expect(reading.eyebrow).toBe('LENGTH · string');
    expect(reading.measured).toBe('48 bytes at keccak(slot)');
  });

  it('reads short bytes without pretending they are text', () => {
    const reading = readReference(span('bytes', 'bytes'), `${'ab'.repeat(2)}${'0'.repeat(58)}04`);
    expect(reading.eyebrow).toBe('LENGTH + DATA · bytes');
    expect(reading.measured).toBe('2 bytes in this slot');
  });

  it('says an invalid string encoding is invalid instead of guessing', () => {
    const reading = readReference(span('bytes', 'string'), word(3n));
    expect(reading.anomaly).toBe(true);
    expect(reading.measured).toContain('non-canonical');
  });

  it('has no measured value before anything is observed', () => {
    expect(readReference(span('dynamic_array', 'uint256[]'), null).measured).toBeNull();
  });
});
```

- [ ] **Step 8: Run it to verify it fails**

Run: `pnpm --filter @slotscope/web exec vitest run src/storage/referenceValue.test.ts`
Expected: FAIL — `Failed to resolve import "./referenceValue"`.

- [ ] **Step 9: Implement `referenceValue.ts`**

Create `apps/web/src/storage/referenceValue.ts`:

```ts
import type { CollapsedStorageSpan } from '@slotscope/domain';
import { decodeStringSlot, displayTypedValue } from '@slotscope/semantics';

export interface ReferenceReading {
  /** Uppercase eyebrow naming what the slot holds. */
  readonly eyebrow: string;
  /** The honest sentence, for the aria label and the record list. */
  readonly sentence: string;
  /** Measured text for the amber span, or null when nothing was observed. */
  readonly measured: string | null;
  /** The observed word contradicts what this encoding can canonically hold. */
  readonly anomaly: boolean;
}

const MAPPING_SENTENCE =
  'reserved base slot — entries live at keccak-derived slots that exist only at runtime; ' +
  'deploy and call a function that touches it, and the storage accesses under the trace will name each one.';
const ARRAY_SENTENCE =
  'the base slot holds the length; the elements live at keccak-derived slots — run a call that touches it and the trace names them.';

function isZeroWord(word: string): boolean {
  return /^0*$/.test(word);
}

function shortWord(word: string): string {
  return `0x${word.replace(/^0+(?=.)/, '')}`;
}

/**
 * What a reference head reserves, and what the machine has been seen to put
 * there. Three encodings, three different truths — a mapping head is never
 * written, an array head holds a length, and a short bytes/string head holds
 * the data itself, so one shared sentence would be false for two of them.
 */
export function readReference(span: CollapsedStorageSpan, word: string | null): ReferenceReading {
  if (span.encoding === 'mapping') {
    if (word === null || isZeroWord(word)) {
      return {
        eyebrow: 'RESERVED · mapping',
        sentence: MAPPING_SENTENCE,
        measured: null,
        anomaly: false,
      };
    }
    return {
      eyebrow: 'RESERVED · mapping',
      sentence: `${MAPPING_SENTENCE} The word observed here was not written by the compiler — only inline assembly or a slot collision can put a value in a mapping head.`,
      measured: shortWord(word),
      anomaly: true,
    };
  }

  if (span.encoding === 'dynamic_array') {
    return {
      eyebrow: 'LENGTH · array',
      sentence: ARRAY_SENTENCE,
      measured: word === null ? null : `length = ${displayTypedValue('uint256', word)}`,
      anomaly: false,
    };
  }

  // bytes / string. `typeLabel` decides only which decoder renders the word —
  // the same display-only distinction the resolver makes (resolve.ts:232).
  const isString = span.typeLabel.startsWith('string');
  const noun = isString ? 'string' : 'bytes';
  if (word === null) {
    return {
      eyebrow: `LENGTH · ${noun}`,
      sentence: `the base slot holds the length, and under 32 bytes the data itself; longer values live at keccak-derived slots.`,
      measured: null,
      anomaly: false,
    };
  }
  const form = decodeStringSlot(word, isString);
  if (form.form === 'invalid') {
    return {
      eyebrow: `LENGTH · ${noun}`,
      sentence: `the observed word is a non-canonical ${noun} encoding — Solidity did not write it.`,
      measured: `non-canonical ${noun} word ${shortWord(word)}`,
      anomaly: true,
    };
  }
  if (form.form === 'long') {
    return {
      eyebrow: `LENGTH · ${noun}`,
      sentence: `long form: the head holds 2·length+1 and the data lives at keccak(slot).`,
      measured: `${form.byteLength} bytes at keccak(slot)`,
      anomaly: false,
    };
  }
  return {
    eyebrow: `LENGTH + DATA · ${noun}`,
    sentence: `short form: the data is in this slot, left-aligned, with 2·length in the low byte.`,
    measured:
      form.text !== null
        ? `"${form.text}" · ${form.byteLength} bytes`
        : `${form.byteLength} bytes in this slot`,
    anomaly: false,
  };
}
```

- [ ] **Step 10: Run it to verify it passes**

Run: `pnpm --filter @slotscope/web exec vitest run src/storage/referenceValue.test.ts`
Expected: PASS, nine tests.

- [ ] **Step 11: Accept the prop in `StorageGrid` and pass it from `ProbePane`**

Change two places in `apps/web/src/storage/StorageGrid.tsx`. First add
`import type { StorageRuntimeView } from './runtimeView';` to the file. Then
extend the props interface at line 7 and the destructuring at line 61:

```ts
export interface StorageGridProps {
  artifact: ContractArtifact | null;
  declaringContracts: Readonly<Record<number, string>>;
  /** contract name → owner suffix ('a'|'b'|'c'), shared with the editor spine. */
  ownerSuffixByContract?: ReadonlyMap<string, string>;
  /** What the machine has observed about these slots; null before any run. */
  runtime?: StorageRuntimeView | null;
}
```

```tsx
export function StorageGrid({
  artifact,
  declaringContracts,
  ownerSuffixByContract,
  runtime = null,
}: StorageGridProps) {
```

with `import type { StorageRuntimeView } from './runtimeView';` added.

Now change `apps/web/src/probe/ProbePane.tsx`. Line 45 already destructures
`trace`, `resolutions` and `cursor`, so this file needs no new state. Add one memo
next to the existing memos. Then pass the result to `StorageGrid` at line 102:

```tsx
const storageRuntime = useMemo(
  () => buildRuntimeView(trace, resolutions, boundedCursor),
  [trace, resolutions, boundedCursor],
);
```

```tsx
<StorageGrid
  key={`sto-${result.jobId}`}
  artifact={artifact}
  declaringContracts={result.declaringContracts}
  ownerSuffixByContract={ownerSuffixByContract}
  runtime={storageRuntime}
/>
```

Add `import { buildRuntimeView } from '../storage/runtimeView';` to the file. The
new memo must come after the declaration of `boundedCursor`. Do not move the
existing memos.

- [ ] **Step 12: Run the full gate**

Run: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:unit`
Expected: PASS. `runtime` is accepted but not yet rendered — that is Task 4.

- [ ] **Step 13: Commit (only with the owner's approval)**

```bash
git add packages/semantics/src/index.ts apps/web/src/storage/ apps/web/src/probe/ProbePane.tsx
git commit -m "feat(web): fold observed storage words into a grid runtime view"
bd close slotscope-zvd.3
```

---

### Task 4: The face — visuals, a11y, and the e2e gates

**Bead:** `slotscope-zvd.4`

**Files:**

- Modify: `apps/web/src/storage/StorageGrid.tsx` (render both new segment kinds; retire "Not expanded")
- Modify: `apps/web/src/app/app.css` (new classes near `.storage-gap`, ~line 1256)
- Modify: `apps/web/e2e/storage.spec.ts:131-149` (replace the assertion that encodes the defect)
- Modify: `apps/web/e2e/execute.spec.ts` (add the measured-value case)
- Modify: `docs/limitations-v1.0.md` (observed vs final state)
- Modify: `CHANGELOG.md` (1.2.0 entry)

**Interfaces:**

- Consumes: `GridRow`/`RowSegment` (Task 2), `StorageRuntimeView` and
  `readReference`/`ReferenceReading` (Task 3), `CollapsedStorageSpan.encoding`
  (Task 1).
- Produces: no new module API. DOM contracts the e2e suites rely on:
  `[data-testid="storage-reference"]` on a reserved row's cell,
  `[data-testid="storage-elided"]` on an elided range's cell, and
  `[data-testid="collapsed-spans"]` removed.

- [ ] **Step 1: Claim the bead**

```bash
bd update slotscope-zvd.4 --claim
```

- [ ] **Step 2: Write the failing e2e test**

Replace the whole `'a mapping base slot explains itself honestly, with no stale
version claim'` test in `apps/web/e2e/storage.spec.ts:131-149`. That test asserts
that the mapping appears **only** under `collapsed-spans`. That assertion states
the defect as the expected behavior. The spec replaces it deliberately.

```ts
test('every reserved reference slot gets its own row, with no skipped slot', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract M {\n  uint256 a;\n  mapping(address => uint256) internal balances;\n  uint256 b;\n  uint256[] internal history;\n  string internal note;\n}',
    );
  await page.getByRole('button', { name: 'Compile' }).click();
  const grid = page.getByRole('grid', { name: 'Storage layout' });
  await expect(grid).toBeVisible({ timeout: 60_000 });

  // Slots 0..4 are all present: nothing is skipped.
  for (const slot of [0, 1, 2, 3, 4]) {
    await expect(grid.getByText(`slot ${slot}`, { exact: true })).toBeVisible();
  }

  const reserved = grid.locator('[data-testid="storage-reference"]');
  await expect(reserved).toHaveCount(3);
  await expect(reserved.nth(0)).toHaveAttribute('aria-label', /balances.*reserved base slot/);
  await expect(reserved.nth(0)).toContainText('RESERVED · mapping');
  await expect(reserved.nth(1)).toContainText('LENGTH · array');
  await expect(reserved.nth(2)).toContainText('note');

  // The old prose list is gone; the rows carry the teaching copy now.
  await expect(page.locator('[data-testid="collapsed-spans"]')).toHaveCount(0);
  await expect(grid).toContainText('keccak-derived slots that exist only at runtime');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('a reserved slot shows the value the constructor put in it', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page
    .locator('.cm-content')
    .fill(
      'pragma solidity 0.8.36;\ncontract M {\n  uint256[] internal history;\n  string internal note;\n  constructor() {\n    history.push(7);\n    note = "hi";\n  }\n}',
    );
  await page.getByRole('button', { name: 'Compile' }).click();
  const grid = page.getByRole('grid', { name: 'Storage layout' });
  await expect(grid).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Deploy locally' }).click();

  const reserved = grid.locator('[data-testid="storage-reference"]');
  await expect(reserved.nth(0)).toContainText('length = 1', { timeout: 60_000 });
  await expect(reserved.nth(1)).toContainText('"hi"');
});
```

`'Deploy locally'` is the control's real accessible name — it is what every
existing test in `apps/web/e2e/execute.spec.ts` clicks (lines 18, 37, 65, 83, 103).

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm --filter @slotscope/web exec playwright test e2e/storage.spec.ts -g "reserved"`
Expected: FAIL — no `[data-testid="storage-reference"]` element exists.

- [ ] **Step 4: Render the reference row**

In `apps/web/src/storage/StorageGrid.tsx`, replace the placeholder branches from
Task 2 Step 9 with the real rendering.

Import at the top:

```ts
import { readReference, type ReferenceReading } from './referenceValue';
```

Compute the reading once per reference segment, inside the `row.segments.map`
callback, above the `style` ternary:

```tsx
const reading: ReferenceReading | null =
  segment.kind === 'reference'
    ? readReference(segment.span, runtime?.wordsBySlot.get(row.slot.toString()) ?? null)
    : null;
```

Give `segmentAria` the honest sentence by passing the reading through it — replace
the `reference`/`elided` branches added in Task 2 Step 9:

```ts
function segmentAria(segment: RowSegment, slot: bigint, reading: ReferenceReading | null): string {
  if (segment.kind === 'gap') {
    return `Slot ${slot}, bytes ${segment.fromByte}–${segment.toByte}: unused`;
  }
  if (segment.kind === 'reference') {
    const measured =
      reading?.measured !== null && reading !== null ? `; last observed: ${reading.measured}` : '';
    return `Slot ${slot}, bytes 31–0: ${segment.span.path}, type ${segment.span.typeLabel}, ${
      reading?.sentence ?? 'reserved base slot'
    }${measured}`;
  }
  if (segment.kind === 'elided') {
    const reasons = segment.spans.map((span) => `${span.path}: ${collapsedReason(span)}`).join(' ');
    return segment.spans.length === 0
      ? `Slots ${slot} onward: no declared variable`
      : `Slots ${slot} onward: not expanded — ${reasons}`;
  }
  const cell = segment.cell;
  const end = cell.byteOffset + cell.byteLength - 1;
  return `Slot ${cell.slot}, bytes ${cell.byteOffset}–${end}: ${cell.path}, type ${cell.typeLabel}${
    cell.declaringContract !== null ? `, declared in ${cell.declaringContract}` : ''
  }`;
}
```

Three call sites pass arguments to `segmentAria`: the `title` attribute, the
`aria-label` attribute, and the `openDetails` function. Change each call from
`segmentAria(segment, row.slot)` to `segmentAria(segment, row.slot, reading)`. Give
`openDetails` a third parameter for the reading, and pass the reading to it.

Class names:

```tsx
const cls =
  segment.kind === 'value'
    ? `storage-cell ss-emphasis ${
        segment.cell.declaringContract !== null
          ? (ownerClass.get(segment.cell.declaringContract) ?? '')
          : ''
      }`
    : segment.kind === 'gap'
      ? 'storage-cell storage-gap'
      : segment.kind === 'reference'
        ? `storage-cell ss-emphasis is-reference${reading?.anomaly === true ? ' is-anomaly' : ''}`
        : 'storage-cell is-elided';
```

Cell body — add these two branches to the existing `segment.kind === 'value' ? …`
chain:

```tsx
{
  segment.kind === 'reference' && reading !== null && (
    <span className="storage-cell-text">
      <span className="storage-cell-name">{segment.span.path}</span>
      <span className="storage-reference-eyebrow">{reading.eyebrow}</span>
      {reading.measured !== null && <span className="ss-measured">{reading.measured}</span>}
    </span>
  );
}
{
  segment.kind === 'elided' && (
    <span aria-hidden="true" className="storage-cell-text">
      <span className="storage-cell-meta">
        {segment.spans.length === 0
          ? 'no declared variable'
          : `not expanded · ${segment.spans.length} span${segment.spans.length === 1 ? '' : 's'}`}
      </span>
    </span>
  );
}
```

Add the test ids on the `role="gridcell"` div:

```tsx
                      data-testid={
                        segment.kind === 'reference'
                          ? 'storage-reference'
                          : segment.kind === 'elided'
                            ? 'storage-elided'
                            : undefined
                      }
```

The row header must name a range for an elided row (line ~222), and the pin label
follows it:

```tsx
<span className="storage-slot-number">
  {row.endSlot === row.slot
    ? `slot ${row.slot.toString()}`
    : `slots ${row.slot.toString()}–${row.endSlot.toString()}`}
</span>
```

- [ ] **Step 5: Move the teaching copy onto the record, and delete "Not expanded"**

A reader looks in the per-slot record list for the sentence form of a band. The
sentence for a reserved row therefore belongs in that list. Do these three things:

1. Add the block below after the existing record block at line ~309. It renders
   the record for a reference row.
2. Delete the whole `{decoded.collapsed.length > 0 && ( … )}` block at lines
   344-356. This removes the "Not expanded" list.
3. Keep the `collapsedReason` function. `segmentAria` still calls it for an elided
   row. Do not change the `decoded` object either: `decoded.collapsed` becomes an
   unused property, which is not an error.

```tsx
{
  row.segments[0]?.kind === 'reference' && (
    <div className="storage-record" aria-hidden="true" data-testid="storage-record">
      <span className="storage-record-item">
        <span className="storage-record-name">{row.segments[0].span.path}</span>
        <span className="storage-record-type">{row.segments[0].span.typeLabel}</span>
        <span className="storage-record-note">
          {
            readReference(
              row.segments[0].span,
              runtime?.wordsBySlot.get(row.slot.toString()) ?? null,
            ).sentence
          }
        </span>
        {(() => {
          const seen = runtime?.derivedCountByBase.get(row.segments[0].span.path);
          return seen !== undefined && seen > 0 ? (
            <span className="ss-measured">{`${seen} entr${seen === 1 ? 'y' : 'ies'} seen`}</span>
          ) : null;
        })()}
      </span>
    </div>
  );
}
```

Also update the grid caption (line ~338) so the hatch sentence stays accurate and
the new row kinds are explained:

```tsx
<p data-testid="byte-direction-legend" className="storage-caption">
  Byte direction: offset 0 is the least-significant (rightmost) byte of each slot; byte 31 is
  leftmost. Fields pack upward from the least significant byte, so a row reads exactly as the word
  does in the EVM — hatched cells are unused padding the compiler left behind. A full-width outlined
  row is a slot a reference type reserves; amber in it is a value the machine was observed to put
  there.
</p>
```

- [ ] **Step 6: Style the new rows**

In `apps/web/src/app/app.css`, after the `.storage-gap` rule (~line 1261):

```css
/* A reserved slot is not padding, so it never takes the hatch. Graphite while
   only the compiler has spoken; the amber inside it is the measured word. */
.storage-cell.is-reference {
  border: 1px solid var(--ss-color-border-strong);
  background: var(--ss-color-chip-bg);
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding-inline: 0.5rem;
  overflow: hidden;
}

.storage-cell.is-reference .storage-reference-eyebrow {
  color: var(--ss-color-fg-muted);
  font-size: var(--ss-font-size-micro);
  letter-spacing: var(--ss-tracking-label);
  text-transform: uppercase;
  white-space: nowrap;
}

/* solc never writes a mapping head: a value here is a finding, not a reading. */
.storage-cell.is-reference.is-anomaly {
  border-color: var(--ss-color-warning);
}

.storage-cell.is-elided {
  border: 1px dashed var(--ss-color-border-strong);
  background: transparent;
  color: var(--ss-color-fg-muted);
  display: flex;
  align-items: center;
  padding-inline: 0.5rem;
}

.storage-record-note {
  color: var(--ss-color-fg-muted);
}
```

Every token used above already exists in `packages/ui/src/tokens.css`:
`--ss-color-border-strong` (line 32), `--ss-color-chip-bg` (67),
`--ss-color-fg-muted` (27 — the caption/rail ink, measured at 4.99:1),
`--ss-color-warning` (48), `--ss-font-size-micro` (100),
`--ss-tracking-label` (98). Add no new tokens for this feature.

- [ ] **Step 7: Run the storage e2e suite**

Run: `pnpm --filter @slotscope/web exec playwright test e2e/storage.spec.ts`
Expected: PASS. This includes the existing roving-focus, ruler, pin, 200%-zoom and
axe tests. A roving-focus failure means the arrow keys cannot reach the new
full-width cells. Fix the rendering. Do not change the focus assertions.

- [ ] **Step 8: Run the execute e2e suite**

Run: `pnpm --filter @slotscope/web exec playwright test e2e/execute.spec.ts`
Expected: PASS.

- [ ] **Step 9: Document the honest limit and the release note**

In `docs/limitations-v1.0.md`, next to the existing storage bullets, add:

```markdown
- Reserved-slot values in the storage grid are the last words _observed_ in the
  current trace, not post-revert final state: a write inside a frame that later
  reverted still shows. The row says "last observed", never "final".
```

In `CHANGELOG.md`, add a `## [1.2.0] — unreleased` section above `## [1.1.0]`:

```markdown
## [1.2.0] — unreleased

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
  compiler output instead of by parsing display labels.
- The "Not expanded" prose list is retired; its teaching copy moved onto the rows
  and the per-slot record.
```

- [ ] **Step 10: Run the delivery gate**

```bash
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:unit && pnpm fixtures:verify && pnpm build && pnpm build:check
```

Expected: PASS. `fixtures:verify` must report no drift. This feature changes no
golden file. Drift therefore means that an earlier step changed the fixture corpus
by mistake. Find that change and revert it.

- [ ] **Step 11: Commit and open the PR (only with the owner's approval)**

```bash
git add apps/web/src/storage/StorageGrid.tsx apps/web/src/app/app.css \
  apps/web/e2e/storage.spec.ts apps/web/e2e/execute.spec.ts \
  docs/limitations-v1.0.md CHANGELOG.md
git commit -m "feat(web): render reserved reference slots with their observed values"
bd close slotscope-zvd.4 slotscope-zvd
git push -u origin feat/reserved-reference-slots
gh pr create --title "Reserved reference slots in the storage grid" --body "$(cat <<'BODY'
Implements docs/design/reserved-slots-v1.2.md (beads slotscope-zvd.1-.4).

The grid no longer skips the slot a mapping, dynamic array, bytes or string
reserves: each gets its own labeled row, rows are gapless by construction, and a
reserved row shows the word the machine was observed to put there.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
BODY
)"
```

`master` is protected: the PR must pass all five CI jobs (quality, unit-fixtures,
build, browser, release-verify) before merge.

---

### Task 5: Show reference types in the default editor source

**Bead:** `slotscope-zvd.5`

The editor seeds its document from the golden fixture: `App.tsx:16` imports
`@slotscope/fixtures/contracts/PackedInheritance.sol?raw`. That contract declares
no mapping, no dynamic array and no string. A first-time visitor therefore sees no
reserved row until they write their own contract. Add the three reference types to
the fixture, and add a constructor that fills two of them.

This is the one deliberate golden change in this feature. Appending variables after
`derivedTail` is safe: every existing assertion in
`packages/fixtures/src/fixtures.test.ts` and `apps/web/e2e/storage.spec.ts` covers
slots 0 to 4 only, and the new variables take slots 5, 6 and 7.

**Files:**

- Modify: `packages/fixtures/contracts/PackedInheritance.sol` (append to the tail)
- Regenerate: `packages/fixtures/manifests/PackedInheritance.json`
- Regenerate: `packages/fixtures/expected/PackedInheritance.extract.json`
- Modify: `apps/web/e2e/storage.spec.ts` (one new test)

**Interfaces:**

- Consumes: the rendering from Task 4. No new module API.
- Produces: a default document that shows three reserved rows on first compile.

- [ ] **Step 1: Claim the bead**

```bash
bd update slotscope-zvd.5 --claim
```

- [ ] **Step 2: Write the failing test**

Add this test to `apps/web/e2e/storage.spec.ts`. It reuses the existing
`compileFixture` helper, which loads `/` and compiles the default document.

```ts
test('the default source shows its reserved slots, then their values on deploy', async ({
  page,
}) => {
  await compileFixture(page);
  const grid = page.getByRole('grid', { name: 'Storage layout' });

  // Slots 0..4 keep their existing meaning; 5..7 are the new reference heads.
  const reserved = grid.locator('[data-testid="storage-reference"]');
  await expect(reserved).toHaveCount(3);
  await expect(reserved.nth(0)).toContainText('balances');
  await expect(reserved.nth(0)).toContainText('RESERVED · mapping');
  await expect(reserved.nth(1)).toContainText('history');
  await expect(reserved.nth(2)).toContainText('note');
  await expect(grid.getByText('slot 7', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Deploy locally' }).click();
  await expect(reserved.nth(1)).toContainText('length = 1', { timeout: 60_000 });
  await expect(reserved.nth(2)).toContainText('"slotscope"');
  // solc never writes a mapping head, so it stays blank.
  await expect(reserved.nth(0)).not.toContainText('0x');
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm --filter @slotscope/web exec playwright test e2e/storage.spec.ts -g "default source"`
Expected: FAIL — the default contract declares no reference type, so the grid shows
zero reserved rows.

- [ ] **Step 4: Add the three reference types and a constructor**

In `packages/fixtures/contracts/PackedInheritance.sol`, add these lines after
`uint32 internal derivedTail; // slot 4, bytes 0..3`:

```solidity
    mapping(address => uint256) internal balances; // reference head: slot 5
    uint256[] internal history; // length in slot 6, elements at keccak(6)
    string internal note; // short form: length AND data in slot 7

    /// @notice Writes the two heads that can hold a value, so a deploy shows
    /// them measured. A mapping head is left alone: solc never writes one.
    constructor() {
        history.push(7);
        note = "slotscope";
    }
```

Keep the existing `positionValue` function unchanged.

- [ ] **Step 5: Regenerate the goldens and read the diff**

```bash
node scripts/verify-fixtures.ts --update
```

The command prints a semantic diff. Read it. Two hashes must change:
`sourceHash` and `expectedLayoutHash`. The layout must gain exactly three entries:
`balances` at slot 5, `history` at slot 6, and `note` at slot 7. Stop and report if
the diff shows any other change — for example a moved slot for an existing
variable, or a changed `expectedInstructionHash`. A moved slot means the append
landed in the wrong place.

- [ ] **Step 6: Run the fixture gates**

Run: `pnpm test:unit && pnpm fixtures:verify`
Expected: PASS. `pnpm test:unit` includes the Forge 1.5.1 cross-check, which must
still agree with solc on every storage position.

- [ ] **Step 7: Run the whole browser suite**

Run: `pnpm test:e2e`
Expected: PASS. Every spec that compiles the default document is in scope here:
`storage.spec.ts`, `compile.spec.ts`, `editor.spec.ts`, `relations.spec.ts`,
`palette.spec.ts`, `sharing.spec.ts` and `execute.spec.ts`. A failure that names a
slot number or a contract name means the append changed something it should not
have.

- [ ] **Step 8: Commit (only with the owner's approval)**

```bash
git add packages/fixtures/contracts/PackedInheritance.sol \
  packages/fixtures/manifests/PackedInheritance.json \
  packages/fixtures/expected/PackedInheritance.extract.json \
  apps/web/e2e/storage.spec.ts
git commit -m "feat(fixtures): show reference types in the default editor source"
bd close slotscope-zvd.5
```

---

### Task 6: Make the editor tooltips readable

**Bead:** `slotscope-73y`

`apps/web/src/app/app.css` themes `.cm-editor`, `.cm-gutters` and `.cm-line`. It
has no rule for `.cm-tooltip`, `.cm-diagnostic` or `.cm-panels`. `SourceEditor.tsx`
enables `lintGutter()` and `lintKeymap` at lines 199 and 204, which produce
diagnostic tooltips. It also enables `searchKeymap`, which produces the Ctrl-F
panel. Those widgets therefore keep CodeMirror's built-in light background while
they inherit the app's light text. The result is bright text on a bright
background.

This task is independent of Tasks 1 to 5. Run it in any order.

**Files:**

- Modify: `apps/web/src/app/app.css` (add rules after the `.cm-line` rules, ~line 952)
- Modify: `apps/web/e2e/editor.spec.ts` (one new test)

**Interfaces:**

- Consumes: nothing. Produces: nothing. This task changes only styles and one test.

- [ ] **Step 1: Claim the bead**

```bash
bd update slotscope-73y --claim
```

- [ ] **Step 2: Write the failing test**

Add this test to `apps/web/e2e/editor.spec.ts`:

```ts
test('a diagnostic tooltip is readable and axe-clean', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[role="status"]')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  // A missing semicolon gives solc something to complain about.
  await page.locator('.cm-content').fill('pragma solidity 0.8.36;\ncontract Bad { uint256 x = 1 }');
  await page.getByRole('button', { name: 'Compile' }).click();

  const marker = page.locator('.cm-lint-marker-error').first();
  await expect(marker).toBeVisible({ timeout: 60_000 });
  await marker.hover();

  const tooltip = page.locator('.cm-tooltip-lint');
  await expect(tooltip).toBeVisible();
  // The theme must apply: a themed tooltip is never on CodeMirror's default light
  // background (#f5f5f5 / rgb(245, 245, 245)).
  await expect(tooltip).toHaveCSS('background-color', 'rgb(35, 32, 32)');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});
```

`AxeBuilder` is already imported at the top of this spec file. If it is not, add
`import AxeBuilder from '@axe-core/playwright';`.

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm --filter @slotscope/web exec playwright test e2e/editor.spec.ts -g "diagnostic tooltip"`
Expected: FAIL on the `background-color` assertion. The received value is
CodeMirror's default light background. An axe `color-contrast` violation may also
appear.

- [ ] **Step 4: Theme every floating CodeMirror widget**

Add these rules to `apps/web/src/app/app.css`, after the `.cm-line.ss-spine-c`
rule at ~line 952:

```css
/* CodeMirror ships light-theme widgets. This app is dark, so an unthemed widget
   renders bright text on a bright background. Theme all of them, not only the
   ones currently reachable: enabling one more extension must not reintroduce
   the bug. */
.cm-tooltip {
  background: var(--ss-color-raised);
  border: 1px solid var(--ss-color-border-strong);
  border-radius: 2px;
  box-shadow: none;
  color: var(--ss-color-fg);
}

.cm-tooltip .cm-tooltip-arrow::before {
  border-top-color: var(--ss-color-border-strong);
  border-bottom-color: var(--ss-color-border-strong);
}

.cm-tooltip .cm-tooltip-arrow::after {
  border-top-color: var(--ss-color-raised);
  border-bottom-color: var(--ss-color-raised);
}

.cm-tooltip-lint {
  font-size: var(--ss-font-size-micro);
  max-width: 32rem;
  padding: 0;
}

.cm-diagnostic {
  border-left: 3px solid var(--ss-color-border-strong);
  color: var(--ss-color-fg);
  padding: 0.35rem 0.6rem;
}

.cm-diagnostic-error {
  border-left-color: var(--ss-color-error);
}

.cm-diagnostic-warning {
  border-left-color: var(--ss-color-warning);
}

.cm-diagnostic-info {
  border-left-color: var(--ss-color-label);
}

.cm-diagnosticAction {
  background: var(--ss-color-surface);
  border: 1px solid var(--ss-color-border-strong);
  color: var(--ss-color-fg);
}

/* The Ctrl-F panel and its controls. */
.cm-panels {
  background: var(--ss-color-raised);
  border-color: var(--ss-color-border-strong);
  color: var(--ss-color-fg);
}

.cm-panels-bottom {
  border-top: 1px solid var(--ss-color-border-strong);
}

.cm-panels-top {
  border-bottom: 1px solid var(--ss-color-border-strong);
}

.cm-textfield {
  background: var(--ss-color-surface);
  border: 1px solid var(--ss-color-border-strong);
  color: var(--ss-color-fg);
}

.cm-button {
  background: var(--ss-color-raised);
  background-image: none;
  border: 1px solid var(--ss-color-border-strong);
  color: var(--ss-color-fg);
}

@media (forced-colors: active) {
  .cm-tooltip,
  .cm-panels,
  .cm-textfield,
  .cm-button {
    border: 1px solid CanvasText;
  }
}
```

Every token above already exists in `packages/ui/src/tokens.css`:
`--ss-color-raised` (22), `--ss-color-surface` (20), `--ss-color-fg` (25),
`--ss-color-label` (26), `--ss-color-error` (46), `--ss-color-warning` (48),
`--ss-color-border-strong` (32), `--ss-font-size-micro` (100).

- [ ] **Step 5: Run the test to verify it passes**

Run: `pnpm --filter @slotscope/web exec playwright test e2e/editor.spec.ts`
Expected: PASS, including the existing editor tests.

- [ ] **Step 6: Check the search panel by hand**

The axe gate covers the tooltip. Check the panel yourself, because no test opens
it. Run `pnpm dev`, press Ctrl-F in the editor, and confirm three things: the panel
background is dark, the input text is readable, and the buttons have a visible
border.

- [ ] **Step 7: Run the full gate**

Run: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test:unit`
Expected: PASS.

- [ ] **Step 8: Commit (only with the owner's approval)**

```bash
git add apps/web/src/app/app.css apps/web/e2e/editor.spec.ts
git commit -m "fix(web): theme CodeMirror tooltips and panels for the dark instrument"
bd close slotscope-73y
```

---

## Notes for the implementer

- **Where the facts live.** `packages/layout` decodes the layout.
  `packages/semantics` names slots and decodes values. `apps/web` composes the two.
  Solidity knowledge in `apps/web` usually belongs in `semantics`. A display
  choice is the exception: put it in `referenceValue.ts`.
- **A mapping head always holds zero.** solc writes no value to it. The row
  therefore shows a nonzero word as an anomaly, not as a value. A normal value
  display would teach the reader something false.
- **`slot` and `endSlot` are bigint.** Do not convert them with `Number()` for
  arithmetic. Do not convert them with `Number()` for comparison. A
  materialization-limit span can exceed `Number.MAX_SAFE_INTEGER`.
- **A keccak-derived slot must never become a grid row.** `buildRows` takes its
  claims only from the compiled layout: the value cells and the collapsed spans.
  It never reads `runtimeView`. Keep it that way. A mapping entry sits at
  `keccak(key ‖ slot)`. That number is near 2^256. A row for it would therefore
  claim a position next to slot 4 that it does not have. It would also force an
  elided range about 10^76 slots wide. The runtime panels below the grid already
  name these slots: `RuntimeStorage` names each entry, and `LiveStorageStrip`
  shows one band for each touched slot.
- **The `N entries seen` chip needs matching names.** The chip reads
  `derivedCountByBase.get(span.path)`. `baseVariable` holds the layout label of a
  top-level variable. The two names match for `balances`. They do not match for a
  mapping inside a struct, such as `s.m`. The chip is therefore absent for a
  struct member. Do not repair this by matching a name prefix: this codebase
  forbids that kind of guess. Bead `slotscope-xu8` covers the correct fix.
- **Do not change these four things:** the collapse policy of
  `decodeStorageLayout`, the limits of `decodeStorageLayout`, the keccak grounding
  in `packages/semantics/src/chains.ts`, and any file in
  `packages/fixtures/expected/`.
