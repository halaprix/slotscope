import {
  DEFAULT_COMPILE_SETTINGS,
  EXECUTION_ENVIRONMENT,
  type CompileSettings,
} from '@slotscope/domain';

/** Every v0.1 compile presents the single source under this path. */
export const SOURCE_PATH = 'Main.sol';

/**
 * The fixed Standard JSON input for the locked v0.1 environment. There is no
 * import callback and no other configuration surface: source text in, exactly
 * this input out.
 */
export function buildStandardJsonInput(
  sourceUtf8: string,
  settings: CompileSettings = DEFAULT_COMPILE_SETTINGS,
): object {
  return {
    language: 'Solidity',
    sources: {
      [SOURCE_PATH]: { content: sourceUtf8 },
    },
    settings: {
      evmVersion: EXECUTION_ENVIRONMENT.evmVersion,
      // `runs` appears only when the optimizer is on: the default input
      // stays byte-identical to the locked v0.1 shape (golden surface).
      optimizer: settings.optimizerEnabled
        ? { enabled: true, runs: settings.optimizerRuns }
        : { enabled: false },
      viaIR: settings.viaIR,
      outputSelection: {
        '*': {
          '*': [
            'abi',
            'storageLayout',
            'transientStorageLayout',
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
