import { coordsEqual, makeEdgeId } from '../sim/grid.ts';
import type { Simulation } from '../sim/engine.ts';
import type { Agent, Coord, Edge, MazeConfig, SimParams } from '../sim/types.ts';

export interface RenderOptions {
  mode: 'build' | 'battle';
  params: SimParams;
  maze: MazeConfig;
  enemyBasePos: Coord;
  sim: Simulation | null;
  /** Fractional progress [0, 1) within the current simulation tick for smooth interpolation */
  subTickAlpha: number;
  hoverEdge: { orientation: 'h' | 'v'; x: number; y: number } | null;
  hoverSquare: Coord | null;
  selectedTool: 'wall' | 'gate' | 'home' | 'erase';
  inspectedAgentId: number | null;
  showEnemyMap: boolean;
}

const PAD = 18;

export function getCellSize(canvasWidth: number, boardWidth: number): number {
  return (canvasWidth - PAD * 2) / boardWidth;
}

export function squareToPixelCenter(
  c: Coord,
  cellSize: number
): { px: number; py: number } {
  return {
    px: PAD + (c.x + 0.5) * cellSize,
    py: PAD + (c.y + 0.5) * cellSize,
  };
}

export function renderBoard(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  opts: RenderOptions
): void {
  const W = canvas.width;
  const H = canvas.height;
  const { params, maze, sim, mode, subTickAlpha } = opts;
  const cell = getCellSize(W, params.boardWidth);

  ctx.clearRect(0, 0, W, H);

  // 1. Background (open territory)
  ctx.fillStyle = '#f2eee4';
  ctx.fillRect(0, 0, W, H);

  // 2. Buildable area subtle highlight
  const ba = params.buildArea;
  ctx.fillStyle = '#e7e1d3';
  ctx.fillRect(
    PAD + ba.x * cell,
    PAD + ba.y * cell,
    ba.width * cell,
    ba.height * cell
  );

  // Subtle buildable area border
  ctx.strokeStyle = '#cfc7b5';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(
    PAD + ba.x * cell,
    PAD + ba.y * cell,
    ba.width * cell,
    ba.height * cell
  );

  // 3. Subtle grid lines
  ctx.strokeStyle = mode === 'build' ? 'rgba(130, 122, 108, 0.28)' : 'rgba(130, 122, 108, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= params.boardWidth; x++) {
    const px = PAD + x * cell;
    ctx.moveTo(px, PAD);
    ctx.lineTo(px, PAD + params.boardHeight * cell);
  }
  for (let y = 0; y <= params.boardHeight; y++) {
    const py = PAD + y * cell;
    ctx.moveTo(PAD, py);
    ctx.lineTo(PAD + params.boardWidth * cell, py);
  }
  ctx.stroke();

  // 4. Optional diagnostic: Enemy perceived map overlay
  if (mode === 'battle' && sim && opts.showEnemyMap) {
    drawEnemyDiscoveredOverlay(ctx, sim, cell);
  }

  // 5. Bases (Home & Enemy Base)
  drawHome(ctx, maze.homePos, cell, sim);
  drawEnemyBase(ctx, opts.enemyBasePos, cell, sim);

  // 6. Walls & Gates
  if (mode === 'battle' && sim) {
    for (const edge of Object.values(sim.edges)) {
      if (edge.kind === 'wall' || edge.kind === 'gate') {
        drawEdge(ctx, edge, cell, sim.tick, subTickAlpha, params);
      } else if (edge.kind === 'destroyed') {
        drawDestroyedEdge(ctx, edge, cell);
      }
    }
  } else {
    // Build mode: render from maze.edges
    for (const ep of maze.edges) {
      const dummy: Edge = {
        id: makeEdgeId(ep.orientation, ep.x, ep.y),
        orientation: ep.orientation,
        x: ep.x,
        y: ep.y,
        kind: ep.kind,
        durability: ep.kind === 'wall' ? params.wallDurability : params.gateDurability,
        maxDurability: ep.kind === 'wall' ? params.wallDurability : params.gateDurability,
        gateState: 'closed',
        gateOpenTick: null,
        gateCloseTick: null,
        gateClosing: false,
        activeCrossings: 0,
      };
      drawEdge(ctx, dummy, cell, 0, 0, params);
    }
  }

  // 7. Build-mode hover preview
  if (mode === 'build') {
    if (opts.selectedTool === 'home' && opts.hoverSquare) {
      const { px, py } = squareToPixelCenter(opts.hoverSquare, cell);
      ctx.save();
      ctx.strokeStyle = 'rgba(76, 122, 107, 0.75)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(px - cell * 0.42, py - cell * 0.42, cell * 0.84, cell * 0.84);
      ctx.restore();
    } else if (opts.hoverEdge && opts.selectedTool !== 'home') {
      drawHoverEdge(ctx, opts.hoverEdge, cell, opts.selectedTool);
    }
  }

  // 8. Agents (Battle mode)
  if (mode === 'battle' && sim) {
    for (const agent of sim.agents) {
      if (!agent.alive) continue;
      if (agent.location === 'home' && !agent.move) continue;
      drawAgent(ctx, agent, sim, cell, subTickAlpha, agent.id === opts.inspectedAgentId);
    }
  }
}

