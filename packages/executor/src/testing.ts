/**
 * Test-only compilation helpers for executor and semantics suites.
 * Node-only: imports solc directly. All compiles go through the production
 * Standard JSON builder so the locked environment can never drift here.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_PATH, buildStandardJsonInput } from '@slotscope/compiler';
import type { RawStorageLayout } from '@slotscope/domain';
import solc from 'solc';
import type { AbiFunction } from './abi.ts';
import { createCancunExecutor, type EthereumJsExecutor } from './ethereumjs-adapter.ts';

const fixturesRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures');

/** The locked-environment input with only the output selection narrowed. */
function compileSelection<T>(sourceUtf8: string, contractName: string, selection: string[]): T {
  const base = buildStandardJsonInput(sourceUtf8) as { settings: object };
  const input = {
    ...base,
    settings: {
      ...base.settings,
      outputSelection: { '*': { [contractName]: selection } },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input))) as {
    contracts?: Record<string, Record<string, T>>;
  };
  const artifact = output.contracts?.[SOURCE_PATH]?.[contractName];
  if (artifact === undefined) {
    throw new Error(`test helper: ${contractName} failed to compile`);
  }
  return artifact;
}

/** Compile one source in the locked environment; return creation bytecode. */
export function compileCreationBytecode(sourceUtf8: string, contractName: string): string {
  const artifact = compileSelection<{ evm: { bytecode: { object: string } } }>(
    sourceUtf8,
    contractName,
    ['evm.bytecode.object'],
  );
  if (artifact.evm.bytecode.object.length === 0) {
    throw new Error(`test helper: ${contractName} produced empty bytecode`);
  }
  return artifact.evm.bytecode.object;
}

/** Compile one source in the locked environment; return its storage layout. */
export function compileStorageLayout(sourceUtf8: string, contractName: string): RawStorageLayout {
  return compileSelection<{ storageLayout: RawStorageLayout }>(sourceUtf8, contractName, [
    'storageLayout',
  ]).storageLayout;
}

/**
 * Transient storage layout (EIP-1153): a separate address space numbered from
 * 0. Null when the contract declares no transient variables.
 */
export function compileTransientStorageLayout(
  sourceUtf8: string,
  contractName: string,
): RawStorageLayout | null {
  return (
    compileSelection<{ transientStorageLayout?: RawStorageLayout }>(sourceUtf8, contractName, [
      'transientStorageLayout',
    ]).transientStorageLayout ?? null
  );
}

/** Minimal nonpayable AbiFunction with positional argument names. */
export function fn(name: string, types: string[] = []): AbiFunction {
  return {
    type: 'function',
    name,
    inputs: types.map((type, index) => ({ name: `a${index}`, type })),
    outputs: [],
    stateMutability: 'nonpayable',
  };
}

export interface DeployedContract {
  readonly executor: EthereumJsExecutor;
  readonly address: string;
  readonly layout: RawStorageLayout;
  readonly transientLayout: RawStorageLayout | null;
}

/** Compile, deploy, and hand back the executor, address, and layout. */
export async function deployContract(
  sourceUtf8: string,
  contractName: string,
): Promise<DeployedContract> {
  const executor = createCancunExecutor();
  const deployed = await executor.deploy({
    creationBytecodeHex: compileCreationBytecode(sourceUtf8, contractName),
  });
  if (!deployed.success || !deployed.createdAddressHex) {
    throw new Error(`test helper: ${contractName} failed to deploy`);
  }
  return {
    executor,
    address: deployed.createdAddressHex,
    layout: compileStorageLayout(sourceUtf8, contractName),
    transientLayout: compileTransientStorageLayout(sourceUtf8, contractName),
  };
}

/** Creation bytecode of the public fixture's final contract. */
export function fixtureCreationBytecode(): string {
  const source = readFileSync(join(fixturesRoot, 'contracts', 'PackedInheritance.sol'), 'utf8');
  return compileCreationBytecode(source, 'PackedInheritance');
}
