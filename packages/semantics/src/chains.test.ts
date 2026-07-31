import { encodeCall } from '@slotscope/executor';
import { deployContract, fn } from '@slotscope/executor/testing';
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
    Nested internal nest;                                               // slot 5..6

    struct Pair { uint256 a; uint256 b; }
    struct Nested { uint256 head; mapping(address => uint256) inner; }

    function approve(address owner_, address spender, uint256 value) external {
        allowance[owner_][spender] = value;
    }
    function setB(uint256 k, uint256 v) external { mp[k].b = v; }
    function pushArr(uint256 v) external { arr.push(v); }
    function setArr(uint256 i, uint256 v) external { arr[i] = v; }
    function pushPacked(uint64 v) external { packedArr.push(v); }
    function setMb(bytes4 k, uint256 v) external { mb[k] = v; }
    function setNested(address k, uint256 v) external { nest.inner[k] = v; }
}
`;

async function deployedCorpus() {
  return deployContract(CORPUS_SOURCE, 'Corpus');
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

describe('reference heads nested inside a struct', () => {
  it('grounds a mapping declared inside a struct, instead of giving up', async () => {
    const { executor, address, layout } = await deployedCorpus();
    const result = await executor.call(
      {
        toHex: address,
        dataHex: encodeCall(fn('setNested', ['address', 'uint256']), [OWNER, '42']),
      },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const write = resolveAccesses(result.observations!, layout).find((r) => r.kind === 'sstore')!;
    expect(write.status).toBe('exact');
    expect(write.label).toBe(`nest.inner[${OWNER}]`);
    expect(write.baseVariable).toBe('nest.inner');
    expect(write.decodedValues).toEqual([
      { path: write.label, typeLabel: 'uint256', display: '42' },
    ]);
  });
});

const TRANSIENT_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

contract Tr {
    uint256 internal persistent;                 // persistent slot 0
    uint256 internal transient lock;             // transient slot 0 — a DIFFERENT space
    address internal transient who;              // transient slot 1

    function run() external {
        persistent = 1;
        lock = 9;
        who = msg.sender;
    }
}
`;

describe('transient storage is its own address space (v1.5)', () => {
  it('names a transient write from the transient layout, never the persistent one', async () => {
    const { executor, address, layout, transientLayout } = await deployContract(
      TRANSIENT_SOURCE,
      'Tr',
    );
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('run', []), []) },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const resolutions = resolveAccesses(result.observations!, layout, { transientLayout });

    const tstores = resolutions.filter((r) => r.kind === 'tstore');
    expect(tstores.map((r) => r.label)).toEqual(['lock', 'who']);
    expect(tstores.every((r) => r.status === 'exact')).toBe(true);

    // Both spaces have a slot 0. The persistent write must keep its own name.
    const sstore = resolutions.find((r) => r.kind === 'sstore')!;
    expect(sstore.label).toBe('persistent');
    expect(tstores[0]!.label).not.toBe('persistent');
  });

  it('never gives a transient write the persistent write from the same slot as its previous value', async () => {
    // Regression: previousValueHex was tracked in one Map keyed by slotHex
    // alone, shared across both spaces. persistent=1 (sstore, slot 0) runs
    // before lock=9 (tstore, slot 0) — the same slot NUMBER in a DIFFERENT
    // space — so a shared map would incorrectly hand lock the persistent
    // word as its "previous" value instead of leaving it null (first touch).
    const { executor, address, layout, transientLayout } = await deployContract(
      TRANSIENT_SOURCE,
      'Tr',
    );
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('run', []), []) },
      { captureTrace: true },
    );
    const resolutions = resolveAccesses(result.observations!, layout, { transientLayout });

    const sstore = resolutions.find((r) => r.kind === 'sstore')!;
    expect(sstore.previousValueHex).toBeNull();
    const lockWrite = resolutions.find((r) => r.kind === 'tstore' && r.label === 'lock')!;
    expect(lockWrite.previousValueHex).toBeNull();
  });

  it('leaves a transient access unresolved when no transient layout is supplied', async () => {
    const { executor, address, layout } = await deployContract(TRANSIENT_SOURCE, 'Tr');
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('run', []), []) },
      { captureTrace: true },
    );
    const tstore = resolveAccesses(result.observations!, layout).find((r) => r.kind === 'tstore')!;
    expect(tstore.status).toBe('unresolved');
    expect(tstore.label).toBeNull();
  });
});
