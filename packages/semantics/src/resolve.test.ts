import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RawStorageLayout, StorageAccessObservation } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { displayTypedValue, resolveAccesses, sliceWord } from './resolve.ts';

const fixturesRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures');

function fixtureLayout(): RawStorageLayout {
  const extract = JSON.parse(
    readFileSync(join(fixturesRoot, 'expected', 'PackedInheritance.extract.json'), 'utf8'),
  ) as { contracts: Record<string, { storageLayout: RawStorageLayout }> };
  return extract.contracts['Main.sol:PackedInheritance']!.storageLayout;
}

function access(
  slotHex: string,
  valueHex: string | null,
  kind: StorageAccessObservation['kind'] = 'sstore',
): StorageAccessObservation {
  return {
    stepIndex: 7,
    kind,
    slotHex: slotHex.padStart(64, '0'),
    valueHex,
    cold: true,
    slotExpr: { kind: 'unknown' },
  };
}

describe('word slicing and typed display (S1)', () => {
  it('slices with byte 0 as the least-significant byte', () => {
    const word = '00'.repeat(28) + 'aabbccdd';
    expect(sliceWord(word, 0, 1)).toBe('dd');
    expect(sliceWord(word, 3, 1)).toBe('aa');
    expect(sliceWord(word, 0, 4)).toBe('aabbccdd');
  });

  it('displays typed values like the ABI decoder', () => {
    expect(displayTypedValue('uint128', '2a')).toBe('42');
    expect(displayTypedValue('int8', 'ff')).toBe('-1');
    expect(displayTypedValue('bool', '01')).toBe('true');
    expect(displayTypedValue('address', 'de'.repeat(20))).toBe(`0x${'de'.repeat(20)}`);
    expect(displayTypedValue('bytes4', 'deadbeef')).toBe('0xdeadbeef');
  });
});

describe('direct-slot resolution on the public fixture (S1)', () => {
  const layout = fixtureLayout();

  it('resolves the packed slot 0 to all four cells with decoded values', () => {
    // byte 31..29 unused | byte 28 flag=1 | 27..24 counter=7 | 23..16 stamp=0x1234 | 15..0 value=42
    const word =
      '000000' + '01' + '00000007' + '0000000000001234' + 42n.toString(16).padStart(32, '0');
    const [resolution] = resolveAccesses({ keccak: [], storage: [access('0', word)] }, layout);
    expect(resolution!.status).toBe('exact');
    expect(resolution!.label).toContain('packed');
    expect(resolution!.decodedValues).toEqual([
      { path: 'baseAValue', typeLabel: 'uint128', display: '42' },
      { path: 'baseAStamp', typeLabel: 'uint64', display: '4660' },
      { path: 'baseBCounter', typeLabel: 'uint32', display: '7' },
      { path: 'baseBFlag', typeLabel: 'bool', display: 'true' },
    ]);
    expect(resolution!.reasoning[0]!.fact).toContain('static layout');
    expect(resolution!.baseVariable).toBe('baseAValue');
    expect(resolution!.accessId).toBe('step-7');
  });

  it('resolves struct member slots through the decoded layout paths', () => {
    const word = 9n.toString(16).padStart(64, '0');
    const [resolution] = resolveAccesses({ keccak: [], storage: [access('1', word)] }, layout);
    expect(resolution!.status).toBe('exact');
    expect(resolution!.decodedValues.map((value) => value.path)).toEqual([
      'position.amount',
      'position.openedAt',
      'position.active',
    ]);
  });

  it('reads without a derivable value still resolve, with no decoded values', () => {
    const [resolution] = resolveAccesses(
      { keccak: [], storage: [access('4', null, 'sload')] },
      layout,
    );
    expect(resolution!.status).toBe('exact');
    expect(resolution!.label).toBe('derivedTail');
    expect(resolution!.decodedValues).toEqual([]);
  });

  it('marks unknown slots unresolved with the raw slot in the reasoning', () => {
    const [resolution] = resolveAccesses({ keccak: [], storage: [access('63', 'ff')] }, layout);
    expect(resolution!.status).toBe('unresolved');
    expect(resolution!.label).toBeNull();
    expect(resolution!.reasoning[0]!.fact).toContain('0x63');
  });

  it('degrades to unresolved without a layout instead of guessing', () => {
    const [resolution] = resolveAccesses({ keccak: [], storage: [access('0', 'ff')] }, null);
    expect(resolution!.status).toBe('unresolved');
  });
});

describe('codex-review honesty guards (S7)', () => {
  const layout = fixtureLayout();

  it('never gives transient accesses persistent-layout names', () => {
    const word = 1n.toString(16).padStart(64, '0');
    const [resolution] = resolveAccesses(
      { keccak: [], storage: [access('0', word, 'tstore')] },
      layout,
    );
    expect(resolution!.status).toBe('unresolved');
    expect(resolution!.label).toBeNull();
    expect(resolution!.reasoning[0]!.fact).toContain('transient storage');
    // The cost fact still applies.
    expect(resolution!.accessCostNote).toBe('transient · 100 gas');
  });

  it('never resolves nested-frame accesses against the outer layout', () => {
    const word = 1n.toString(16).padStart(64, '0');
    const [resolution] = resolveAccesses(
      { keccak: [], storage: [access('0', word)] },
      layout,
      { resolvableSteps: new Set([999]) }, // access step 7 is NOT resolvable
    );
    expect(resolution!.status).toBe('unresolved');
    expect(resolution!.reasoning[0]!.fact).toContain('nested call frame');
  });
});
