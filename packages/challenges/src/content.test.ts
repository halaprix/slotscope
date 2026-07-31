/**
 * Golden derivations for every shipped challenge: the expected answers are
 * derived through the real compiler + executor and cross-checked against
 * independent keccak math, so content rot fails CI (ADR 0004 §3).
 */
import { keccak_256 } from '@noble/hashes/sha3.js';
import { SOURCE_PATH, buildStandardJsonInput } from '@slotscope/compiler';
import type { ChallengeDefinition, ContractArtifact } from '@slotscope/domain';
import { bytesToHex, hexToBytes, toWordHex, trimHexZeros } from '@slotscope/domain';
import { createCancunExecutor, encodeCall, functionSignature } from '@slotscope/executor';
import type { AbiFunction } from '@slotscope/executor';
import solc from 'solc';
import { describe, expect, it } from 'vitest';
import { CHALLENGES } from './content.ts';
import { deriveExpected, type RunCalls } from './engine.ts';

function compileArtifact(challenge: ChallengeDefinition): ContractArtifact {
  const base = buildStandardJsonInput(challenge.sourceUtf8) as { settings: object };
  const input = {
    ...base,
    settings: {
      ...base.settings,
      outputSelection: {
        '*': { [challenge.contractName]: ['abi', 'storageLayout', 'evm.bytecode.object'] },
      },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input))) as {
    contracts?: Record<string, Record<string, never>>;
  };
  const raw = output.contracts?.[SOURCE_PATH]?.[challenge.contractName] as {
    abi: ContractArtifact['abi'];
    storageLayout: ContractArtifact['storageLayout'];
    evm: { bytecode: { object: string } };
  };
  expect(raw).toBeDefined();
  return {
    id: challenge.id,
    fullyQualifiedName: `${SOURCE_PATH}:${challenge.contractName}`,
    contractName: challenge.contractName,
    deployable: true,
    deployedByteLength: 0,
    creationBytecodeHex: raw.evm.bytecode.object,
    abi: raw.abi,
    instructions: [],
    relations: [],
    storageLayout: raw.storageLayout,
    transientStorageLayout: null,
  };
}

function makeRunner(artifact: ContractArtifact): RunCalls {
  return async (calls) => {
    const executor = createCancunExecutor();
    const deployed = await executor.deploy({ creationBytecodeHex: artifact.creationBytecodeHex });
    expect(deployed.success).toBe(true);
    let last = null;
    for (const call of calls) {
      const fn = artifact.abi.find(
        (item) =>
          (item as AbiFunction).type === 'function' &&
          functionSignature(item as AbiFunction) === call.fn,
      ) as AbiFunction | undefined;
      expect(fn, `fn ${call.fn}`).toBeDefined();
      last = await executor.call(
        { toHex: deployed.createdAddressHex!, dataHex: encodeCall(fn!, call.args as string[]) },
        { captureTrace: true },
      );
      expect(last.success).toBe(true);
    }
    expect(last?.observations).not.toBeNull();
    return {
      observations: last!.observations!,
      resolvableSteps: new Set(
        last!.steps.filter((step) => step.depth === 0).map((step) => step.stepIndex),
      ),
    };
  };
}

async function derived(id: string): Promise<string> {
  const challenge = CHALLENGES.find((candidate) => candidate.id === id)!;
  const artifact = compileArtifact(challenge);
  return deriveExpected(challenge, artifact, makeRunner(artifact));
}

describe('shipped challenge goldens (V7)', () => {
  it('ships exactly six challenges across the two launch tracks', () => {
    expect(CHALLENGES).toHaveLength(6);
    expect(CHALLENGES.filter((challenge) => challenge.track === 'layout')).toHaveLength(3);
    expect(CHALLENGES.filter((challenge) => challenge.track === 'derivation')).toHaveLength(3);
  });

  it('layout-1: c starts slot 1 (packing)', async () => {
    expect(await derived('layout-1-packing')).toBe('1');
  });

  it('layout-2: d starts slot 2 (packing across the inheritance boundary)', async () => {
    expect(await derived('layout-2-inheritance')).toBe('2');
  });

  it('layout-3: small starts slot 3 (one slot per Pair)', async () => {
    expect(await derived('layout-3-static-array')).toBe('3');
  });

  it('deriv-1: the mapping write resolves to its exact label', async () => {
    expect(await derived('deriv-1-mapping')).toBe(`balances[0x${'aa'.repeat(20)}]`);
  });

  it('deriv-2: arr[2] lives at keccak256(slot 0) + 2 — cross-checked independently', async () => {
    const dataStart = BigInt(`0x${bytesToHex(keccak_256(hexToBytes(toWordHex(0n))))}`);
    expect(await derived('deriv-2-array-stride')).toBe(
      `0x${trimHexZeros(toWordHex(dataStart + 2n))}`,
    );
  });

  it('deriv-3: the unresolved assembly write is the measured 3-word keccak', async () => {
    const input = hexToBytes(toWordHex(0xdeadn) + toWordHex(0xbeefn) + toWordHex(0xf00dn));
    const expected = `0x${trimHexZeros(bytesToHex(keccak_256(input)))}`;
    expect(await derived('deriv-3-unresolved')).toBe(expected);
  });
});

/**
 * Prose-fact pins (ADR 0004 §3): every concrete number cited in a prompt,
 * hint, or explanation is asserted here from the compiled layout — a solc
 * change that moves any of them fails CI before the prose can mislead.
 */
