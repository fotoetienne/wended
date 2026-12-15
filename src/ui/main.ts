import { BENCHMARK_LAYOUTS } from '../bench/layouts.ts';
import { runAutonomousAI } from '../sim/ai.ts';
import { Simulation } from '../sim/engine.ts';
import { coordsEqual, inRect, isEdgeBuildable, makeEdgeId } from '../sim/grid.ts';
import type { Coord, EdgePlacement, LevelConfig, MazeConfig } from '../sim/types.ts';
import { DEFAULT_LEVEL, DEFAULT_SIM_PARAMS } from '../sim/types.ts';
import {
  getAgentRenderPosition,
  getCellSize,
  hitTestCanvas,
  renderBoard,
} from './renderer.ts';
import { loadMazeLocal, saveMazeLocal } from './storage.ts';

const LEVELS: LevelConfig[] = [
  {
    ...DEFAULT_LEVEL,
    id: 'level-1',
    name: 'Level 1 — First Assault (10 initial, 10s)',
    params: {
      initialEnemies: 10,
      firstEnemySpawnTick: 100,
      enemyProductionInterval: 100,
    },
  },
  {
    ...DEFAULT_LEVEL,
    id: 'level-2',
    name: 'Level 2 — Superior Force (12 initial, 10s)',
    params: {
      initialEnemies: 12,
      firstEnemySpawnTick: 100,
      enemyProductionInterval: 100,
    },
  },
  {
    ...DEFAULT_LEVEL,
    id: 'level-3',
    name: 'Level 3 — Heavy Siege (14 initial, 8s)',
    params: {
      initialEnemies: 14,
      firstEnemySpawnTick: 80,
      enemyProductionInterval: 80,
    },
  },
  {
    ...DEFAULT_LEVEL,
    id: 'level-sandbox',
    name: 'Sandbox — Gentle Stream (0 initial, 10s)',
    params: {
      initialEnemies: 0,
      firstEnemySpawnTick: 100,
      enemyProductionInterval: 100,
    },
  },
];

// State
let mode: 'build' | 'battle' = 'build';
let selectedTool: 'wall' | 'gate' | 'home' | 'erase' = 'wall';
let currentLevel: LevelConfig = LEVELS[0];
let maze: MazeConfig = loadMazeLocal() ?? structuredClone(BENCHMARK_LAYOUTS[4].maze);
let undoStack: MazeConfig[] = [];
let redoStack: MazeConfig[] = [];

let sim: Simulation | null = null;
let battleSeed = 1;
let paused = false;
let speedMultiplier = 1;
let accumulatorMs = 0;
let lastFrameTime = 0;

let hoverEdge: { orientation: 'h' | 'v'; x: number; y: number } | null = null;
let hoverSquare: Coord | null = null;
let isPointerDown = false;
let pointerChangedMaze = false;
let inspectedAgentId: number | null = null;
let showEnemyMap = false;

// DOM elements
const canvas = document.getElementById('board') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const pillMode = document.getElementById('pill-mode')!;
const pillAllowance = document.getElementById('pill-allowance')!;
const allowanceVal = document.getElementById('allowance-val')!;
const pillClock = document.getElementById('pill-clock')!;
const pillIntent = document.getElementById('pill-intent')!;

const buildControls = document.getElementById('build-controls')!;
const battleControls = document.getElementById('battle-controls')!;
const battleForceSummary = document.getElementById('battle-force-summary')!;
const inspectorBody = document.getElementById('inspector-body')!;

const selectPreset = document.getElementById('select-preset') as HTMLSelectElement;
const selectLevel = document.getElementById('select-level') as HTMLSelectElement;
const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
const btnClear = document.getElementById('btn-clear') as HTMLButtonElement;
const btnStart = document.getElementById('btn-start') as HTMLButtonElement;
const btnPause = document.getElementById('btn-pause') as HTMLButtonElement;
const btnRestart = document.getElementById('btn-restart') as HTMLButtonElement;
const btnEdit = document.getElementById('btn-edit') as HTMLButtonElement;
const chkEnemyMap = document.getElementById('chk-enemy-map') as HTMLInputElement;

