import { Common, Hardfork, Mainnet } from '@ethereumjs/common';
import { createEVM, type EVM } from '@ethereumjs/evm';
import { SimpleStateManager } from '@ethereumjs/statemanager';
import { Address, bytesToHex, hexToBytes } from '@ethereumjs/util';
import type {
  CallRequest,
  DeployRequest,
  ExecutionResult,
  ExecutionStep,
  ExecutorAdapter,
} from '@slotscope/domain';

/** Deterministic local actor: every v0.2 execution originates here. */
export const DEPLOYER_ADDRESS_HEX = '0000000000000000000000000000000000001001';

const GAS_LIMIT = 30_000_000n;

function strip0x(hex: string): string {
  return hex.startsWith('0x') ? hex.slice(2) : hex;
}

/**
 * The v0.2 executor: EthereumJS pinned to Cancun, message calls via
 * EVM.runCall (no transactions, no signing). Steps are recorded with stable
 * identities: stepIndex monotonic across the run, frameId assigned in frame
 * creation order (outer frame = 0) and recovered on returns.
 */
export class EthereumJsExecutor implements ExecutorAdapter {
  #evm: EVM | null = null;

  async #getEvm(): Promise<EVM> {
    if (this.#evm === null) {
      const common = new Common({ chain: Mainnet, hardfork: Hardfork.Cancun });
      this.#evm = await createEVM({ common, stateManager: new SimpleStateManager() });
    }
    return this.#evm;
  }

  async deploy(request: DeployRequest): Promise<ExecutionResult> {
    return this.#run({ data: request.creationBytecodeHex, to: null });
  }

  async call(request: CallRequest): Promise<ExecutionResult> {
    return this.#run({ data: request.dataHex, to: request.toHex });
  }

  async #run(input: { data: string; to: string | null }): Promise<ExecutionResult> {
    const evm = await this.#getEvm();
    const steps: ExecutionStep[] = [];
    let stepIndex = 0;
    let nextFrameId = 1;
    const frameStack: number[] = [0];
    let previousDepth = 0;

    const onStep = (event: {
      pc: number;
      opcode: { name: string };
      gasLeft: bigint;
      depth: number;
    }) => {
      if (event.depth > previousDepth) {
        frameStack.push(nextFrameId);
        nextFrameId += 1;
      } else if (event.depth < previousDepth) {
        for (let d = previousDepth; d > event.depth; d -= 1) frameStack.pop();
      }
      previousDepth = event.depth;
      steps.push({
        stepIndex,
        frameId: frameStack[frameStack.length - 1] ?? 0,
        pc: event.pc,
        opcode: event.opcode.name,
        gasLeft: event.gasLeft,
        depth: event.depth,
      });
      stepIndex += 1;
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
      };
    } finally {
      evm.events.removeListener('step', onStep);
    }
  }
}

export function createCancunExecutor(): ExecutorAdapter {
  return new EthereumJsExecutor();
}
