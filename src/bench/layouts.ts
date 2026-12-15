import { isEdgeBuildable, makeEdgeId } from '../sim/grid.ts';
import { SeededRng } from '../sim/rng.ts';
import type { EdgePlacement, MazeConfig } from '../sim/types.ts';
import { DEFAULT_SIM_PARAMS } from '../sim/types.ts';

export interface BenchmarkLayout {
  id: string;
  name: string;
  description: string;
  maze: MazeConfig;
}

function dedupeEdges(edges: EdgePlacement[]): EdgePlacement[] {
  const map = new Map<string, EdgePlacement>();
  for (const e of edges) {
    if (
      isEdgeBuildable(
        e.orientation,
        e.x,
        e.y,
        DEFAULT_SIM_PARAMS.boardWidth,
        DEFAULT_SIM_PARAMS.boardHeight,
        DEFAULT_SIM_PARAMS.buildArea
      )
    ) {
      map.set(makeEdgeId(e.orientation, e.x, e.y), e);
    }
  }
  return Array.from(map.values());
}

/**
 * 1. Open Field (0 allowance) - Control
 */
function openField(): MazeConfig {
  return {
    homePos: { x: 7, y: 10 },
    edges: [],
  };
}

/**
 * 2. Sealed Fortress - Negative control: home completely boxed in by walls
 */
function sealedFortress(): MazeConfig {
  const edges: EdgePlacement[] = [];
  // 3x3 box around (7,10): x in [6..8], y in [9..11]
  for (let x = 6; x <= 8; x++) {
    edges.push({ orientation: 'h', x, y: 8, kind: 'wall' });
    edges.push({ orientation: 'h', x, y: 11, kind: 'wall' });
  }
  for (let y = 9; y <= 11; y++) {
    edges.push({ orientation: 'v', x: 5, y, kind: 'wall' });
    edges.push({ orientation: 'v', x: 8, y, kind: 'wall' });
  }
  return { homePos: { x: 7, y: 10 }, edges: dedupeEdges(edges) };
}

/**
 * 3. Single-Gate Fortress (~24 allowance): Solid box around home with one north gate
 */
function singleGateFortress(): MazeConfig {
  const edges: EdgePlacement[] = [];
  // 5x5 perimeter around home (7,10): x in [5..9], y in [8..12]
  for (let x = 5; x <= 9; x++) {
    edges.push({ orientation: 'h', x, y: 7, kind: x === 7 ? 'gate' : 'wall' });
    edges.push({ orientation: 'h', x, y: 12, kind: 'wall' });
  }
  for (let y = 8; y <= 12; y++) {
    edges.push({ orientation: 'v', x: 4, y, kind: 'wall' });
    edges.push({ orientation: 'v', x: 9, y, kind: 'wall' });
  }
  return { homePos: { x: 7, y: 10 }, edges: dedupeEdges(edges) };
}

/**
 * 4. Serpentine Maze (~38 allowance): Long winding corridor with NO friendly gate shortcuts
 */
function serpentineMaze(): MazeConfig {
  const edges: EdgePlacement[] = [];
  // Outer flanks x=4 and x=10 from y=5..11
  for (let y = 5; y <= 11; y++) {
    edges.push({ orientation: 'v', x: 4, y, kind: 'wall' });
    edges.push({ orientation: 'v', x: 10, y, kind: 'wall' });
  }
  // Bottom closure y=11
  for (let x = 5; x <= 10; x++) {
    edges.push({ orientation: 'h', x, y: 11, kind: 'wall' });
  }
  // Alternating baffles inside x=[5..10]
  // Row y=5: leave gap at x=5
  for (let x = 6; x <= 10; x++) edges.push({ orientation: 'h', x, y: 5, kind: 'wall' });
  // Row y=7: leave gap at x=10
  for (let x = 5; x <= 9; x++) edges.push({ orientation: 'h', x, y: 7, kind: 'wall' });
  // Row y=9: leave gap at x=5
  for (let x = 6; x <= 10; x++) edges.push({ orientation: 'h', x, y: 9, kind: 'wall' });

  return { homePos: { x: 8, y: 10 }, edges: dedupeEdges(edges) };
}

/**
 * 5. Gate-Connected Loop (~36 allowance):
 * Funnel enemies into a narrow kill corridor & flanking loops while friendlies
 * have direct gate shortcuts for rapid retreat, defensive rotation, and counterattack.
 */
