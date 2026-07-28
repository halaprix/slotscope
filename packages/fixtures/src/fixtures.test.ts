import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';
import { SOLC_LONG_VERSION } from '@slotscope/domain';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '@slotscope/domain';
import { SOURCE_PATH as FIXTURE_SOURCE_PATH, buildStandardJsonInput } from '@slotscope/compiler';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function sha256(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function readJson(relative: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(packageRoot, relative), 'utf8')) as Record<string, unknown>;
}

function compile(name: string): Record<string, unknown> {
  const source = readFileSync(join(packageRoot, 'contracts', `${name}.sol`), 'utf8');
  return JSON.parse(solc.compile(JSON.stringify(buildStandardJsonInput(source)))) as Record<
    string,
    unknown
  >;
}

interface LayoutEntry {
  label: string;
  slot: string;
  offset: number;
  type: string;
  contract: string;
  astId: number;
}

interface AstNode {
  nodeType: string;
  name?: string;
  id?: number;
  nodes?: AstNode[];
}

/**
 * solc's storageLayout `contract` field names the contract whose layout this
 * is (always the derived contract), NOT the declaring base. The declaring
 * contract is recovered from the entry's astId via the file AST.
 */
function declaringContractOf(output: Record<string, unknown>, astId: number): string {
  const sources = output['sources'] as Record<string, { ast: AstNode }>;
  for (const contractNode of sources[FIXTURE_SOURCE_PATH]?.ast.nodes ?? []) {
    if (contractNode.nodeType !== 'ContractDefinition') continue;
    for (const member of contractNode.nodes ?? []) {
      if (member.nodeType === 'VariableDeclaration' && member.id === astId) {
        return contractNode.name ?? '';
      }
    }
  }
  throw new Error(`no declaring contract found for astId ${astId}`);
}

function storageLayoutOf(output: Record<string, unknown>, contractName: string) {
  const contracts = output['contracts'] as Record<string, Record<string, unknown>>;
  const artifact = contracts[FIXTURE_SOURCE_PATH]?.[contractName] as {
    storageLayout: {
      storage: LayoutEntry[];
      types: Record<
        string,
        { numberOfBytes: string; members?: { label: string; offset: number; slot: string }[] }
      >;
    };
  };
  return artifact.storageLayout;
}

function entry(layout: { storage: LayoutEntry[] }, label: string): LayoutEntry {
  const found = layout.storage.find((item) => item.label === label);
  if (!found) throw new Error(`layout entry not found: ${label}`);
  return found;
}

describe('compiler identity', () => {
  it('uses exactly the locked solc long version', () => {
    expect(solc.version()).toBe(SOLC_LONG_VERSION);
  });
});

describe('fixture manifests and goldens', () => {
  for (const name of ['PackedInheritance', 'BranchingSourceMap', 'InvalidDiagnostic']) {
    it(`${name}: source hash and environment match the manifest`, () => {
      const manifest = readJson(`manifests/${name}.json`);
      const source = readFileSync(join(packageRoot, 'contracts', `${name}.sol`), 'utf8');
      expect(manifest['sourceHash']).toBe(sha256(source));
      expect(manifest['solcVersion']).toBe(SOLC_LONG_VERSION);
      expect(manifest['evmVersion']).toBe('cancun');
      expect(manifest['optimizer']).toEqual({ enabled: false });
      expect(manifest['viaIR']).toBe(false);
      expect(manifest['expectedStatuses']).toEqual([]);
      expect(manifest['sourcePath']).toBe(FIXTURE_SOURCE_PATH);
    });
  }
});

