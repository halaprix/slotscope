/**
 * Pure benchmark gate logic (unit-tested): p95 action-to-paint and p95 cold
 * startup must each stay under the hard limit. A slower valid measurement is
 * a release failure; thresholds are never rebaselined by code.
 */
export interface BenchmarkSample {
  coldStartupMs: number;
  actionToPaintMs: number;
  workerMs: number;
  normalizeMs: number;
  renderMs: number;
}

export interface BenchmarkVerdict {
  pass: boolean;
  p95ActionToPaintMs: number;
  p95ColdStartupMs: number;
  breaches: string[];
}

export const HARD_LIMIT_MS = 2000;

export function percentile95(values: number[]): number {
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil(0.95 * sorted.length) - 1;
  return sorted[Math.min(index, sorted.length - 1)] ?? Number.POSITIVE_INFINITY;
}

export function evaluateBenchmark(
  samples: BenchmarkSample[],
  limitMs: number = HARD_LIMIT_MS,
): BenchmarkVerdict {
  const breaches: string[] = [];
  if (samples.length < 10) {
    breaches.push(`need 10 isolated samples, got ${samples.length}`);
  }
  const p95ActionToPaintMs = percentile95(samples.map((s) => s.actionToPaintMs));
  const p95ColdStartupMs = percentile95(samples.map((s) => s.coldStartupMs));
  if (!(p95ActionToPaintMs < limitMs)) {
    breaches.push(`p95 action-to-paint ${p95ActionToPaintMs.toFixed(1)}ms >= ${limitMs}ms`);
  }
  if (!(p95ColdStartupMs < limitMs)) {
    breaches.push(`p95 cold startup ${p95ColdStartupMs.toFixed(1)}ms >= ${limitMs}ms`);
  }
  return { pass: breaches.length === 0, p95ActionToPaintMs, p95ColdStartupMs, breaches };
}
