/**
 * Test-only compilation helpers for executor suites (deduplicated in the
 * pre-v0.5 audit). Node-only: imports solc directly.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const fixturesRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures');

interface BytecodeOutput {
  contracts: Record<string, Record<string, { evm: { bytecode: { object: string } } }>>;
}

/** Compile one source in the locked environment; return creation bytecode. */
export function compileCreationBytecode(sourceUtf8: string, contractName: string): string {
  const output = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'Main.sol': { content: sourceUtf8 } },
        settings: {
          evmVersion: 'cancun',
          optimizer: { enabled: false },
          viaIR: false,
          outputSelection: { '*': { [contractName]: ['evm.bytecode.object'] } },
        },
      }),
    ),
  ) as BytecodeOutput;
  const object = output.contracts['Main.sol']?.[contractName]?.evm.bytecode.object;
  if (object === undefined || object.length === 0) {
    throw new Error(`test helper: ${contractName} failed to compile`);
  }
  return object;
}

/** Creation bytecode of the public fixture's final contract. */
export function fixtureCreationBytecode(): string {
  const source = readFileSync(join(fixturesRoot, 'contracts', 'PackedInheritance.sol'), 'utf8');
  return compileCreationBytecode(source, 'PackedInheritance');
}