function gateConnectedLoop(): MazeConfig {
  const edges: EdgePlacement[] = [];
  // Inner sanctuary around home (7,10): x in [6..8], y in [9..11]
  // North wall has a gate at (7,8); East & West have gates at (5,10) and (8,10) for flanking/rotation
  edges.push({ orientation: 'h', x: 6, y: 8, kind: 'wall' });
  edges.push({ orientation: 'h', x: 7, y: 8, kind: 'gate' });
  edges.push({ orientation: 'h', x: 8, y: 8, kind: 'wall' });
  edges.push({ orientation: 'h', x: 6, y: 11, kind: 'wall' });
  edges.push({ orientation: 'h', x: 7, y: 11, kind: 'wall' });
  edges.push({ orientation: 'h', x: 8, y: 11, kind: 'wall' });
  edges.push({ orientation: 'v', x: 5, y: 9, kind: 'wall' });
  edges.push({ orientation: 'v', x: 5, y: 10, kind: 'gate' });
  edges.push({ orientation: 'v', x: 5, y: 11, kind: 'wall' });
  edges.push({ orientation: 'v', x: 8, y: 9, kind: 'wall' });
  edges.push({ orientation: 'v', x: 8, y: 10, kind: 'gate' });
  edges.push({ orientation: 'v', x: 8, y: 11, kind: 'wall' });

  // Outer choke funnel north of sanctuary (y=5..8)
  // Wide north baffle at y=5 forcing enemies to enter at the center (x=7) or go far around
  for (let x = 4; x <= 10; x++) {
    if (x === 7) continue; // open funnel mouth at x=7!
    edges.push({ orientation: 'h', x, y: 5, kind: x === 5 || x === 9 ? 'gate' : 'wall' });
  }
  // Narrow 1-wide central corridor from y=6..8
  edges.push({ orientation: 'v', x: 6, y: 6, kind: 'wall' });
  edges.push({ orientation: 'v', x: 6, y: 7, kind: 'gate' }); // side flanking gate!
  edges.push({ orientation: 'v', x: 6, y: 8, kind: 'wall' });
  edges.push({ orientation: 'v', x: 7, y: 6, kind: 'wall' });
  edges.push({ orientation: 'v', x: 7, y: 7, kind: 'gate' }); // side flanking gate!
  edges.push({ orientation: 'v', x: 7, y: 8, kind: 'wall' });

  // Outer wing walls to guide enemies into the north funnel
  for (let y = 6; y <= 10; y++) {
    edges.push({ orientation: 'v', x: 3, y, kind: 'wall' });
    edges.push({ orientation: 'v', x: 10, y, kind: 'wall' });
  }

  return { homePos: { x: 7, y: 10 }, edges: dedupeEdges(edges) };
}

/**
 * 6. Branching Labyrinth (~38 allowance):
 * Multiple branching corridors and dead-end pockets that cost enemies exploration time
 * while friendlies use central gates to intercept and counterattack.
 */
function branchingLabyrinth(): MazeConfig {
  const edges: EdgePlacement[] = [];
  // North curtain at y=4 with two open entries at x=4 and x=10 (splitting enemies)
  for (let x = 3; x <= 11; x++) {
    if (x === 4 || x === 10) continue;
    edges.push({ orientation: 'h', x, y: 4, kind: x === 7 ? 'gate' : 'wall' });
  }
  // Vertical dividers creating 3 lanes (left, center, right)
  for (let y = 5; y <= 9; y++) {
    edges.push({ orientation: 'v', x: 5, y, kind: y === 7 ? 'gate' : 'wall' });
    edges.push({ orientation: 'v', x: 8, y, kind: y === 7 ? 'gate' : 'wall' });
  }
  // Dead-end traps / baffles in outer lanes
  edges.push({ orientation: 'h', x: 4, y: 8, kind: 'wall' });
  edges.push({ orientation: 'h', x: 5, y: 8, kind: 'wall' });
  edges.push({ orientation: 'h', x: 9, y: 8, kind: 'wall' });
  edges.push({ orientation: 'h', x: 10, y: 8, kind: 'wall' });

  // Inner home protection at y=9..11
  edges.push({ orientation: 'h', x: 6, y: 8, kind: 'wall' });
  edges.push({ orientation: 'h', x: 7, y: 8, kind: 'gate' });
  edges.push({ orientation: 'h', x: 8, y: 8, kind: 'wall' });
  edges.push({ orientation: 'v', x: 5, y: 10, kind: 'gate' });
  edges.push({ orientation: 'v', x: 8, y: 10, kind: 'gate' });
  edges.push({ orientation: 'h', x: 6, y: 11, kind: 'wall' });
  edges.push({ orientation: 'h', x: 7, y: 11, kind: 'wall' });
  edges.push({ orientation: 'h', x: 8, y: 11, kind: 'wall' });

  return { homePos: { x: 7, y: 10 }, edges: dedupeEdges(edges) };
}

/**
 * 7. Gate-Heavy Layout (~36 allowance):
 * Tests whether spamming gates everywhere dominates (gates are low durability = 60).
 */
function gateHeavyLayout(): MazeConfig {
  const edges: EdgePlacement[] = [];
  // Double concentric ring of gates around home (7,10)
  for (let x = 5; x <= 9; x++) {
    edges.push({ orientation: 'h', x, y: 7, kind: 'gate' });
    edges.push({ orientation: 'h', x, y: 12, kind: 'gate' });
  }
  for (let y = 8; y <= 12; y++) {
    edges.push({ orientation: 'v', x: 4, y, kind: 'gate' });
    edges.push({ orientation: 'v', x: 9, y, kind: 'gate' });
  }
  for (let x = 6; x <= 8; x++) {
    edges.push({ orientation: 'h', x, y: 8, kind: 'gate' });
    edges.push({ orientation: 'h', x, y: 11, kind: 'gate' });
  }
  for (let y = 9; y <= 11; y++) {
    edges.push({ orientation: 'v', x: 5, y, kind: 'gate' });
    edges.push({ orientation: 'v', x: 8, y, kind: 'gate' });
  }
  return { homePos: { x: 7, y: 10 }, edges: dedupeEdges(edges) };
}

