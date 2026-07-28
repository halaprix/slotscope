/**
 * Post-hoc trace analysis (X8): derives keccak and storage observations plus
 * shadow-stack SlotExpr provenance from the captured snapshot stream. Pure —
 * it never re-executes and never invents state: whenever the symbolic view
 * cannot follow (non-aligned memory, unsupported opcodes), it degrades to
 * `unknown`.
 */
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  deepFreeze,
  type KeccakObservation,
  type SlotExpr,
  type StorageAccessObservation,
  type TraceObservations,
} from '@slotscope/domain';
import type { CapturedStep } from './trace.ts';
import { bytesToHex, hexToBytes, trimHexZeros } from '@slotscope/domain';
import { sharedStackPrefix } from './stack.ts';

const UNKNOWN: SlotExpr = { kind: 'unknown' };

function constExpr(valueHex: string): SlotExpr {
  return { kind: 'const', valueHex };
}

function isUnknown(expr: SlotExpr): boolean {
  return expr.kind === 'unknown';
}

/** Render a SlotExpr for humans (compact, hex-forward). */
export function renderSlotExpr(expr: SlotExpr): string {
  switch (expr.kind) {
    case 'const': {
      const trimmed = trimHexZeros(expr.valueHex);
      return `0x${trimmed}`;
    }
    case 'calldata':
      return `calldata[${expr.byteOffset}]`;
    case 'keccak':
      return expr.inputs === null
        ? 'keccak(?)'
        : `keccak(${expr.inputs.map(renderSlotExpr).join(' ‖ ')})`;
    case 'add':
      return `${renderSlotExpr(expr.a)} + ${renderSlotExpr(expr.b)}`;
    case 'mul':
      return `${renderSlotExpr(expr.a)} * ${renderSlotExpr(expr.b)}`;
    case 'unknown':
      return 'unknown';
  }
}

