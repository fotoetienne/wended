import {
  coordKey,
  coordsEqual,
  getNeighbors,
  isEdgeCurrentlyOpen,
  manhattan,
} from './grid.ts';
import type { Simulation } from './engine.ts';
import type { Agent, Coord, PerceivedMap } from './types.ts';

interface HeapNode {
  key: string;
  coord: Coord;
  g: number;
  f: number;
}

class MinHeap {
  private items: HeapNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: HeapNode): void {
    this.items.push(node);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].f <= this.items[i].f) break;
      [this.items[p], this.items[i]] = [this.items[i], this.items[p]];
      i = p;
    }
  }

  pop(): HeapNode | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      const n = this.items.length;
      while (true) {
        let smallest = i;
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        if (l < n && this.items[l].f < this.items[smallest].f) smallest = l;
        if (r < n && this.items[r].f < this.items[smallest].f) smallest = r;
        if (smallest === i) break;
        [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
        i = smallest;
      }
    }
    return top;
  }
}

export interface PathResult {
  /** Sequence of coordinates starting with the first step (excluding start). Empty if unreachable or already at goal. */
  path: Coord[];
  cost: number;
  reachable: boolean;
}

/**
 * Weighted A* for friendly agents using complete knowledge of the physical labyrinth.
 */
export function findFriendlyPath(
  sim: Simulation,
  start: Coord,
  goal: Coord,
  options: {
    avoidThreats?: boolean;
    selfAgentId?: number;
    stopAdjacent?: boolean;
  } = {}
): PathResult {
  const { avoidThreats = false, selfAgentId, stopAdjacent = false } = options;

  if (!stopAdjacent && coordsEqual(start, goal)) {
    return { path: [], cost: 0, reachable: true };
  }
  if (stopAdjacent && manhattan(start, goal) === 1) {
    const eid = getNeighbors(start, sim.params.boardWidth, sim.params.boardHeight).find((n) =>
      coordsEqual(n.coord, goal)
    )?.edgeId;
    if (eid && sim.edges[eid] && sim.edges[eid].kind !== 'wall') {
      return { path: [], cost: 0, reachable: true };
    }
  }

  // Build quick occupancy lookup
  const enemySquares = new Set<string>();
  const friendlySquares = new Set<string>();
  const threatenedSquares = new Set<string>();

  for (const a of sim.agents) {
    if (!a.alive || a.location === 'home' || a.id === selfAgentId) continue;
    const k = coordKey(a.location);
    if (a.faction === 'enemy') {
      enemySquares.add(k);
      if (avoidThreats) {
        for (const n of getNeighbors(a.location, sim.params.boardWidth, sim.params.boardHeight)) {
          const e = sim.edges[n.edgeId];
          if (e && isEdgeCurrentlyOpen(e)) {
            threatenedSquares.add(coordKey(n.coord));
          }
        }
      }
    } else {
      friendlySquares.add(k);
    }
  }

  const startKey = coordKey(start);
  const gScore = new Map<string, number>([[startKey, 0]]);
  const cameFrom = new Map<string, Coord>();
  const open = new MinHeap();
  open.push({ key: startKey, coord: start, g: 0, f: manhattan(start, goal) });
  const closed = new Set<string>();

  while (open.size > 0) {
    const curr = open.pop()!;
    if (closed.has(curr.key)) continue;
    closed.add(curr.key);

    const reached = stopAdjacent
      ? manhattan(curr.coord, goal) === 1 &&
        (() => {
          const n = getNeighbors(curr.coord, sim.params.boardWidth, sim.params.boardHeight).find(
            (s) => coordsEqual(s.coord, goal)
          );
          return n !== undefined && sim.edges[n.edgeId]?.kind !== 'wall';
        })()
      : coordsEqual(curr.coord, goal);

    if (reached) {
      return {
        path: reconstructPath(cameFrom, curr.coord, start),
        cost: curr.g,
        reachable: true,
      };
    }

    for (const step of getNeighbors(curr.coord, sim.params.boardWidth, sim.params.boardHeight)) {
      const edge = sim.edges[step.edgeId];
      if (!edge || edge.kind === 'wall') continue;

      const nk = coordKey(step.coord);
      if (closed.has(nk)) continue;

      let stepCost = 1.0;
      if (edge.kind === 'gate' && edge.gateState !== 'open' && edge.gateState !== 'destroyed') {
        stepCost = sim.params.friendlyGateCost;
      }

      const isGoal = coordsEqual(step.coord, goal);
      if (!isGoal) {
        if (enemySquares.has(nk)) {
          stepCost += avoidThreats ? 30 : 12;
        } else if (friendlySquares.has(nk)) {
          stepCost += 0.7;
        }
        if (avoidThreats && threatenedSquares.has(nk)) {
          stepCost += 6;
        }
      }

      const tentativeG = curr.g + stepCost;
      const prevG = gScore.get(nk);
      if (prevG === undefined || tentativeG < prevG) {
        gScore.set(nk, tentativeG);
        cameFrom.set(nk, curr.coord);
        open.push({
          key: nk,
          coord: step.coord,
          g: tentativeG,
          f: tentativeG + manhattan(step.coord, goal),
        });
      }
    }
  }

  return { path: [], cost: Infinity, reachable: false };
}

