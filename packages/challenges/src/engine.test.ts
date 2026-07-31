import { encodeCall, functionSignature } from '@slotscope/executor';
import { deployContract } from '@slotscope/executor/testing';
import { describe, expect, it } from 'vitest';
import { checkAnswer, deriveExpected, type RunCalls } from './engine.ts';
import { validateChallenge } from './schema.ts';

const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;

contract Bank {
    uint128 internal a;
    uint64 internal b;
    mapping(address => uint256) internal balances;

    function depositFor(address who, uint256 amount) external {
        balances[who] += amount;
    }
}
`;

function challenge(question: unknown) {
  return validateChallenge({
    id: 'test',
    track: 'derivation',
    title: 't',
    prompt: 'p',
    sourceUtf8: SOURCE,
    contractName: 'Bank',
    setupCalls: [],
    question,
    hints: [],
    explanation: 'e',
    check: { question: 'q', options: ['x', 'y'], correctIndex: 0 },
  });
}

async function bankRunner(): Promise<{
  artifact: Parameters<typeof deriveExpected>[1];
  run: RunCalls;
}> {
  const { executor, address, layout } = await deployContract(SOURCE, 'Bank');
  const artifact = {
    id: 'a',
    fullyQualifiedName: 'Main.sol:Bank',
    contractName: 'Bank',
    deployable: true,
    deployedByteLength: 0,
    creationBytecodeHex: '',
    abi: [
      {
        type: 'function',
        name: 'depositFor',
        inputs: [
          { name: 'who', type: 'address' },
          { name: 'amount', type: 'uint256' },
        ],
        outputs: [],
        stateMutability: 'nonpayable',
      },
    ],
    instructions: [],
    relations: [],
    storageLayout: layout,
    transientStorageLayout: null,
  } as Parameters<typeof deriveExpected>[1];
  const run: RunCalls = async (calls) => {
    let last;
    for (const call of calls) {
      const fn = artifact.abi.find(
        (item) => item.type === 'function' && functionSignature(item as never) === call.fn,
      );
      if (fn === undefined) throw new Error(`no fn ${call.fn}`);
      last = await executor.call(
        { toHex: address, dataHex: encodeCall(fn as never, call.args as string[]) },
        { captureTrace: true },
      );
    }
    if (last?.observations == null) throw new Error('no observations');
    return {
      observations: last.observations,
      resolvableSteps: new Set(
        last.steps.filter((step) => step.depth === 0).map((step) => step.stepIndex),
      ),
    };
  };
  return { artifact, run };
}

describe('challenge derivation and checking (V6, ADR 0004 §3)', () => {
  it('derives layout answers from the storage layout, not authored constants', async () => {
    const { artifact, run } = await bankRunner();
    expect(
      await deriveExpected(
        challenge({ kind: 'slot-of-variable', variable: 'balances' }),
        artifact,
        run,
      ),
    ).toBe('1');
    expect(
      await deriveExpected(
        challenge({ kind: 'byte-offset-of-variable', variable: 'b' }),
        artifact,
        run,
      ),
    ).toBe('16');
  });

  it('derives access answers by replaying the challenge call', async () => {
    const { artifact, run } = await bankRunner();
    const who = `0x${'aa'.repeat(20)}`;
    const label = await deriveExpected(
      challenge({
        kind: 'label-of-access',
        callFn: 'depositFor(address,uint256)',
        callArgs: [who, '5'],
        accessIndex: 0,
      }),
      artifact,
      run,
    );
    expect(label).toBe(`balances[${who}]`);
    const slot = await deriveExpected(
      challenge({
        kind: 'slot-of-access',
        callFn: 'depositFor(address,uint256)',
        callArgs: [who, '5'],
        accessIndex: 0,
      }),
      artifact,
      run,
    );
    expect(slot).toMatch(/^0x[0-9a-f]+$/);
  });

  it('rejects a missing variable instead of inventing an answer', async () => {
    const { artifact, run } = await bankRunner();
    await expect(
      deriveExpected(challenge({ kind: 'slot-of-variable', variable: 'ghost' }), artifact, run),
    ).rejects.toThrow(/not in Bank's storage layout/);
  });

  it('checks numeric answers by value and labels by exact text', () => {
    const slotQ = { kind: 'slot-of-variable', variable: 'x' } as const;
    expect(checkAnswer(slotQ, '1', '1')).toBe(true);
    expect(checkAnswer(slotQ, '1', '0x1')).toBe(true);
    expect(checkAnswer(slotQ, '1', ' 0x01 ')).toBe(true);
    expect(checkAnswer(slotQ, '1', '2')).toBe(false);
    expect(checkAnswer(slotQ, '1', '')).toBe(false);
    const labelQ = {
      kind: 'label-of-access',
      callFn: 'f()',
      callArgs: [],
      accessIndex: 0,
    } as const;
    expect(checkAnswer(labelQ, 'balances[0xaa]', 'balances[0xaa]')).toBe(true);
    expect(checkAnswer(labelQ, 'balances[0xaa]', ' balances [0xaa] ')).toBe(true);
    expect(checkAnswer(labelQ, 'balances[0xaa]', 'balances[0xbb]')).toBe(false);
  });
});
