import type { Coord, Edge, Rect } from './types.ts';

export function coordKey(c: Coord): string {
  return `${c.x},${c.y}`;
}

export function coordsEqual(a: Coord, b: Coord): boolean {
  return a.x === b.x && a.y === b.y;
}

export function manhattan(a: Coord, b: Coord): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function inBounds(c: Coord, width: number, height: number): boolean {
  return c.x >= 0 && c.y >= 0 && c.x < width && c.y < height;
}

export function inRect(c: Coord, rect: Rect): boolean {
  return (
    c.x >= rect.x &&
    c.y >= rect.y &&
    c.x < rect.x + rect.width &&
    c.y < rect.y + rect.height
  );
}

/**
 * Canonical edge ID between two orthogonally adjacent squares.
 * - 'v:x,y' separates (x, y) and (x + 1, y)
 * - 'h:x,y' separates (x, y) and (x, y + 1)
 */
export function makeEdgeId(orientation: 'h' | 'v', x: number, y: number): string {
  return `${orientation}:${x},${y}`;
}

export function edgeIdBetween(a: Coord, b: Coord): string | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return null;
  if (dx === 1) return makeEdgeId('v', a.x, a.y);
  if (dx === -1) return makeEdgeId('v', b.x, b.y);
  if (dy === 1) return makeEdgeId('h', a.x, a.y);
  return makeEdgeId('h', b.x, b.y);
}

export function edgeEndpoints(edge: Pick<Edge, 'orientation' | 'x' | 'y'>): [Coord, Coord] {
  if (edge.orientation === 'v') {
    return [
      { x: edge.x, y: edge.y },
      { x: edge.x + 1, y: edge.y },
    ];
  }
  return [
    { x: edge.x, y: edge.y },
    { x: edge.x, y: edge.y + 1 },
  ];
}

/**
 * Whether an edge is valid to construct on (at least one endpoint inside buildArea,
 * and both endpoints inside the board). Actually: to keep construction cleanly inside
 * the buildable area (including its perimeter), we allow any edge where at least one
 * endpoint is in buildArea? Wait: Section 5.1 says "designated player construction area 11x11".
 * Allowing edges where BOTH endpoints are inside buildArea, OR edges on the boundary of buildArea
 * (so the player can wall the perimeter of the 11x11 area) is very natural.
 * Specifically: both endpoints must be in-bounds, and at least one endpoint in buildArea,
 * EXCEPT we never allow placing a wall directly adjacent to the enemy base? No, enemy base is at
 * (7,0) while buildArea is [2..12]x[2..12], so there is a 2-square margin around buildArea!
 * Thus allowing edges with at least one endpoint in buildArea lets the player wall the outer
 * border of the 11x11 buildable zone cleanly.
 */
export function isEdgeBuildable(
  orientation: 'h' | 'v',
  x: number,
  y: number,
  boardWidth: number,
  boardHeight: number,
  buildArea: Rect
): boolean {
  const [a, b] = edgeEndpoints({ orientation, x, y });
  if (!inBounds(a, boardWidth, boardHeight) || !inBounds(b, boardWidth, boardHeight)) {
    return false;
  }
  return inRect(a, buildArea) || inRect(b, buildArea);
}

export interface NeighborStep {
  coord: Coord;
  edgeId: string;
}

const ORTHO_DELTAS: readonly Coord[] = [
  { x: 0, y: -1 }, // N
  { x: 1, y: 0 },  // E
  { x: 0, y: 1 },  // S
  { x: -1, y: 0 }, // W
];

export function getNeighbors(
  c: Coord,
  width: number,
  height: number
): NeighborStep[] {
  const out: NeighborStep[] = [];
  for (const d of ORTHO_DELTAS) {
    const nx = c.x + d.x;
    const ny = c.y + d.y;
    if (nx >= 0 && ny >= 0 && nx < width && ny < height) {
      const edgeId = edgeIdBetween(c, { x: nx, y: ny })!;
      out.push({ coord: { x: nx, y: ny }, edgeId });
    }
  }
  return out;
}

