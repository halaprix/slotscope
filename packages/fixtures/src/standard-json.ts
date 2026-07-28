import { EXECUTION_ENVIRONMENT } from '@slotscope/domain';

/** Every v0.1 compile presents the single source under this path. */
export const FIXTURE_SOURCE_PATH = 'Main.sol';

export const FIXTURE_NAMES = [
  'PackedInheritance',
  'BranchingSourceMap',
  'InvalidDiagnostic',
] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

/**
 * The fixed Standard JSON input for the locked v0.1 environment. Used to
 * produce fixture ground truth; the runtime compiler worker (T03) builds the
 * identical shape.
 */
export function buildFixtureStandardJson(sourceUtf8: string): object {
  return {
    language: 'Solidity',
    sources: {
      [FIXTURE_SOURCE_PATH]: { content: sourceUtf8 },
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
