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

describe('address-space filter (v1.5)', () => {
  it('reads only the kinds belonging to the requested space', () => {
    const trace = {
      observations: {
        keccak: [],
        storage: [
          access(0, 'sstore', SLOT_1, `${'0'.repeat(63)}1`),
          access(1, 'tstore', SLOT_1, `${'0'.repeat(63)}2`),
        ],
      },
    };
    // Both spaces number from 0, so mixing kinds would put one space's word on
    // the other space's slot.
    expect(buildRuntimeView(trace, [], 9).wordsBySlot.get('1')).toBe(`${'0'.repeat(63)}1`);
    expect(buildRuntimeView(trace, [], 9, 'transient').wordsBySlot.get('1')).toBe(
      `${'0'.repeat(63)}2`,
    );
  });

  it('leaves the transient view empty when only persistent slots were touched', () => {
    const trace = {
      observations: { keccak: [], storage: [access(0, 'sstore', SLOT_1, `${'0'.repeat(63)}1`)] },
    };
    expect(buildRuntimeView(trace, [], 9, 'transient').wordsBySlot.size).toBe(0);
  });
});
