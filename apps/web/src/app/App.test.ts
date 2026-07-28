import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('web shell smoke test', () => {
  it('exports the app shell component', () => {
    expect(typeof App).toBe('function');
  });
});