function drawEnemyDiscoveredOverlay(
  ctx: CanvasRenderingContext2D,
  sim: Simulation,
  cell: number
): void {
  const discoveredSquares = new Set<string>();
  for (const a of sim.agents) {
    if (a.faction !== 'enemy' || !a.perceived) continue;
    for (const key of Object.keys(a.perceived.observed)) {
      discoveredSquares.add(key);
    }
  }
  ctx.fillStyle = 'rgba(181, 69, 61, 0.08)';
  for (const key of discoveredSquares) {
    const [xs, ys] = key.split(',');
    const x = Number(xs);
    const y = Number(ys);
    ctx.fillRect(PAD + x * cell + 1, PAD + y * cell + 1, cell - 2, cell - 2);
  }
}

function drawHome(
  ctx: CanvasRenderingContext2D,
  pos: Coord,
  cell: number,
  sim: Simulation | null
): void {
  const { px, py } = squareToPixelCenter(pos, cell);
  const r = cell * 0.42;

  ctx.save();
  // Soft warm glow
  const insideCount = sim
    ? sim.agents.filter((a) => a.alive && a.faction === 'friendly' && a.location === 'home').length
    : 8;
  const occupied = sim ? sim.home.occupiedByHostileId !== null : false;

  if (!occupied && insideCount > 0) {
    const grad = ctx.createRadialGradient(px, py, r * 0.2, px, py, r * 1.45);
    grad.addColorStop(0, 'rgba(245, 216, 150, 0.55)');
    grad.addColorStop(1, 'rgba(245, 216, 150, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, r * 1.45, 0, Math.PI * 2);
    ctx.fill();
  }

  // House body
  ctx.fillStyle = '#4c7a6b';
  ctx.strokeStyle = '#2d4d43';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(px - r, py - r, r * 2, r * 2, 6);
  ctx.fill();
  ctx.stroke();

  // Simple pitched roof accent
  ctx.fillStyle = '#f5d896';
  ctx.beginPath();
  ctx.moveTo(px, py - r * 0.55);
  ctx.lineTo(px + r * 0.52, py + r * 0.05);
  ctx.lineTo(px - r * 0.52, py + r * 0.05);
  ctx.closePath();
  ctx.fill();

  // Compact occupancy badge
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 ${Math.round(cell * 0.3)}px -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(insideCount), px, py + r * 0.42);

  // Capture progress ring if enemy is capturing home
  if (sim && sim.home.occupiedByHostileId !== null) {
    const frac = sim.home.captureTicks / sim.params.baseCaptureDuration;
    drawCaptureRing(ctx, px, py, cell * 0.48, frac, '#b5453d', sim.home.contested);
  }
  ctx.restore();
}

function drawEnemyBase(
  ctx: CanvasRenderingContext2D,
  pos: Coord,
  cell: number,
  sim: Simulation | null
): void {
  const { px, py } = squareToPixelCenter(pos, cell);
  const r = cell * 0.42;

  ctx.save();
  ctx.fillStyle = '#7e3330';
  ctx.strokeStyle = '#4f1e1c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(px - r, py - r, r * 2, r * 2, 4);
  ctx.fill();
  ctx.stroke();

  // Inner diamond emblem
  ctx.fillStyle = '#e09b8d';
  ctx.beginPath();
  ctx.moveTo(px, py - r * 0.48);
  ctx.lineTo(px + r * 0.48, py);
  ctx.lineTo(px, py + r * 0.48);
  ctx.lineTo(px - r * 0.48, py);
  ctx.closePath();
  ctx.fill();

  // Subtle spawn progress arc
  if (sim && sim.enemyBase.occupiedByHostileId === null) {
    const interval =
      sim.enemyBase.totalSpawned === 0
        ? sim.params.firstEnemySpawnTick
        : sim.params.enemyProductionInterval;
    const prog = Math.min(1, sim.enemyBase.spawnProgressTicks / Math.max(1, interval));
    ctx.strokeStyle = 'rgba(240, 180, 165, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, r * 0.78, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2);
    ctx.stroke();
  }

  // Capture progress ring if friendly is capturing enemy base
  if (sim && sim.enemyBase.occupiedByHostileId !== null) {
    const frac = sim.enemyBase.captureTicks / sim.params.baseCaptureDuration;
    drawCaptureRing(ctx, px, py, cell * 0.48, frac, '#2f6f7e', sim.enemyBase.contested);
  }
  ctx.restore();
}

