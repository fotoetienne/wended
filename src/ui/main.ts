import { BENCHMARK_LAYOUTS } from '../bench/layouts.ts';
import { runAutonomousAI } from '../sim/ai.ts';
import { Simulation } from '../sim/engine.ts';
import { coordsEqual, inRect, isEdgeBuildable, makeEdgeId } from '../sim/grid.ts';
import { ALL_UI_LEVELS, getLevelById, PROGRESSION_LEVELS } from '../sim/levels.ts';
import type { Coord, EdgePlacement, LevelConfig, MazeConfig } from '../sim/types.ts';
import { DEFAULT_SIM_PARAMS } from '../sim/types.ts';
import {
  edgeSegmentPixels,
  getAgentRenderPosition,
  getCellSize,
  hitTestCanvas,
  renderBoard,
  squareToPixelCenter,
} from './renderer.ts';
import type { BoardTheme, VisualEffect } from './renderer.ts';
import {
  buildShareUrl,
  decodeSharedMaze,
  extractShareToken,
  formatVictoryShareText,
} from './share.ts';
import {
  hasSeenOnboarding,
  loadLevelProgress,
  loadMazeLocal,
  markOnboardingSeen,
  recordLevelVictory,
  saveMazeLocal,
} from './storage.ts';
import type { LevelProgressMap } from './storage.ts';

const LEVELS: LevelConfig[] = ALL_UI_LEVELS;

// State
let mode: 'build' | 'battle' = 'build';
let selectedTool: 'wall' | 'gate' | 'trap' | 'home' | 'erase' = 'wall';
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
let lastPointerPx: number | null = null;
let lastPointerPy: number | null = null;
let inspectedAgentId: number | null = null;
let showEnemyMap = false;
let effects: VisualEffect[] = [];
let levelProgress: LevelProgressMap = loadLevelProgress();

// Canvas-only camera state (pinch-to-zoom + two-finger pan)
let viewZoom = 1;
let viewPanX = 0;
let viewPanY = 0;
const activePointers = new Map<number, { px: number; py: number }>();
let isPinching = false;
let pinchStartDist = 0;
let pinchStartZoom = 1;
let pinchBoardMidX = 0;
let pinchBoardMidY = 0;
let battlePanPointerId: number | null = null;
let battlePanMoved = false;
let battlePanStartPx = 0;
let battlePanStartPy = 0;
let battlePanOriginX = 0;
let battlePanOriginY = 0;

const darkMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
let currentTheme: BoardTheme = darkMediaQuery.matches ? 'dark' : 'light';
darkMediaQuery.addEventListener('change', (ev) => {
  currentTheme = ev.matches ? 'dark' : 'light';
});

// Register offline PWA service worker (gracefully ignored if unsupported or non-secure origin)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service workers require HTTPS or localhost; silently skip on plain HTTP LAN
    });
  });
}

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
const levelDesc = document.getElementById('level-desc')!;
const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
const btnShare = document.getElementById('btn-share') as HTMLButtonElement;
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
const btnResultShare = document.getElementById('btn-result-share') as HTMLButtonElement;
const btnResultNext = document.getElementById('btn-result-next') as HTMLButtonElement;
const btnResetZoom = document.getElementById('btn-reset-zoom') as HTMLButtonElement;
const btnHelp = document.getElementById('btn-help') as HTMLButtonElement;
const onboardingOverlay = document.getElementById('onboarding-overlay')!;
const onboardingSharedNote = document.getElementById('onboarding-shared-note')!;
const btnOnboardingClose = document.getElementById('btn-onboarding-close') as HTMLButtonElement;

function clampCamera(): void {
  viewZoom = Math.max(1, Math.min(3, viewZoom));
  if (viewZoom <= 1.005) {
    viewZoom = 1;
    viewPanX = 0;
    viewPanY = 0;
  } else {
    const minPanX = canvas.width * (1 - viewZoom);
    const minPanY = canvas.height * (1 - viewZoom);
    viewPanX = Math.max(minPanX, Math.min(0, viewPanX));
    viewPanY = Math.max(minPanY, Math.min(0, viewPanY));
  }
  const zoomed = viewZoom > 1.02;
  btnResetZoom.classList.toggle('hidden', !zoomed);
  if (zoomed) {
    btnResetZoom.textContent = `${viewZoom.toFixed(1)}× · Reset`;
  }
}