export function analyzeCapture(captured: readonly CapturedStep[]): TraceObservations {
  const keccak: KeccakObservation[] = [];
  const storage: StorageAccessObservation[] = [];
  const touchedPersistent = new Set<string>();
  const touchedTransient = new Set<string>();

  /** Shadow stack aligned with the real stack (bottom first). */
  let shadow: SlotExpr[] = [];
  /** Symbolic memory: aligned 32-byte word offset → expression. */
  const symbolicMemory = new Map<number, SlotExpr>();

  // ---- Layer 1 observations (from real operands) ----

  function recordKeccak(current: CapturedStep): void {
    const stack = current.stackHex;
    const top = stack.length - 1;
    if (top < 1) return;
    const offset = Number(BigInt(`0x${stack[top]!}`));
    const length = Number(BigInt(`0x${stack[top - 1]!}`));
    const inputHex = current.memoryHex
      .slice(offset * 2, (offset + length) * 2)
      .padEnd(length * 2, '0');
    const hashHex = bytesToHex(keccak_256(hexToBytes(inputHex)));
    let inputExprs: SlotExpr[] | null = null;
    if (offset % 32 === 0 && length % 32 === 0 && length > 0) {
      const exprs: SlotExpr[] = [];
      let known = true;
      for (let w = 0; w < length / 32; w += 1) {
        const expr = symbolicMemory.get(offset + w * 32);
        if (expr === undefined || isUnknown(expr)) {
          known = false;
          break;
        }
        exprs.push(expr);
      }
      if (known) inputExprs = exprs;
    }
    keccak.push({ stepIndex: current.step.stepIndex, inputHex, hashHex, inputExprs });
  }

  function recordStorageAccess(current: CapturedStep, next: CapturedStep | undefined): void {
    const opcode = current.step.opcode;
    const stack = current.stackHex;
    const top = stack.length - 1;

    if ((opcode === 'SLOAD' || opcode === 'TLOAD') && top >= 0) {
      const slotHex = stack[top]!;
      const touched = opcode === 'SLOAD' ? touchedPersistent : touchedTransient;
      const cold = !touched.has(slotHex);
      touched.add(slotHex);
      storage.push({
        stepIndex: current.step.stepIndex,
        kind: opcode === 'SLOAD' ? 'sload' : 'tload',
        slotHex,
        // The loaded value is the stack top of the NEXT snapshot.
        valueHex: next !== undefined ? (next.stackHex[next.stackHex.length - 1] ?? null) : null,
        cold,
        slotExpr: shadow[top] ?? UNKNOWN,
      });
    }

    if ((opcode === 'SSTORE' || opcode === 'TSTORE') && top >= 1) {
      const slotHex = stack[top]!;
      const touched = opcode === 'SSTORE' ? touchedPersistent : touchedTransient;
      const cold = !touched.has(slotHex);
      touched.add(slotHex);
      storage.push({
        stepIndex: current.step.stepIndex,
        kind: opcode === 'SSTORE' ? 'sstore' : 'tstore',
        slotHex,
        valueHex: stack[top - 1] ?? null,
        cold,
        slotExpr: shadow[top] ?? UNKNOWN,
      });
    }
  }

  // ---- Layer 2 shadow updates (memory provenance) ----

  function updateSymbolicMemory(current: CapturedStep): void {
    const opcode = current.step.opcode;
    const stack = current.stackHex;
    const top = stack.length - 1;
    if (opcode === 'MSTORE' && top >= 1) {
      const offset = Number(BigInt(`0x${stack[top]!}`));
      if (offset % 32 === 0) {
        symbolicMemory.set(offset, shadow[top - 1] ?? UNKNOWN);
      } else {
        symbolicMemory.delete(Math.floor(offset / 32) * 32);
        symbolicMemory.delete(Math.floor((offset + 31) / 32) * 32);
      }
    } else if (opcode === 'MSTORE8' && top >= 1) {
      const offset = Number(BigInt(`0x${stack[top]!}`));
      symbolicMemory.delete(Math.floor(offset / 32) * 32);
    }
  }

  // ---- Layer 2 shadow stack transition to the next snapshot ----

  function transitionShadow(current: CapturedStep, next: CapturedStep): void {
    const opcode = current.step.opcode;
    const stack = current.stackHex;
    const top = stack.length - 1;
    const nextStack = next.stackHex;

    if (opcode.startsWith('SWAP')) {
      const n = parseInt(opcode.slice(4), 10);
      if (top - n >= 0) {
        const tmp = shadow[top]!;
        shadow[top] = shadow[top - n]!;
        shadow[top - n] = tmp;
      }
      return;
    }

    const prefix = sharedStackPrefix(stack, nextStack);
    const pushedCount = nextStack.length - prefix;
    const popped = shadow.slice(prefix);
    shadow = shadow.slice(0, prefix);

    const pushExprs: SlotExpr[] = [];
    if (pushedCount > 0) {
      if (opcode.startsWith('PUSH')) {
        pushExprs.push(constExpr(nextStack[nextStack.length - 1]!));
      } else if (opcode.startsWith('DUP')) {
        const n = parseInt(opcode.slice(3), 10);
        pushExprs.push(
          popped[popped.length - n] ?? shadow[shadow.length - n + popped.length] ?? UNKNOWN,
        );
      } else if (opcode === 'CALLDATALOAD') {
        const offsetExpr = popped[popped.length - 1];
        const offset = Number(BigInt(`0x${stack[top]!}`));
        pushExprs.push(
          offsetExpr !== undefined && Number.isSafeInteger(offset)
            ? { kind: 'calldata', byteOffset: offset }
            : UNKNOWN,
        );
      } else if (opcode === 'KECCAK256') {
        const last = keccak[keccak.length - 1];
        pushExprs.push({ kind: 'keccak', inputs: last?.inputExprs ?? null });
      } else if (opcode === 'ADD' && popped.length >= 2) {
        let [b, a] = [popped[popped.length - 2]!, popped[popped.length - 1]!];
        // Canonical reading order: the structured base first, constants last.
        if (a.kind === 'const' && b.kind !== 'const') [a, b] = [b, a];
        pushExprs.push(isUnknown(a) && isUnknown(b) ? UNKNOWN : { kind: 'add', a, b });
      } else if (opcode === 'MUL' && popped.length >= 2) {
        const [b, a] = [popped[popped.length - 2]!, popped[popped.length - 1]!];
        pushExprs.push(isUnknown(a) && isUnknown(b) ? UNKNOWN : { kind: 'mul', a, b });
      }
      while (pushExprs.length < pushedCount) pushExprs.push(UNKNOWN);
    }
    shadow.push(...pushExprs);
  }

  for (let i = 0; i < captured.length; i += 1) {
    const current = captured[i]!;
    const next = captured[i + 1];

    // Fail-safe alignment: if the shadow drifted, reset to all-unknown.
    if (shadow.length !== current.stackHex.length) {
      shadow = current.stackHex.map(() => UNKNOWN);
    }

    if (current.step.opcode === 'KECCAK256') recordKeccak(current);
    recordStorageAccess(current, next);
    updateSymbolicMemory(current);
    if (next === undefined) break;
    transitionShadow(current, next);
  }

  return deepFreeze({ keccak, storage });
}
