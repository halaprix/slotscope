import type { RawStorageLayout } from '@slotscope/domain';
import { createCancunExecutor, encodeCall, type AbiFunction } from '@slotscope/executor';
import { compileCreationBytecode } from '@slotscope/executor/testing';
import solc from 'solc';
import { describe, expect, it } from 'vitest';
import { resolveAccesses } from './resolve.ts';
import { decodeStringChunk, decodeStringSlot } from './strings.ts';

/** Corpus part 2 (plan S3): strings, migration, and the unresolved case. */
const CORPUS_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

contract StringsCorpus {
    string internal s; // slot 0

    function setShort() external { s = "hi"; }
    function setLong() external {
        s = "this string is definitely longer than 31 bytes!";
    }
    /// Custom assembly hash scheme (96-byte input): deliberately NOT a solc
    /// layout derivation — the roadmap requires this to stay Unresolved.
    function rawWrite() external {
        assembly {
            mstore(0x00, 0xdead)
            mstore(0x20, 0xbeef)
            mstore(0x40, 0xf00d)
            sstore(keccak256(0x00, 0x60), 42)
        }
    }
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
          outputSelection: { '*': { StringsCorpus: ['storageLayout'] } },
        },
      }),
    ),
  ) as { contracts: Record<string, Record<string, { storageLayout: RawStorageLayout }>> };
  return output.contracts['Main.sol']!['StringsCorpus']!.storageLayout;
}

function fn(name: string): AbiFunction {
  return { type: 'function', name, inputs: [], outputs: [], stateMutability: 'nonpayable' };
}

async function deployedCorpus() {
  const executor = createCancunExecutor();
  const deployed = await executor.deploy({
    creationBytecodeHex: compileCreationBytecode(CORPUS_SOURCE, 'StringsCorpus'),
  });
  expect(deployed.success).toBe(true);
  return { executor, address: deployed.createdAddressHex!, layout: corpusLayout() };
}

describe('non-canonical encodings and chunk previews (S7 review fixes)', () => {
  it('classifies non-canonical markers as invalid instead of claiming a form', () => {
    // Even low byte but length 33 > 31: not a canonical short form.
    expect(decodeStringSlot('0'.repeat(62) + '42', true).form).toBe('invalid');
    // Odd marker encoding length 1 < 32: not a canonical long form.
    expect(decodeStringSlot(3n.toString(16).padStart(64, '0'), true).form).toBe('invalid');
  });

  it('chunk previews strip only trailing padding, never truncating at embedded NULs', () => {
    const withPadding = Buffer.from('hello').toString('hex').padEnd(64, '0');
    expect(decodeStringChunk(withPadding)).toBe('hello');
    const embeddedNul = Buffer.from('a\u0000b').toString('hex').padEnd(64, '0');
    const preview = decodeStringChunk(embeddedNul);
    expect(preview.length).toBe(3); // NUL preserved, not a truncation point
    expect(preview.endsWith('b')).toBe(true);
  });
});

describe('string forms (S3)', () => {
  it('decodes short and long slot forms', () => {
    // "hi" short form: 'hi' left-aligned + 2*2 = 4 in the low byte.
    const short = '6869' + '0'.repeat(58) + '2'.repeat(2);
    expect(decodeStringSlot(short.replace(/2{2}$/, '04'), true)).toEqual({
      form: 'short',
      byteLength: 2,
      text: 'hi',
    });
    // length 48 long marker: 48*2+1 = 97.
    expect(decodeStringSlot(97n.toString(16).padStart(64, '0'), true)).toEqual({
      form: 'long',
      byteLength: 48,
      text: null,
    });
  });

  it('resolves a short string write with the decoded text', async () => {
    const { executor, address, layout } = await deployedCorpus();
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('setShort'), []) },
      { captureTrace: true },
    );
    const resolutions = resolveAccesses(result.observations!, layout);
    const write = resolutions.find((r) => r.kind === 'sstore')!;
    expect(write.status).toBe('exact');
    expect(write.label).toBe('s');
    expect(write.decodedValues[0]!.display).toContain('"hi"');
    expect(write.decodedValues[0]!.display).toContain('short form');
    expect(write.migration).toBeNull();
  });

  it('flags the 31→32+ byte migration on the exact write and names the data slots', async () => {
    const { executor, address, layout } = await deployedCorpus();
    await executor.call({ toHex: address, dataHex: encodeCall(fn('setShort'), []) });
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('setLong'), []) },
      { captureTrace: true },
    );
    const resolutions = resolveAccesses(result.observations!, layout);

    const markerWrite = resolutions.find(
      (r) => r.kind === 'sstore' && r.label === 's' && r.migration !== null,
    );
    expect(markerWrite).toBeDefined();
    expect(markerWrite!.migration).toBe('to-long');
    expect(markerWrite!.decodedValues[0]!.display).toContain('long form');
    expect(markerWrite!.reasoning.map((n) => n.fact).join(' | ')).toContain('migrates the value');

    const dataWrites = resolutions.filter(
      (r) => r.kind === 'sstore' && (r.label?.includes('(data slot') ?? false),
    );
    expect(dataWrites.length).toBeGreaterThanOrEqual(2); // 48 bytes → 2 data words
    expect(dataWrites[0]!.label).toBe('s (data slot 0)');
    expect(dataWrites[0]!.decodedValues[0]!.display).toContain('this string');
    expect(dataWrites[0]!.status).toBe('exact');
  });

  it('keeps a custom assembly hash write Unresolved with the raw slot and value', async () => {
    const { executor, address, layout } = await deployedCorpus();
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('rawWrite'), []) },
      { captureTrace: true },
    );
    expect(result.success).toBe(true);
    const resolutions = resolveAccesses(result.observations!, layout);
    const write = resolutions.find((r) => r.kind === 'sstore')!;
    expect(write.status).toBe('unresolved');
    expect(write.label).toBeNull();
    expect(write.decodedValues[0]!.display).toBe(`0x${'0'.repeat(62)}2a`); // raw 42
    expect(write.reasoning[0]!.fact).toContain('no grounded derivation');
  });

  it('annotates Cancun cold/warm access costs', async () => {
    const { executor, address, layout } = await deployedCorpus();
    await executor.call({ toHex: address, dataHex: encodeCall(fn('setShort'), []) });
    const result = await executor.call(
      { toHex: address, dataHex: encodeCall(fn('setLong'), []) },
      { captureTrace: true },
    );
    const resolutions = resolveAccesses(result.observations!, layout);
    const firstRead = resolutions.find((r) => r.kind === 'sload')!;
    expect(firstRead.accessCostNote).toBe('cold access · 2,100 gas');
    const laterOnSameSlot = resolutions.find(
      (r) => r.kind === 'sstore' && r.stepIndex > firstRead.stepIndex && r.label === 's',
    );
    expect(laterOnSameSlot?.accessCostNote).toBe('warm slot (+100 gas access)');
  });
});
