import type {
  RawStorageLayout,
  StaticLayoutItem,
  StaticStorageLayoutModel,
  StorageEncoding,
  StorageValueCell,
} from '@slotscope/domain';

export class LayoutDecodeError extends Error {
  readonly reason: 'missing-type' | 'cycle' | 'malformed';

  constructor(reason: 'missing-type' | 'cycle' | 'malformed', message: string) {
    super(message);
    this.name = 'LayoutDecodeError';
    this.reason = reason;
  }
}

export interface DecodeLimits {
  readonly maxSlots: number;
  readonly maxCells: number;
}

/** Materialization guard for untrusted input (plan rule 13). */
export const DEFAULT_LIMITS: DecodeLimits = { maxSlots: 256, maxCells: 4096 };

interface Budget {
  cells: number;
  slots: Set<string>;
}

/** Budget math happens in Number space; huge bigints saturate safely. */
function clampToBudget(count: bigint): number {
  return Number(count > 100_000n ? 100_000n : count);
}

const SLOT_BYTES = 32n;

/**
 * solc `storageLayout` → deterministic slot/cell model.
 *
 * Expansion uses only structural compiler fields (encoding, members, base,
 * numberOfBytes) and AST ids; descriptive labels are never parsed for
 * placement. Static-array lengths come from the compiler type id, never from
 * source text; anything that cannot be expanded confidently becomes an honest
 * collapsed span carrying its exact compiler-reported extent.
 */
