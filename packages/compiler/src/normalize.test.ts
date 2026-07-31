import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Utf8IndexMap } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { NormalizationError, normalize } from './normalize.ts';
import type { SolcOutput } from './protocol.ts';

const fixturesRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures');

/** Rebuild a minimal SolcOutput from the fixture golden extract (test input). */
function outputFromExtract(name: string): { output: SolcOutput; source: string } {
  const extract = JSON.parse(
    readFileSync(join(fixturesRoot, 'expected', `${name}.extract.json`), 'utf8'),
  ) as {
    diagnostics: {
      severity: 'error' | 'warning' | 'info';
      code: string | null;
      message: string;
      sourceLocation: { file: string; start: number; end: number } | null;
    }[];
    contracts: Record<
      string,
      {
        storageLayout: unknown;
        deployedBytecode: { object: string; opcodes: string; sourceMap: string };
      }
    >;
  };
  const source = readFileSync(join(fixturesRoot, 'contracts', `${name}.sol`), 'utf8');
  const contracts: NonNullable<SolcOutput['contracts']> = { 'Main.sol': {} };
  for (const [fqn, contract] of Object.entries(extract.contracts)) {
    const contractName = fqn.split(':')[1] ?? fqn;
    contracts['Main.sol']![contractName] = {
      storageLayout: contract.storageLayout,
      evm: { deployedBytecode: contract.deployedBytecode },
    };
  }
  const output: SolcOutput = {
    errors: extract.diagnostics.map((d) => ({
      severity: d.severity,
      errorCode: d.code ?? undefined,
      message: d.message,
      sourceLocation: d.sourceLocation
        ? { file: d.sourceLocation.file, start: d.sourceLocation.start, end: d.sourceLocation.end }
        : undefined,
    })),
    contracts,
  };
  return { output, source };
}

describe('normalize on the public fixture', () => {
  it('is deterministic across two runs and deeply frozen', async () => {
    const { output, source } = outputFromExtract('PackedInheritance');
    const first = await normalize('job-1', source, output);
    const second = await normalize('job-1', source, output);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.artifacts)).toBe(true);
    expect(Object.isFrozen(first.artifacts[0])).toBe(true);
    expect(Object.isFrozen(first.artifacts[0]?.instructions)).toBe(true);
    expect(Object.isFrozen(first.artifacts[0]?.instructions[0])).toBe(true);
  });

  it('produces exactly one relation per instruction for every artifact', async () => {
    const { output, source } = outputFromExtract('PackedInheritance');
    const result = await normalize('job-1', source, output);
    expect(result.artifacts).toHaveLength(3);
    for (const artifact of result.artifacts) {
      expect(artifact.deployable).toBe(true);
      expect(artifact.instructions.length).toBeGreaterThan(0);
      expect(artifact.relations.length).toBe(artifact.instructions.length);
      for (const [index, relation] of artifact.relations.entries()) {
        expect(relation.instructionIndex).toBe(index);
      }
    }
  });

  it('sorts artifacts by AST source position when the AST is present', async () => {
    const { output, source } = outputFromExtract('PackedInheritance');
    // Without an AST, order falls back to fully qualified name — which for
    // this fixture matches source order (BaseA, BaseB, PackedInheritance).
    const result = await normalize('job-1', source, output);
    expect(result.artifacts.map((a) => a.contractName)).toEqual([
      'BaseA',
      'BaseB',
      'PackedInheritance',
    ]);
  });

  it('gives artifacts deterministic environment-scoped ids and carries the layout', async () => {
    const { output, source } = outputFromExtract('PackedInheritance');
    const result = await normalize('job-1', source, output);
    const ids = new Set(result.artifacts.map((a) => a.id));
    expect(ids.size).toBe(3);
    for (const artifact of result.artifacts) {
      expect(artifact.id).toMatch(/^[0-9a-f]{64}$/);
      expect(artifact.storageLayout?.storage).toBeDefined();
    }
    const again = await normalize('job-2', source, output);
    expect(again.artifacts.map((a) => a.id)).toEqual(result.artifacts.map((a) => a.id));
  });

  it('keeps every mapped relation inside the source byte range (Unicode-safe)', async () => {
    const { output, source } = outputFromExtract('BranchingSourceMap');
    const result = await normalize('job-1', source, output);
    const map = new Utf8IndexMap(source);
    const artifact = result.artifacts[0];
    expect(artifact).toBeDefined();
    let mapped = 0;
    for (const relation of artifact?.relations ?? []) {
      if (!relation.mapped) continue;
      mapped += 1;
      expect(relation.byteStart + relation.byteLength).toBeLessThanOrEqual(map.byteLength);
      // Byte offsets convert cleanly to code units (multi-byte comment shifts them).
      const startCu = map.toCodeUnit(relation.byteStart);
      const endCu = map.toCodeUnit(relation.byteStart + relation.byteLength);
      expect(endCu).toBeGreaterThanOrEqual(startCu);
    }
    expect(mapped).toBeGreaterThan(0);
    expect(map.byteLength).toBeGreaterThan(map.codeUnitLength); // Unicode fixture is real
  });
});