/**
 * Returns true if an edge is physically open right now for movement / combat.
 */
export function isEdgeCurrentlyOpen(edge: Edge): boolean {
  if (edge.kind === 'open' || edge.kind === 'destroyed') return true;
  if (edge.kind === 'gate') {
    return edge.gateState === 'open' || edge.gateState === 'destroyed';
  }
  return false;
}

/**
 * Returns true if an edge blocks line of sight (walls and closed/opening gates).
 */
export function isEdgeBlockingVision(edge: Edge): boolean {
  if (edge.kind === 'wall') return true;
  if (edge.kind === 'gate') {
    return edge.gateState === 'closed' || edge.gateState === 'opening';
  }
  return false;
}

/**
 * Supercover grid line-of-sight check between two squares, respecting walls and closed gates.
 * Walks from center of `from` to center of `to`, checking every orthogonal edge crossed.
 */
export function hasLineOfSight(
  from: Coord,
  to: Coord,
  edges: Record<string, Edge>,
  maxRadius: number
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx * dx + dy * dy > maxRadius * maxRadius) return false;
  if (dx === 0 && dy === 0) return true;

  // Parametric ray from (from.x + 0.5, from.y + 0.5) to (to.x + 0.5, to.y + 0.5)
  const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 4;
  let cx = from.x;
  let cy = from.y;

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const fx = from.x + 0.5 + dx * t;
    const fy = from.y + 0.5 + dy * t;
    const nx = Math.floor(fx);
    const ny = Math.floor(fy);

    if (nx === cx && ny === cy) continue;

    // Handle orthogonal step
    if (Math.abs(nx - cx) + Math.abs(ny - cy) === 1) {
      const eid = edgeIdBetween({ x: cx, y: cy }, { x: nx, y: ny });
      if (eid && edges[eid] && isEdgeBlockingVision(edges[eid])) {
        return false;
      }
      cx = nx;
      cy = ny;
    } else {
      // Diagonal corner crossing: require at least one of the two 2-step orthogonal paths to be clear
      const stepX = { x: nx, y: cy };
      const stepY = { x: cx, y: ny };
      const e1a = edgeIdBetween({ x: cx, y: cy }, stepX);
      const e1b = edgeIdBetween(stepX, { x: nx, y: ny });
      const path1Blocked =
        (e1a && edges[e1a] && isEdgeBlockingVision(edges[e1a])) ||
        (e1b && edges[e1b] && isEdgeBlockingVision(edges[e1b]));

      const e2a = edgeIdBetween({ x: cx, y: cy }, stepY);
      const e2b = edgeIdBetween(stepY, { x: nx, y: ny });
      const path2Blocked =
        (e2a && edges[e2a] && isEdgeBlockingVision(edges[e2a])) ||
        (e2b && edges[e2b] && isEdgeBlockingVision(edges[e2b]));

      if (path1Blocked && path2Blocked) return false;
      cx = nx;
      cy = ny;
    }
  }
  return true;
}

/**
 * Create the complete edge dictionary for a W x H grid.
 */
export function createEmptyEdges(width: number, height: number): Record<string, Edge> {
  const edges: Record<string, Edge> = {};
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x + 1 < width) {
        const id = makeEdgeId('v', x, y);
        edges[id] = {
          id,
          orientation: 'v',
          x,
          y,
          kind: 'open',
          durability: 0,
          maxDurability: 0,
          gateState: 'closed',
          gateOpenTick: null,
          gateCloseTick: null,
          gateClosing: false,
          activeCrossings: 0,
        };
      }
      if (y + 1 < height) {
        const id = makeEdgeId('h', x, y);
        edges[id] = {
          id,
          orientation: 'h',
          x,
          y,
          kind: 'open',
          durability: 0,
          maxDurability: 0,
          gateState: 'closed',
          gateOpenTick: null,
          gateCloseTick: null,
          gateClosing: false,
          activeCrossings: 0,
        };
      }
    }
  }
  return edges;
}