const resultOverlay = document.getElementById('result-overlay')!;
const resultTitle = document.getElementById('result-title')!;
const resultSubtitle = document.getElementById('result-subtitle')!;
const statDuration = document.getElementById('stat-duration')!;
const statSurvivors = document.getElementById('stat-survivors')!;
const statEnemies = document.getElementById('stat-enemies')!;
const btnResultRetry = document.getElementById('btn-result-retry') as HTMLButtonElement;
const btnResultEdit = document.getElementById('btn-result-edit') as HTMLButtonElement;

function getParams() {
  return { ...DEFAULT_SIM_PARAMS, ...currentLevel.params };
}

function getAllowanceUsed(): number {
  const params = getParams();
  return maze.edges.reduce(
    (sum, e) => sum + (e.kind === 'wall' ? params.wallCost : params.gateCost),
    0
  );
}

function pushUndoSnapshot(): void {
  undoStack.push(structuredClone(maze));
  if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  updateUndoRedoButtons();
}

function updateUndoRedoButtons(): void {
  btnUndo.disabled = undoStack.length === 0;
  btnRedo.disabled = redoStack.length === 0;
}

function updateHUD(): void {
  const params = getParams();
  const used = getAllowanceUsed();
  allowanceVal.textContent = `${used} / ${params.constructionAllowance}`;

  if (mode === 'build') {
    pillMode.textContent = 'Build';
    pillAllowance.classList.remove('hidden');
    pillClock.classList.add('hidden');
    pillIntent.classList.add('hidden');
    buildControls.classList.remove('hidden');
    battleControls.classList.add('hidden');
    canvas.style.cursor = 'crosshair';
  } else {
    pillMode.textContent = paused ? 'Battle (Paused)' : 'Battle';
    pillAllowance.classList.add('hidden');
    pillClock.classList.remove('hidden');
    pillIntent.classList.remove('hidden');
    buildControls.classList.add('hidden');
    battleControls.classList.remove('hidden');
    canvas.style.cursor = 'pointer';

    if (sim) {
      const secs = Math.floor((sim.tick * sim.params.tickMs) / 1000);
      const mins = Math.floor(secs / 60);
      const rem = secs % 60;
      pillClock.textContent = `${mins}:${String(rem).padStart(2, '0')}`;
      pillIntent.textContent =
        sim.collectiveIntent.charAt(0).toUpperCase() + sim.collectiveIntent.slice(1);
      const fAlive = sim.getAliveAgents('friendly').length;
      const eAlive = sim.getAliveAgents('enemy').length;
      battleForceSummary.textContent = `${fAlive} friendly · ${eAlive} enemy`;
    }
  }
}

function updateInspector(): void {
  if (mode !== 'battle' || !sim) {
    inspectorBody.innerHTML =
      '<p class="muted">Select any agent during battle to see its live intention and health.</p>';
    return;
  }

  if (inspectedAgentId === null) {
    const inside = sim.agents.filter(
      (a) => a.alive && a.faction === 'friendly' && a.location === 'home'
    ).length;
    inspectorBody.innerHTML = `
      <div class="inspector-kv">
        <span class="k">Intent</span><strong>${sim.collectiveIntent}</strong>
        <span class="k">In Home</span><strong>${inside} friendly</strong>
        <span class="k">Defeated</span><strong>${sim.metrics.enemyCasualties} enemies</strong>
        <span class="k">Breaches</span><strong>${sim.metrics.wallsDestroyed}W / ${sim.metrics.gatesDestroyed}G</strong>
      </div>
    `;
    return;
  }

  const agent = sim.getAgent(inspectedAgentId);
  if (!agent) {
    inspectedAgentId = null;
    updateInspector();
    return;
  }

  const locStr =
    agent.location === 'home' ? 'Inside Home' : `(${agent.location.x}, ${agent.location.y})`;
  const statusStr = !agent.alive
    ? 'Incapacitated'
    : agent.retreating
      ? 'Retreating'
      : 'Active';

  inspectorBody.innerHTML = `
    <div class="inspector-kv">
      <span class="k">Unit</span><strong>${agent.faction === 'friendly' ? 'Friendly' : 'Enemy'} #${agent.id}</strong>
      <span class="k">Status</span><strong>${statusStr}</strong>
      <span class="k">Health</span><strong>${agent.hp} / ${agent.maxHp}</strong>
      <span class="k">Location</span><strong>${locStr}</strong>
      <span class="k">Intention</span><strong>${agent.intention}</strong>
    </div>
  `;
}

