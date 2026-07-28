/**
 * Solidity string/bytes storage forms (S3). Short values live in the base
 * slot with data left-aligned and 2·len in the low byte (even); long values
 * store 2·len+1 (odd) with data at keccak(base slot).
 */

export interface StringForm {
  /** `invalid`: a non-canonical encoding (e.g. assembly-corrupted slot). */
  readonly form: 'short' | 'long' | 'invalid';
  readonly byteLength: number;
  /** Decoded text for short string values; null for long/invalid forms. */
  readonly text: string | null;
}

export function decodeStringSlot(valueHex: string, isString: boolean): StringForm {
  const padded = valueHex.padStart(64, '0');
  const lowByte = parseInt(padded.slice(62, 64), 16);
  if (lowByte % 2 === 0) {
    const byteLength = lowByte / 2;
    // Canonical short form holds at most 31 bytes; anything longer cannot
    // be a Solidity-written value.
    if (byteLength > 31) return { form: 'invalid', byteLength, text: null };
    let text: string | null = null;
    if (isString) {
      const bytes = padded.slice(0, byteLength * 2);
      const raw = Uint8Array.from(bytes.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
      text = new TextDecoder().decode(raw);
    }
    return { form: 'short', byteLength, text };
  }
  const marker = BigInt(`0x${padded}`);
  const byteLengthBig = (marker - 1n) / 2n;
  // Canonical long form encodes length >= 32 and nothing else in the word.
  if (byteLengthBig < 32n || byteLengthBig > 1n << 62n) {
    return { form: 'invalid', byteLength: Number(byteLengthBig & 0xffffffffn), text: null };
  }
  return { form: 'long', byteLength: Number(byteLengthBig), text: null };
}

/**
 * Lossy per-word text preview of a string data chunk: only TRAILING zero
 * padding is stripped (embedded NULs and code points split across the
 * 32-byte word boundary render as replacement characters — callers label
 * this as a preview, never as the reassembled value).
 */
export function decodeStringChunk(wordHex: string): string {
  const trimmed = wordHex.replace(/(00)+$/u, '');
  const bytes = Uint8Array.from(trimmed.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
  return new TextDecoder().decode(bytes);
}

/** Cancun access-cost display facts (not a gas model). */
export function accessCostNote(kind: string, cold: boolean): string {
  if (kind === 'sload') return cold ? 'cold access · 2,100 gas' : 'warm access · 100 gas';
  if (kind === 'sstore')
    return cold ? 'includes cold access surcharge (+2,100 gas)' : 'warm slot (+100 gas access)';
  return 'transient · 100 gas';
}
