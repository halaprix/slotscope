import type { ExecutionStep } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { stepNext, stepOut, stepOver, stepPrev } from './step-modes.ts';

function steps(depths: number[]): ExecutionStep[] {
  return depths.map((depth, stepIndex) => ({
    stepIndex,
    frameId: depth, // good enough for navigation tests
    pc: stepIndex,
    opcode: 'X',
    gasLeft: 0n,
    depth,
  }));
}

//                    0  1  2  3  4  5  6  7  8
const trace = steps([0, 0, 1, 1, 2, 1, 0, 0, 0]);

describe('step modes (X6)', () => {
  it('next/prev clamp at the ends', () => {
    expect(stepNext(trace, 0)).toBe(1);
    expect(stepNext(trace, 8)).toBe(8);
    expect(stepPrev(trace, 8)).toBe(7);
    expect(stepPrev(trace, 0)).toBe(0);
  });

  it('step over skips nested frames entirely', () => {
    // Step 1 → step 2 enters depth 1 → resume at the next depth<=0 step: 6.
    expect(stepOver(trace, 1)).toBe(6);
    // Step 3 → step 4 enters depth 2 → resume at next depth<=1 step: 5.
    expect(stepOver(trace, 3)).toBe(5);
    // No nested entry: behaves like next.
    expect(stepOver(trace, 0)).toBe(1);
    expect(stepOver(trace, 6)).toBe(7);
    // At the end it stays clamped.
    expect(stepOver(trace, 8)).toBe(8);
  });

  it('step over runs to the end when the nested frame never returns', () => {
    const tail = steps([0, 1, 1, 1]);
    expect(stepOver(tail, 0)).toBe(3);
  });

  it('step out reaches the caller frame or the end', () => {
    expect(stepOut(trace, 4)).toBe(5); // depth 2 → first depth<2
    expect(stepOut(trace, 2)).toBe(6); // depth 1 → first depth<1
    expect(stepOut(trace, 0)).toBe(8); // outer frame → end
  });
});