function resetCamera(): void {
  viewZoom = 1;
  viewPanX = 0;
  viewPanY = 0;
  clampCamera();
}

btnResetZoom.addEventListener('click', () => resetCamera());

function getParams() {
  return { ...DEFAULT_SIM_PARAMS, ...currentLevel.params };
}

function getAllowanceUsed(): number {
  const params = getParams();
  const edgeCost = maze.edges.reduce(
    (sum, e) => sum + (e.kind === 'wall' ? params.wallCost : params.gateCost),
    0
  );
  const trapCost = (maze.traps?.length ?? 0) * params.trapCost;
  return edgeCost + trapCost;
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
  const overAllowance = used > params.constructionAllowance;
  allowanceVal.textContent = `${used} / ${params.constructionAllowance}`;
  allowanceVal.style.color = overAllowance ? '#d95f54' : '';
  btnStart.disabled = overAllowance;
  btnStart.textContent = overAllowance
    ? `Over Allowance (${used} / ${params.constructionAllowance})`
    : 'Start Battle';
  levelDesc.textContent = currentLevel.description ?? '';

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
    const trapRow =
      Object.keys(sim.traps).length > 0
        ? `<span class="k">Traps</span><strong>${sim.metrics.trapTriggers} triggers</strong>`
        : '';
    inspectorBody.innerHTML = `
      <div class="inspector-kv">
        <span class="k">Intent</span><strong>${sim.collectiveIntent}</strong>
        <span class="k">In Home</span><strong>${inside} friendly</strong>
        <span class="k">Defeated</span><strong>${sim.metrics.enemyCasualties} enemies</strong>
        <span class="k">Breaches</span><strong>${sim.metrics.wallsDestroyed}W / ${sim.metrics.gatesDestroyed}G</strong>
        ${trapRow}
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

function spawnPlacementFeedback(
  square: Coord | null,
  edge: { orientation: 'h' | 'v'; x: number; y: number } | null,
  color: string
): void {
  const cell = getCellSize(canvas.width, getParams().boardWidth);
  const now = performance.now();
  let px: number;
  let py: number;
  if (edge) {
    const [x1, y1, x2, y2] = edgeSegmentPixels(edge, cell);
    px = (x1 + x2) / 2;
    py = (y1 + y2) / 2;
  } else if (square) {
    const c = squareToPixelCenter(square, cell);
    px = c.px;
    py = c.py;
  } else {
    return;
  }
  effects.push({
    kind: 'ring',
    px,
    py,
    startR: 4,
    endR: cell * 0.42,
    color,
    lineWidth: 2.2,
    startMs: now,
    durationMs: 220,
  });
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(6);
    } catch {
      // Ignore unsupported environments
    }
  }
}

function drainSimEventsToEffects(activeSim: Simulation, nowMs: number): void {
  if (activeSim.events.length === 0) return;
  const cell = getCellSize(canvas.width, activeSim.params.boardWidth);

  for (const ev of activeSim.events) {
    if (ev.type === 'combat_hit') {
      const attacker = activeSim.getAgent(Number(ev.data.attackerId));
      const target = activeSim.getAgent(Number(ev.data.targetId));
      if (attacker && target && attacker.location !== 'home' && target.location !== 'home') {
        const a = squareToPixelCenter(attacker.location, cell);
        const b = squareToPixelCenter(target.location, cell);
        const mx = (a.px + b.px) / 2;
        const my = (a.py + b.py) / 2;
        const color = attacker.faction === 'friendly' ? '#8ad4b0' : '#d95f54';
        effects.push({
          kind: 'slash',
          x1: a.px + (b.px - a.px) * 0.35,
          y1: a.py + (b.py - a.py) * 0.35,
          x2: a.px + (b.px - a.px) * 0.85,
          y2: a.py + (b.py - a.py) * 0.85,
          color,
          startMs: nowMs,
          durationMs: 180,
        });
        effects.push({
          kind: 'ring',
          px: mx,
          py: my,
          startR: 2,
          endR: cell * 0.28,
          color,
          lineWidth: 1.8,
          startMs: nowMs,
          durationMs: 200,
        });
      }
    } else if (ev.type === 'agent_incapacitated') {
      const loc = ev.data.location as Coord | 'home';
      if (loc && loc !== 'home') {
        const { px, py } = squareToPixelCenter(loc, cell);
        const color = ev.data.faction === 'friendly' ? '#8ad4b0' : '#d95f54';
        effects.push({
          kind: 'ring',
          px,
          py,
          startR: cell * 0.16,
          endR: cell * 0.56,
          color,
          lineWidth: 2.6,
          startMs: nowMs,
          durationMs: 360,
        });
      }
    } else if (ev.type === 'structure_hit' || ev.type === 'structure_destroyed') {
      const edge = activeSim.edges[String(ev.data.edgeId)];
      if (edge) {
        const [x1, y1, x2, y2] = edgeSegmentPixels(edge, cell);
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const isDestroyed = ev.type === 'structure_destroyed';
        const isWall = isDestroyed ? ev.data.wasKind === 'wall' : edge.kind === 'wall';
        const color = isWall ? '#749a85' : '#c4955e';
        const count = isDestroyed ? 9 : 3;
        for (let i = 0; i < count; i++) {
          const angle = ((ev.tick * 7 + i * 2.17) % 6.283) + (i * Math.PI * 2) / count;
          const speed = (isDestroyed ? 38 : 22) + ((i * 13) % 24);
          effects.push({
            kind: 'debris',
            px: mx,
            py: my,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - (isDestroyed ? 14 : 6),
            size: isDestroyed ? 4.2 : 3.0,
            color,
            startMs: nowMs,
            durationMs: isDestroyed ? 520 : 280,
          });
        }
        if (isDestroyed) {
          effects.push({
            kind: 'ring',
            px: mx,
            py: my,
            startR: 4,
            endR: cell * 0.62,
            color,
            lineWidth: 2.5,
            startMs: nowMs,
            durationMs: 360,
          });
        }
      }
    } else if (ev.type === 'trap_trigger') {
      const pos = ev.data.pos as Coord;
      if (pos) {
        const { px, py } = squareToPixelCenter(pos, cell);
        effects.push({
          kind: 'ring',
          px,
          py,
          startR: cell * 0.14,
          endR: cell * 0.54,
          color: '#d95f54',
          lineWidth: 2.8,
          startMs: nowMs,
          durationMs: 320,
        });
        for (let i = 0; i < 5; i++) {
          const angle = (i * Math.PI * 2) / 5 + 0.3;
          effects.push({
            kind: 'debris',
            px,
            py,
            vx: Math.cos(angle) * 32,
            vy: Math.sin(angle) * 32 - 8,
            size: 3.2,
            color: '#8f382e',
            startMs: nowMs,
            durationMs: 340,
          });
        }
      }
    } else if (ev.type === 'gate_open') {
      const edge = activeSim.edges[String(ev.data.edgeId)];
      if (edge) {
        const [x1, y1, x2, y2] = edgeSegmentPixels(edge, cell);
        effects.push({
          kind: 'ring',
          px: (x1 + x2) / 2,
          py: (y1 + y2) / 2,
          startR: 3,
          endR: cell * 0.34,
          color: 'rgba(214, 165, 92, 0.85)',
          lineWidth: 1.8,
          startMs: nowMs,
          durationMs: 220,
        });
      }
    }
  }

  activeSim.events.length = 0;
  // Cap active effects to keep 60fps silky even at 4x speed
  if (effects.length > 160) {
    effects = effects.slice(effects.length - 160);
  }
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
    // Home cannot share a square with a trap (Section 7.1): remove any trap on that square
    if (maze.traps && maze.traps.length > 0) {
      maze.traps = maze.traps.filter((t) => !coordsEqual(t, square));
    }
    maze.homePos = { ...square };
    saveMazeLocal(maze);
    spawnPlacementFeedback(square, null, '#8ad4b0');
    updateHUD();
    return;
  }

  if (selectedTool === 'trap') {
    if (!square) return;
    if (!inRect(square, params.buildArea)) return;
    if (coordsEqual(square, maze.homePos)) return;
    const traps = maze.traps ?? [];
    if (traps.some((t) => coordsEqual(t, square))) return;
    if (getAllowanceUsed() + params.trapCost > params.constructionAllowance) return;
    if (!pointerChangedMaze) {
      pushUndoSnapshot();
      pointerChangedMaze = true;
    }
    maze.traps = [...traps, { ...square }];
    saveMazeLocal(maze);
    spawnPlacementFeedback(square, null, '#d95f54');
    updateHUD();
    return;
  }

  if (selectedTool === 'erase') {
    // Prefer erasing an edge if hovered directly; otherwise erase any trap on the hovered square
    if (
      edge &&
      isEdgeBuildable(
        edge.orientation,
        edge.x,
        edge.y,
        params.boardWidth,
        params.boardHeight,
        params.buildArea
      )
    ) {
      const targetId = makeEdgeId(edge.orientation, edge.x, edge.y);
      const existingIdx = maze.edges.findIndex(
        (e) => makeEdgeId(e.orientation, e.x, e.y) === targetId
      );
      if (existingIdx !== -1) {
        if (!pointerChangedMaze) {
          pushUndoSnapshot();
          pointerChangedMaze = true;
        }
        maze.edges.splice(existingIdx, 1);
        saveMazeLocal(maze);
        spawnPlacementFeedback(null, edge, '#b5453d');
        updateHUD();
        return;
      }
    }
    if (square && maze.traps && maze.traps.some((t) => coordsEqual(t, square))) {
      if (!pointerChangedMaze) {
        pushUndoSnapshot();
        pointerChangedMaze = true;
      }
      maze.traps = maze.traps.filter((t) => !coordsEqual(t, square));
      saveMazeLocal(maze);
      spawnPlacementFeedback(square, null, '#b5453d');
      updateHUD();
    }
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
    spawnPlacementFeedback(null, edge, desiredKind === 'wall' ? '#749a85' : '#c4955e');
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
  spawnPlacementFeedback(null, edge, desiredKind === 'wall' ? '#2e3338' : '#b67b3c');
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
  effects = [];
  resultOverlay.classList.add('hidden');
  btnPause.textContent = 'Pause';

  sim = new Simulation({
    maze,
    level: currentLevel,
    seed: battleSeed,
    aiController: runAutonomousAI,
    recordEvents: true,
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

  const durationSec = (sim.metrics.durationTicks * sim.params.tickMs) / 1000;

  if (sim.outcome === 'victory') {
    const { progress, isNewBest } = recordLevelVictory(
      currentLevel.id,
      durationSec,
      sim.metrics.friendlySurvivors
    );
    levelProgress = progress;
    renderLevelOptions();
    resultTitle.textContent = isNewBest ? 'Victory · New Best!' : 'Victory';
    resultTitle.style.color = '#8ad4b0';
    resultSubtitle.textContent = 'Your agents captured the enemy base.';
  } else if (sim.outcome === 'draw') {
    resultTitle.textContent = 'Draw';
    resultTitle.style.color = '#c4955e';
    resultSubtitle.textContent = 'Both bases fell on the same moment.';
  } else {
    resultTitle.textContent = 'Defeat';
    resultTitle.style.color = '#d95f54';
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

  const progIdx = PROGRESSION_LEVELS.findIndex((l) => l.id === currentLevel.id);
  const hasNext = sim.outcome === 'victory' && progIdx >= 0 && progIdx + 1 < PROGRESSION_LEVELS.length;
  btnResultNext.classList.toggle('hidden', !hasNext);
  btnResultShare.classList.toggle('hidden', sim.outcome !== 'victory');
  btnResultShare.textContent = 'Share Maze';
}

async function shareCurrentMaze(triggerBtn: HTMLButtonElement, isVictory = false): Promise<void> {
  const url = buildShareUrl(window.location.origin + window.location.pathname, {
    maze,
    levelId: currentLevel.id,
    seed: battleSeed,
  });
  const params = getParams();
  const text =
    isVictory && sim
      ? formatVictoryShareText({
          levelName: currentLevel.name,
          durationSec: (sim.metrics.durationTicks * sim.params.tickMs) / 1000,
          survivors: sim.metrics.friendlySurvivors,
          friendlyCount: sim.params.friendlyCount,
          allowanceUsed: getAllowanceUsed(),
          allowanceMax: params.constructionAllowance,
          enemyCasualties: sim.metrics.enemyCasualties,
        })
      : `wended · ${currentLevel.name} (${getAllowanceUsed()}/${params.constructionAllowance} allowance)`;

  // Prefer native mobile share sheet when available
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: 'wended', text, url });
      return;
    } catch (err) {
      if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
        return;
      }
    }
  }

  // Fallback: copy Wordle-style result card + shareable link to clipboard
  const prevLabel = triggerBtn.textContent ?? 'Share';
  const fullPayload = `${text}\n${url}`;
  try {
    await navigator.clipboard.writeText(fullPayload);
    triggerBtn.textContent = 'Copied!';
  } catch {
    window.prompt('Copy your maze link:', fullPayload);
    return;
  }
  window.setTimeout(() => {
    triggerBtn.textContent = prevLabel;
  }, 1800);
}

function tryLoadMazeFromUrl(pushCurrentToUndo = false): boolean {
  const token = extractShareToken(window.location);
  if (!token) return false;
  const decoded = decodeSharedMaze(token);
  if (!decoded) return false;

  if (pushCurrentToUndo) {
    pushUndoSnapshot();
  }
  maze = decoded.maze;
  const matchedLevel = getLevelById(decoded.levelId);
  if (matchedLevel) {
    currentLevel = matchedLevel;
    selectLevel.value = matchedLevel.id;
  }
  if (decoded.seed !== undefined) {
    battleSeed = decoded.seed;
  }
  return true;
}

// Populate presets & levels
for (const layout of BENCHMARK_LAYOUTS) {
  const opt = document.createElement('option');
  opt.value = layout.id;
  opt.textContent = `${layout.name} (${layout.maze.edges.length})`;
  selectPreset.appendChild(opt);
}
selectPreset.value = 'gate-connected-loop';

function renderLevelOptions(): void {
  const prevValue = currentLevel.id;
  selectLevel.innerHTML = '';
  for (const lvl of LEVELS) {
    const opt = document.createElement('option');
    opt.value = lvl.id;
    const rec = levelProgress[lvl.id];
    opt.textContent = rec
      ? `✓ ${lvl.name} (${rec.bestDurationSec.toFixed(1)}s)`
      : lvl.name;
    selectLevel.appendChild(opt);
  }
  selectLevel.value = prevValue;
}

renderLevelOptions();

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

btnShare.addEventListener('click', () => {
  void shareCurrentMaze(btnShare);
});

btnResultShare.addEventListener('click', () => {
  void shareCurrentMaze(btnResultShare, true);
});

btnClear.addEventListener('click', () => {
  if (maze.edges.length === 0 && (maze.traps?.length ?? 0) === 0) return;
  pushUndoSnapshot();
  maze.edges = [];
  maze.traps = [];
  saveMazeLocal(maze);
  updateHUD();
});

btnStart.addEventListener('click', () => startBattle(false));
btnRestart.addEventListener('click', () => startBattle(false));
btnEdit.addEventListener('click', () => returnToBuild());
btnResultRetry.addEventListener('click', () => startBattle(false));
btnResultEdit.addEventListener('click', () => returnToBuild());
btnResultNext.addEventListener('click', () => {
  const progIdx = PROGRESSION_LEVELS.findIndex((l) => l.id === currentLevel.id);
  if (progIdx >= 0 && progIdx + 1 < PROGRESSION_LEVELS.length) {
    currentLevel = PROGRESSION_LEVELS[progIdx + 1];
    selectLevel.value = currentLevel.id;
    returnToBuild();
  }
});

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
      document.querySelector<HTMLButtonElement>('[data-tool="trap"]')?.click();
    } else if (e.key === '4') {
      document.querySelector<HTMLButtonElement>('[data-tool="home"]')?.click();
    } else if (e.key === '5') {
      document.querySelector<HTMLButtonElement>('[data-tool="erase"]')?.click();
    }
  } else if (mode === 'battle') {
    if (e.key === ' ') {
      e.preventDefault();
      btnPause.click();
    }
  }
});

// Pointer interaction on canvas (supports mouse + multi-touch pinch-zoom & pan)
function getRawCanvasCoords(ev: { clientX: number; clientY: number }): { px: number; py: number } {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    px: (ev.clientX - rect.left) * scaleX,
    py: (ev.clientY - rect.top) * scaleY,
  };
}

function rawToBoardCoords(raw: { px: number; py: number }): { px: number; py: number } {
  return {
    px: (raw.px - viewPanX) / viewZoom,
    py: (raw.py - viewPanY) / viewZoom,
  };
}

function startPinchFromPointers(): void {
  const pts = Array.from(activePointers.values());
  if (pts.length < 2) return;
  const [a, b] = pts;
  const midX = (a.px + b.px) / 2;
  const midY = (a.py + b.py) / 2;
  pinchStartDist = Math.max(12, Math.hypot(b.px - a.px, b.py - a.py));
  pinchStartZoom = viewZoom;
  pinchBoardMidX = (midX - viewPanX) / viewZoom;
  pinchBoardMidY = (midY - viewPanY) / viewZoom;
  isPinching = true;
  isPointerDown = false;
  lastPointerPx = null;
  lastPointerPy = null;
  battlePanPointerId = null;
  hoverEdge = null;
  hoverSquare = null;
}

function inspectAgentAtBoard(px: number, py: number, isTouch: boolean): void {
  if (!sim) return;
  const cell = getCellSize(canvas.width, sim.params.boardWidth);
  const alpha = Math.min(1, accumulatorMs / sim.params.tickMs);
  let bestId: number | null = null;
  let bestDist = (isTouch ? 32 : 26) / viewZoom;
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

canvas.addEventListener('pointerdown', (ev) => {
  const raw = getRawCanvasCoords(ev);
  activePointers.set(ev.pointerId, raw);
  try {
    canvas.setPointerCapture(ev.pointerId);
  } catch {
    // Ignore if capture fails
  }

  // Two-finger pinch/pan takes over immediately
  if (activePointers.size >= 2) {
    startPinchFromPointers();
    return;
  }

  const { px, py } = rawToBoardCoords(raw);
  const tol = ev.pointerType === 'touch' ? 0.38 : 0.34;
  if (mode === 'build') {
    isPointerDown = true;
    pointerChangedMaze = false;
    lastPointerPx = px;
    lastPointerPy = py;
    const hit = hitTestCanvas(px, py, canvas.width, getParams(), tol);
    hoverEdge = hit.edge;
    hoverSquare = hit.square;
    applyBuildToolAt(hit.square, hit.edge);
  } else if (mode === 'battle' && sim) {
    if (viewZoom > 1.02) {
      battlePanPointerId = ev.pointerId;
      battlePanMoved = false;
      battlePanStartPx = raw.px;
      battlePanStartPy = raw.py;
      battlePanOriginX = viewPanX;
      battlePanOriginY = viewPanY;
    } else {
      inspectAgentAtBoard(px, py, ev.pointerType === 'touch');
    }
  }
});

canvas.addEventListener('pointermove', (ev) => {
  const raw = getRawCanvasCoords(ev);
  if (activePointers.has(ev.pointerId)) {
    activePointers.set(ev.pointerId, raw);
  }

  if (isPinching && activePointers.size >= 2) {
    const [a, b] = Array.from(activePointers.values());
    const midX = (a.px + b.px) / 2;
    const midY = (a.py + b.py) / 2;
    const currDist = Math.max(12, Math.hypot(b.px - a.px, b.py - a.py));
    viewZoom = Math.max(1, Math.min(3, pinchStartZoom * (currDist / pinchStartDist)));
    viewPanX = midX - pinchBoardMidX * viewZoom;
    viewPanY = midY - pinchBoardMidY * viewZoom;
    clampCamera();
    return;
  }

  if (mode === 'battle' && battlePanPointerId === ev.pointerId) {
    const dx = raw.px - battlePanStartPx;
    const dy = raw.py - battlePanStartPy;
    if (Math.hypot(dx, dy) > 6) {
      battlePanMoved = true;
    }
    viewPanX = battlePanOriginX + dx;
    viewPanY = battlePanOriginY + dy;
    clampCamera();
    return;
  }

  if (mode !== 'build') return;
  const { px, py } = rawToBoardCoords(raw);
  const params = getParams();
  const tol = ev.pointerType === 'touch' ? 0.38 : 0.34;
  const hit = hitTestCanvas(px, py, canvas.width, params, tol);
  hoverEdge = hit.edge;
  hoverSquare = hit.square;

  if (isPointerDown) {
    // Interpolate along fast touch/mouse drags so intermediate edges are never skipped
    if (lastPointerPx !== null && lastPointerPy !== null) {
      const dist = Math.hypot(px - lastPointerPx, py - lastPointerPy);
      const steps = Math.max(1, Math.ceil(dist / 8));
      for (let i = 1; i <= steps; i++) {
        const ix = lastPointerPx + ((px - lastPointerPx) * i) / steps;
        const iy = lastPointerPy + ((py - lastPointerPy) * i) / steps;
        const stepHit = hitTestCanvas(ix, iy, canvas.width, params, tol);
        applyBuildToolAt(stepHit.square, stepHit.edge);
      }
    } else {
      applyBuildToolAt(hit.square, hit.edge);
    }
    lastPointerPx = px;
    lastPointerPy = py;
  }
});

function handlePointerEnd(ev: PointerEvent): void {
  const wasBattleTap =
    mode === 'battle' && battlePanPointerId === ev.pointerId && !battlePanMoved && !isPinching;
  if (wasBattleTap) {
    const board = rawToBoardCoords(getRawCanvasCoords(ev));
    inspectAgentAtBoard(board.px, board.py, ev.pointerType === 'touch');
  }

  activePointers.delete(ev.pointerId);
  if (battlePanPointerId === ev.pointerId) {
    battlePanPointerId = null;
    battlePanMoved = false;
  }
  if (activePointers.size < 2) {
    isPinching = false;
  }
  if (activePointers.size === 0) {
    isPointerDown = false;
    pointerChangedMaze = false;
    lastPointerPx = null;
    lastPointerPy = null;
  }
}

canvas.addEventListener('pointerup', handlePointerEnd);
canvas.addEventListener('pointercancel', handlePointerEnd);

// Desktop trackpad pinch / scroll-wheel zoom centered on cursor
canvas.addEventListener(
  'wheel',
  (ev) => {
    ev.preventDefault();
    const raw = getRawCanvasCoords(ev);
    const board = rawToBoardCoords(raw);
    const factor = Math.exp(-ev.deltaY * 0.0025);
    const nextZoom = Math.max(1, Math.min(3, viewZoom * factor));
    viewZoom = nextZoom;
    viewPanX = raw.px - board.px * viewZoom;
    viewPanY = raw.py - board.py * viewZoom;
    clampCamera();
  },
  { passive: false }
);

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
      drainSimEventsToEffects(sim, now);
      updateHUD();
      updateInspector();
      if (sim.outcome !== 'ongoing') {
        showResultOverlay();
      }
    }
  }

  // Prune expired visual effects
  if (effects.length > 0) {
    effects = effects.filter((fx) => now - fx.startMs < fx.durationMs);
  }

  const subTickAlpha =
    mode === 'battle' && sim && sim.outcome === 'ongoing'
      ? Math.min(1, accumulatorMs / sim.params.tickMs)
      : 0;

  renderBoard(ctx, canvas, {
    mode,
    theme: currentTheme,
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
    effects,
    nowMs: now,
    camera: { zoom: viewZoom, panX: viewPanX, panY: viewPanY },
  });

  requestAnimationFrame(frame);
}

function openOnboarding(fromSharedLink = false): void {
  onboardingSharedNote.classList.toggle('hidden', !fromSharedLink);
  btnOnboardingClose.textContent = fromSharedLink ? 'Got It' : 'Start Building';
  onboardingOverlay.classList.remove('hidden');
}

function closeOnboarding(): void {
  onboardingOverlay.classList.add('hidden');
  markOnboardingSeen();
}

btnHelp.addEventListener('click', () => openOnboarding(false));
btnOnboardingClose.addEventListener('click', () => closeOnboarding());
onboardingOverlay.addEventListener('click', (ev) => {
  if (ev.target === onboardingOverlay) closeOnboarding();
});

const loadedShared = tryLoadMazeFromUrl(false);
if (!hasSeenOnboarding()) {
  openOnboarding(loadedShared);
}
window.addEventListener('hashchange', () => {
  if (tryLoadMazeFromUrl(true)) {
    returnToBuild();
    updateUndoRedoButtons();
  }
});

updateUndoRedoButtons();
updateHUD();
updateInspector();
requestAnimationFrame(frame);