/**
 * Weighted A* for enemy agents using ONLY their perceived map (never physical undiscovered edges).
 */
export function findEnemyPath(
  sim: Simulation,
  agent: Agent,
  goal: Coord,
  perceived: PerceivedMap
): PathResult {
  if (agent.location === 'home') {
    return { path: [], cost: Infinity, reachable: false };
  }
  const start = agent.location;
  if (coordsEqual(start, goal)) {
    return { path: [], cost: 0, reachable: true };
  }

  const enemyOccupied = new Set<string>();
  for (const a of sim.agents) {
    if (!a.alive || a.id === agent.id || a.location === 'home') continue;
    if (a.faction === 'enemy') {
      enemyOccupied.add(coordKey(a.location));
    }
  }

  const startKey = coordKey(start);
  const gScore = new Map<string, number>([[startKey, 0]]);
  const cameFrom = new Map<string, Coord>();
  const open = new MinHeap();
  open.push({ key: startKey, coord: start, g: 0, f: manhattan(start, goal) });
  const closed = new Set<string>();

  while (open.size > 0) {
    const curr = open.pop()!;
    if (closed.has(curr.key)) continue;
    closed.add(curr.key);

    if (coordsEqual(curr.coord, goal)) {
      return {
        path: reconstructPath(cameFrom, curr.coord, start),
        cost: curr.g,
        reachable: true,
      };
    }

    for (const step of getNeighbors(curr.coord, sim.params.boardWidth, sim.params.boardHeight)) {
      const nk = coordKey(step.coord);
      if (closed.has(nk)) continue;

      // STRICTLY consult perceived map only — never sim.edges!
      const info = perceived.edges[step.edgeId];
      let stepCost: number;
      if (!info) {
        // Unknown frontier edge
        stepCost = sim.params.enemyUnknownEdgeCost;
      } else if (info.kind === 'open' || info.kind === 'destroyed') {
        stepCost = 1.0;
      } else if (info.kind === 'gate') {
        const recentlyOpen =
          (info.gateState === 'open' || info.gateState === 'opening') &&
          (info.lastSeenTick === sim.tick ||
            (sim.params.enemyTailgating && sim.tick - info.lastSeenTick <= 3));
        if (recentlyOpen) {
          stepCost = sim.params.enemyTailgating ? 0.8 : 1.0;
        } else if (sim.params.enemySmartBreaching) {
          const dur = info.durabilityRatio ?? 1.0;
          const activeBreach =
            info.lastAttackedTick !== undefined && sim.tick - info.lastAttackedTick <= 20;
          // Smart breaching exploits fragile gates (4.8 intact) and converges strongly on
          // damaged or actively-breached gates (~1.8–3.0) while open funnels (1-3 steps) stay attractive.
          let cost = sim.params.enemyGateBreachCost * (0.2 + 0.6 * dur);
          if (activeBreach || dur < 0.99) {
            cost *= 0.65;
          }
          stepCost = Math.max(1.8, cost);
        } else {
          stepCost = sim.params.enemyGateBreachCost;
        }
      } else {
        // Known wall
        if (sim.params.enemySmartBreaching) {
          const dur = info.durabilityRatio ?? 1.0;
          const activeBreach =
            info.lastAttackedTick !== undefined && sim.tick - info.lastAttackedTick <= 20;
          const congestionFactor = Math.max(0.45, 1 - agent.congestedTicks * 0.025);
          let cost = sim.params.enemyWallBreachCost * (0.2 + 0.8 * dur) * congestionFactor;
          if (activeBreach || dur < 0.9) {
            cost *= 0.65;
          }
          stepCost = Math.max(4.0, cost);
        } else {
          stepCost = sim.params.enemyWallBreachCost;
        }
      }

      if (!coordsEqual(step.coord, goal)) {
        if (enemyOccupied.has(nk)) {
          stepCost += sim.params.enemyCoordinated ? 1.8 : 1.2;
        }
        // Known hazard (triggered trap observed directly or shared)
        if (perceived.hazards[nk]) {
          stepCost += sim.params.enemyHazardAvoidCost;
        }
        // Slight preference for less-recently visited squares to encourage exploration
        const lastVis = perceived.visited[nk];
        if (lastVis !== undefined && sim.tick - lastVis < 40) {
          stepCost += 0.2;
        }
      }

      const tentativeG = curr.g + stepCost;
      const prevG = gScore.get(nk);
      if (prevG === undefined || tentativeG < prevG) {
        gScore.set(nk, tentativeG);
        cameFrom.set(nk, curr.coord);
        open.push({
          key: nk,
          coord: step.coord,
          g: tentativeG,
          f: tentativeG + manhattan(step.coord, goal),
        });
      }
    }
  }

  return { path: [], cost: Infinity, reachable: false };
}

function reconstructPath(
  cameFrom: Map<string, Coord>,
  end: Coord,
  start: Coord
): Coord[] {
  const path: Coord[] = [];
  let cur: Coord | undefined = end;
  while (cur && !coordsEqual(cur, start)) {
    path.push(cur);
    cur = cameFrom.get(coordKey(cur));
  }
  path.reverse();
  return path;
}