function applyBuildToolAt(
  square: Coord | null,
  edge: { orientation: 'h' | 'v'; x: number; y: number } | null
): void {
  const params = getParams();

  if (selectedTool === 'home') {
    if (!square) return;
    if (!inRect(square, params.buildArea)) return;
    if (coordsEqual(square, maze.homePos)) return;
    if (!pointerChangedMaze) {
      pushUndoSnapshot();
      pointerChangedMaze = true;
    }
    maze.homePos = { ...square };
    saveMazeLocal(maze);
    updateHUD();
    return;
  }

  if (!edge) return;
  if (
    !isEdgeBuildable(
      edge.orientation,
      edge.x,
      edge.y,
      params.boardWidth,
      params.boardHeight,
      params.buildArea
    )
  ) {
    return;
  }

  const targetId = makeEdgeId(edge.orientation, edge.x, edge.y);
  const existingIdx = maze.edges.findIndex(
    (e) => makeEdgeId(e.orientation, e.x, e.y) === targetId
  );

  if (selectedTool === 'erase') {
    if (existingIdx === -1) return;
    if (!pointerChangedMaze) {
      pushUndoSnapshot();
      pointerChangedMaze = true;
    }
    maze.edges.splice(existingIdx, 1);
    saveMazeLocal(maze);
    updateHUD();
    return;
  }

  // Wall or Gate
  const desiredKind = selectedTool;
  if (existingIdx !== -1) {
    if (maze.edges[existingIdx].kind === desiredKind) return;
    // Converting wall <-> gate (same cost = 1, or check allowance delta)
    const oldCost = maze.edges[existingIdx].kind === 'wall' ? params.wallCost : params.gateCost;
    const newCost = desiredKind === 'wall' ? params.wallCost : params.gateCost;
    if (getAllowanceUsed() - oldCost + newCost > params.constructionAllowance) return;
    if (!pointerChangedMaze) {
      pushUndoSnapshot();
      pointerChangedMaze = true;
    }
    maze.edges[existingIdx] = { ...edge, kind: desiredKind };
    saveMazeLocal(maze);
    updateHUD();
    return;
  }

  const cost = desiredKind === 'wall' ? params.wallCost : params.gateCost;
  if (getAllowanceUsed() + cost > params.constructionAllowance) return;

  if (!pointerChangedMaze) {
    pushUndoSnapshot();
    pointerChangedMaze = true;
  }
  const placement: EdgePlacement = { ...edge, kind: desiredKind };
  maze.edges.push(placement);
  saveMazeLocal(maze);
  updateHUD();
}

function startBattle(newSeed = false): void {
  if (newSeed) {
    battleSeed = (battleSeed % 9999) + 1;
  }
  mode = 'battle';
  paused = false;
  accumulatorMs = 0;
  inspectedAgentId = null;
  resultOverlay.classList.add('hidden');
  btnPause.textContent = 'Pause';

  sim = new Simulation({
    maze,
    level: currentLevel,
    seed: battleSeed,
    aiController: runAutonomousAI,
    recordEvents: false,
  });

  updateHUD();
  updateInspector();
}

function returnToBuild(): void {
  mode = 'build';
  sim = null;
  paused = false;
  inspectedAgentId = null;
  resultOverlay.classList.add('hidden');
  updateHUD();
  updateInspector();
}

