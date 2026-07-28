import { Common, Hardfork, Mainnet } from '@ethereumjs/common';
import { createEVM, type EVM } from '@ethereumjs/evm';
import { SimpleStateManager } from '@ethereumjs/statemanager';
import { Address, bytesToHex, hexToBytes } from '@ethereumjs/util';
import type {
  CallRequest,
  DeployRequest,
  ExecutionOptions,
  ExecutionResult,
  ExecutionStep,
  ExecutorAdapter,
} from '@slotscope/domain';
import { analyzeCapture } from './observations.ts';
import { MAX_CAPTURED_STEPS, encodeTrace, type CapturedStep } from './trace.ts';

/** Deterministic local actor: every v0.2 execution originates here. */
export const DEPLOYER_ADDRESS_HEX = '0000000000000000000000000000000000001001';

const GAS_LIMIT = 30_000_000n;

function strip0x(hex: string): string {
  return hex.startsWith('0x') ? hex.slice(2) : hex;
}

function word(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

interface StepEvent {
  pc: number;
  opcode: { name: string };
  gasLeft: bigint;
  depth: number;
  stack: bigint[];
  memory: Uint8Array;
}

/**
 * The v0.2 executor: EthereumJS pinned to Cancun, message calls via
 * EVM.runCall (no transactions, no signing). Steps are recorded with stable
 * identities: stepIndex monotonic across the run, frameId assigned in frame
 * creation order (outer frame = 0) and recovered on returns. With
 * captureTrace, full machine snapshots are taken before every step and
 * encoded as keyframes + deltas; SSTORE/TSTORE writes are derived from the
 * opcode's own stack operands, never inferred.
 */
export class EthereumJsExecutor implements ExecutorAdapter {
  #evm: EVM | null = null;
  /** Progress callback for long executions (used by the worker, X3). */
  onProgress: ((stepCount: number) => void) | null = null;
  progressInterval = 4096;

  async #getEvm(): Promise<EVM> {
    if (this.#evm === null) {
      const common = new Common({ chain: Mainnet, hardfork: Hardfork.Cancun });
      this.#evm = await createEVM({ common, stateManager: new SimpleStateManager() });
    }
    return this.#evm;
  }

  async deploy(request: DeployRequest, options?: ExecutionOptions): Promise<ExecutionResult> {
    return this.#run({ data: request.creationBytecodeHex, to: null }, options);
  }

  async call(request: CallRequest, options?: ExecutionOptions): Promise<ExecutionResult> {
    return this.#run({ data: request.dataHex, to: request.toHex }, options);
  }

  async #run(
    input: { data: string; to: string | null },
    options?: ExecutionOptions,
  ): Promise<ExecutionResult> {
    const evm = await this.#getEvm();
    const capture = options?.captureTrace === true;
    const steps: ExecutionStep[] = [];
    const captured: CapturedStep[] = [];
    let stepIndex = 0;
    let nextFrameId = 1;
    const frameStack: number[] = [0];
    let previousDepth = 0;
    let storageWrites: Record<string, string> = {};
    let transientWrites: Record<string, string> = {};
    let pendingStorage: { slotHex: string; valueHex: string } | null = null;
    let pendingTransient: { slotHex: string; valueHex: string } | null = null;
    let truncatedSteps = 0;

    const onStep = (rawEvent: unknown) => {
      const event = rawEvent as StepEvent;
      if (event.depth > previousDepth) {
        frameStack.push(nextFrameId);
        nextFrameId += 1;
      } else if (event.depth < previousDepth) {
        for (let d = previousDepth; d > event.depth; d -= 1) frameStack.pop();
      }
      previousDepth = event.depth;
      const step: ExecutionStep = {
        stepIndex,
        frameId: frameStack[frameStack.length - 1] ?? 0,
        pc: event.pc,
        opcode: event.opcode.name,
        gasLeft: event.gasLeft,
        depth: event.depth,
      };
      steps.push(step);

      if (capture && captured.length >= MAX_CAPTURED_STEPS) {
        truncatedSteps += 1;
      } else if (capture) {
        // Writes announced by the PREVIOUS step become visible now: captured
        // state is always the state BEFORE the current step executes.
        if (pendingStorage !== null) {
          storageWrites = { ...storageWrites, [pendingStorage.slotHex]: pendingStorage.valueHex };
          pendingStorage = null;
        }
        if (pendingTransient !== null) {
          transientWrites = {
            ...transientWrites,
            [pendingTransient.slotHex]: pendingTransient.valueHex,
          };
          pendingTransient = null;
        }
        captured.push({
          step,
          stackHex: event.stack.map(word),
          memoryHex: strip0x(bytesToHex(event.memory)),
          storageWrites,
          transientWrites,
        });
        const top = event.stack.length - 1;
        if (event.opcode.name === 'SSTORE' && top >= 1) {
          pendingStorage = {
            slotHex: word(event.stack[top]!),
            valueHex: word(event.stack[top - 1]!),
          };
        } else if (event.opcode.name === 'TSTORE' && top >= 1) {
          pendingTransient = {
            slotHex: word(event.stack[top]!),
            valueHex: word(event.stack[top - 1]!),
          };
        }
      }

      stepIndex += 1;
      if (this.onProgress !== null && stepIndex % this.progressInterval === 0) {
        this.onProgress(stepIndex);
      }
    };
    evm.events.on('step', onStep);

    try {
      const result = await evm.runCall({
        caller: new Address(hexToBytes(`0x${DEPLOYER_ADDRESS_HEX}`)),
        gasLimit: GAS_LIMIT,
        value: 0n,
        data: hexToBytes(`0x${strip0x(input.data)}`),
        ...(input.to === null ? {} : { to: new Address(hexToBytes(`0x${strip0x(input.to)}`)) }),
      });
      const error = result.execResult.exceptionError;
      return {
        success: error === undefined,
        returnDataHex: strip0x(bytesToHex(result.execResult.returnValue)),
        gasUsed: result.execResult.executionGasUsed,
        createdAddressHex:
          result.createdAddress !== undefined ? strip0x(result.createdAddress.toString()) : null,
        errorMessage: error === undefined ? null : String(error.error),
        steps,
        trace: capture ? encodeTrace(captured, options?.keyframeInterval, truncatedSteps) : null,
        observations: capture ? analyzeCapture(captured) : null,
      };
    } finally {
      evm.events.removeListener('step', onStep);
    }
  }
}

export function createCancunExecutor(): EthereumJsExecutor {
  return new EthereumJsExecutor();
}
