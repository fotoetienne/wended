import { coordsEqual, makeEdgeId } from '../sim/grid.ts';
import type { Simulation } from '../sim/engine.ts';
import type { Agent, Coord, Edge, MazeConfig, SimParams, Trap } from '../sim/types.ts';

export type VisualEffect =
  | {
      kind: 'ring';
      px: number;
      py: number;
      startR: number;
      endR: number;
      color: string;
      lineWidth: number;
      startMs: number;
      durationMs: number;
    }
  | {
      kind: 'slash';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      startMs: number;
      durationMs: number;
    }
  | {
      kind: 'debris';
      px: number;
      py: number;
      vx: number;
      vy: number;
      size: number;
      color: string;
      startMs: number;
      durationMs: number;
    };

export type BoardTheme = 'dark' | 'light';

interface BoardPalette {
  bg: string;
  buildBg: string;
  buildBorder: string;
  buildTick: string;
  gridBuild: string;
  gridBattle: string;
  wall: string;
  wallDamaged: string;
  wallShadow: string;
  gate: string;
  gateDamaged: string;
  gatePost: string;
  gateOpenGlow: string;
  destroyed: string;
  homeFill: string;
  homeStroke: string;
  homeRoof: string;
  homeText: string;
  enemyBaseFill: string;
  enemyBaseStroke: string;
  enemyBaseDiamond: string;
  enemyBaseGlow: string;
  friendlyFill: string;
  friendlyRetreat: string;
  friendlyStroke: string;
  enemyFill: string;
  enemyStroke: string;
  trapArmed: string;
  trapIdle: string;
  inspectedRing: string;
  agentShadow: string;
}

const PALETTES: Record<BoardTheme, BoardPalette> = {
  dark: {
    bg: '#0b0f11',
    buildBg: '#13191c',
    buildBorder: 'rgba(116, 154, 133, 0.34)',
    buildTick: 'rgba(116, 154, 133, 0.7)',
    gridBuild: 'rgba(116, 154, 133, 0.14)',
    gridBattle: 'rgba(116, 154, 133, 0.06)',
    wall: '#749a85',
    wallDamaged: '#486154',
    wallShadow: 'rgba(0, 0, 0, 0.45)',
    gate: '#c4955e',
    gateDamaged: '#8f693e',
    gatePost: '#e2b882',
    gateOpenGlow: 'rgba(196, 149, 94, 0.38)',
    destroyed: 'rgba(116, 154, 133, 0.22)',
    homeFill: '#244535',
    homeStroke: '#8ad4b0',
    homeRoof: '#dfc085',
    homeText: '#edf2ef',
    enemyBaseFill: '#471c1a',
    enemyBaseStroke: '#d95f54',
    enemyBaseDiamond: '#f08a7e',
    enemyBaseGlow: 'rgba(217, 95, 84, 0.28)',
    friendlyFill: '#8ad4b0',
    friendlyRetreat: '#5e9079',
    friendlyStroke: '#173024',
    enemyFill: '#d95f54',
    enemyStroke: '#471513',
    trapArmed: '#d95f54',
    trapIdle: '#53605b',
    inspectedRing: '#edf2ef',
    agentShadow: 'rgba(0, 0, 0, 0.35)',
  },
  light: {
    bg: '#f2eee4',
    buildBg: '#e7e1d3',
    buildBorder: 'rgba(77, 120, 98, 0.38)',
    buildTick: 'rgba(77, 120, 98, 0.75)',
    gridBuild: 'rgba(110, 108, 98, 0.24)',
    gridBattle: 'rgba(110, 108, 98, 0.12)',
    wall: '#2f3a35',
    wallDamaged: '#5a635e',
    wallShadow: 'rgba(20, 24, 22, 0.16)',
    gate: '#b67b3c',
    gateDamaged: '#8d5b28',
    gatePost: '#734b22',
    gateOpenGlow: 'rgba(196, 149, 94, 0.36)',
    destroyed: 'rgba(100, 98, 90, 0.28)',
    homeFill: '#4c7a6b',
    homeStroke: '#2b4a40',
    homeRoof: '#f5d896',
    homeText: '#ffffff',
    enemyBaseFill: '#7e3330',
    enemyBaseStroke: '#4f1e1c',
    enemyBaseDiamond: '#e09b8d',
    enemyBaseGlow: 'rgba(181, 69, 61, 0.18)',
    friendlyFill: '#2f6f7e',
    friendlyRetreat: '#6699a5',
    friendlyStroke: '#1b444e',
    enemyFill: '#b5453d',
    enemyStroke: '#6c221d',
    trapArmed: '#a0473a',
    trapIdle: '#8d8578',
    inspectedRing: '#1f2328',
    agentShadow: 'rgba(0, 0, 0, 0.16)',
  },
};