export function decodeStorageLayout(
  raw: RawStorageLayout,
  declaringContractOf: (astId: number) => string | null,
  limits: DecodeLimits = DEFAULT_LIMITS,
): StaticStorageLayoutModel {
  const types = raw.types;
  if (types === null || types === undefined) {
    throw new LayoutDecodeError('malformed', 'storageLayout has no types table');
  }
  const items: StaticLayoutItem[] = [];
  const budget: Budget = { cells: 0, slots: new Set() };

  for (const entry of raw.storage) {
    const declaring = declaringContractOf(entry.astId);
    expand(
      entry.type,
      parseSlot(entry.slot, entry.label),
      entry.offset,
      entry.label,
      entry.astId,
      declaring,
      [],
    );
  }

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

  function pushCollapsed(
    reason: 'unsupported-encoding' | 'unsupported-length' | 'materialization-limit',
    site: CollapsedSite,
  ): void {
    items.push({ kind: 'collapsed', byteOffset: 0, ...site, reason });
  }

  function expand(
    typeId: string,
    slot: bigint,
    byteOffset: number,
    path: string,
    astId: number | null,
    declaring: string | null,
    stack: string[],
  ): void {
    const type = types![typeId];
    if (type === undefined) {
      throw new LayoutDecodeError(
        'missing-type',
        `${path}: type "${typeId}" is not in the types table`,
      );
    }
    if (stack.includes(typeId)) {
      throw new LayoutDecodeError('cycle', `${path}: cyclic type reference through "${typeId}"`);
    }
    const numberOfBytes = parseBigint(type.numberOfBytes, path);
    const encoding = normalizeEncoding(type.encoding);
    const typeLabel = type.label ?? typeId;

    if (encoding !== 'inplace') {
      pushCollapsed('unsupported-encoding', {
        path,
        typeId,
        typeLabel,
        startSlot: slot,
        byteOffset,
        numberOfBytes,
        encoding,
        declaringContract: declaring,
        astId,
      });
      return;
    }

    if (type.members !== undefined) {
      // Struct: members carry slot offsets relative to the struct start.
      for (const member of type.members) {
        expand(
          member.type,
          slot + parseSlot(member.slot, `${path}.${member.label}`),
          member.offset,
          `${path}.${member.label}`,
          member.astId,
          declaring,
          [...stack, typeId],
        );
      }
      return;
    }

    if (type.base !== undefined) {
      expandStaticArray(typeId, type.base, numberOfBytes, slot, path, astId, declaring, [
        ...stack,
        typeId,
      ]);
      return;
    }

    // Leaf value.
    if (numberOfBytes > SLOT_BYTES) {
      pushCollapsed('unsupported-encoding', {
        path,
        typeId,
        typeLabel,
        startSlot: slot,
        byteOffset,
        numberOfBytes,
        encoding,
        declaringContract: declaring,
        astId,
      });
      return;
    }
    pushCell({
      kind: 'value',
      path,
      typeId,
      typeLabel,
      slot,
      byteOffset,
      byteLength: Number(numberOfBytes),
      declaringContract: declaring,
      astId,
    });
  }

  function expandStaticArray(
    typeId: string,
    baseTypeId: string,
    numberOfBytes: bigint,
    startSlot: bigint,
    path: string,
    astId: number | null,
    declaring: string | null,
    stack: string[],
  ): void {
    const type = types![typeId];
    const typeLabel = type?.label ?? typeId;
    // Static-array length comes only from the compiler type id, e.g.
    // t_array(t_uint128)3_storage. An unparsable length collapses honestly.
    const lengthMatch = /\)(\d+)_storage$/.exec(typeId);
    const baseType = types![baseTypeId];
    if (baseType === undefined) {
      throw new LayoutDecodeError(
        'missing-type',
        `${path}: array base "${baseTypeId}" is not in the types table`,
      );
    }
    if (lengthMatch?.[1] === undefined) {
      pushCollapsed('unsupported-length', {
        path,
        typeId,
        typeLabel,
        startSlot,
        numberOfBytes,
        // Only an inplace static array reaches expandStaticArray.
        encoding: 'inplace',
        declaringContract: declaring,
        astId,
      });
      return;
    }
    const length = BigInt(lengthMatch[1]);
    const baseBytes = parseBigint(baseType.numberOfBytes, path);

    // Guard before materializing: a huge exact span collapses, never hangs.
    const projectedCells = budget.cells + clampToBudget(length);
    const projectedSlots = numberOfBytes / SLOT_BYTES + 1n;
    if (
      projectedCells > limits.maxCells ||
      budget.slots.size + clampToBudget(projectedSlots) > limits.maxSlots
    ) {
      pushCollapsed('materialization-limit', {
        path,
        typeId,
        typeLabel,
        startSlot,
        numberOfBytes,
        encoding: 'inplace',
        declaringContract: declaring,
        astId,
      });
      return;
    }

    if (baseBytes <= SLOT_BYTES) {
      const perSlot = SLOT_BYTES / baseBytes; // integer division: elements never straddle slots
      for (let i = 0n; i < length; i += 1n) {
        expand(
          baseTypeId,
          startSlot + i / perSlot,
          Number((i % perSlot) * baseBytes),
          `${path}[${i}]`,
          null,
          declaring,
          stack,
        );
      }
      return;
    }

    // Elements larger than a slot occupy whole slots (structs, nested arrays).
    const strideSlots =
      baseBytes % SLOT_BYTES === 0n ? baseBytes / SLOT_BYTES : baseBytes / SLOT_BYTES + 1n;
    for (let i = 0n; i < length; i += 1n) {
      expand(baseTypeId, startSlot + i * strideSlots, 0, `${path}[${i}]`, null, declaring, stack);
    }
  }

  function pushCell(cell: StorageValueCell): void {
    budget.cells += 1;
    budget.slots.add(cell.slot.toString());
    if (budget.cells > limits.maxCells || budget.slots.size > limits.maxSlots) {
      pushCollapsed('materialization-limit', {
        path: cell.path,
        typeId: cell.typeId,
        typeLabel: cell.typeLabel,
        startSlot: cell.slot,
        byteOffset: cell.byteOffset,
        numberOfBytes: BigInt(cell.byteLength),
        // A cell exists only for an inplace leaf.
        encoding: 'inplace',
        declaringContract: cell.declaringContract,
        astId: cell.astId,
      });
      return;
    }
    items.push(cell);
  }

  return {
    items,
    materializedSlotCount: budget.slots.size,
    materializedCellCount: items.filter((item) => item.kind === 'value').length,
  };
}

/**
 * solc emits exactly four encodings. A fifth would mean the compiler shape
 * changed under us, and every placement decision downstream keys off this
 * value — so fail loudly rather than silently treat it as one of the four,
 * which is how this decoder already handles a missing type or a cycle.
 */
function normalizeEncoding(raw: string | undefined): StorageEncoding {
  if (raw === undefined) return 'inplace';
  if (raw === 'inplace' || raw === 'mapping' || raw === 'dynamic_array' || raw === 'bytes') {
    return raw;
  }
  throw new LayoutDecodeError('malformed', `unknown storage encoding "${raw}"`);
}

function parseSlot(slot: string, path: string): bigint {
  if (!/^\d+$/.test(slot)) {
    throw new LayoutDecodeError('malformed', `${path}: slot "${slot}" is not a decimal integer`);
  }
  return BigInt(slot);
}

function parseBigint(value: string, path: string): bigint {
  if (!/^\d+$/.test(value)) {
    throw new LayoutDecodeError(
      'malformed',
      `${path}: numberOfBytes "${value}" is not a decimal integer`,
    );
  }
  return BigInt(value);
}
