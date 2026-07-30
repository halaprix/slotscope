import type { CollapsedStorageSpan } from '@slotscope/domain';
import { decodeStringSlot, displayTypedValue } from '@slotscope/semantics';

export interface ReferenceReading {
  /** Uppercase eyebrow naming what the slot holds. */
  readonly eyebrow: string;
  /** The honest sentence, for the aria label and the record list. */
  readonly sentence: string;
  /** Measured text for the amber span, or null when nothing was observed. */
  readonly measured: string | null;
  /** The observed word contradicts what this encoding can canonically hold. */
  readonly anomaly: boolean;
}

const MAPPING_SENTENCE =
  'reserved base slot — entries live at keccak-derived slots that exist only at runtime; ' +
  'deploy and call a function that touches it, and the storage accesses under the trace will name each one.';
const ARRAY_SENTENCE =
  'the base slot holds the length; the elements live at keccak-derived slots — run a call that touches it and the trace names them.';

function isZeroWord(word: string): boolean {
  return /^0*$/.test(word);
}

function shortWord(word: string): string {
  return `0x${word.replace(/^0+(?=.)/, '')}`;
}

/**
 * What a reference head reserves, and what the machine has been seen to put
 * there. Three encodings, three different truths — a mapping head is never
 * written, an array head holds a length, and a short bytes/string head holds
 * the data itself, so one shared sentence would be false for two of them.
 */
export function readReference(span: CollapsedStorageSpan, word: string | null): ReferenceReading {
  if (span.encoding === 'mapping') {
    if (word === null || isZeroWord(word)) {
      return {
        eyebrow: 'RESERVED · mapping',
        sentence: MAPPING_SENTENCE,
        measured: null,
        anomaly: false,
      };
    }
    return {
      eyebrow: 'RESERVED · mapping',
      sentence: `${MAPPING_SENTENCE} The word observed here was not written by the compiler — only inline assembly or a slot collision can put a value in a mapping head.`,
      measured: shortWord(word),
      anomaly: true,
    };
  }

  if (span.encoding === 'dynamic_array') {
    return {
      eyebrow: 'LENGTH · array',
      sentence: ARRAY_SENTENCE,
      measured: word === null ? null : `length = ${displayTypedValue('uint256', word)}`,
      anomaly: false,
    };
  }

  // bytes / string. `typeLabel` decides only which decoder renders the word —
  // the same display-only distinction the resolver makes (resolve.ts:232).
  const isString = span.typeLabel.startsWith('string');
  const noun = isString ? 'string' : 'bytes';
  if (word === null) {
    return {
      eyebrow: `LENGTH · ${noun}`,
      sentence:
        'the base slot holds the length, and under 32 bytes the data itself; longer values live at keccak-derived slots.',
      measured: null,
      anomaly: false,
    };
  }
  const form = decodeStringSlot(word, isString);
  if (form.form === 'invalid') {
    return {
      eyebrow: `LENGTH · ${noun}`,
      sentence: `the observed word is a non-canonical ${noun} encoding — Solidity did not write it.`,
      measured: `non-canonical ${noun} word ${shortWord(word)}`,
      anomaly: true,
    };
  }
  if (form.form === 'long') {
    return {
      eyebrow: `LENGTH · ${noun}`,
      sentence: 'long form: the head holds 2·length+1 and the data lives at keccak(slot).',
      measured: `${form.byteLength} bytes at keccak(slot)`,
      anomaly: false,
    };
  }
  return {
    eyebrow: `LENGTH + DATA · ${noun}`,
    sentence: 'short form: the data is in this slot, left-aligned, with 2·length in the low byte.',
    measured:
      form.text !== null
        ? `"${form.text}" · ${form.byteLength} bytes`
        : `${form.byteLength} bytes in this slot`,
    anomaly: false,
  };
}
