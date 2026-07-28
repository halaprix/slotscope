import type {
  RawStorageLayout,
  ReasoningNode,
  ResolvedValue,
  SemanticResolution,
  StorageAccessObservation,
  TraceObservations,
} from '@slotscope/domain';
import { LayoutDecodeError, decodeStorageLayout } from '@slotscope/layout';
import { resolveDerivedSlot, resolveInferred, resolveReferenceBaseSlot } from './chains.ts';
import type { StorageValueCell } from '@slotscope/domain';

/** Slice a 32-byte word: byte offset 0 is the least-significant (rightmost). */
export function sliceWord(wordHex64: string, byteOffset: number, byteLength: number): string {
  const padded = wordHex64.padStart(64, '0');
  const start = 64 - 2 * (byteOffset + byteLength);
  return padded.slice(start, start + 2 * byteLength);
}

const TWO_POW = (bits: bigint) => 1n << bits;

/** Human display for a typed slice (mirrors the ABI decoder's conventions). */
export function displayTypedValue(typeLabel: string, sliceHex: string): string {
  const value = BigInt(`0x${sliceHex === '' ? '0' : sliceHex}`);
  if (typeLabel.startsWith('uint')) return value.toString(10);
  if (typeLabel.startsWith('int')) {
    const bits = BigInt(sliceHex.length * 4);
    const signed = value >= TWO_POW(bits - 1n) ? value - TWO_POW(bits) : value;
    return signed.toString(10);
  }
  if (typeLabel === 'bool') return value === 0n ? 'false' : 'true';
  if (typeLabel === 'address' || typeLabel.startsWith('contract '))
    return `0x${sliceHex.slice(-40)}`;
  if (typeLabel.startsWith('enum ')) return value.toString(10);
  return `0x${sliceHex}`;
}

export interface StaticLayoutIndex {
  /** slot (decimal string) → materialized value cells in that slot. */
  readonly cellsBySlot: ReadonlyMap<string, readonly StorageValueCell[]>;
  /** Top-level variable path → its base slot and type id (for chains, S2). */
  readonly variableBaseSlots: ReadonlyMap<string, { slot: bigint; typeId: string }>;
  readonly types: NonNullable<RawStorageLayout['types']> | null;
}

/** Build the static index once per layout; resolution stays pure per access. */
export function buildStaticIndex(layout: RawStorageLayout | null): StaticLayoutIndex {
  const cellsBySlot = new Map<string, StorageValueCell[]>();
  const variableBaseSlots = new Map<string, { slot: bigint; typeId: string }>();
  if (layout === null) return { cellsBySlot, variableBaseSlots, types: null };
  try {
    const model = decodeStorageLayout(layout, () => null);
    for (const item of model.items) {
      if (item.kind !== 'value') continue;
      const key = item.slot.toString();
      const cells = cellsBySlot.get(key);
      if (cells === undefined) cellsBySlot.set(key, [item]);
      else cells.push(item);
    }
  } catch (error) {
    if (!(error instanceof LayoutDecodeError)) throw error;
    // A malformed layout resolves nothing; accesses degrade to unresolved.
  }
  for (const entry of layout.storage) {
    variableBaseSlots.set(entry.label, { slot: BigInt(entry.slot), typeId: entry.type });
  }
  return { cellsBySlot, variableBaseSlots, types: layout.types ?? null };
}

function decodeCells(cells: readonly StorageValueCell[], valueHex: string | null): ResolvedValue[] {
  if (valueHex === null) return [];
  return cells.map((cell) => ({
    path: cell.path,
    typeLabel: cell.typeLabel,
    display: displayTypedValue(
      cell.typeLabel,
      sliceWord(valueHex, cell.byteOffset, cell.byteLength),
    ),
  }));
}

export function resolveDirectSlot(
  access: StorageAccessObservation,
  index: StaticLayoutIndex,
): SemanticResolution | null {
  const slot = BigInt(`0x${access.slotHex}`);
  const cells = index.cellsBySlot.get(slot.toString());
  if (cells === undefined || cells.length === 0) return null;
  const label =
    cells.length === 1
      ? cells[0]!.path
      : `slot ${slot} (packed: ${cells.map((cell) => cell.path).join(', ')})`;
  const reasoning: ReasoningNode[] = [
    {
      fact: `slot ${slot} is in the static layout: ${cells.map((cell) => cell.path).join(', ')}`,
      depth: 0,
    },
    ...cells.map((cell) => ({
      fact: `${cell.path} occupies bytes ${cell.byteOffset}–${
        cell.byteOffset + cell.byteLength - 1
      } (${cell.typeLabel})`,
      depth: 1,
    })),
  ];
  return {
    accessId: `step-${access.stepIndex}`,
    stepIndex: access.stepIndex,
    kind: access.kind,
    status: 'exact',
    label,
    decodedValues: decodeCells(cells, access.valueHex),
    reasoning,
    baseVariable: cells[0]!.path.split(/[.[]/)[0] ?? null,
    accessCostNote: null,
    migration: null,
  };
}

export function unresolved(access: StorageAccessObservation): SemanticResolution {
  return {
    accessId: `step-${access.stepIndex}`,
    stepIndex: access.stepIndex,
    kind: access.kind,
    status: 'unresolved',
    label: null,
    decodedValues: [],
    reasoning: [
      {
        fact: `no grounded derivation for slot 0x${access.slotHex.replace(/^0+(?=.)/, '')}`,
        depth: 0,
      },
    ],
    baseVariable: null,
    accessCostNote: null,
    migration: null,
  };
}

/**
 * Resolve every storage access in the trace. Pure and deterministic; the
 * observations are never mutated. S1 resolves static slots; keccak chains,
 * strings, and cost facts layer on in S2/S3.
 */
export function resolveAccesses(
  observations: TraceObservations,
  layout: RawStorageLayout | null,
): SemanticResolution[] {
  const index = buildStaticIndex(layout);
  return observations.storage.map(
    (access) =>
      resolveDirectSlot(access, index) ??
      resolveReferenceBaseSlot(access, index) ??
      resolveDerivedSlot(access, index, observations) ??
      resolveInferred(access) ??
      unresolved(access),
  );
}
