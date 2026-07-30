/**
 * Decoded static storage layout (T08). Slots are bigint; byte offsets are
 * 0..31 with offset 0 = the least-significant/rightmost byte of the slot.
 */

/** One exactly-placed value: a variable, struct member, or array element. */
export interface StorageValueCell {
  readonly kind: 'value';
  /** Human path, e.g. `position.amount` or `checkpoints[2]`. */
  readonly path: string;
  readonly typeId: string;
  readonly typeLabel: string;
  readonly slot: bigint;
  readonly byteOffset: number;
  readonly byteLength: number;
  /** Contract that declared the underlying variable (from AST ids). */
  readonly declaringContract: string | null;
  readonly astId: number | null;
}

/**
 * solc's `storageLayout.types[*].encoding`, verbatim. Carried on collapsed
 * spans so consumers classify by compiler output instead of by display label.
 */
export type StorageEncoding = 'inplace' | 'mapping' | 'dynamic_array' | 'bytes';

/**
 * An honest, non-expanded span: the exact compiler-reported extent of a
 * region whose contents v0.1 does not expand (unsupported encoding, an
 * unparsable static length, or the materialization guard). Never a guess.
 */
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

export type StaticLayoutItem = StorageValueCell | CollapsedStorageSpan;

export interface StaticStorageLayoutModel {
  readonly items: readonly StaticLayoutItem[];
  /** Distinct slots touched by materialized value cells. */
  readonly materializedSlotCount: number;
  readonly materializedCellCount: number;
}