export interface RenderOptions {
  mode: 'build' | 'battle';
  theme?: BoardTheme;
  params: SimParams;
  maze: MazeConfig;
  enemyBasePos: Coord;
  sim: Simulation | null;
  /** Fractional progress [0, 1) within the current simulation tick for smooth interpolation */
  subTickAlpha: number;
  hoverEdge: { orientation: 'h' | 'v'; x: number; y: number } | null;
  hoverSquare: Coord | null;
  selectedTool: 'wall' | 'gate' | 'trap' | 'home' | 'erase';
  inspectedAgentId: number | null;
  showEnemyMap: boolean;
  effects?: VisualEffect[];
  nowMs?: number;
  camera?: { zoom: number; panX: number; panY: number };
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
  const pal = PALETTES[opts.theme ?? 'dark'];
  const cell = getCellSize(W, params.boardWidth);

  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (opts.camera && (opts.camera.zoom !== 1 || opts.camera.panX !== 0 || opts.camera.panY !== 0)) {
    ctx.translate(opts.camera.panX, opts.camera.panY);
    ctx.scale(opts.camera.zoom, opts.camera.zoom);
  }

  // 1. Background (open territory)
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, W, H);

  // 2. Buildable area (with architectural sage hairline & corner ticks)
  const ba = params.buildArea;
  const baX = PAD + ba.x * cell;
  const baY = PAD + ba.y * cell;
  const baW = ba.width * cell;
  const baH = ba.height * cell;
  ctx.fillStyle = pal.buildBg;
  ctx.fillRect(baX, baY, baW, baH);

  ctx.strokeStyle = pal.buildBorder;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(baX, baY, baW, baH);

  // Subtle corner registration ticks on buildable area
  const tickLen = Math.max(6, cell * 0.24);
  ctx.strokeStyle = pal.buildTick;
  ctx.lineWidth = 2;
  ctx.beginPath();
  // TL
  ctx.moveTo(baX, baY + tickLen);
  ctx.lineTo(baX, baY);
  ctx.lineTo(baX + tickLen, baY);
  // TR
  ctx.moveTo(baX + baW - tickLen, baY);
  ctx.lineTo(baX + baW, baY);
  ctx.lineTo(baX + baW, baY + tickLen);
  // BL
  ctx.moveTo(baX, baY + baH - tickLen);
  ctx.lineTo(baX, baY + baH);
  ctx.lineTo(baX + tickLen, baY + baH);
  // BR
  ctx.moveTo(baX + baW - tickLen, baY + baH);
  ctx.lineTo(baX + baW, baY + baH);
  ctx.lineTo(baX + baW, baY + baH - tickLen);
  ctx.stroke();

  // 3. Subtle architectural grid lines
  ctx.strokeStyle = mode === 'build' ? pal.gridBuild : pal.gridBattle;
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

  // 4b. Traps (square-based floor structures)
  if (mode === 'battle' && sim) {
    for (const trap of Object.values(sim.traps)) {
      drawTrap(ctx, trap, cell, sim.tick, params, pal);
    }
  } else {
    for (const tp of maze.traps ?? []) {
      const dummyTrap: Trap = {
        id: `${tp.x},${tp.y}`,
        pos: tp,
        readyTick: 0,
        lastTriggeredTick: null,
        triggerCount: 0,
      };
      drawTrap(ctx, dummyTrap, cell, 0, params, pal);
    }
  }

  // 5. Bases (Home & Enemy Base)
  drawHome(ctx, maze.homePos, cell, sim, opts.nowMs ?? 0, pal);
  drawEnemyBase(ctx, opts.enemyBasePos, cell, sim, pal);

  // 6. Walls & Gates
  if (mode === 'battle' && sim) {
    for (const edge of Object.values(sim.edges)) {
      if (edge.kind === 'wall' || edge.kind === 'gate') {
        drawEdge(ctx, edge, cell, sim.tick, subTickAlpha, params, pal);
      } else if (edge.kind === 'destroyed') {
        drawDestroyedEdge(ctx, edge, cell, pal);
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
      drawEdge(ctx, dummy, cell, 0, 0, params, pal);
    }
  }

  // 7. Build-mode hover preview
  if (mode === 'build') {
    if ((opts.selectedTool === 'home' || opts.selectedTool === 'trap') && opts.hoverSquare) {
      const { px, py } = squareToPixelCenter(opts.hoverSquare, cell);
      ctx.save();
      ctx.strokeStyle = opts.selectedTool === 'home' ? pal.homeStroke : pal.trapArmed;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(px - cell * 0.42, py - cell * 0.42, cell * 0.84, cell * 0.84);
      ctx.restore();
    } else if (opts.hoverEdge && opts.selectedTool !== 'home' && opts.selectedTool !== 'trap') {
      drawHoverEdge(ctx, opts.hoverEdge, cell, opts.selectedTool);
    }
  }

  // 8. Agents (Battle mode)
  if (mode === 'battle' && sim) {
    for (const agent of sim.agents) {
      if (!agent.alive) continue;
      if (agent.location === 'home' && !agent.move) continue;
      drawAgent(ctx, agent, sim, cell, subTickAlpha, agent.id === opts.inspectedAgentId, pal);
    }
  }

  // 9. Transient 60fps visual effects (strictly cosmetic, never affects simulation)
  if (opts.effects && opts.effects.length > 0) {
    drawVisualEffects(ctx, opts.effects, opts.nowMs ?? performance.now());
  }

  ctx.restore();
}

