/**
 * v0.2 trace benchmarks (X9). Reference-class budgets from the roadmap:
 *   - ~5,000-step execution records in under 1 s
 *   - 50,000-step trace replays to cursor in under 150 ms worst case
 *   - combined trace heap stays at or below 512 MB
 * Aborts (never silently reports) if a run does not reach its target size.
 *
 *   node scripts/trace-benchmark.ts
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const require_ = createRequire(join(root, 'packages/executor/package.json'));
const solc = require_('solc') as { compile(input: string): string };

const RECORD_BUDGET_MS = 1000;
const REPLAY_BUDGET_MS = 150;
const HEAP_BUDGET_BYTES = 512 * 1024 * 1024;

function fail(message: string): never {
  console.error(`TRACE BENCHMARK ABORT: ${message}`);
  process.exit(2);
}

/** A loop whose iteration count is a calldata argument: predictable length. */
const SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.36;
contract Spin {
    uint256 internal acc;
    function spin(uint256 rounds) external {
        uint256 local = acc;
        for (uint256 i = 0; i < rounds; i++) { local = local + i * 3 + 1; }
        acc = local;
    }
}
`;

function creationBytecode(): string {
  const output = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'Main.sol': { content: SOURCE } },
        settings: {
          evmVersion: 'cancun',
          optimizer: { enabled: false },
          viaIR: false,
          outputSelection: { '*': { Spin: ['evm.bytecode.object'] } },
        },
      }),
    ),
  ) as { contracts: Record<string, Record<string, { evm: { bytecode: { object: string } } }>> };
  const object = output.contracts['Main.sol']?.['Spin']?.evm.bytecode.object;
  if (object === undefined || object.length === 0) fail('benchmark contract failed to compile');
  return object;
}

async function main() {
  const { createCancunExecutor, replayToCursor, selectorHex } = (await import(
    join(root, 'packages/executor/src/index.ts')
  )) as typeof import('../packages/executor/src/index.ts');

  const bytecode = creationBytecode();
  const selector = selectorHex('spin(uint256)');
  const word = (n: bigint) => n.toString(16).padStart(64, '0');

  async function run(rounds: bigint, capture: boolean) {
    const executor = createCancunExecutor();
    const deployed = await executor.deploy({ creationBytecodeHex: bytecode });
    if (!deployed.success || deployed.createdAddressHex === null) {
      fail('benchmark deployment failed');
    }
    const startedAt = performance.now();
    const result = await executor.call(
      { toHex: deployed.createdAddressHex, dataHex: selector + word(rounds) },
      { captureTrace: capture },
    );
    const elapsedMs = performance.now() - startedAt;
    if (!result.success) fail(`benchmark call failed: ${result.errorMessage ?? 'unknown'}`);
    return { result, elapsedMs };
  }

  // Calibrate: measure steps per round so target sizes are hit honestly.
  const probe = await run(10n, false);
  const base = await run(0n, false);
  const perRound = (probe.result.steps.length - base.result.steps.length) / 10;
  if (perRound <= 0) fail('could not calibrate steps per loop round');

  const smallRounds = BigInt(Math.max(1, Math.round((5000 - base.result.steps.length) / perRound)));
  const largeRounds = BigInt(
    Math.max(1, Math.round((50_000 - base.result.steps.length) / perRound)),
  );

  // --- Budget 1: record ~5,000 steps with trace capture in under 1 s ---
  const small = await run(smallRounds, true);
  const smallSteps = small.result.steps.length;
  if (smallSteps < 4000 || smallSteps > 6500) {
    fail(`5k-step run produced ${smallSteps} steps (outside 4000..6500)`);
  }

  // --- Budget 2: 50,000-step trace, worst-case replay-to-cursor ---
  const large = await run(largeRounds, true);
  const largeSteps = large.result.steps.length;
  if (largeSteps < 40_000) fail(`50k-step run produced only ${largeSteps} steps`);
  const trace = large.result.trace;
  if (trace === null) fail('50k run captured no trace');

  // Worst case = the cursor furthest from its keyframe, sampled across the run.
  const interval = trace.keyframeInterval;
  const worstCursors: number[] = [];
  for (
    let k = 0;
    k * interval < trace.stepCount;
    k += Math.max(1, Math.floor(trace.keyframes.length / 12))
  ) {
    worstCursors.push(Math.min(k * interval + interval - 1, trace.stepCount - 1));
  }
  let worstReplayMs = 0;
  for (const cursor of worstCursors) {
    const startedAt = performance.now();
    replayToCursor(trace, cursor);
    worstReplayMs = Math.max(worstReplayMs, performance.now() - startedAt);
  }

  const heapBytes = process.memoryUsage().heapUsed;
  const breaches: string[] = [];
  if (!(small.elapsedMs < RECORD_BUDGET_MS)) {
    breaches.push(`record ${small.elapsedMs.toFixed(1)}ms >= ${RECORD_BUDGET_MS}ms`);
  }
  if (!(worstReplayMs < REPLAY_BUDGET_MS)) {
    breaches.push(`worst replay ${worstReplayMs.toFixed(1)}ms >= ${REPLAY_BUDGET_MS}ms`);
  }
  if (!(heapBytes <= HEAP_BUDGET_BYTES)) {
    breaches.push(`heap ${(heapBytes / 1024 / 1024).toFixed(0)}MB > 512MB`);
  }

  const report = {
    environment: {
      cpuModel: cpus()[0]?.model ?? 'unknown',
      cpuCount: cpus().length,
      totalMemBytes: totalmem(),
      nodeVersion: process.version,
    },
    calibration: {
      stepsPerRound: perRound,
      smallRounds: Number(smallRounds),
      largeRounds: Number(largeRounds),
    },
    record5k: { steps: smallSteps, elapsedMs: small.elapsedMs, budgetMs: RECORD_BUDGET_MS },
    replay50k: {
      steps: largeSteps,
      keyframeInterval: interval,
      sampledCursors: worstCursors.length,
      worstReplayMs,
      budgetMs: REPLAY_BUDGET_MS,
    },
    heap: { heapUsedBytes: heapBytes, budgetBytes: HEAP_BUDGET_BYTES },
    pass: breaches.length === 0,
    breaches,
  };

  mkdirSync(join(root, 'benchmark-results'), { recursive: true });
  writeFileSync(
    join(root, 'benchmark-results/trace-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  const markdown = [
    '# SlotScope v0.2 trace benchmark',
    '',
    `- CPU: ${report.environment.cpuModel} ×${report.environment.cpuCount}`,
    `- Steps per loop round: ${perRound.toFixed(1)}`,
    '',
    '| budget | measured | limit | verdict |',
    '| --- | --- | --- | --- |',
    `| record ${smallSteps} steps | ${small.elapsedMs.toFixed(1)} ms | ${RECORD_BUDGET_MS} ms | ${small.elapsedMs < RECORD_BUDGET_MS ? 'PASS' : 'FAIL'} |`,
    `| replay ${largeSteps}-step trace (worst of ${worstCursors.length}) | ${worstReplayMs.toFixed(1)} ms | ${REPLAY_BUDGET_MS} ms | ${worstReplayMs < REPLAY_BUDGET_MS ? 'PASS' : 'FAIL'} |`,
    `| heap | ${(heapBytes / 1024 / 1024).toFixed(0)} MB | 512 MB | ${heapBytes <= HEAP_BUDGET_BYTES ? 'PASS' : 'FAIL'} |`,
    '',
    `**${report.pass ? 'PASS' : `FAIL — ${breaches.join('; ')}`}**`,
    '',
  ].join('\n');
  writeFileSync(join(root, 'benchmark-results/trace-report.md'), markdown);
  console.log(markdown);
  if (!report.pass) process.exit(1);
}

await main();
