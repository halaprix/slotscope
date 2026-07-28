import { describe, expect, it } from 'vitest';
import { loadProgress, saveProgress, type ProgressStorage } from './progress.ts';

function memoryStorage(): ProgressStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

describe('challenge progress store (local-first)', () => {
  it('persists and reloads per-challenge records', () => {
    const storage = memoryStorage();
    saveProgress(storage, 'layout-1', { solved: true, checkCorrect: false });
    expect(loadProgress(storage)['layout-1']).toEqual({ solved: true, checkCorrect: false });
  });

  it('resets corrupted progress instead of crashing', () => {
    const storage = memoryStorage();
    storage.setItem('ss-challenge-progress-v1', '{nope');
    expect(loadProgress(storage)).toEqual({});
  });
});