function showResultOverlay(): void {
  if (!sim) return;
  resultOverlay.classList.remove('hidden');

  if (sim.outcome === 'victory') {
    resultTitle.textContent = 'Victory';
    resultTitle.style.color = '#2f6f7e';
    resultSubtitle.textContent = 'Your agents captured the enemy base.';
  } else if (sim.outcome === 'draw') {
    resultTitle.textContent = 'Draw';
    resultTitle.style.color = '#b67b3c';
    resultSubtitle.textContent = 'Both bases fell on the same moment.';
  } else {
    resultTitle.textContent = 'Defeat';
    resultTitle.style.color = '#b5453d';
    resultSubtitle.textContent =
      sim.defeatReason === 'home_captured'
        ? 'The enemy captured your home.'
        : sim.defeatReason === 'all_friendlies_incapacitated'
          ? 'All friendly agents were incapacitated.'
          : 'The battle time limit expired.';
  }

  statDuration.textContent = `${((sim.metrics.durationTicks * sim.params.tickMs) / 1000).toFixed(1)}s`;
  statSurvivors.textContent = `${sim.metrics.friendlySurvivors} / ${sim.params.friendlyCount}`;
  statEnemies.textContent = String(sim.metrics.enemyCasualties);
}

// Populate presets & levels
for (const layout of BENCHMARK_LAYOUTS) {
  const opt = document.createElement('option');
  opt.value = layout.id;
  opt.textContent = `${layout.name} (${layout.maze.edges.length})`;
  selectPreset.appendChild(opt);
}
selectPreset.value = 'gate-connected-loop';

for (const lvl of LEVELS) {
  const opt = document.createElement('option');
  opt.value = lvl.id;
  opt.textContent = lvl.name;
  selectLevel.appendChild(opt);
}

// Tool buttons
document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedTool = btn.dataset.tool as typeof selectedTool;
    document.querySelectorAll('.tool-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

// Speed buttons
document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    speedMultiplier = Number(btn.dataset.speed ?? 1);
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

selectPreset.addEventListener('change', () => {
  const found = BENCHMARK_LAYOUTS.find((l) => l.id === selectPreset.value);
  if (!found) return;
  pushUndoSnapshot();
  maze = structuredClone(found.maze);
  saveMazeLocal(maze);
  updateHUD();
});

selectLevel.addEventListener('change', () => {
  const found = LEVELS.find((l) => l.id === selectLevel.value);
  if (found) {
    currentLevel = found;
    updateHUD();
  }
});

btnUndo.addEventListener('click', () => {
  if (undoStack.length === 0) return;
  redoStack.push(structuredClone(maze));
  maze = undoStack.pop()!;
  saveMazeLocal(maze);
  updateUndoRedoButtons();
  updateHUD();
});

btnRedo.addEventListener('click', () => {
  if (redoStack.length === 0) return;
  undoStack.push(structuredClone(maze));
  maze = redoStack.pop()!;
  saveMazeLocal(maze);
  updateUndoRedoButtons();
  updateHUD();
});

btnClear.addEventListener('click', () => {
  if (maze.edges.length === 0) return;
  pushUndoSnapshot();
  maze.edges = [];
  saveMazeLocal(maze);
  updateHUD();
});

btnStart.addEventListener('click', () => startBattle(false));
btnRestart.addEventListener('click', () => startBattle(false));
btnEdit.addEventListener('click', () => returnToBuild());
btnResultRetry.addEventListener('click', () => startBattle(false));
btnResultEdit.addEventListener('click', () => returnToBuild());

btnPause.addEventListener('click', () => {
  if (mode !== 'battle') return;
  paused = !paused;
  btnPause.textContent = paused ? 'Resume' : 'Pause';
  updateHUD();
});

chkEnemyMap.addEventListener('change', () => {
  showEnemyMap = chkEnemyMap.checked;
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (mode === 'build') {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) btnRedo.click();
      else btnUndo.click();
    } else if (e.key === '1') {
      document.querySelector<HTMLButtonElement>('[data-tool="wall"]')?.click();
    } else if (e.key === '2') {
      document.querySelector<HTMLButtonElement>('[data-tool="gate"]')?.click();
    } else if (e.key === '3') {
      document.querySelector<HTMLButtonElement>('[data-tool="home"]')?.click();
    } else if (e.key === '4') {
      document.querySelector<HTMLButtonElement>('[data-tool="erase"]')?.click();
    }
  } else if (mode === 'battle') {
    if (e.key === ' ') {
      e.preventDefault();
      btnPause.click();
    }
  }
});