describe('prose facts are pinned to the compiled layout', () => {
  function layoutOf(id: string) {
    const challenge = CHALLENGES.find((candidate) => candidate.id === id)!;
    const artifact = compileArtifact(challenge);
    const entries = new Map(
      artifact.storageLayout!.storage.map((entry) => [
        entry.label,
        { slot: entry.slot, offset: entry.offset, type: entry.type },
      ]),
    );
    return { entries, types: artifact.storageLayout!.types! };
  }

  it('layout-1: a@0+0 (16 B), b@0+16 (8 B, 24 used), c@1 (32 B), d@2', () => {
    const { entries, types } = layoutOf('layout-1-packing');
    expect(entries.get('a')).toMatchObject({ slot: '0', offset: 0 });
    expect(entries.get('b')).toMatchObject({ slot: '0', offset: 16 });
    expect(entries.get('c')).toMatchObject({ slot: '1', offset: 0 });
    expect(entries.get('d')).toMatchObject({ slot: '2', offset: 0 });
    // The widths the prose does arithmetic with (16 + 8 = 24 bytes used).
    expect(types[entries.get('a')!.type]!.numberOfBytes).toBe('16');
    expect(types[entries.get('b')!.type]!.numberOfBytes).toBe('8');
    expect(types[entries.get('c')!.type]!.numberOfBytes).toBe('32');
    expect(entries.get('b')!.offset + 8).toBe(24);
  });

  it('layout-2: a@0, b@1+0 (16 B, 16 free), c packs at 1+16 (16 B), d@2', () => {
    const { entries, types } = layoutOf('layout-2-inheritance');
    expect(entries.get('a')).toMatchObject({ slot: '0', offset: 0 });
    expect(entries.get('b')).toMatchObject({ slot: '1', offset: 0 });
    expect(entries.get('c')).toMatchObject({ slot: '1', offset: 16 });
    expect(entries.get('d')).toMatchObject({ slot: '2', offset: 0 });
    // Both halves are the 16-byte widths the prose reasons with.
    expect(types[entries.get('b')!.type]!.numberOfBytes).toBe('16');
    expect(types[entries.get('c')!.type]!.numberOfBytes).toBe('16');
  });

  it('layout-3: one slot per Pair (16+16), ps@0 ×3, small@3: five 8-byte elements, 4/slot', () => {
    const { entries, types } = layoutOf('layout-3-static-array');
    const ps = entries.get('ps')!;
    const small = entries.get('small')!;
    expect(ps).toMatchObject({ slot: '0' });
    expect(types[ps.type]!.numberOfBytes).toBe('96'); // 3 Pairs × 1 slot
    expect(types[ps.type]!.label).toBe('struct Army.Pair[3]');
    // Pair members are the 16 + 16 bytes the prose adds to 32.
    const pairType = types[types[ps.type]!.base!]!;
    expect(pairType.numberOfBytes).toBe('32');
    for (const member of pairType.members ?? []) {
      expect(types[member.type]!.numberOfBytes).toBe('16');
    }
    expect(small).toMatchObject({ slot: '3', offset: 0 });
    expect(types[small.type]!.label).toBe('uint64[5]'); // five elements
    expect(types[small.type]!.numberOfBytes).toBe('64'); // → 2 slots
    expect(types[types[small.type]!.base!]!.numberOfBytes).toBe('8'); // 4/slot
  });

  it('deriv-1: balances at slot 1 (prose keccak base); the call writes the cited 7', async () => {
    const challenge = CHALLENGES.find((candidate) => candidate.id === 'deriv-1-mapping')!;
    const artifact = compileArtifact(challenge);
    const { entries } = layoutOf('deriv-1-mapping');
    expect(entries.get('total')).toMatchObject({ slot: '0' });
    expect(entries.get('balances')).toMatchObject({ slot: '1' });
    const question = challenge.question as { callFn: string; callArgs: string[] };
    const { observations } = await makeRunner(artifact)([
      { fn: question.callFn, args: question.callArgs },
    ]);
    expect(BigInt(`0x${observations.storage[0]!.valueHex!}`)).toBe(7n);
  });

  it('deriv-2: arr@0, one-slot stride; setup pushes 10/11/12; the write stores 99 after a slot-0 length read', async () => {
    const challenge = CHALLENGES.find((candidate) => candidate.id === 'deriv-2-array-stride')!;
    const artifact = compileArtifact(challenge);
    const { entries, types } = layoutOf('deriv-2-array-stride');
    const arr = entries.get('arr')!;
    expect(arr).toMatchObject({ slot: '0' });
    expect(types[arr.type]!.base).toBe('t_uint256'); // 32-byte stride
    // The setup values the prompt cites.
    expect(challenge.setupCalls.map((call) => call.args[0])).toEqual(['10', '11', '12']);
    const question = challenge.question as { callFn: string; callArgs: string[] };
    expect(question.callArgs).toEqual(['2', '99']);
    const { observations } = await makeRunner(artifact)([
      ...challenge.setupCalls.map((call) => ({ fn: call.fn, args: [...call.args] })),
      { fn: question.callFn, args: question.callArgs },
    ]);
    // Hint 1: the first access of the question call is the bounds-check
    // length READ at slot 0; the write then stores the cited 99.
    const first = observations.storage[0]!;
    expect(first.kind).toBe('sload');
    expect(BigInt(`0x${first.slotHex}`)).toBe(0n);
    const write = observations.storage.find((access) => access.kind === 'sstore')!;
    expect(BigInt(`0x${write.valueHex!}`)).toBe(99n);
  });

  it('deriv-3: the assembly write stores the value 42 the prose cites', async () => {
    const challenge = CHALLENGES.find((candidate) => candidate.id === 'deriv-3-unresolved')!;
    const artifact = compileArtifact(challenge);
    const { observations } = await makeRunner(artifact)([{ fn: 'stash()', args: [] }]);
    expect(BigInt(`0x${observations.storage[0]!.valueHex!}`)).toBe(42n);
  });
});
