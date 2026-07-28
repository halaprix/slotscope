import { describe, expect, it } from 'vitest';
import {
  AbiUnsupportedError,
  AbiValueError,
  decodeOutputs,
  encodeCall,
  functionSignature,
  isSupportedStaticType,
  selectorHex,
  type AbiFunction,
} from './abi.ts';

const positionValue: AbiFunction = {
  type: 'function',
  name: 'positionValue',
  inputs: [{ name: 'candidate', type: 'uint128' }],
  outputs: [{ name: '', type: 'uint256' }],
  stateMutability: 'view',
};

describe('ABI codec (X4)', () => {
  it('computes the known fixture selector', () => {
    expect(functionSignature(positionValue)).toBe('positionValue(uint128)');
    // Independently confirmed by PUSH4 0xbe4f7ab1 in the golden assembly.
    expect(selectorHex('positionValue(uint128)')).toBe('be4f7ab1');
  });

  it('encodes static arguments against known vectors', () => {
    expect(encodeCall(positionValue, ['5'])).toBe(`be4f7ab1${'5'.padStart(64, '0')}`);
    const mixed: AbiFunction = {
      type: 'function',
      name: 'f',
      inputs: [
        { name: 'a', type: 'bool' },
        { name: 'b', type: 'address' },
        { name: 'c', type: 'int8' },
        { name: 'd', type: 'bytes4' },
      ],
      outputs: [],
      stateMutability: 'nonpayable',
    };
    const encoded = encodeCall(mixed, [
      'true',
      '0x00000000000000000000000000000000DeaDBeef',
      '-1',
      '0xdeadbeef',
    ]);
    expect(encoded.slice(8)).toBe(
      '1'.padStart(64, '0') +
        '00000000000000000000000000000000deadbeef'.padStart(64, '0') +
        'f'.repeat(64) + // -1 in two's complement
        'deadbeef'.padEnd(64, '0'),
    );
  });

  it('rejects out-of-range and malformed values with typed errors', () => {
    expect(() => encodeCall(positionValue, ['-1'])).toThrow(AbiValueError);
    expect(() => encodeCall(positionValue, ['x'])).toThrow(AbiValueError);
    expect(() => encodeCall(positionValue, [(1n << 128n).toString()])).toThrow(AbiValueError);
    expect(() => encodeCall(positionValue, [])).toThrow(AbiValueError);
    const bad: AbiFunction = {
      ...positionValue,
      inputs: [{ name: 'm', type: 'mapping(address => uint256)' }],
    };
    expect(() => encodeCall(bad, ['x'])).toThrow(AbiUnsupportedError);
  });

  it('classifies supported static types', () => {
    for (const type of ['uint256', 'uint8', 'int128', 'bool', 'address', 'bytes32']) {
      expect(isSupportedStaticType(type)).toBe(true);
    }
    for (const type of ['string', 'bytes', 'uint256[]', 'tuple']) {
      expect(isSupportedStaticType(type)).toBe(false);
    }
  });

  it('decodes static outputs', () => {
    expect(decodeOutputs(positionValue, '5'.padStart(64, '0'))).toEqual([
      { type: 'uint256', display: '5' },
    ]);
    const intFn: AbiFunction = {
      ...positionValue,
      outputs: [{ name: '', type: 'int256' }],
    };
    expect(decodeOutputs(intFn, 'f'.repeat(64))).toEqual([{ type: 'int256', display: '-1' }]);
    const boolFn: AbiFunction = { ...positionValue, outputs: [{ name: '', type: 'bool' }] };
    expect(decodeOutputs(boolFn, '1'.padStart(64, '0'))).toEqual([
      { type: 'bool', display: 'true' },
    ]);
  });
});
