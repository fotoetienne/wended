export type Faction = 'friendly' | 'enemy';

export type Direction = 'N' | 'E' | 'S' | 'W';

export interface Coord {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type EdgeKind = 'open' | 'wall' | 'gate' | 'destroyed';

export type GateState = 'closed' | 'opening' | 'open' | 'destroyed';

export interface Edge {
  id: string;
  orientation: 'h' | 'v';
  /** The smaller coordinate (x,y). For 'v', connects (x,y)-(x+1,y). For 'h', connects (x,y)-(x,y+1). */
  x: number;
  y: number;
  kind: EdgeKind;
  durability: number;
  maxDurability: number;
  /** Only relevant when kind === 'gate' */
  gateState: GateState;
  /** Tick when an opening gate finishes opening */
  gateOpenTick: number | null;
  /** Tick when an open gate should close (if no crossing is in progress) */
  gateCloseTick: number | null;
  /** True when closeTick has arrived while a crossing is in progress; blocks new non-friendly crossings */
  gateClosing: boolean;
  /** Number of agents currently mid-crossing across this edge */
  activeCrossings: number;
}

export type CollectiveIntent = 'defend' | 'muster' | 'advance';

export type AgentActionKind =
  | 'idle'
  | 'moving'
  | 'opening_gate'
  | 'attacking_agent'
  | 'attacking_edge';

export interface ActiveMove {
  from: Coord | 'home';
  to: Coord | 'home';
  edgeId: string;
  startTick: number;
  arriveTick: number;
  /** Partner agent ID if this is an atomic friendly swap */
  swapPartnerId: number | null;
}

export interface Trap {
  id: string;
  pos: Coord;
  /** Tick at which the trap is armed and ready to trigger again */
  readyTick: number;
  /** Last tick this trap triggered */
  lastTriggeredTick: number | null;
  /** Total times triggered during this battle */
  triggerCount: number;
}

export interface PerceivedHazardInfo {
  lastSeenTick: number;
  observedByAgentId?: number;
}

export interface PerceivedEdgeInfo {
  kind: EdgeKind;
  gateState?: GateState;
  lastSeenTick: number;
  /** Observed durability ratio [0..1] for walls/gates */
  durabilityRatio?: number;
  /** Last tick an enemy attacked this edge (observed/shared) */
  lastAttackedTick?: number;
  /** Number of distinct ticks/events where this gate was observed open/opening */
  gateActivityCount?: number;
  /** Last tick this gate was observed open or opening */
  lastOpenSeenTick?: number;
  /** ID of the enemy agent that originally observed this edge state */
  observedByAgentId?: number;
}

export interface FriendlyTrailEntry {
  x: number;
  y: number;
  tick: number;
}

export interface PerceivedMap {
  /** Edge ID -> perceived info */
  edges: Record<string, PerceivedEdgeInfo>;
  /** Square key "x,y" -> last visited or observed tick */
  visited: Record<string, number>;
  /** Square key "x,y" -> observed tick */
  observed: Record<string, number>;
  /** Whether the enemy has directly observed the friendly home */
  knowsHomeExact: boolean;
  /** Last observed friendly positions: agentId -> { pos, tick } */
  seenFriendlies: Record<number, { x: number; y: number; tick: number }>;
  /** Observed movement trails of friendly agents (strictly from real LOS observations) */
  friendlyTrails: Record<number, FriendlyTrailEntry[]>;
  /** Observed square hazards (e.g., triggered traps): square key "x,y" -> info */
  hazards: Record<string, PerceivedHazardInfo>;
}

export interface Agent {
  id: number;
  faction: Faction;
  /** 'home' means inside the friendly home interior; otherwise board coordinate */
  location: Coord | 'home';
  hp: number;
  maxHp: number;
  /** Next tick at which this agent may execute an attack */
  nextAttackTick: number;
  /** Active scheduled movement (in progress across ticks) */
  move: ActiveMove | null;
  /** Waiting for a gate to finish opening before stepping through */
  waitingForGateEdgeId: string | null;
  /** Target square to enter once waiting gate opens */
  waitingForGateDest: Coord | 'home' | null;
  /** Scheduled combat/breach target for current tick */
  pendingAttack:
    | { kind: 'agent'; targetId: number }
    | { kind: 'edge'; edgeId: string }
    | null;
  /** Whether agent is currently in retreat/recovery mode (for hysteresis) */
  retreating: boolean;
  /** Human-readable intention for inspection (Section 22) */
  intention: string;
  /** Last tick agent replanned */
  lastPlanTick: number;
  /** Cached planned path (sequence of next coordinates) */
  plannedPath: Coord[];
  /** Per-agent perceived map (enemies only; null for friendlies) */
  perceived: PerceivedMap | null;
  /** Tick counter of consecutive blocked/congested ticks */
  congestedTicks: number;
  /** Total ticks spent alive on board or in home */
  alive: boolean;
}

export interface BaseState {
  pos: Coord;
  /** Hostile agent ID currently occupying the base exterior square, if any */
  occupiedByHostileId: number | null;
  /** Ticks of continuous uncontested hostile occupation */
  captureTicks: number;
  /** Whether capture is currently contested */
  contested: boolean;
}

export interface EnemyBaseState extends BaseState {
  /** Ticks accumulated toward next enemy spawn */
  spawnProgressTicks: number;
  /** Whether one spawned enemy is waiting for an exit square to open up */
  pendingSpawn: boolean;
  /** Total enemies spawned so far */
  totalSpawned: number;
}

export type BattleOutcome = 'ongoing' | 'victory' | 'defeat' | 'draw';

export type DefeatReason =
  | 'home_captured'
  | 'all_friendlies_incapacitated'
  | 'timeout'
  | null;

export interface SimParams {
  boardWidth: number;
  boardHeight: number;
  buildArea: Rect;
  constructionAllowance: number;
  wallCost: number;
  gateCost: number;
  trapCost: number;
  trapDamage: number;
  /** Ticks before a triggered trap resets (default 50 = 5s) */
  trapCooldown: number;
  friendlyCount: number;
  initialEnemies: number;
  /** Ticks per enemy spawn (default 100 = 10s) */
  enemyProductionInterval: number;
  /** Tick of first enemy spawn (default 100 = 10s) */
  firstEnemySpawnTick: number;
  agentMaxHp: number;
  attackDamage: number;
  /** Ticks between attacks (default 10 = 1s) */
  attackInterval: number;
  /** Ticks to move one square (default 5 = 0.5s) */
  moveDuration: number;
  retreatHpThreshold: number;
  recoveryHpThreshold: number;
  /** HP healed per tick inside home (default 1 = 10 HP/s) */
  homeHealPerTick: number;
  wallDurability: number;
  gateDurability: number;
  /** Ticks for gate to open (default 3 = 0.3s) */
  gateOpenDuration: number;
  /** Ticks gate remains open after friendly passage (default 5 = 0.5s) */
  gateCloseDelay: number;
  /** Ticks of uncontested occupation to capture base (default 50 = 5s) */
  baseCaptureDuration: number;
  /** Max simulation ticks before timeout (default 2400 = 240s) */
  battleTimeLimit: number;
  /** Milliseconds per simulation tick (default 100ms) */
  tickMs: number;
  /** Vision radius in squares */
  visionRadius: number;
  /** Whether enemies retain long-term memory of explored edges/squares (Level 2+) */
  enemyMemory: boolean;
  /** Whether enemies follow observed friendly trails to discover shortcuts & gates (Section 12.1) */
  enemyFollowing: boolean;
  /** Whether enemies actively rush & tailgate observed open gates (Section 12.2) */
  enemyTailgating: boolean;
  /** Whether enemy agents share discoveries originating from real observations (Section 12.3) */
  enemySharedKnowledge: boolean;
  /** Smarter breaching: exploit fragile/damaged gates & converge on breaches (Level 4+) */
  enemySmartBreaching: boolean;
  /** Exit blockades: guard/blockade frequently used gates & bottlenecks (Level 7+) */
  enemyExitBlockade: boolean;
  /** Coordinated attack & defense: balance base defense and flanking home (Level 8+) */
  enemyCoordinated: boolean;
  /** Relative pathfinding cost for traversing a friendly gate */
  friendlyGateCost: number;
  /** Relative pathfinding cost for enemy breaching a gate */
  enemyGateBreachCost: number;
  /** Relative pathfinding cost for enemy breaching a wall */
  enemyWallBreachCost: number;
  /** Relative pathfinding cost for enemy exploring an unknown edge */
  enemyUnknownEdgeCost: number;
  /** Extra pathfinding cost for enemy routing through a known trap/hazard square */
  enemyHazardAvoidCost: number;
}

export interface EdgePlacement {
  orientation: 'h' | 'v';
  x: number;
  y: number;
  kind: 'wall' | 'gate';
}

export interface MazeConfig {
  homePos: Coord;
  edges: EdgePlacement[];
  traps?: Coord[];
}

export interface LevelConfig {
  id: string;
  name: string;
  description?: string;
  enemyBasePos: Coord;
  params: Partial<SimParams>;
}

export interface SimEvent {
  tick: number;
  type:
    | 'battle_start'
    | 'agent_spawn'
    | 'agent_exit_home'
    | 'agent_enter_home'
    | 'gate_opening'
    | 'gate_open'
    | 'gate_close'
    | 'gate_tailgate'
    | 'combat_hit'
    | 'agent_incapacitated'
    | 'structure_hit'
    | 'structure_destroyed'
    | 'trap_trigger'
    | 'intent_change'
    | 'capture_start'
    | 'capture_reset'
    | 'battle_end';
  data: Record<string, unknown>;
}

export interface BattleMetrics {
  outcome: BattleOutcome;
  defeatReason: DefeatReason;
  durationTicks: number;
  friendlySurvivors: number;
  friendlyCasualties: number;
  enemyCasualties: number;
  enemiesSpawned: number;
  wallsDestroyed: number;
  gatesDestroyed: number;
  firstOffensiveTick: number | null;
  maxOffensiveGroupSize: number;
  friendlyRecoveryTicks: number;
  friendlyCongestionTicks: number;
  enemyCongestionTicks: number;
  friendlyMovesCompleted: number;
  enemyMovesCompleted: number;
  gateFriendCrossings: number;
  gateEnemyTailgates: number;
  enemyEdgesDiscovered: number;
  totalConstructedEdges: number;
  trapTriggers: number;
  trapDamageDealt: number;
}

export interface FriendlyIntel {
  /** enemyId -> last observed position and tick */
  seenEnemies: Record<number, { x: number; y: number; tick: number }>;
}

export interface SimulationState {
  version: string;
  seed: number;
  rngState: number;
  tick: number;
  params: SimParams;
  maze: MazeConfig;
  home: BaseState;
  enemyBase: EnemyBaseState;
  edges: Record<string, Edge>;
  traps: Record<string, Trap>;
  agents: Agent[];
  nextAgentId: number;
  collectiveIntent: CollectiveIntent;
  intentSinceTick: number;
  rallyPoint: Coord | null;
  friendlyIntel: FriendlyIntel;
  sharedEnemyMap: PerceivedMap;
  outcome: BattleOutcome;
  defeatReason: DefeatReason;
  metrics: BattleMetrics;
}

export const SIM_VERSION = '0.3.0';

export const DEFAULT_SIM_PARAMS: SimParams = {
  boardWidth: 15,
  boardHeight: 15,
  buildArea: { x: 2, y: 2, width: 11, height: 11 },
  constructionAllowance: 40,
  wallCost: 1,
  gateCost: 1,
  trapCost: 2,
  trapDamage: 15,
  trapCooldown: 120, // 12s
  friendlyCount: 8,
  initialEnemies: 0,
  enemyProductionInterval: 100, // 10s
  firstEnemySpawnTick: 100, // 10s
  agentMaxHp: 100,
  attackDamage: 10,
  attackInterval: 10, // 1s
  moveDuration: 5, // 0.5s
  retreatHpThreshold: 30,
  recoveryHpThreshold: 90,
  homeHealPerTick: 1, // 10 HP/s
  wallDurability: 300,
  gateDurability: 60,
  gateOpenDuration: 3, // 0.3s
  gateCloseDelay: 5, // 0.5s
  baseCaptureDuration: 50, // 5s
  battleTimeLimit: 2400, // 240s
  tickMs: 100,
  visionRadius: 4,
  enemyMemory: true,
  enemyFollowing: false,
  enemyTailgating: false,
  enemySharedKnowledge: false,
  enemySmartBreaching: false,
  enemyExitBlockade: false,
  enemyCoordinated: false,
  friendlyGateCost: 1.5,
  enemyGateBreachCost: 6,
  enemyWallBreachCost: 60,
  enemyUnknownEdgeCost: 1.35,
  enemyHazardAvoidCost: 6,
};

export const DEFAULT_LEVEL: LevelConfig = {
  id: 'level-1',
  name: 'First Assault',
  enemyBasePos: { x: 7, y: 0 },
  params: {},
};
