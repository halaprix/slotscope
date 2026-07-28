import { EXECUTION_ENVIRONMENT } from '@slotscope/domain';

/** Every v0.1 compile presents the single source under this path. */
export const SOURCE_PATH = 'Main.sol';

/**
 * The fixed Standard JSON input for the locked v0.1 environment. There is no
 * import callback and no other configuration surface: source text in, exactly
 * this input out.
 */
export function buildStandardJsonInput(sourceUtf8: string): object {
  return {
    language: 'Solidity',
    sources: {
      [SOURCE_PATH]: { content: sourceUtf8 },
    },
    settings: {
      evmVersion: EXECUTION_ENVIRONMENT.evmVersion,
      optimizer: { enabled: EXECUTION_ENVIRONMENT.optimizerEnabled },
      viaIR: EXECUTION_ENVIRONMENT.viaIR,
      outputSelection: {
        '*': {
          '*': [
            'abi',
            'storageLayout',
            'evm.bytecode.object',
            'evm.deployedBytecode.object',
            'evm.deployedBytecode.opcodes',
            'evm.deployedBytecode.sourceMap',
          ],
          '': ['ast'],
        },
      },
    },
  };
}
