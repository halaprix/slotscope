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
