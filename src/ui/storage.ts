import type { MazeConfig } from '../sim/types.ts';

const STORAGE_KEY = 'wended_saved_maze_v03';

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
