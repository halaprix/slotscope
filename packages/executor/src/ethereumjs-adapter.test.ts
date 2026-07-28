import { describe, expect, it } from 'vitest';
import { selectorHex } from './abi.ts';
import { createCancunExecutor } from './ethereumjs-adapter.ts';
import { fixtureCreationBytecode as creationBytecode } from './testing.ts';

describe('EthereumJS Cancun executor (X1)', () => {
  it('deploys the public fixture and calls positionValue with a recorded step stream', async () => {
    const executor = createCancunExecutor();

    const deployed = await executor.deploy({ creationBytecodeHex: creationBytecode() });
    expect(deployed.success).toBe(true);
    expect(deployed.createdAddressHex).toMatch(/^[0-9a-f]{40}$/);
    expect(deployed.errorMessage).toBeNull();
    expect(deployed.steps.length).toBeGreaterThan(10);

    // positionValue(uint128) with candidate = 5; position.active is false in
    // fresh storage, so the branch returns baseAValue + baseBCounter = 0.
    const candidate = 5n;
    // Selector independently confirmed by PUSH4 0xbe4f7ab1 in the golden assembly.
    const data = selectorHex('positionValue(uint128)') + candidate.toString(16).padStart(64, '0');
    const call = await executor.call({ toHex: deployed.createdAddressHex!, dataHex: data });

    expect(call.success).toBe(true);
    expect(call.returnDataHex).toBe('0'.repeat(64));
    expect(call.gasUsed).toBeGreaterThan(0n);
    expect(call.steps.length).toBeGreaterThan(20);
  });

  it('records stable, monotonic step identities', async () => {
    const executor = createCancunExecutor();
    const deployed = await executor.deploy({ creationBytecodeHex: creationBytecode() });
    const steps = deployed.steps;

    for (const [index, step] of steps.entries()) {
      expect(step.stepIndex).toBe(index);
      expect(step.frameId).toBe(0); // single-frame deployment
      expect(step.depth).toBe(0);
      expect(typeof step.gasLeft).toBe('bigint');
      expect(step.opcode.length).toBeGreaterThan(0);
    }
    // Gas is consumed over the run.
    expect(steps[0]!.gasLeft).toBeGreaterThan(steps[steps.length - 1]!.gasLeft);
    // The first creation-code instruction matches the decoded bytecode.
    expect(steps[0]!.pc).toBe(0);
    expect(steps[0]!.opcode).toBe('PUSH1');
  });

  it('is deterministic: two identical runs produce identical step streams', async () => {
    const bytecode = creationBytecode();
    const first = await createCancunExecutor().deploy({ creationBytecodeHex: bytecode });
    const second = await createCancunExecutor().deploy({ creationBytecodeHex: bytecode });
    expect(first.createdAddressHex).toBe(second.createdAddressHex);
    expect(first.steps).toEqual(second.steps);
    expect(first.gasUsed).toBe(second.gasUsed);
  });

  it('reports reverts honestly instead of throwing', async () => {
    const executor = createCancunExecutor();
    // INVALID opcode as the entire "creation code" → exceptional halt.
    const result = await executor.deploy({ creationBytecodeHex: 'fe' });
    expect(result.success).toBe(false);
    expect(result.errorMessage).not.toBeNull();
  });
});
