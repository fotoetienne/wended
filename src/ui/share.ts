import { inBounds, inRect, isEdgeBuildable, makeEdgeId } from '../sim/grid.ts';
import type { Coord, EdgePlacement, MazeConfig } from '../sim/types.ts';
import { DEFAULT_SIM_PARAMS } from '../sim/types.ts';

export interface SharedMazePayload {
  maze: MazeConfig;
  levelId: string;
  seed?: number;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(token: string): string | null {
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Compact, deterministic URL-safe encoding of a maze + level + optional seed.
 * Format: v1|<homeX>,<homeY>|<levelId>|<seed>|<edges>|<traps>
 */
export function encodeSharedMaze(payload: SharedMazePayload): string {
  const { maze, levelId, seed } = payload;
  const homePart = `${maze.homePos.x},${maze.homePos.y}`;
  const seedPart = seed !== undefined && Number.isFinite(seed) ? String(Math.floor(seed)) : '';
  const edgesPart = maze.edges
    .map((e) => `${e.kind === 'wall' ? 'w' : 'g'}${e.orientation}${e.x},${e.y}`)
    .join(';');
  const trapsPart = (maze.traps ?? []).map((t) => `${t.x},${t.y}`).join(';');

  const raw = ['v1', homePart, levelId, seedPart, edgesPart, trapsPart].join('|');
  return toBase64Url(raw);
}

export function decodeSharedMaze(token: string): SharedMazePayload | null {
  if (!token || token.length > 4096) return null;
  const raw = fromBase64Url(token.trim());
  if (!raw) return null;

  const parts = raw.split('|');
  if (parts.length !== 6 || parts[0] !== 'v1') return null;

  const [_, homeStr, levelId, seedStr, edgesStr, trapsStr] = parts;
  const homeCoords = homeStr.split(',').map(Number);
  if (homeCoords.length !== 2 || !homeCoords.every(Number.isInteger)) return null;
  const homePos: Coord = { x: homeCoords[0], y: homeCoords[1] };
  if (!inRect(homePos, DEFAULT_SIM_PARAMS.buildArea)) return null;

  const edgeMap = new Map<string, EdgePlacement>();
  if (edgesStr.length > 0) {
    for (const item of edgesStr.split(';')) {
      if (item.length < 5) continue;
      const k = item[0];
      const o = item[1];
      if ((k !== 'w' && k !== 'g') || (o !== 'h' && o !== 'v')) continue;
      const [xs, ys] = item.slice(2).split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
      if (
        !isEdgeBuildable(
          o,
          x,
          y,
          DEFAULT_SIM_PARAMS.boardWidth,
          DEFAULT_SIM_PARAMS.boardHeight,
          DEFAULT_SIM_PARAMS.buildArea
        )
      ) {
        continue;
      }
      edgeMap.set(makeEdgeId(o, x, y), {
        orientation: o,
        x,
        y,
        kind: k === 'w' ? 'wall' : 'gate',
      });
    }
  }

  const traps: Coord[] = [];
  const seenTraps = new Set<string>();
  if (trapsStr.length > 0) {
    for (const item of trapsStr.split(';')) {
      const [xs, ys] = item.split(',');
      const x = Number(xs);
      const y = Number(ys);
      if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
      const pos = { x, y };
      if (!inBounds(pos, DEFAULT_SIM_PARAMS.boardWidth, DEFAULT_SIM_PARAMS.boardHeight)) continue;
      if (!inRect(pos, DEFAULT_SIM_PARAMS.buildArea)) continue;
      if (pos.x === homePos.x && pos.y === homePos.y) continue;
      const key = `${x},${y}`;
      if (seenTraps.has(key)) continue;
      seenTraps.add(key);
      traps.push(pos);
    }
  }

  let seed: number | undefined;
  if (seedStr.length > 0) {
    const parsedSeed = Number(seedStr);
    if (Number.isInteger(parsedSeed) && parsedSeed > 0) {
      seed = parsedSeed;
    }
  }

  return {
    maze: {
      homePos,
      edges: Array.from(edgeMap.values()),
      traps,
    },
    levelId: levelId || 'level-1',
    seed,
  };
}

export function extractShareToken(loc: { hash: string; search: string }): string | null {
  if (loc.hash) {
    const m = loc.hash.match(/(?:^#|&)m=([A-Za-z0-9_-]+)/);
    if (m) return m[1];
  }
  if (loc.search) {
    const params = new URLSearchParams(loc.search);
    const t = params.get('m');
    if (t) return t;
  }
  return null;
}

export function buildShareUrl(originAndPath: string, payload: SharedMazePayload): string {
  const clean = originAndPath.split('#')[0].split('?')[0];
  return `${clean}#m=${encodeSharedMaze(payload)}`;
}

export interface VictoryShareSummary {
  levelName: string;
  durationSec: number;
  survivors: number;
  friendlyCount: number;
  allowanceUsed: number;
  allowanceMax: number;
  enemyCasualties: number;
}

/**
 * Formats a compact Wordle-style victory result card for sharing.
 */
export function formatVictoryShareText(summary: VictoryShareSummary): string {
  const alive = Math.max(0, Math.min(summary.friendlyCount, summary.survivors));
  const lost = Math.max(0, summary.friendlyCount - alive);
  const pips = '🟢'.repeat(alive) + '⚫'.repeat(lost);
  return [
    `wended · ${summary.levelName}`,
    `${pips} ${alive}/${summary.friendlyCount} · ${summary.durationSec.toFixed(1)}s · ${summary.allowanceUsed}/${summary.allowanceMax} allowance · ${summary.enemyCasualties} defeated`,
  ].join('\n');
}
