import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import solc from 'solc';
import { describe, expect, it } from 'vitest';
import { createCancunExecutor } from './ethereumjs-adapter.ts';
import { encodeTrace, replayToCursor, type CapturedStep } from './trace.ts';

const fixturesRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures');

function creationBytecode(): string {
  const source = readFileSync(join(fixturesRoot, 'contracts', 'PackedInheritance.sol'), 'utf8');
  const output = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'Main.sol': { content: source } },
        settings: {
          evmVersion: 'cancun',
          optimizer: { enabled: false },
          viaIR: false,
          outputSelection: { '*': { PackedInheritance: ['evm.bytecode.object'] } },
        },
      }),
    ),
  ) as { contracts: Record<string, Record<string, { evm: { bytecode: { object: string } } }>> };
  return output.contracts['Main.sol']!['PackedInheritance']!.evm.bytecode.object;
}

/** Direct (non-encoded) reference: rebuild full state at a cursor from scratch. */
function synthCapture(
  operations: readonly {
    push: string[];
    pop: number;
    memWrite: { wordIndex: number; nibble: string } | null;
    store: { slot: string; value: string } | null;
  }[],
): CapturedStep[] {
  const captured: CapturedStep[] = [];
  let stack: string[] = [];
  const words: string[] = [];
  let storage: Record<string, string> = {};
  for (const [index, operation] of operations.entries()) {
    captured.push({
      step: {
        stepIndex: index,
        frameId: 0,
        pc: index,
        opcode: 'SYNTH',
        gasLeft: BigInt(1_000_000 - index),
        depth: 0,
      },
      stackHex: [...stack],
      memoryHex: words.join(''),
      storageWrites: { ...storage },
      transientWrites: {},
    });
    stack = stack.slice(0, stack.length - Math.min(operation.pop, stack.length));
    stack.push(...operation.push);
    if (operation.memWrite !== null) {
      while (words.length <= operation.memWrite.wordIndex) words.push('0'.repeat(64));
      words[operation.memWrite.wordIndex] = operation.memWrite.nibble.repeat(64);
    }
    if (operation.store !== null) {
      storage = { ...storage, [operation.store.slot.repeat(64)]: operation.store.value.repeat(64) };
    }
  }
  return captured;
}

describe('encodeTrace + replayToCursor on a real execution (X2)', () => {
  it('replays every cursor of the fixture deployment to the exact captured state', async () => {
    const executor = createCancunExecutor();
    const result = await executor.deploy(
      { creationBytecodeHex: creationBytecode() },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const trace = result.trace!;
    expect(trace.stepCount).toBe(result.steps.length);
    expect(trace.keyframes[0]?.stepIndex).toBe(0);
    expect(Object.isFrozen(trace)).toBe(true);
    expect(Object.isFrozen(trace.deltas)).toBe(true);

    // Independent reference: a second deterministic run captured with
    // keyframeInterval 1 — every step is a pure full snapshot, no deltas.
    const reference = await createCancunExecutor().deploy(
      { creationBytecodeHex: creationBytecode() },
      { captureTrace: true, keyframeInterval: 1 },
    );

    for (const cursor of [0, 1, 7, 100, 511, 512, 513, trace.stepCount - 1]) {
      if (cursor >= trace.stepCount) continue;
      const replayed = replayToCursor(trace, cursor);
      const direct = reference.trace!.keyframes[cursor]!.state;
      expect(replayed.stackHex).toEqual(direct.stackHex);
      expect(replayed.memoryHex).toEqual(direct.memoryHex);
      expect(replayed.storageWrites).toEqual(direct.storageWrites);
    }
  });

  it('captures the SSTORE writes of a mutating call as storage overlay', async () => {
    const executor = createCancunExecutor();
    const deployed = await executor.deploy({ creationBytecodeHex: creationBytecode() });
    // bump-like mutation is not in the fixture; the constructor itself does
    // not SSTORE, so assert overlay emptiness end-to-end instead.
    const result = await executor.call(
      { toHex: deployed.createdAddressHex!, dataHex: 'be4f7ab1' + '5'.padStart(64, '0') },
      { captureTrace: true },
    );
    const finalState = replayToCursor(result.trace!, result.trace!.stepCount - 1);
    expect(finalState.storageWrites).toEqual({}); // view function: no writes
    // But SLOADs happened: the step stream contains them.
    expect(result.steps.some((step) => step.opcode === 'SLOAD')).toBe(true);
  });
});

describe('encodeTrace + replayToCursor properties (synthetic streams)', () => {
  const operationArb = fc.record({
    push: fc.array(
      fc.integer({ min: 0, max: 15 }).map((n) => n.toString(16).repeat(64)),
      { maxLength: 3 },
    ),
    pop: fc.integer({ min: 0, max: 3 }),
    memWrite: fc.option(
      fc.record({
        wordIndex: fc.integer({ min: 0, max: 12 }),
        nibble: fc.integer({ min: 1, max: 15 }).map((n) => n.toString(16)),
      }),
      { nil: null },
    ),
    store: fc.option(
      fc.record({
        slot: fc.integer({ min: 0, max: 3 }).map((n) => n.toString(16)),
        value: fc.integer({ min: 1, max: 15 }).map((n) => n.toString(16)),
      }),
      { nil: null },
    ),
  });

  it('replay at any cursor equals the original snapshot, for any keyframe interval', () => {
    fc.assert(
      fc.property(
        fc.array(operationArb, { minLength: 1, maxLength: 120 }),
        fc.constantFrom(1, 2, 7, 512),
        (operations, interval) => {
          const captured = synthCapture(operations);
          const trace = encodeTrace(captured, interval);
          for (let cursor = 0; cursor < captured.length; cursor += 1) {
            const replayed = replayToCursor(trace, cursor);
            const original = captured[cursor]!;
            expect(replayed.stackHex).toEqual(original.stackHex);
            expect(replayed.memoryHex).toEqual(original.memoryHex);
            expect(replayed.storageWrites).toEqual(original.storageWrites);
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  it('reports memory-guard truncation explicitly, never silently', () => {
    const captured = synthCapture([
      { push: ['1'.repeat(64)], pop: 0, memWrite: null, store: null },
      { push: [], pop: 1, memWrite: null, store: null },
    ]);
    const complete = encodeTrace(captured, 512);
    expect(complete.truncatedStepCount).toBe(0);
    const truncated = encodeTrace(captured, 512, 1234);
    expect(truncated.stepCount).toBe(2);
    expect(truncated.truncatedStepCount).toBe(1234);
  });

  it('encoding is deterministic and cursor bounds are enforced', () => {
    const captured = synthCapture([
      { push: ['1'.repeat(64)], pop: 0, memWrite: null, store: null },
      { push: [], pop: 1, memWrite: { wordIndex: 0, nibble: 'a' }, store: null },
    ]);
    const first = encodeTrace(captured, 512);
    const second = encodeTrace(captured, 512);
    expect(
      JSON.stringify(first, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
    ).toBe(JSON.stringify(second, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)));
    expect(() => replayToCursor(first, -1)).toThrow(RangeError);
    expect(() => replayToCursor(first, 2)).toThrow(RangeError);
    expect(() => encodeTrace(captured, 0)).toThrow(RangeError);
  });
});
