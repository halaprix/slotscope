/**
 * Event/log observations (ADR 0004 §4): LOG0–LOG4 topics and data read from
 * real stack/memory operands at the emitting step. ABI decode happens only
 * when topic0 matches an event signature hash in the selected artifact's
 * ABI — anything else stays the honest raw form.
 */
import { keccak_256 } from '@noble/hashes/sha3.js';
import type { LogObservation } from '@slotscope/domain';
import { bytesToHex, wordToBigInt } from '@slotscope/domain';
import { displayStaticWord, isCanonicalStaticWord, isSupportedStaticType } from './abi.ts';
import type { CapturedStep } from './trace.ts';

export function analyzeLogs(captured: readonly CapturedStep[]): LogObservation[] {
  const logs: LogObservation[] = [];
  for (const current of captured) {
    const match = /^LOG([0-4])$/.exec(current.step.opcode);
    if (match === null) continue;
    const topicCount = Number(match[1]);
    const stack = current.stackHex;
    const top = stack.length - 1;
    if (top < 1 + topicCount) continue;
    const offset = Number(wordToBigInt(stack[top]!));
    const length = Number(wordToBigInt(stack[top - 1]!));
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length)) continue;
    const dataHex = current.memoryHex
      .slice(offset * 2, (offset + length) * 2)
      .padEnd(length * 2, '0');
    const topicsHex: string[] = [];
    for (let t = 0; t < topicCount; t += 1) topicsHex.push(stack[top - 2 - t]!);
    logs.push({ stepIndex: current.step.stepIndex, topicsHex, dataHex });
  }
  return logs;
}

export interface AbiEvent {
  readonly type: 'event';
  readonly name: string;
  readonly anonymous?: boolean;
  readonly inputs: readonly {
    readonly name: string;
    readonly type: string;
    readonly indexed: boolean;
  }[];
}

export interface DecodedEventField {
  readonly name: string;
  readonly type: string;
  readonly indexed: boolean;
  readonly display: string;
}

export interface DecodedEvent {
  readonly name: string;
  readonly signature: string;
  readonly fields: readonly DecodedEventField[];
}

function eventTopic0(event: AbiEvent): string {
  const signature = `${event.name}(${event.inputs.map((input) => input.type).join(',')})`;
  return bytesToHex(keccak_256(new TextEncoder().encode(signature)));
}

/**
 * Decode a log against the ABI's events. Returns null (caller renders raw)
 * when no non-anonymous event matches topic0 or when a non-indexed dynamic
 * parameter would make data offsets unreliable. Indexed dynamic parameters
 * are topics containing keccak of the value — shown as exactly that.
 */
export function decodeEventLog(
  events: readonly AbiEvent[],
  log: LogObservation,
): DecodedEvent | null {
  const topic0 = log.topicsHex[0];
  if (topic0 === undefined) return null;
  for (const event of events) {
    if (event.anonymous === true) continue;
    if (eventTopic0(event) !== topic0) continue;
    const indexed = event.inputs.filter((input) => input.indexed);
    const nonIndexed = event.inputs.filter((input) => !input.indexed);
    // The emission must match the signature's exact shape — assembly can
    // emit any LOGn with any topic0, and inventing a missing topic (or
    // ignoring an extra one) would be a fabricated field.
    if (log.topicsHex.length !== 1 + indexed.length) return null;
    if (nonIndexed.some((input) => !isSupportedStaticType(input.type))) return null;
    if (log.dataHex.length !== nonIndexed.length * 64) return null;
    const fields: DecodedEventField[] = [];
    let topicAt = 1;
    let dataWord = 0;
    for (const input of event.inputs) {
      if (input.indexed) {
        const topic = log.topicsHex[topicAt]!;
        topicAt += 1;
        if (isSupportedStaticType(input.type) && !isCanonicalStaticWord(input.type, topic)) {
          return null; // noncanonical bits under a matching signature: raw
        }
        fields.push({
          name: input.name,
          type: input.type,
          indexed: true,
          display: isSupportedStaticType(input.type)
            ? displayStaticWord(input.type, topic)
            : `keccak(value) = 0x${topic}`,
        });
      } else {
        const wordHex = log.dataHex.slice(dataWord * 64, (dataWord + 1) * 64);
        dataWord += 1;
        if (!isCanonicalStaticWord(input.type, wordHex)) return null;
        fields.push({
          name: input.name,
          type: input.type,
          indexed: false,
          display: displayStaticWord(input.type, wordHex),
        });
      }
    }
    return {
      name: event.name,
      signature: `${event.name}(${event.inputs.map((input) => input.type).join(',')})`,
      fields,
    };
  }
  return null;
}
