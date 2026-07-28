import { describe, expect, it } from 'vitest';
import { evaluateBenchmark, percentile95, type BenchmarkSample } from './benchmark-gate.ts';

function sample(actionToPaintMs: number, coldStartupMs = 500): BenchmarkSample {
  return { actionToPaintMs, coldStartupMs, workerMs: 100, normalizeMs: 10, renderMs: 10 };
}

describe('benchmark gate', () => {
  it('passes ten fast samples', () => {
    const verdict = evaluateBenchmark(Array.from({ length: 10 }, () => sample(800)));
    expect(verdict.pass).toBe(true);
    expect(verdict.p95ActionToPaintMs).toBe(800);
  });

  it('fails a synthetic 2001 ms sample (hard threshold, no tolerance)', () => {
    const samples = [...Array.from({ length: 9 }, () => sample(500)), sample(2001)];
    const verdict = evaluateBenchmark(samples);
    expect(verdict.pass).toBe(false);
    expect(verdict.breaches.join(' ')).toContain('action-to-paint');
  });

  it('fails exactly at the boundary (2000 is not under 2000)', () => {
    const verdict = evaluateBenchmark(Array.from({ length: 10 }, () => sample(2000)));
    expect(verdict.pass).toBe(false);
  });

  it('fails slow cold startup independently of compile time', () => {
    const verdict = evaluateBenchmark(Array.from({ length: 10 }, () => sample(300, 2500)));
    expect(verdict.pass).toBe(false);
    expect(verdict.breaches.join(' ')).toContain('cold startup');
  });

  it('requires ten isolated samples', () => {
    const verdict = evaluateBenchmark(Array.from({ length: 3 }, () => sample(300)));
    expect(verdict.pass).toBe(false);
  });

  it('computes p95 as the strictest high sample for n=10', () => {
    expect(percentile95([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])).toBe(100);
  });
});