function drawEnemyDiscoveredOverlay(
  ctx: CanvasRenderingContext2D,
  sim: Simulation,
  cell: number
): void {
  const discoveredSquares = new Set<string>();
  const discoveredHazards = new Set<string>();
  for (const a of sim.agents) {
    if (a.faction !== 'enemy' || !a.perceived) continue;
    for (const key of Object.keys(a.perceived.observed)) {
      discoveredSquares.add(key);
    }
    for (const hKey of Object.keys(a.perceived.hazards)) {
      discoveredHazards.add(hKey);
    }
  }
  ctx.fillStyle = 'rgba(217, 95, 84, 0.11)';
  for (const key of discoveredSquares) {
    const [xs, ys] = key.split(',');
    const x = Number(xs);
    const y = Number(ys);
    ctx.fillRect(PAD + x * cell + 1, PAD + y * cell + 1, cell - 2, cell - 2);
  }
  if (discoveredHazards.size > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(217, 95, 84, 0.7)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([3, 2]);
    for (const hKey of discoveredHazards) {
      const [xs, ys] = hKey.split(',');
      const x = Number(xs);
      const y = Number(ys);
      ctx.strokeRect(PAD + x * cell + 3, PAD + y * cell + 3, cell - 6, cell - 6);
    }
    ctx.restore();
  }
}

