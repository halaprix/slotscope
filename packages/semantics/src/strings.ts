/**
 * Solidity string/bytes storage forms (S3). Short values live in the base
 * slot with data left-aligned and 2·len in the low byte (even); long values
 * store 2·len+1 (odd) with data at keccak(base slot).
 */

export interface StringForm {
  readonly form: 'short' | 'long';
  readonly byteLength: number;
  /** Decoded text for short string values; null for long markers/bytes. */
  readonly text: string | null;
}

export function decodeStringSlot(valueHex: string, isString: boolean): StringForm {
  const padded = valueHex.padStart(64, '0');
  const lowByte = parseInt(padded.slice(62, 64), 16);
  if (lowByte % 2 === 0) {
    const byteLength = lowByte / 2;
    let text: string | null = null;
    if (isString) {
      const bytes = padded.slice(0, byteLength * 2);
      const raw = Uint8Array.from(bytes.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
      text = new TextDecoder().decode(raw);
    }
    return { form: 'short', byteLength, text };
  }
  const byteLength = Number((BigInt(`0x${padded}`) - 1n) / 2n);
  return { form: 'long', byteLength, text: null };
}

/** Decode a full data-region word of a string as text (chunk of the value). */
export function decodeStringChunk(wordHex: string): string {
  const bytes = Uint8Array.from(wordHex.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);
  const end = bytes.findIndex((b) => b === 0);
  return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end));
}

/** Cancun access-cost display facts (not a gas model). */
export function accessCostNote(kind: string, cold: boolean): string {
  if (kind === 'sload') return cold ? 'cold access · 2,100 gas' : 'warm access · 100 gas';
  if (kind === 'sstore')
    return cold ? 'includes cold access surcharge (+2,100 gas)' : 'warm slot (+100 gas access)';
  return 'transient · 100 gas';
}