describe('normalize diagnostics ordering', () => {
  it('sorts by source start, then severity, then code', async () => {
    const output: SolcOutput = {
      errors: [
        {
          severity: 'warning',
          errorCode: '2000',
          message: 'later',
          sourceLocation: { file: 'Main.sol', start: 50, end: 55 },
        },
        {
          severity: 'warning',
          errorCode: '1000',
          message: 'same-start warning',
          sourceLocation: { file: 'Main.sol', start: 10, end: 12 },
        },
        {
          severity: 'error',
          errorCode: '9999',
          message: 'same-start error',
          sourceLocation: { file: 'Main.sol', start: 10, end: 12 },
        },
        { severity: 'info', errorCode: undefined, message: 'no location' },
        {
          severity: 'warning',
          errorCode: '1878',
          message: 'whole-file (SPDX) warning',
          sourceLocation: { file: 'Main.sol', start: -1, end: -1 },
        },
      ],
      contracts: { 'Main.sol': {} },
    };
    const result = await normalize('job-1', 'contract A {}', output);
    expect(result.diagnostics.map((d) => d.message)).toEqual([
      'whole-file (SPDX) warning',
      'no location',
      'same-start error',
      'same-start warning',
      'later',
    ]);
    // start -1 has no usable range and must normalize to a null location.
    expect(result.diagnostics[0]?.location).toBeNull();
  });
});

describe('contract spans', () => {
  it('extracts contract byte spans in source order from the AST', async () => {
    const output: SolcOutput = {
      contracts: { 'Main.sol': {} },
      sources: {
        'Main.sol': {
          id: 0,
          ast: {
            nodes: [
              { nodeType: 'ContractDefinition', name: 'B', src: '50:40:0' },
              { nodeType: 'ContractDefinition', name: 'A', src: '0:45:0' },
              { nodeType: 'PragmaDirective', src: '0:23:0' },
            ],
          },
        },
      },
    };
    const result = await normalize('job-1', 'x', output);
    expect(result.contractSpans).toEqual([
      { name: 'A', byteStart: 0, byteLength: 45 },
      { name: 'B', byteStart: 50, byteLength: 40 },
    ]);
  });

  it('is empty without an AST', async () => {
    const result = await normalize('job-1', 'x', { contracts: { 'Main.sol': {} } });
    expect(result.contractSpans).toEqual([]);
  });
});

