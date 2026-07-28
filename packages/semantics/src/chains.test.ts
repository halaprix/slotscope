import type { RawStorageLayout } from '@slotscope/domain';
import { createCancunExecutor, encodeCall, type AbiFunction } from '@slotscope/executor';
import { compileCreationBytecode } from '@slotscope/executor/testing';
import solc from 'solc';
import { describe, expect, it } from 'vitest';
import { resolveAccesses } from './resolve.ts';

/** Corpus part 1 (plan S2): the roadmap's exact-resolution acceptance cases. */
const CORPUS_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

contract Corpus {
    mapping(address => mapping(address => uint256)) internal allowance; // slot 0
    mapping(uint256 => Pair) internal mp;                               // slot 1
    uint256[] internal arr;                                             // slot 2
    uint64[] internal packedArr;                                        // slot 3
    mapping(bytes4 => uint256) internal mb;                             // slot 4

    struct Pair { uint256 a; uint256 b; }

    function approve(address owner_, address spender, uint256 value) external {
        allowance[owner_][spender] = value;
    }
    function setB(uint256 k, uint256 v) external { mp[k].b = v; }
    function pushArr(uint256 v) external { arr.push(v); }
    function setArr(uint256 i, uint256 v) external { arr[i] = v; }
    function pushPacked(uint64 v) external { packedArr.push(v); }
    function setMb(bytes4 k, uint256 v) external { mb[k] = v; }
}
`;

function corpusLayout(): RawStorageLayout {
  const output = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'Main.sol': { content: CORPUS_SOURCE } },
        settings: {
          evmVersion: 'cancun',
          optimizer: { enabled: false },
          viaIR: false,
          outputSelection: { '*': { Corpus: ['storageLayout'] } },
        },
      }),
    ),
  ) as { contracts: Record<string, Record<string, { storageLayout: RawStorageLayout }>> };
  return output.contracts['Main.sol']!['Corpus']!.storageLayout;
}

function fn(name: string, types: string[]): AbiFunction {
  return {
    type: 'function',
    name,
    inputs: types.map((type, index) => ({ name: `a${index}`, type })),
    outputs: [],
    stateMutability: 'nonpayable',
  };
}

async function deployedCorpus() {
  const executor = createCancunExecutor();
  const creation = compileCreationBytecode(CORPUS_SOURCE, 'Corpus');
  const deployed = await executor.deploy({ creationBytecodeHex: creation });
  expect(deployed.success).toBe(true);
  return { executor, address: deployed.createdAddressHex!, layout: corpusLayout() };
}

const OWNER = `0x${'aa'.repeat(20)}`;
const SPENDER = `0x${'bb'.repeat(20)}`;

describe('fixed-width bytes mapping keys (S7 review fix)', () => {
  it('renders bytes4 keys at their declared width, not padded to 32 bytes', async () => {
    const { executor, address, layout } = await deployedCorpus();
    const result = await executor.call(
      {
        toHex: address,
        dataHex: encodeCall(fn('setMb', ['bytes4', 'uint256']), ['0xdeadbeef', '9']),
      },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const write = resolveAccesses(result.observations!, layout).find((r) => r.kind === 'sstore')!;
    expect(write.status).toBe('exact');
    expect(write.label).toBe('mb[0xdeadbeef]');
  });
});

describe('keccak-chain resolution (S2, roadmap acceptance)', () => {
  it('resolves the nested allowance mapping to an Exact two-hop label', async () => {
    const { executor, address, layout } = await deployedCorpus();
    const result = await executor.call(
      {
        toHex: address,
        dataHex: encodeCall(fn('approve', ['address', 'address', 'uint256']), [
          OWNER,
          SPENDER,
          '55',
        ]),
      },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const resolutions = resolveAccesses(result.observations!, layout);
    const write = resolutions.find((r) => r.kind === 'sstore')!;

    expect(write.status).toBe('exact');
    expect(write.label).toBe(`allowance[${OWNER}][${SPENDER}]`);
    expect(write.decodedValues).toEqual([
      { path: write.label, typeLabel: 'uint256', display: '55' },
    ]);
    expect(write.baseVariable).toBe('allowance');
    // The two-hop chain is fully grounded: nested hop plus both keys.
    const facts = write.reasoning.map((node) => node.fact).join(' | ');
    expect(facts).toContain('nested mapping hop');
    expect(facts).toContain(`key = ${SPENDER}`);
    expect(facts).toContain(`key = ${OWNER}`);
    expect(facts).toContain('declared slot of mapping allowance');
    expect(Math.max(...write.reasoning.map((node) => node.depth))).toBeGreaterThanOrEqual(3);
  });

  it('resolves a non-zero struct member inside a mapping value to an Exact field label', async () => {
    const { executor, address, layout } = await deployedCorpus();
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('setB', ['uint256', 'uint256']), ['9', '3']) },
      { captureTrace: true },
    );
    const resolutions = resolveAccesses(result.observations!, layout);
    const write = resolutions.find((r) => r.kind === 'sstore')!;
    expect(write.status).toBe('exact');
    expect(write.label).toBe('mp[9].b');
    expect(write.decodedValues[0]!.display).toBe('3');
    expect(write.reasoning.map((n) => n.fact).join(' | ')).toContain('struct member b');
  });

  it('resolves a dynamic-array write to the correct arr[i] through stride arithmetic', async () => {
    const { executor, address, layout } = await deployedCorpus();
    for (let i = 0; i < 3; i += 1) {
      const grow = await executor.call(
        { toHex: address, dataHex: encodeCall(fn('pushArr', ['uint256']), [String(i)]) },
        { captureTrace: true },
      );
      expect(grow.success).toBe(true);
    }
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('setArr', ['uint256', 'uint256']), ['2', '11']) },
      { captureTrace: true },
    );
    const resolutions = resolveAccesses(result.observations!, layout);
    const write = resolutions.find((r) => r.kind === 'sstore')!;
    expect(write.status).toBe('exact');
    expect(write.label).toBe('arr[2]');
    expect(write.decodedValues[0]!.display).toBe('11');
    // The bounds check SLOAD on the base slot is named as the length.
    const lengthRead = resolutions.find((r) => r.kind === 'sload')!;
    expect(lengthRead.label).toBe('arr.length');
    expect(lengthRead.status).toBe('exact');
  });

  it('labels packed dynamic-array element slots with their index range and per-element values', async () => {
    const { executor, address, layout } = await deployedCorpus();
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('pushPacked', ['uint64']), ['7']) },
      { captureTrace: true },
    );
    const resolutions = resolveAccesses(result.observations!, layout);
    const writes = resolutions.filter((r) => r.kind === 'sstore');
    const lengthWrite = writes.find((r) => r.label === 'packedArr.length');
    expect(lengthWrite).toBeDefined();
    expect(lengthWrite!.decodedValues[0]!.display).toBe('1');
    const dataWrite = writes.find((r) => r.label === 'packedArr[0..3]');
    expect(dataWrite).toBeDefined();
    expect(dataWrite!.status).toBe('exact');
    expect(dataWrite!.decodedValues.map((v) => v.display)).toEqual(['7', '0', '0', '0']);
    expect(dataWrite!.decodedValues[0]!.path).toBe('packedArr[0]');
  });
});