function drawCaptureRing(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  radius: number,
  fraction: number,
  color: string,
  contested: boolean
): void {
  ctx.save();
  ctx.strokeStyle = contested ? 'rgba(180, 150, 60, 0.85)' : color;
  ctx.lineWidth = 4;
  ctx.beginPath();
  if (contested) {
    ctx.setLineDash([4, 4]);
    ctx.arc(px, py, radius, 0, Math.PI * 2);
  } else {
    ctx.arc(px, py, radius, -Math.PI / 2, -Math.PI / 2 + Math.max(0.06, fraction) * Math.PI * 2);
  }
  ctx.stroke();
  ctx.restore();
}

function edgeSegmentPixels(
  edge: Pick<Edge, 'orientation' | 'x' | 'y'>,
  cell: number
): [number, number, number, number] {
  if (edge.orientation === 'v') {
    const px = PAD + (edge.x + 1) * cell;
    const py1 = PAD + edge.y * cell;
    const py2 = PAD + (edge.y + 1) * cell;
    return [px, py1, px, py2];
  }
  const py = PAD + (edge.y + 1) * cell;
  const px1 = PAD + edge.x * cell;
  const px2 = PAD + (edge.x + 1) * cell;
  return [px1, py, px2, py];
}

function drawEdge(
  ctx: CanvasRenderingContext2D,
  edge: Edge,
  cell: number,
  tick: number,
  subTickAlpha: number,
  params: SimParams
): void {
  const [x1, y1, x2, y2] = edgeSegmentPixels(edge, cell);
  const dmgRatio = edge.maxDurability > 0 ? edge.durability / edge.maxDurability : 1;

  ctx.save();
  ctx.lineCap = 'round';

  if (edge.kind === 'wall') {
    // Subtle drop shadow
    ctx.strokeStyle = 'rgba(20, 22, 24, 0.18)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(x1 + 1.5, y1 + 2);
    ctx.lineTo(x2 + 1.5, y2 + 2);
    ctx.stroke();

    // Main wall stroke (fades/cracks as damaged)
    ctx.strokeStyle = dmgRatio < 0.5 ? '#55524d' : '#2e3338';
    ctx.lineWidth = 6;
    if (dmgRatio < 0.75) {
      ctx.setLineDash([cell * 0.35, cell * (0.22 * (1 - dmgRatio))]);
    }
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (edge.kind === 'gate') {
    let openAmount = 0;
    if (edge.gateState === 'open') {
      openAmount = 1;
    } else if (edge.gateState === 'opening' && edge.gateOpenTick !== null) {
      const remaining = Math.max(0, edge.gateOpenTick - (tick + subTickAlpha));
      openAmount = 1 - Math.min(1, remaining / Math.max(1, params.gateOpenDuration));
    }

    // Draw two sliding/retracting gate leaves from the corners
    const leafFrac = 0.5 * (1 - openAmount * 0.72);
    const dx = x2 - x1;
    const dy = y2 - y1;

    // Subtle glowing passage when open
    if (openAmount > 0.2) {
      ctx.strokeStyle = 'rgba(214, 165, 92, 0.35)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.strokeStyle = dmgRatio < 0.5 ? '#9c6438' : '#b67b3c';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + dx * leafFrac, y1 + dy * leafFrac);
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - dx * leafFrac, y2 - dy * leafFrac);
    ctx.stroke();

    // Small brass corner posts
    ctx.fillStyle = '#734b22';
    ctx.beginPath();
    ctx.arc(x1, y1, 2.6, 0, Math.PI * 2);
    ctx.arc(x2, y2, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawDestroyedEdge(
  ctx: CanvasRenderingContext2D,
  edge: Edge,
  cell: number
): void {
  const [x1, y1, x2, y2] = edgeSegmentPixels(edge, cell);
  ctx.save();
  ctx.strokeStyle = 'rgba(110, 102, 92, 0.28)';
  ctx.lineWidth = 2;
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function drawHoverEdge(
  ctx: CanvasRenderingContext2D,
  edge: { orientation: 'h' | 'v'; x: number; y: number },
  cell: number,
  tool: 'wall' | 'gate' | 'erase'
): void {
  const [x1, y1, x2, y2] = edgeSegmentPixels(edge, cell);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle =
    tool === 'wall'
      ? 'rgba(46, 51, 56, 0.45)'
      : tool === 'gate'
        ? 'rgba(182, 123, 60, 0.55)'
        : 'rgba(181, 69, 61, 0.45)';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

export function getAgentRenderPosition(
  agent: Agent,
  sim: Simulation,
  cell: number,
  subTickAlpha: number
): { px: number; py: number } {
  if (agent.move) {
    const fromCoord = agent.move.from === 'home' ? sim.home.pos : agent.move.from;
    const toCoord = agent.move.to === 'home' ? sim.home.pos : agent.move.to;
    const total = Math.max(1, agent.move.arriveTick - agent.move.startTick);
    const elapsed = sim.tick - agent.move.startTick + subTickAlpha;
    const t = Math.max(0, Math.min(1, elapsed / total));
    const a = squareToPixelCenter(fromCoord, cell);
    const b = squareToPixelCenter(toCoord, cell);
    return {
      px: a.px + (b.px - a.px) * t,
      py: a.py + (b.py - a.py) * t,
    };
  }
  const c = agent.location === 'home' ? sim.home.pos : agent.location;
  return squareToPixelCenter(c, cell);
}

function drawAgent(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  sim: Simulation,
  cell: number,
  subTickAlpha: number,
  inspected: boolean
): void {
  const { px, py } = getAgentRenderPosition(agent, sim, cell, subTickAlpha);
  const r = cell * 0.28;

  ctx.save();

  // Inspected selection ring
  if (inspected) {
    ctx.strokeStyle = '#1f2328';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, r + 5, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Soft shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.beginPath();
  ctx.arc(px + 1.2, py + 2, r, 0, Math.PI * 2);
  ctx.fill();

  if (agent.faction === 'friendly') {
    // Circle for friendly agents
    ctx.fillStyle = agent.retreating ? '#6699a5' : '#2f6f7e';
    ctx.strokeStyle = '#1b444e';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Subtle inner highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(px - r * 0.28, py - r * 0.28, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Diamond for enemy agents (distinct shape + color!)
    ctx.fillStyle = '#b5453d';
    ctx.strokeStyle = '#6c221d';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(px, py - r * 1.15);
    ctx.lineTo(px + r * 1.15, py);
    ctx.lineTo(px, py + r * 1.15);
    ctx.lineTo(px - r * 1.15, py);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Health arc ONLY when injured (Section 20.2 & 20.6)
  if (agent.hp < agent.maxHp) {
    const frac = Math.max(0, agent.hp / agent.maxHp);
    ctx.strokeStyle = frac <= 0.3 ? '#d9534f' : '#e6a23c';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(px, py, r + 3, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Hit-test canvas pixel coordinates to either nearest buildable grid edge or grid square.
 */
export function hitTestCanvas(
  px: number,
  py: number,
  canvasWidth: number,
  params: SimParams
): {
  square: Coord | null;
  edge: { orientation: 'h' | 'v'; x: number; y: number } | null;
} {
  const cell = getCellSize(canvasWidth, params.boardWidth);
  const gx = (px - PAD) / cell;
  const gy = (py - PAD) / cell;

  const sx = Math.floor(gx);
  const sy = Math.floor(gy);
  const square =
    sx >= 0 && sy >= 0 && sx < params.boardWidth && sy < params.boardHeight
      ? { x: sx, y: sy }
      : null;

  // Find closest internal grid edge
  const fracX = gx - Math.floor(gx);
  const fracY = gy - Math.floor(gy);
  const distLeft = fracX;
  const distRight = 1 - fracX;
  const distTop = fracY;
  const distBottom = 1 - fracY;
  const minD = Math.min(distLeft, distRight, distTop, distBottom);

  let edge: { orientation: 'h' | 'v'; x: number; y: number } | null = null;
  if (minD < 0.34) {
    if (minD === distLeft && sx > 0 && sy >= 0 && sy < params.boardHeight) {
      edge = { orientation: 'v', x: sx - 1, y: sy };
    } else if (minD === distRight && sx >= 0 && sx + 1 < params.boardWidth && sy >= 0 && sy < params.boardHeight) {
      edge = { orientation: 'v', x: sx, y: sy };
    } else if (minD === distTop && sy > 0 && sx >= 0 && sx < params.boardWidth) {
      edge = { orientation: 'h', x: sx, y: sy - 1 };
    } else if (minD === distBottom && sy >= 0 && sy + 1 < params.boardHeight && sx >= 0 && sx < params.boardWidth) {
      edge = { orientation: 'h', x: sx, y: sy };
    }
  }

  return { square, edge };
}

export function isSameEdge(
  a: { orientation: 'h' | 'v'; x: number; y: number } | null,
  b: { orientation: 'h' | 'v'; x: number; y: number } | null
): boolean {
  if (!a || !b) return false;
  return a.orientation === b.orientation && a.x === b.x && a.y === b.y;
}

export function isSameCoord(a: Coord | null, b: Coord | null): boolean {
  if (!a || !b) return false;
  return coordsEqual(a, b);
}
