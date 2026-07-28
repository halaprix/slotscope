/**
 * Explicit UTF-8 byte offset ↔ UTF-16 code unit index for one source text.
 *
 * solc reports UTF-8 byte offsets; CodeMirror (and all JS string APIs) use
 * UTF-16 code units. Never pass a solc offset to the editor without going
 * through this map (release risk R2).
 */
export class Utf8IndexMap {
  /** byteOffsetAtCodeUnit[u] = UTF-8 byte offset of code unit u. */
  readonly #byteAtCodeUnit: Uint32Array;
  readonly #codeUnitAtByte: Uint32Array;
  readonly #byteLength: number;
  readonly #codeUnitLength: number;

  constructor(text: string) {
    const encoder = new TextEncoder();
    this.#codeUnitLength = text.length;
    this.#byteLength = encoder.encode(text).length;
    this.#byteAtCodeUnit = new Uint32Array(this.#codeUnitLength + 1);
    this.#codeUnitAtByte = new Uint32Array(this.#byteLength + 1);

    let byteOffset = 0;
    let codeUnit = 0;
    for (const char of text) {
      // `char` is one code point (1 or 2 code units).
      const codeUnits = char.length;
      const bytes = encoder.encode(char).length;
      for (let u = 0; u < codeUnits; u += 1) {
        this.#byteAtCodeUnit[codeUnit + u] = byteOffset;
      }
      for (let b = 0; b < bytes; b += 1) {
        this.#codeUnitAtByte[byteOffset + b] = codeUnit;
      }
      codeUnit += codeUnits;
      byteOffset += bytes;
    }
    this.#byteAtCodeUnit[this.#codeUnitLength] = this.#byteLength;
    this.#codeUnitAtByte[this.#byteLength] = this.#codeUnitLength;
  }

  get byteLength(): number {
    return this.#byteLength;
  }

  get codeUnitLength(): number {
    return this.#codeUnitLength;
  }

  /** UTF-16 code unit index for a UTF-8 byte offset. Throws out of range. */
  toCodeUnit(byteOffset: number): number {
    const value = this.#codeUnitAtByte[byteOffset];
    if (byteOffset < 0 || byteOffset > this.#byteLength || value === undefined) {
      throw new RangeError(`byte offset ${byteOffset} out of range 0..${this.#byteLength}`);
    }
    return value;
  }

  /** UTF-8 byte offset for a UTF-16 code unit index. Throws out of range. */
  toByteOffset(codeUnit: number): number {
    const value = this.#byteAtCodeUnit[codeUnit];
    if (codeUnit < 0 || codeUnit > this.#codeUnitLength || value === undefined) {
      throw new RangeError(`code unit ${codeUnit} out of range 0..${this.#codeUnitLength}`);
    }
    return value;
  }
}
