import type { MazeConfig } from '../sim/types.ts';

const STORAGE_KEY = 'wended_saved_maze_v03';
const PROGRESS_KEY = 'wended_level_progress_v03';
const ONBOARDING_KEY = 'wended_onboarding_seen_v1';

export interface LevelRecord {
  bestDurationSec: number;
  bestSurvivors: number;
  wins: number;
}

export type LevelProgressMap = Record<string, LevelRecord>;

export function saveMazeLocal(maze: MazeConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(maze));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function loadMazeLocal(): MazeConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MazeConfig;
    if (
      parsed &&
      parsed.homePos &&
      typeof parsed.homePos.x === 'number' &&
      typeof parsed.homePos.y === 'number' &&
      Array.isArray(parsed.edges)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function loadLevelProgress(): LevelProgressMap {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as LevelProgressMap;
    }
    return {};
  } catch {
    return {};
  }
}

export function recordLevelVictory(
  levelId: string,
  durationSec: number,
  survivors: number
): { progress: LevelProgressMap; isNewBest: boolean } {
  const progress = loadLevelProgress();
  const prev = progress[levelId];
  const isNewBest = !prev || durationSec < prev.bestDurationSec;
  progress[levelId] = {
    bestDurationSec: prev ? Math.min(prev.bestDurationSec, durationSec) : durationSec,
    bestSurvivors: prev ? Math.max(prev.bestSurvivors, survivors) : survivors,
    wins: (prev?.wins ?? 0) + 1,
  };
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota / privacy errors
  }
  return { progress, isNewBest };
}

export function hasSeenOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingSeen(): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}
