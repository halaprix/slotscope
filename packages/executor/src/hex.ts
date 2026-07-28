/** Shared hex helpers (deduplicated in the pre-v0.5 audit). */

export function strip0x(hex: string): string {
  return hex.startsWith('0x') ? hex.slice(2) : hex;
}

/** A bigint as one 32-byte word (64 lowercase hex chars, no 0x). */
export function toWordHex(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}