// Pointer interaction on canvas (supports mouse + touch)
function getCanvasCoords(ev: PointerEvent): { px: number; py: number } {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    px: (ev.clientX - rect.left) * scaleX,
    py: (ev.clientY - rect.top) * scaleY,
  };
}

canvas.addEventListener('pointerdown', (ev) => {
  const { px, py } = getCanvasCoords(ev);
  if (mode === 'build') {
    canvas.setPointerCapture(ev.pointerId);
    isPointerDown = true;
    pointerChangedMaze = false;
    const hit = hitTestCanvas(px, py, canvas.width, getParams());
    hoverEdge = hit.edge;
    hoverSquare = hit.square;
    applyBuildToolAt(hit.square, hit.edge);
  } else if (mode === 'battle' && sim) {
    // Inspect nearest agent within 24px
    const cell = getCellSize(canvas.width, sim.params.boardWidth);
    const alpha = Math.min(1, accumulatorMs / sim.params.tickMs);
    let bestId: number | null = null;
    let bestDist = 26;
    for (const a of sim.agents) {
      if (!a.alive) continue;
      if (a.location === 'home' && !a.move) continue;
      const pos = getAgentRenderPosition(a, sim, cell, alpha);
      const d = Math.hypot(pos.px - px, pos.py - py);
      if (d < bestDist) {
        bestDist = d;
        bestId = a.id;
      }
    }
    inspectedAgentId = bestId;
    updateInspector();
  }
});

canvas.addEventListener('pointermove', (ev) => {
  const { px, py } = getCanvasCoords(ev);
  if (mode !== 'build') return;
  const hit = hitTestCanvas(px, py, canvas.width, getParams());
  hoverEdge = hit.edge;
  hoverSquare = hit.square;
  if (isPointerDown) {
    applyBuildToolAt(hit.square, hit.edge);
  }
});

canvas.addEventListener('pointerup', () => {
  isPointerDown = false;
  pointerChangedMaze = false;
});

canvas.addEventListener('pointerleave', () => {
  hoverEdge = null;
  hoverSquare = null;
});

// Main animation loop (independent of simulation step size)
function frame(now: number): void {
  if (lastFrameTime === 0) lastFrameTime = now;
  const dt = Math.min(100, now - lastFrameTime);
  lastFrameTime = now;

  if (mode === 'battle' && sim && !paused && sim.outcome === 'ongoing') {
    accumulatorMs += dt * speedMultiplier;
    const tickMs = sim.params.tickMs;
    let stepped = false;
    while (accumulatorMs >= tickMs && sim.outcome === 'ongoing') {
      sim.step();
      accumulatorMs -= tickMs;
      stepped = true;
    }
    if (stepped) {
      updateHUD();
      updateInspector();
      if (sim.outcome !== 'ongoing') {
        showResultOverlay();
      }
    }
  }

  const subTickAlpha =
    mode === 'battle' && sim && sim.outcome === 'ongoing'
      ? Math.min(1, accumulatorMs / sim.params.tickMs)
      : 0;

  renderBoard(ctx, canvas, {
    mode,
    params: getParams(),
    maze,
    enemyBasePos: currentLevel.enemyBasePos,
    sim,
    subTickAlpha,
    hoverEdge,
    hoverSquare,
    selectedTool,
    inspectedAgentId,
    showEnemyMap,
  });

  requestAnimationFrame(frame);
}

updateUndoRedoButtons();
updateHUD();
updateInspector();
requestAnimationFrame(frame);