/**
 * 8. Random Construction (~36 allowance):
 * Deterministic seeded random placement of walls and gates.
 */
function randomConstruction(seed = 999): MazeConfig {
  const rng = new SeededRng(seed);
  const candidates: EdgePlacement[] = [];
  const { buildArea, boardWidth, boardHeight } = DEFAULT_SIM_PARAMS;
  for (let y = buildArea.y; y < buildArea.y + buildArea.height; y++) {
    for (let x = buildArea.x; x < buildArea.x + buildArea.width; x++) {
      if (isEdgeBuildable('h', x, y, boardWidth, boardHeight, buildArea)) {
        candidates.push({ orientation: 'h', x, y, kind: 'wall' });
      }
      if (isEdgeBuildable('v', x, y, boardWidth, boardHeight, buildArea)) {
        candidates.push({ orientation: 'v', x, y, kind: 'wall' });
      }
    }
  }
  // Fisher-Yates shuffle
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = rng.nextInt(i + 1);
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const chosen = candidates.slice(0, 36).map((e) => ({
    ...e,
    kind: (rng.next() < 0.25 ? 'gate' : 'wall') as 'wall' | 'gate',
  }));
  return { homePos: { x: 7, y: 10 }, edges: dedupeEdges(chosen) };
}

/**
 * 9. Open Field + Traps (32 allowance = 16 traps, 0 walls/gates):
 * Tests Milestone 6 thesis: traps alone without architecture should not replace mazes.
 */
function openFieldWithTraps(): MazeConfig {
  const traps = [];
  for (let x = 4; x <= 10; x += 2) {
    traps.push({ x, y: 5 });
    traps.push({ x, y: 7 });
    traps.push({ x, y: 9 });
  }
  // 12 traps + 4 flanking traps = 16 traps (cost 32)
  traps.push({ x: 5, y: 6 }, { x: 9, y: 6 }, { x: 5, y: 8 }, { x: 9, y: 8 });
  return {
    homePos: { x: 7, y: 10 },
    edges: [],
    traps,
  };
}

/**
 * 10. Trapped Funnel Loop (34 edges + 3 choke traps = 40 allowance):
 * Tests Milestone 6 thesis: traps placed inside a mandatory choke corridor reward architecture.
 */
function trappedFunnelLoop(): MazeConfig {
  const base = gateConnectedLoop();
  return {
    ...base,
    traps: [
      { x: 7, y: 6 },
      { x: 7, y: 7 },
      { x: 7, y: 8 },
    ],
  };
}

export const BENCHMARK_LAYOUTS: BenchmarkLayout[] = [
  {
    id: 'open-field',
    name: 'Open Field',
    description: 'Control: no structures placed.',
    maze: openField(),
  },
  {
    id: 'sealed-fortress',
    name: 'Sealed Fortress',
    description: 'Negative control: home completely walled in.',
    maze: sealedFortress(),
  },
  {
    id: 'single-gate-fortress',
    name: 'Single-Gate Fortress',
    description: 'Solid perimeter with a single north gate.',
    maze: singleGateFortress(),
  },
  {
    id: 'serpentine-maze',
    name: 'Serpentine Maze',
    description: 'Long winding corridor with no gate shortcuts.',
    maze: serpentineMaze(),
  },
  {
    id: 'gate-connected-loop',
    name: 'Gate-Connected Loop',
    description: 'Central choke funnel with flanking gates and inner sanctuary.',
    maze: gateConnectedLoop(),
  },
  {
    id: 'branching-labyrinth',
    name: 'Branching Labyrinth',
    description: 'Multi-lane maze with dead ends and friendly gate cross-links.',
    maze: branchingLabyrinth(),
  },
  {
    id: 'gate-heavy',
    name: 'Gate-Heavy Layout',
    description: 'Concentric rings of fragile gates (tests gate spam).',
    maze: gateHeavyLayout(),
  },
  {
    id: 'random-construction',
    name: 'Random Construction',
    description: 'Seeded random placement of walls and gates.',
    maze: randomConstruction(),
  },
  {
    id: 'open-field-traps',
    name: 'Open Field + Traps',
    description: '16 traps with no walls/gates (tests whether traps replace architecture).',
    maze: openFieldWithTraps(),
  },
  {
    id: 'trapped-funnel-loop',
    name: 'Trapped Funnel Loop',
    description: 'Gate-Connected Loop with 3 traps inside the central choke funnel.',
    maze: trappedFunnelLoop(),
  },
];
