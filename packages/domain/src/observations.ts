/**
 * Trace observations (v0.2 Stepper, X8). Layer 1 records facts the EVM
 * actually produced (keccak inputs/outputs, storage accesses). Layer 2 is a
 * shadow stack of symbolic expressions tracking stack-resident arithmetic
 * only — anything beyond it degrades to `unknown`, never to invented
 * provenance. Frozen public internal contracts after v0.2.
 */

export type SlotExpr =
  | { readonly kind: 'const'; readonly valueHex: string }
  | { readonly kind: 'calldata'; readonly byteOffset: number }
  | {
      readonly kind: 'keccak';
      /** 32-byte input words when their provenance is known; null otherwise. */
      readonly inputs: readonly SlotExpr[] | null;
    }
  | { readonly kind: 'add'; readonly a: SlotExpr; readonly b: SlotExpr }
  | { readonly kind: 'mul'; readonly a: SlotExpr; readonly b: SlotExpr }
  | { readonly kind: 'unknown' };

/** Layer 1: one KECCAK256 the EVM executed. */
export interface KeccakObservation {
  readonly stepIndex: number;
  /** Exact hashed bytes (hex, no 0x). */
  readonly inputHex: string;
  /** keccak256(input) (hex, no 0x). */
  readonly hashHex: string;
  /** Word-aligned symbolic view of the input, when fully known. */
  readonly inputExprs: readonly SlotExpr[] | null;
}

/** Layer 1: one storage access (persistent or transient). */
export interface StorageAccessObservation {
  readonly stepIndex: number;
  readonly kind: 'sload' | 'sstore' | 'tload' | 'tstore';
  readonly slotHex: string;
  /** Stored value (writes) or loaded value (reads); null if underivable. */
  readonly valueHex: string | null;
  /** EIP-2929-style first-touch flag within this run. */
  readonly cold: boolean;
  /** Layer 2 provenance of the slot operand. */
  readonly slotExpr: SlotExpr;
}

export interface TraceObservations {
  readonly keccak: readonly KeccakObservation[];
  readonly storage: readonly StorageAccessObservation[];
}
