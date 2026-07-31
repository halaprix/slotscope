import type {
  RawStorageLayout,
  ReasoningNode,
  ResolvedValue,
  SemanticResolution,
  StorageAccessObservation,
  TraceObservations,
} from '@slotscope/domain';
import { LayoutDecodeError, decodeStorageLayout, groupCellsBySlot } from '@slotscope/layout';
import { resolveDerivedSlot, resolveInferred, resolveReferenceBaseSlot } from './chains.ts';
import { accessCostNote, decodeStringSlot } from './strings.ts';
import type { StorageValueCell } from '@slotscope/domain';
import { padWord, trimHexZeros, wordToBigInt } from '@slotscope/domain';
import { resolution } from './resolution.ts';

/** Slice a 32-byte word: byte offset 0 is the least-significant (rightmost). */
export function sliceWord(wordHex64: string, byteOffset: number, byteLength: number): string {
  const padded = padWord(wordHex64);
  const start = 64 - 2 * (byteOffset + byteLength);
  return padded.slice(start, start + 2 * byteLength);
}

const TWO_POW = (bits: bigint) => 1n << bits;

/** Human display for a typed slice (mirrors the ABI decoder's conventions). */
export function displayTypedValue(typeLabel: string, sliceHex: string): string {
  const value = wordToBigInt(sliceHex);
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
    for (const [key, cells] of groupCellsBySlot(model.items)) cellsBySlot.set(key, cells);
    // Reference heads nested inside a struct or an array element are not
    // top-level layout entries, so `layout.storage` alone cannot name them and
    // their keccak chains resolve as unresolved. The decoded model carries
    // every one of them with its exact base slot and dotted path.
    for (const item of model.items) {
      if (item.kind !== 'collapsed' || item.encoding === 'inplace') continue;
      variableBaseSlots.set(item.path, { slot: item.startSlot, typeId: item.typeId });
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
  return resolution(access, {
    status: 'exact',
    label,
    decodedValues: decodeCells(cells, access.valueHex),
    reasoning,
    baseVariable: cells[0]!.path.split(/[.[]/)[0] ?? null,
  });
}

export function unresolved(access: StorageAccessObservation): SemanticResolution {
  // Roadmap: unresolved accesses still show the raw slot and value.
  return resolution(access, {
    status: 'unresolved',
    decodedValues:
      access.valueHex === null
        ? []
        : [{ path: 'raw value', typeLabel: 'bytes32', display: `0x${access.valueHex}` }],
    reasoning: [
      {
        fact: `no grounded derivation for slot 0x${trimHexZeros(access.slotHex)}`,
        depth: 0,
      },
    ],
  });
}

/**
 * Resolve every storage access in the trace. Pure and deterministic; the
 * observations are never mutated. S1 resolves static slots; keccak chains,
 * strings, and cost facts layer on in S2/S3.
 */
export interface ResolveOptions {
  /**
   * Steps whose accesses may be resolved against this layout (the outer
   * call frame). Accesses outside the set touch ANOTHER contract's storage
   * and must never receive this contract's names (cross-frame honesty).
   * Omit to resolve everything (single-frame traces).
   */
  readonly resolvableSteps?: ReadonlySet<number>;
  /**
   * solc `transientStorageLayout`. Transient storage is a SEPARATE address
   * space numbered from 0, so it gets its own index and is never consulted for
   * a persistent access, nor the persistent index for a transient one.
   */
  readonly transientLayout?: RawStorageLayout | null;
}

/** Transient storage has its own layout, which v0.5 does not request. */
function transientUnresolved(access: StorageAccessObservation): SemanticResolution {
  return {
    ...unresolved(access),
    reasoning: [
      {
        fact: 'transient storage (TLOAD/TSTORE): the persistent layout does not apply, and this contract declares no transient layout to name it with',
        depth: 0,
      },
    ],
  };
}

function nestedFrameUnresolved(access: StorageAccessObservation): SemanticResolution {
  return {
    ...unresolved(access),
    reasoning: [
      {
        fact: "access occurred in a nested call frame — it touches another contract's storage; cross-frame resolution is out of v0.5 scope",
        depth: 0,
      },
    ],
  };
}

export function resolveAccesses(
  observations: TraceObservations,
  layout: RawStorageLayout | null,
  options?: ResolveOptions,
): SemanticResolution[] {
  const index = buildStaticIndex(layout);
  const transientIndex =
    options?.transientLayout != null ? buildStaticIndex(options.transientLayout) : null;
  // Keyed by space + slot, never slot alone: persistent and transient storage
  // are separate address spaces that both number from 0, so a bare slotHex
  // key would let a persistent word leak in as a transient access's "previous
  // value" (and vice versa) whenever the two spaces touch the same slot.
  const lastValueBySlot = new Map<string, string>();
  function historyKey(access: StorageAccessObservation): string {
    const space = access.kind === 'tload' || access.kind === 'tstore' ? 't' : 'p';
    return `${space}:${access.slotHex}`;
  }
  const resolvable = options?.resolvableSteps ?? null;
  // Only outer-frame keccaks may ground derivations: a child frame's hashes
  // must never name this contract's slots.
  const groundable: TraceObservations =
    resolvable === null
      ? observations
      : {
          keccak: observations.keccak.filter((k) => resolvable.has(k.stepIndex)),
          storage: observations.storage,
        };
  return observations.storage.map((access) => {
    let resolution: SemanticResolution;
    if (resolvable !== null && !resolvable.has(access.stepIndex)) {
      resolution = nestedFrameUnresolved(access);
    } else if (access.kind === 'tload' || access.kind === 'tstore') {
      // Transient reference types do not exist in Solidity, so a transient
      // access either lands on a declared slot exactly or stays unresolved.
      // No keccak grounding is attempted, and never the persistent index.
      resolution =
        transientIndex === null
          ? transientUnresolved(access)
          : (resolveDirectSlot(access, transientIndex) ?? transientUnresolved(access));
    } else {
      resolution =
        resolveDirectSlot(access, index) ??
        resolveReferenceBaseSlot(access, index) ??
        resolveDerivedSlot(access, index, groundable) ??
        resolveInferred(access, groundable) ??
        unresolved(access);
    }
    resolution = annotateStringForms(
      resolution,
      access,
      index,
      lastValueBySlot.get(historyKey(access)) ?? null,
    );
    resolution = {
      ...resolution,
      accessCostNote: accessCostNote(access.kind, access.cold),
      previousValueHex: lastValueBySlot.get(historyKey(access)) ?? null,
    };
    if (access.valueHex !== null) lastValueBySlot.set(historyKey(access), access.valueHex);
    return resolution;
  });
}

/**
 * String/bytes base slots decode their storage form; a write flipping the
 * form is a migration (short in-slot ↔ long derived storage).
 */
function annotateStringForms(
  resolution: SemanticResolution,
  access: StorageAccessObservation,
  index: StaticLayoutIndex,
  previousValueHex: string | null,
): SemanticResolution {
  if (resolution.baseVariable === null || access.valueHex === null) return resolution;
  const base = index.variableBaseSlots.get(resolution.baseVariable);
  if (base === undefined) return resolution;
  const type = index.types?.[base.typeId];
  if (type?.encoding !== 'bytes') return resolution;
  if (BigInt(`0x${access.slotHex}`) !== base.slot) return resolution;

  const isString = type.label?.startsWith('string') === true;
  const form = decodeStringSlot(access.valueHex, isString);
  const display =
    form.form === 'invalid'
      ? `non-canonical string encoding (0x${access.valueHex}) — possibly assembly-written`
      : form.form === 'short'
        ? `${form.text !== null ? JSON.stringify(form.text) + ' ' : ''}(short form, ${form.byteLength} bytes in-slot)`
        : `length ${form.byteLength} (long form; data at keccak(slot))`;
  const reasoning = [
    ...resolution.reasoning,
    {
      fact:
        form.form === 'invalid'
          ? 'the slot value is not a canonical Solidity string encoding; no form or migration claim is made'
          : form.form === 'short'
            ? `low byte is even → short form: ${form.byteLength} bytes stored in the slot itself`
            : `low byte is odd → long form: 2·len+1 marker; data lives at keccak(base slot)`,
      depth: 1,
    },
  ];
  let migration: SemanticResolution['migration'] = null;
  if (access.kind === 'sstore' && previousValueHex !== null && form.form !== 'invalid') {
    const previous = decodeStringSlot(previousValueHex, isString);
    if (previous.form !== 'invalid' && previous.form !== form.form) {
      migration = form.form === 'long' ? 'to-long' : 'to-short';
      reasoning.push({
        fact: `this write migrates the value ${
          migration === 'to-long'
            ? 'from in-slot short form to derived long storage'
            : 'from derived long storage back to in-slot short form'
        }`,
        depth: 0,
      });
    }
  }
  return {
    ...resolution,
    decodedValues: [
      {
        path: resolution.label ?? resolution.baseVariable,
        typeLabel: type.label ?? 'bytes',
        display,
      },
    ],
    reasoning,
    migration,
  };
}
