import { EXECUTION_ENVIRONMENT } from '@slotscope/domain';
import type { CompilationResult, ContractArtifact } from '@slotscope/domain';

/** Test-only ContractArtifact with every field defaulted honest-empty. */
export function makeArtifact(overrides: Partial<ContractArtifact>): ContractArtifact {
  return {
    id: 'a',
    fullyQualifiedName: 'Main.sol:A',
    contractName: 'A',
    deployable: true,
    deployedByteLength: 0,
    creationBytecodeHex: '',
    abi: [],
    instructions: [],
    relations: [],
    storageLayout: null,
    ...overrides,
  };
}

/** Test-only CompilationResult carrying the frozen locked environment. */
export function makeCompilationResult(artifacts: ContractArtifact[]): CompilationResult {
  return {
    jobId: 'test',
    environment: EXECUTION_ENVIRONMENT,
    compilerLongVersion: EXECUTION_ENVIRONMENT.solcLongVersion,
    source: { id: 0, path: 'Main.sol', utf8: '', sha256: '' },
    diagnostics: [],
    artifacts,
    declaringContracts: {},
    contractSpans: [],
  };
}
