/**
 * Reference benchmark (plan T13): production build, pinned Chromium,
 * 1440x900, DevTools closed, one browser, one warm-up (not counted) plus 10
 * isolated timed runs against the public fixture. Aborts before timing if
 * the fixture, environment, or compiled result do not match expectations.
 *
 * Run from the repo root AFTER `pnpm build`:
 *   node scripts/benchmark-report.ts
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { evaluateBenchmark, HARD_LIMIT_MS, type BenchmarkSample } from './benchmark-gate.ts';

const root = process.cwd();
const PORT = 4179;
const URL = `http://localhost:${PORT}/`;

function fail(message: string): never {
  console.error(`BENCHMARK ABORT: ${message}`);
  process.exit(2);
}

// --- Pre-timing identity checks -------------------------------------------
const manifest = JSON.parse(
  readFileSync(join(root, 'packages/fixtures/manifests/PackedInheritance.json'), 'utf8'),
) as { sourceHash: string; solcVersion: string };
const fixtureSource = readFileSync(
  join(root, 'packages/fixtures/contracts/PackedInheritance.sol'),
  'utf8',
);
const sourceHash = `sha256:${createHash('sha256').update(fixtureSource, 'utf8').digest('hex')}`;
if (sourceHash !== manifest.sourceHash) {
  fail(`fixture source hash ${sourceHash} does not match manifest ${manifest.sourceHash}`);
}

async function main() {
  // The browser launcher lives in `playwright` (a dependency of
  // @playwright/test, which is a dependency of apps/web) — chain the
  // resolution so the script runs from the repo root.
  const webRequire = createRequire(join(root, 'apps/web/package.json'));
  const testRequire = createRequire(webRequire.resolve('@playwright/test'));
  const { chromium } = testRequire('playwright') as typeof import('@playwright/test');

  const preview = spawn(
    'pnpm',
    [
      '--filter',
      '@slotscope/web',
      'exec',
      'vite',
      'preview',
      '--port',
      String(PORT),
      '--strictPort',
    ],
    { cwd: root, stdio: 'ignore' },
  );
  try {
    await waitForServer();
    const browser = await chromium.launch();
    const browserVersion = browser.version();

    async function timedRun(): Promise<BenchmarkSample> {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      // The benchmark measures the instrument, not the first-run tour.
      await page.addInitScript(() => window.localStorage.setItem('ss-onboarding-done-v1', '1'));
      await page.goto(URL);
      await page.waitForSelector('[data-status="ready"]', { timeout: 60_000 });

      const statusText = await page.locator('[role="status"]').textContent();
      if (!statusText?.includes(manifest.solcVersion)) {
        fail(`page does not report the locked compiler: ${statusText ?? 'no status'}`);
      }

      await page.getByRole('button', { name: 'Compile' }).click();
      await page.waitForSelector('[data-testid="assembly-list"]', { timeout: 60_000 });
      const contracts = await page.locator('[aria-label="Assembly"]').textContent();
      if (!contracts?.includes('Main.sol:PackedInheritance')) {
        fail('compiled result does not contain the expected fixture contract');
      }
      // Variant B: diagnostics live behind the DIAG toggle in the source
      // pane header; the count in its label is the assertion surface.
      const diagToggle = await page.locator('.ss-diag-toggle').textContent();
      if (!diagToggle?.includes('DIAG · 0')) {
        fail(`fixture compile unexpectedly produced diagnostics (${diagToggle ?? 'no toggle'})`);
      }

      await page.waitForFunction(
        () => performance.getEntriesByName('ss:result-painted').length > 0,
      );
      const marks = await page.evaluate(() => {
        const at = (name: string) => performance.getEntriesByName(name)[0]?.startTime ?? null;
        const result = {
          ready: at('ss:worker-ready'),
          accepted: at('ss:compile-accepted'),
          workerDone: at('ss:worker-done'),
          normalizeDone: at('ss:normalize-done'),
          painted: at('ss:result-painted'),
        };
        performance.clearMarks();
        return result;
      });
      await context.close();
      if (
        marks.ready === null ||
        marks.accepted === null ||
        marks.workerDone === null ||
        marks.normalizeDone === null ||
        marks.painted === null
      ) {
        fail('benchmark marks are missing');
      }
      return {
        coldStartupMs: marks.ready,
        actionToPaintMs: marks.painted - marks.accepted,
        workerMs: marks.workerDone - marks.accepted,
        normalizeMs: marks.normalizeDone - marks.workerDone,
        renderMs: marks.painted - marks.normalizeDone,
      };
    }

    console.log('warm-up run (not counted)…');
    await timedRun();
    const samples: BenchmarkSample[] = [];
    for (let i = 0; i < 10; i += 1) {
      const sample = await timedRun();
      samples.push(sample);
      console.log(
        `run ${i + 1}: cold ${sample.coldStartupMs.toFixed(0)}ms, action-to-paint ${sample.actionToPaintMs.toFixed(0)}ms (worker ${sample.workerMs.toFixed(0)} / normalize ${sample.normalizeMs.toFixed(0)} / render ${sample.renderMs.toFixed(0)})`,
      );
    }
    await browser.close();

    const verdict = evaluateBenchmark(samples);
    const environment = {
      browserVersion,
      cpuModel: cpus()[0]?.model ?? 'unknown',
      cpuCount: cpus().length,
      totalMemBytes: totalmem(),
      platform: process.platform,
      nodeVersion: process.version,
      fixtureSourceHash: sourceHash,
      solcVersion: manifest.solcVersion,
      limitMs: HARD_LIMIT_MS,
      viewport: '1440x900@1',
    };
    const report = { environment, samples, verdict };

    mkdirSync(join(root, 'benchmark-results'), { recursive: true });
    writeFileSync(
      join(root, 'benchmark-results/report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    const markdown = [
      '# SlotScope v0.1 reference benchmark',
      '',
      `- Browser: ${browserVersion}`,
      `- CPU: ${environment.cpuModel} ×${environment.cpuCount}`,
      `- Fixture: PackedInheritance (${sourceHash})`,
      `- Hard limit: ${HARD_LIMIT_MS} ms (p95, both budgets)`,
      '',
      '| run | cold startup (ms) | action→paint (ms) | worker | normalize | render |',
      '| --- | --- | --- | --- | --- | --- |',
      ...samples.map(
        (s, i) =>
          `| ${i + 1} | ${s.coldStartupMs.toFixed(0)} | ${s.actionToPaintMs.toFixed(0)} | ${s.workerMs.toFixed(0)} | ${s.normalizeMs.toFixed(0)} | ${s.renderMs.toFixed(0)} |`,
      ),
      '',
      `**p95 action-to-paint: ${verdict.p95ActionToPaintMs.toFixed(1)} ms; p95 cold startup: ${verdict.p95ColdStartupMs.toFixed(1)} ms — ${verdict.pass ? 'PASS' : `FAIL (${verdict.breaches.join('; ')})`}**`,
      '',
    ].join('\n');
    writeFileSync(join(root, 'benchmark-results/report.md'), markdown);
    console.log(markdown);

    if (!verdict.pass) process.exit(1);
  } finally {
    preview.kill();
  }
}

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(URL);
      if (response.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  fail('preview server did not start');
}

await main();