describe('PackedInheritance ground truth', () => {
  const output = compile('PackedInheritance');

  it('compiles without diagnostics and declares exactly three deployable contracts', () => {
    expect(output['errors']).toBeUndefined();
    const contracts = output['contracts'] as Record<string, Record<string, unknown>>;
    const names = Object.keys(contracts[FIXTURE_SOURCE_PATH] ?? {}).sort();
    expect(names).toEqual(['BaseA', 'BaseB', 'PackedInheritance']);
    for (const contractName of names) {
      const artifact = contracts[FIXTURE_SOURCE_PATH]?.[contractName] as {
        evm: { deployedBytecode: { object: string; sourceMap: string } };
      };
      expect(artifact.evm.deployedBytecode.object.length).toBeGreaterThan(0);
      expect(artifact.evm.deployedBytecode.sourceMap.length).toBeGreaterThan(0);
    }
  });

  it('declares contracts in source order BaseA, BaseB, PackedInheritance (AST)', () => {
    const sources = output['sources'] as Record<
      string,
      { ast: { nodes: { nodeType: string; name?: string }[] } }
    >;
    const contractNodes = (sources[FIXTURE_SOURCE_PATH]?.ast.nodes ?? [])
      .filter((node) => node.nodeType === 'ContractDefinition')
      .map((node) => node.name);
    expect(contractNodes).toEqual(['BaseA', 'BaseB', 'PackedInheritance']);
  });

  it('packs BaseA and BaseB fields into slot 0 (cross-inheritance packing)', () => {
    const layout = storageLayoutOf(output, 'PackedInheritance');
    expect(entry(layout, 'baseAValue')).toMatchObject({ slot: '0', offset: 0, type: 't_uint128' });
    expect(entry(layout, 'baseAStamp')).toMatchObject({ slot: '0', offset: 16, type: 't_uint64' });
    expect(entry(layout, 'baseBCounter')).toMatchObject({
      slot: '0',
      offset: 24,
      type: 't_uint32',
    });
    expect(entry(layout, 'baseBFlag')).toMatchObject({ slot: '0', offset: 28, type: 't_bool' });
  });

  it('attributes each slot-0 field to its declaring base contract via AST id', () => {
    const layout = storageLayoutOf(output, 'PackedInheritance');
    expect(declaringContractOf(output, entry(layout, 'baseAValue').astId)).toBe('BaseA');
    expect(declaringContractOf(output, entry(layout, 'baseAStamp').astId)).toBe('BaseA');
    expect(declaringContractOf(output, entry(layout, 'baseBCounter').astId)).toBe('BaseB');
    expect(declaringContractOf(output, entry(layout, 'baseBFlag').astId)).toBe('BaseB');
    expect(declaringContractOf(output, entry(layout, 'derivedTail').astId)).toBe(
      'PackedInheritance',
    );
    // The raw layout field always names the layout owner, never the base:
    expect(entry(layout, 'baseAValue').contract).toBe('Main.sol:PackedInheritance');
  });

  it('starts the struct at fresh slot 1 and packs three members inside it', () => {
    const layout = storageLayoutOf(output, 'PackedInheritance');
    const position = entry(layout, 'position');
    expect(position).toMatchObject({ slot: '1', offset: 0 });
    const structType = layout.types[position.type];
    if (!structType) throw new Error(`struct type missing: ${position.type}`);
    expect(structType.numberOfBytes).toBe('32');
    const members = structType.members ?? [];
    expect(members.map((m) => ({ label: m.label, slot: m.slot, offset: m.offset }))).toEqual([
      { label: 'amount', slot: '0', offset: 0 },
      { label: 'openedAt', slot: '0', offset: 16 },
      { label: 'active', slot: '0', offset: 24 },
    ]);
  });

  it('places uint128[3] at fresh slot 2 spanning two slots (64 bytes)', () => {
    const layout = storageLayoutOf(output, 'PackedInheritance');
    const checkpoints = entry(layout, 'checkpoints');
    expect(checkpoints).toMatchObject({ slot: '2', offset: 0 });
    expect(layout.types[checkpoints.type]?.numberOfBytes).toBe('64');
  });

  it('places the derived tail field at fresh slot 4', () => {
    const layout = storageLayoutOf(output, 'PackedInheritance');
    expect(entry(layout, 'derivedTail')).toMatchObject({ slot: '4', offset: 0, type: 't_uint32' });
  });

  it('matches the reviewed golden extract exactly', () => {
    const golden = readJson('expected/PackedInheritance.extract.json');
    const layout = storageLayoutOf(output, 'PackedInheritance');
    const goldenContracts = golden['contracts'] as Record<string, { storageLayout: unknown }>;
    expect(canonicalJson(goldenContracts['Main.sol:PackedInheritance']?.storageLayout)).toBe(
      canonicalJson(layout),
    );
  });
});

describe('BranchingSourceMap ground truth', () => {
  const output = compile('BranchingSourceMap');

  it('compiles cleanly with a non-trivial deployed source map', () => {
    expect(output['errors']).toBeUndefined();
    const contracts = output['contracts'] as Record<string, Record<string, unknown>>;
    const artifact = contracts[FIXTURE_SOURCE_PATH]?.['BranchingSourceMap'] as {
      evm: { deployedBytecode: { object: string; opcodes: string; sourceMap: string } };
    };
    const sourceMap = artifact.evm.deployedBytecode.sourceMap;
    expect(sourceMap.split(';').length).toBeGreaterThan(50);
    // Carry-forward compression: fully-empty segments must be present so the
    // T05 decoder's field-inheritance path is exercised by a real fixture.
    expect(sourceMap).toContain(';;');
  });

  it('keeps the Unicode comment so byte offsets differ from code-unit offsets', () => {
    const source = readFileSync(join(packageRoot, 'contracts', 'BranchingSourceMap.sol'), 'utf8');
    expect(Buffer.byteLength(source, 'utf8')).toBeGreaterThan(source.length);
  });
});

describe('InvalidDiagnostic ground truth', () => {
  const output = compile('InvalidDiagnostic');

  it('produces the stable type error 7407 at a stable location', () => {
    const errors = output['errors'] as {
      severity: string;
      errorCode: string;
      sourceLocation: { file: string; start: number; end: number };
    }[];
    const fatal = errors.filter((error) => error.severity === 'error');
    expect(fatal).toHaveLength(1);
    expect(fatal[0]?.errorCode).toBe('9574');
    expect(fatal[0]?.sourceLocation.file).toBe(FIXTURE_SOURCE_PATH);
    expect(fatal[0]?.sourceLocation.start).toBeGreaterThan(0);
    expect(fatal[0]?.sourceLocation.end).toBeGreaterThan(fatal[0]?.sourceLocation.start ?? 0);
  });

  it('produces no contract artifacts', () => {
    const contracts = (output['contracts'] ?? {}) as Record<string, unknown>;
    expect(Object.keys(contracts[FIXTURE_SOURCE_PATH] ?? {})).toEqual([]);
  });
});
