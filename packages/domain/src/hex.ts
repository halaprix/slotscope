/**
 * Shared hex/word primitives. All helpers speak lowercase hex without a 0x
 * prefix unless stated; a "word" is one 32-byte EVM word (64 hex chars).
 */

export function strip0x(hex: string): string {
  return hex.startsWith('0x') ? hex.slice(2) : hex;
}

/** A bigint as one 32-byte word (64 lowercase hex chars, no 0x). */
export function toWordHex(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

/** Left-pad a hex string to a full 32-byte word. */
export function padWord(hex: string): string {
  return hex.padStart(64, '0');
}

export function bytesToHex(bytes: Uint8Array | readonly number[]): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
}

/** Drop leading zeros but keep at least one digit. */
export function trimHexZeros(hex: string): string {
  return hex.replace(/^0+(?=.)/, '');
}

/** Hex → bigint; the empty string reads as zero. */
export function wordToBigInt(hex: string): bigint {
  return BigInt(`0x${hex === '' ? '0' : hex}`);
}

/** A number as at-least-4-nibble 0x hex (program counters, offsets). */
export function toHex4(value: number): string {
  return `0x${value.toString(16).padStart(4, '0')}`;
}

/** Split a hex string into 32-byte words (last word may be short). */
export function chunkWords(hex: string): string[] {
  const words: string[] = [];
  for (let i = 0; i < hex.length; i += 64) words.push(hex.slice(i, i + 64));
  return words;
}
