import { describe, expect, it } from 'vitest';
import { effectiveMotion } from './motion.ts';

describe('effectiveMotion', () => {
  it('reduces when the system prefers reduce', () => {
    expect(effectiveMotion(true, false)).toBe('reduce');
  });

  it('reduces when the local override requests it', () => {
    expect(effectiveMotion(false, true)).toBe('reduce');
  });

  it('cannot re-enable motion against the system preference', () => {
    expect(effectiveMotion(true, true)).toBe('reduce');
  });

  it('defaults to no-preference otherwise', () => {
    expect(effectiveMotion(false, false)).toBe('no-preference');
  });
});
