/** Local-first progress (roadmap D2/D4): localStorage only, injectable. */

export interface ChallengeProgress {
  readonly solved: boolean;
  readonly checkCorrect: boolean;
}

export interface ProgressStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = 'ss-challenge-progress-v1';

export function loadProgress(storage: ProgressStorage): Record<string, ChallengeProgress> {
  const raw = storage.getItem(KEY);
  if (raw === null) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, ChallengeProgress>)
      : {};
  } catch {
    return {}; // corrupted progress resets honestly rather than crashing
  }
}

export function saveProgress(
  storage: ProgressStorage,
  id: string,
  record: ChallengeProgress,
): Record<string, ChallengeProgress> {
  const next = { ...loadProgress(storage), [id]: record };
  storage.setItem(KEY, JSON.stringify(next));
  return next;
}