describe('normalize failure modes', () => {
  const base = (deployed: { object: string; sourceMap: string }): SolcOutput => ({
    contracts: {
      'Main.sol': {
        Broken: { evm: { deployedBytecode: { ...deployed, opcodes: '' } } },
      },
    },
  });

  it('rejects malformed bytecode hex', async () => {
    await expect(
      normalize('job-1', 'x', base({ object: '60zz', sourceMap: '0:1:0' })),
    ).rejects.toBeInstanceOf(NormalizationError);
  });

  it('rejects truncated PUSH data', async () => {
    await expect(
      normalize('job-1', 'x', base({ object: '7fab', sourceMap: '0:1:0' })),
    ).rejects.toBeInstanceOf(NormalizationError);
  });

  it('rejects a source map demanding more instructions than the code holds', async () => {
    // Trailing code bytes beyond the map are the data section (by design);
    // the fail-closed case is the map claiming instructions that don't exist.
    await expect(
      normalize('job-1', 'x', base({ object: '00', sourceMap: '0:1:0;;' })),
    ).rejects.toThrow(/3 entries for 1 instructions/);
  });

  it('fails closed when a deployable artifact has no source map', async () => {
    await expect(normalize('job-1', 'x', base({ object: '6001', sourceMap: '' }))).rejects.toThrow(
      /deployed source map is missing/,
    );
  });

  it('treats code bytes beyond the source map as a data section, not instructions', async () => {
    // PUSH1 0x01, STOP followed by embedded constant bytes that would be a
    // truncated PUSH20 ('73…') if decoded as code.
    const result = await normalize(
      'job-1',
      'x',
      base({ object: '60010073deadbeef', sourceMap: '0:1:0;' }),
    );
    const artifact = result.artifacts[0]!;
    expect(artifact.instructions).toHaveLength(2);
    expect(artifact.instructions.map((i) => i.opcode)).toEqual(['PUSH1', 'STOP']);
  });

  it('preserves unmapped (-1) entries as compiler-generated relations', async () => {
    const result = await normalize(
      'job-1',
      'x',
      base({ object: '6001600201005f00', sourceMap: '0:5:0;;5:3:0;8:2:-1;;0:1:0' }),
    );
    const relations = result.artifacts[0]?.relations ?? [];
    expect(relations).toHaveLength(6);
    expect(relations[3]?.mapped).toBe(false);
    expect(relations[4]?.mapped).toBe(false); // inherited -1
    expect(relations[5]?.mapped).toBe(true);
  });
});

describe('transient storage layout (v1.5)', () => {
  it('carries solc transientStorageLayout onto the artifact, separate from storage', async () => {
    const output: SolcOutput = {
      contracts: {
        'Main.sol': {
          T: {
            storageLayout: { storage: [], types: {} },
            // Transient numbering is its OWN space: this slot 0 is not the
            // persistent slot 0 and must never be merged with it.
            transientStorageLayout: {
              storage: [
                {
                  astId: 5,
                  contract: 'Main.sol:T',
                  label: 'lock',
                  offset: 0,
                  slot: '0',
                  type: 't_uint256',
                },
              ],
              types: { t_uint256: { encoding: 'inplace', label: 'uint256', numberOfBytes: '32' } },
            },
            evm: { deployedBytecode: { object: '00', opcodes: 'STOP', sourceMap: '0:1:0:-:0' } },
          },
        },
      },
    } as unknown as SolcOutput;
    const result = await normalize('job-t', 'pragma solidity 0.8.36;\ncontract T {}\n', output);
    const artifact = result.artifacts[0]!;
    expect(artifact.transientStorageLayout?.storage[0]).toMatchObject({
      label: 'lock',
      slot: '0',
    });
    expect(artifact.storageLayout?.storage).toEqual([]);
  });

  it('is null when solc reports no transient layout', async () => {
    const output: SolcOutput = {
      contracts: {
        'Main.sol': {
          P: {
            storageLayout: { storage: [], types: {} },
            evm: { deployedBytecode: { object: '00', opcodes: 'STOP', sourceMap: '0:1:0:-:0' } },
          },
        },
      },
    } as unknown as SolcOutput;
    const result = await normalize('job-p', 'pragma solidity 0.8.36;\ncontract P {}\n', output);
    expect(result.artifacts[0]!.transientStorageLayout).toBeNull();
  });
});