function drawTrap(
  ctx: CanvasRenderingContext2D,
  trap: Trap,
  cell: number,
  tick: number,
  params: SimParams,
  pal: BoardPalette
): void {
  const { px, py } = squareToPixelCenter(trap.pos, cell);
  const r = cell * 0.29;
  const armed = tick >= trap.readyTick;
  const justTriggered = trap.lastTriggeredTick !== null && tick - trap.lastTriggeredTick <= 4;

  ctx.save();

  // Brief subtle trigger pulse
  if (justTriggered) {
    ctx.fillStyle = 'rgba(217, 95, 84, 0.34)';
    ctx.beginPath();
    ctx.arc(px, py, cell * 0.44, 0, Math.PI * 2);
    ctx.fill();
  }

  // Recessed floor plate
  ctx.fillStyle = armed ? 'rgba(217, 95, 84, 0.14)' : 'rgba(139, 154, 147, 0.08)';
  ctx.strokeStyle = armed ? pal.trapArmed : pal.trapIdle;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(px, py - r);
  ctx.lineTo(px + r, py);
  ctx.lineTo(px, py + r);
  ctx.lineTo(px - r, py);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner crosshairs (shows armed jaws)
  if (armed) {
    ctx.strokeStyle = pal.trapArmed;
    ctx.lineWidth = 1.6;
    const ir = r * 0.46;
    ctx.beginPath();
    ctx.moveTo(px - ir, py - ir);
    ctx.lineTo(px + ir, py + ir);
    ctx.moveTo(px + ir, py - ir);
    ctx.lineTo(px - ir, py + ir);
    ctx.stroke();
  } else if (params.trapCooldown > 0) {
    // Cooldown reset arc
    const remaining = Math.max(0, trap.readyTick - tick);
    const prog = 1 - Math.min(1, remaining / params.trapCooldown);
    ctx.strokeStyle = pal.trapArmed;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, r * 0.62, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

function drawHome(
  ctx: CanvasRenderingContext2D,
  pos: Coord,
  cell: number,
  sim: Simulation | null,
  nowMs: number,
  pal: BoardPalette
): void {
  const { px, py } = squareToPixelCenter(pos, cell);
  const r = cell * 0.42;

  ctx.save();
  // Soft warm glow (gently pulses when injured agents inside are actively recovering)
  const insideAgents = sim
    ? sim.agents.filter((a) => a.alive && a.faction === 'friendly' && a.location === 'home')
    : [];
  const insideCount = sim ? insideAgents.length : 8;
  const occupied = sim ? sim.home.occupiedByHostileId !== null : false;
  const isHealing = !occupied && insideAgents.some((a) => a.hp < a.maxHp);

  if (!occupied && insideCount > 0) {
    const pulse = isHealing ? 1 + 0.16 * Math.sin(nowMs * 0.006) : 1;
    const glowR = r * 1.55 * pulse;
    const grad = ctx.createRadialGradient(px, py, r * 0.2, px, py, glowR);
    grad.addColorStop(0, isHealing ? 'rgba(196, 149, 94, 0.48)' : 'rgba(116, 154, 133, 0.34)');
    grad.addColorStop(1, 'rgba(116, 154, 133, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, glowR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sanctuary body
  ctx.fillStyle = pal.homeFill;
  ctx.strokeStyle = pal.homeStroke;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(px - r, py - r, r * 2, r * 2, 6);
  ctx.fill();
  ctx.stroke();

  // Warm brass roof accent
  ctx.fillStyle = pal.homeRoof;
  ctx.beginPath();
  ctx.moveTo(px, py - r * 0.56);
  ctx.lineTo(px + r * 0.52, py + r * 0.04);
  ctx.lineTo(px - r * 0.52, py + r * 0.04);
  ctx.closePath();
  ctx.fill();

  // Compact occupancy badge
  ctx.fillStyle = pal.homeText;
  ctx.font = `600 ${Math.round(cell * 0.3)}px -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(insideCount), px, py + r * 0.42);

  // Capture progress ring if enemy is capturing home
  if (sim && sim.home.occupiedByHostileId !== null) {
    const frac = sim.home.captureTicks / sim.params.baseCaptureDuration;
    drawCaptureRing(ctx, px, py, cell * 0.48, frac, pal.enemyFill, sim.home.contested);
  }
  ctx.restore();
}

function drawEnemyBase(
  ctx: CanvasRenderingContext2D,
  pos: Coord,
  cell: number,
  sim: Simulation | null,
  pal: BoardPalette
): void {
  const { px, py } = squareToPixelCenter(pos, cell);
  const r = cell * 0.42;

  ctx.save();
  // Subtle crimson ambient glow
  const grad = ctx.createRadialGradient(px, py, r * 0.2, px, py, r * 1.45);
  grad.addColorStop(0, pal.enemyBaseGlow);
  grad.addColorStop(1, 'rgba(217, 95, 84, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(px, py, r * 1.45, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = pal.enemyBaseFill;
  ctx.strokeStyle = pal.enemyBaseStroke;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(px - r, py - r, r * 2, r * 2, 5);
  ctx.fill();
  ctx.stroke();

  // Inner diamond emblem
  ctx.fillStyle = pal.enemyBaseDiamond;
  ctx.beginPath();
  ctx.moveTo(px, py - r * 0.46);
  ctx.lineTo(px + r * 0.46, py);
  ctx.lineTo(px, py + r * 0.46);
  ctx.lineTo(px - r * 0.46, py);
  ctx.closePath();
  ctx.fill();

  // Subtle spawn progress arc
  if (sim && sim.enemyBase.occupiedByHostileId === null) {
    const interval =
      sim.enemyBase.totalSpawned === 0
        ? sim.params.firstEnemySpawnTick
        : sim.params.enemyProductionInterval;
    const prog = Math.min(1, sim.enemyBase.spawnProgressTicks / Math.max(1, interval));
    ctx.strokeStyle = pal.enemyBaseDiamond;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, r * 0.78, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2);
    ctx.stroke();
  }

  // Capture progress ring if friendly is capturing enemy base
  if (sim && sim.enemyBase.occupiedByHostileId !== null) {
    const frac = sim.enemyBase.captureTicks / sim.params.baseCaptureDuration;
    drawCaptureRing(ctx, px, py, cell * 0.48, frac, pal.friendlyFill, sim.enemyBase.contested);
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

export function edgeSegmentPixels(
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
  params: SimParams,
  pal: BoardPalette
): void {
  const [x1, y1, x2, y2] = edgeSegmentPixels(edge, cell);
  const dmgRatio = edge.maxDurability > 0 ? edge.durability / edge.maxDurability : 1;

  ctx.save();
  ctx.lineCap = 'round';

  if (edge.kind === 'wall') {
    ctx.strokeStyle = pal.wallShadow;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(x1, y1 + 1.5);
    ctx.lineTo(x2, y2 + 1.5);
    ctx.stroke();

    ctx.strokeStyle = dmgRatio < 0.5 ? pal.wallDamaged : pal.wall;
    ctx.lineWidth = 5.6;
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

    const leafFrac = 0.5 * (1 - openAmount * 0.72);
    const dx = x2 - x1;
    const dy = y2 - y1;

    if (openAmount > 0.2) {
      ctx.strokeStyle = pal.gateOpenGlow;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.strokeStyle = dmgRatio < 0.5 ? pal.gateDamaged : pal.gate;
    ctx.lineWidth = 4.8;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + dx * leafFrac, y1 + dy * leafFrac);
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - dx * leafFrac, y2 - dy * leafFrac);
    ctx.stroke();

    ctx.fillStyle = pal.gatePost;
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
  cell: number,
  pal: BoardPalette
): void {
  const [x1, y1, x2, y2] = edgeSegmentPixels(edge, cell);
  ctx.save();
  ctx.strokeStyle = pal.destroyed;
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
      ? 'rgba(116, 154, 133, 0.6)'
      : tool === 'gate'
        ? 'rgba(196, 149, 94, 0.65)'
        : 'rgba(217, 95, 84, 0.6)';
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
  inspected: boolean,
  pal: BoardPalette
): void {
  const { px, py } = getAgentRenderPosition(agent, sim, cell, subTickAlpha);
  const r = cell * 0.28;

  ctx.save();

  // Inspected selection ring
  if (inspected) {
    ctx.strokeStyle = pal.inspectedRing;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, r + 5, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Soft shadow
  ctx.fillStyle = pal.agentShadow;
  ctx.beginPath();
  ctx.arc(px + 1, py + 2, r, 0, Math.PI * 2);
  ctx.fill();

  if (agent.faction === 'friendly') {
    ctx.fillStyle = agent.retreating ? pal.friendlyRetreat : pal.friendlyFill;
    ctx.strokeStyle = pal.friendlyStroke;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.beginPath();
    ctx.arc(px - r * 0.26, py - r * 0.26, r * 0.24, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = pal.enemyFill;
    ctx.strokeStyle = pal.enemyStroke;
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
    ctx.strokeStyle = frac <= 0.3 ? '#ef6c60' : '#dfc085';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(px, py, r + 3, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

function drawVisualEffects(
  ctx: CanvasRenderingContext2D,
  effects: VisualEffect[],
  nowMs: number
): void {
  ctx.save();
  for (const fx of effects) {
    const elapsed = nowMs - fx.startMs;
    if (elapsed < 0 || elapsed >= fx.durationMs) continue;
    const t = elapsed / fx.durationMs;
    const easeOut = 1 - (1 - t) * (1 - t);
    const alpha = Math.max(0, 1 - t);

    ctx.globalAlpha = alpha;
    if (fx.kind === 'ring') {
      const r = fx.startR + (fx.endR - fx.startR) * easeOut;
      ctx.strokeStyle = fx.color;
      ctx.lineWidth = Math.max(0.8, fx.lineWidth * (1 - t * 0.5));
      ctx.beginPath();
      ctx.arc(fx.px, fx.py, r, 0, Math.PI * 2);
      ctx.stroke();
    } else if (fx.kind === 'slash') {
      ctx.strokeStyle = fx.color;
      ctx.lineWidth = 2.4 * (1 - t * 0.5);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(fx.x1, fx.y1);
      ctx.lineTo(fx.x2, fx.y2);
      ctx.stroke();
    } else if (fx.kind === 'debris') {
      const dtSec = elapsed / 1000;
      const x = fx.px + fx.vx * dtSec;
      const y = fx.py + fx.vy * dtSec + 28 * dtSec * dtSec;
      const s = fx.size * (1 - t * 0.45);
      ctx.fillStyle = fx.color;
      ctx.fillRect(x - s / 2, y - s / 2, s, s);
    }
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
  params: SimParams,
  edgeTolerance = 0.34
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
  if (minD < edgeTolerance) {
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
