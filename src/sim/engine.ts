import {
  coordKey,
  coordsEqual,
  createEmptyEdges,
  edgeEndpoints,
  edgeIdBetween,
  getNeighbors,
  inBounds,
  inRect,
  isEdgeBuildable,
  isEdgeCurrentlyOpen,
  makeEdgeId,
} from './grid.ts';
import { SeededRng } from './rng.ts';
import type {
  Agent,
  BaseState,
  BattleMetrics,
  BattleOutcome,
  CollectiveIntent,
  Coord,
  DefeatReason,
  Edge,
  EnemyBaseState,
  Faction,
  FriendlyIntel,
  LevelConfig,
  MazeConfig,
  PerceivedMap,
  SimEvent,
  SimParams,
  SimulationState,
  Trap,
} from './types.ts';
import { DEFAULT_LEVEL, DEFAULT_SIM_PARAMS, SIM_VERSION } from './types.ts';

export type AgentActionRequest =
  | { kind: 'move'; agentId: number; to: Coord | 'home'; edgeId: string }
  | { kind: 'open_gate'; agentId: number; edgeId: string; dest: Coord | 'home' }
  | { kind: 'attack_agent'; agentId: number; targetId: number }
  | { kind: 'attack_edge'; agentId: number; edgeId: string };

export type AIController = (sim: Simulation) => AgentActionRequest[];

export interface SimulationOptions {
  maze: MazeConfig;
  level?: LevelConfig;
  seed?: number;
  aiController?: AIController | null;
  recordEvents?: boolean;
}

export function createEmptyPerceivedMap(): PerceivedMap {
  return {
    edges: {},
    visited: {},
    observed: {},
    knowsHomeExact: false,
    seenFriendlies: {},
    friendlyTrails: {},
    hazards: {},
  };
}

export class Simulation {
  public version: string = SIM_VERSION;
  public seed: number;
  public rng: SeededRng;
  public tick: number = 0;
  public params: SimParams;
  public maze: MazeConfig;
  public home: BaseState;
  public enemyBase: EnemyBaseState;
  public edges: Record<string, Edge>;
  public traps: Record<string, Trap> = {};
  public agents: Agent[] = [];
  public nextAgentId: number = 1;
  public collectiveIntent: CollectiveIntent = 'defend';
  public intentSinceTick: number = 0;
  public rallyPoint: Coord | null = null;
  public friendlyIntel: FriendlyIntel = { seenEnemies: {} };
  public sharedEnemyMap: PerceivedMap = createEmptyPerceivedMap();
  public outcome: BattleOutcome = 'ongoing';
  public defeatReason: DefeatReason = null;
  public metrics: BattleMetrics;
  public events: SimEvent[] = [];

  private aiController: AIController | null;
  private recordEvents: boolean;
  private queuedManualRequests: AgentActionRequest[] = [];

  constructor(options: SimulationOptions) {
    const level = options.level ?? DEFAULT_LEVEL;
    this.params = { ...DEFAULT_SIM_PARAMS, ...level.params };
    this.seed = (options.seed ?? 1) >>> 0;
    this.rng = new SeededRng(this.seed);
    this.aiController = options.aiController ?? null;
    this.recordEvents = options.recordEvents ?? true;

    this.maze = {
      homePos: { ...options.maze.homePos },
      edges: options.maze.edges.map((e) => ({ ...e })),
      traps: (options.maze.traps ?? []).map((t) => ({ ...t })),
    };

    this.edges = createEmptyEdges(this.params.boardWidth, this.params.boardHeight);

    let constructedCount = 0;
    for (const ep of this.maze.edges) {
      if (
        !isEdgeBuildable(
          ep.orientation,
          ep.x,
          ep.y,
          this.params.boardWidth,
          this.params.boardHeight,
          this.params.buildArea
        )
      ) {
        continue;
      }
      const id = makeEdgeId(ep.orientation, ep.x, ep.y);
      const edge = this.edges[id];
      if (!edge) continue;
      if (ep.kind === 'wall') {
        edge.kind = 'wall';
        edge.durability = this.params.wallDurability;
        edge.maxDurability = this.params.wallDurability;
        constructedCount++;
      } else if (ep.kind === 'gate') {
        edge.kind = 'gate';
        edge.durability = this.params.gateDurability;
        edge.maxDurability = this.params.gateDurability;
        edge.gateState = 'closed';
        constructedCount++;
      }
    }

    // Place traps inside buildArea (cannot share a square with Home or Enemy Base)
    for (const tp of this.maze.traps ?? []) {
      if (!inBounds(tp, this.params.boardWidth, this.params.boardHeight)) continue;
      if (!inRect(tp, this.params.buildArea)) continue;
      if (coordsEqual(tp, this.maze.homePos)) continue;
      if (coordsEqual(tp, level.enemyBasePos)) continue;
      const tid = coordKey(tp);
      if (this.traps[tid]) continue;
      this.traps[tid] = {
        id: tid,
        pos: { ...tp },
        readyTick: 0,
        lastTriggeredTick: null,
        triggerCount: 0,
      };
    }

    this.home = {
      pos: { ...this.maze.homePos },
      occupiedByHostileId: null,
      captureTicks: 0,
      contested: false,
    };

    this.enemyBase = {
      pos: { ...level.enemyBasePos },
      occupiedByHostileId: null,
      captureTicks: 0,
      contested: false,
      spawnProgressTicks: 0,
      pendingSpawn: false,
      totalSpawned: 0,
    };

    this.metrics = {
      outcome: 'ongoing',
      defeatReason: null,
      durationTicks: 0,
      friendlySurvivors: this.params.friendlyCount,
      friendlyCasualties: 0,
      enemyCasualties: 0,
      enemiesSpawned: 0,
      wallsDestroyed: 0,
      gatesDestroyed: 0,
      firstOffensiveTick: null,
      maxOffensiveGroupSize: 0,
      friendlyRecoveryTicks: 0,
      friendlyCongestionTicks: 0,
      enemyCongestionTicks: 0,
      friendlyMovesCompleted: 0,
      enemyMovesCompleted: 0,
      gateFriendCrossings: 0,
      gateEnemyTailgates: 0,
      enemyEdgesDiscovered: 0,
      totalConstructedEdges: constructedCount,
      trapTriggers: 0,
      trapDamageDealt: 0,
    };

    // Spawn all friendly agents inside home
    for (let i = 0; i < this.params.friendlyCount; i++) {
      this.createAgent('friendly', 'home');
    }

    // Spawn any initial enemies in open territory around enemy base
    this.deployInitialEnemies(this.params.initialEnemies);

    this.emit('battle_start', {
      seed: this.seed,
      friendlyCount: this.params.friendlyCount,
      homePos: this.home.pos,
      enemyBasePos: this.enemyBase.pos,
    });
  }

  public setAIController(controller: AIController | null): void {
    this.aiController = controller;
  }

  public queueAction(req: AgentActionRequest): void {
    this.queuedManualRequests.push(req);
  }

  public createAgent(faction: Faction, location: Coord | 'home'): Agent {
    const id = this.nextAgentId++;
    const agent: Agent = {
      id,
      faction,
      location: location === 'home' ? 'home' : { ...location },
      hp: this.params.agentMaxHp,
      maxHp: this.params.agentMaxHp,
      nextAttackTick: 0,
      move: null,
      waitingForGateEdgeId: null,
      waitingForGateDest: null,
      pendingAttack: null,
      retreating: false,
      intention: faction === 'friendly' ? 'Preparing to deploy' : 'Exploring',
      lastPlanTick: -999,
      plannedPath: [],
      perceived: faction === 'enemy' ? createEmptyPerceivedMap() : null,
      congestedTicks: 0,
      alive: true,
    };
    this.agents.push(agent);
    return agent;
  }

  public getAgent(id: number): Agent | undefined {
    return this.agents.find((a) => a.id === id);
  }

  public getAliveAgents(faction?: Faction): Agent[] {
    return this.agents.filter((a) => a.alive && (faction === undefined || a.faction === faction));
  }

  /**
   * Returns the exterior square coordinate occupied by an agent, or null if inside home.
   */
  public getExteriorPos(agent: Agent): Coord | null {
    return agent.location === 'home' ? null : agent.location;
  }

  /**
   * Returns the alive agent currently occupying square `pos`, if any.
   */
  public getOccupant(pos: Coord): Agent | null {
    for (const a of this.agents) {
      if (a.alive && a.location !== 'home' && coordsEqual(a.location, pos)) {
        return a;
      }
    }
    return null;
  }

  /**
   * Returns true if any alive agent has an active move targeting `pos`.
   */
  public isSquareReservedByMove(pos: Coord, excludeAgentId?: number): boolean {
    for (const a of this.agents) {
      if (!a.alive || a.id === excludeAgentId) continue;
      if (a.move && a.move.to !== 'home' && coordsEqual(a.move.to, pos)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Returns true if square `pos` is free (no occupant and no incoming move reservation).
   */
  public isSquareAvailable(pos: Coord, excludeAgentId?: number): boolean {
    const occ = this.getOccupant(pos);
    if (occ && occ.id !== excludeAgentId) return false;
    if (this.isSquareReservedByMove(pos, excludeAgentId)) return false;
    return true;
  }

  public emit(type: SimEvent['type'], data: Record<string, unknown>): void {
    if (!this.recordEvents) return;
    this.events.push({ tick: this.tick, type, data });
  }

  /**
   * Advance the simulation by one deterministic tick (Section 23.5).
   */
  public step(): BattleOutcome {
    if (this.outcome !== 'ongoing') return this.outcome;

    this.tick += 1;

    // Step 1: Complete previously scheduled movement and gate-opening actions.
    this.step1CompleteMovesAndGateOpenings();

    // Step 2: Apply scheduled gate closures and mark closing gates unavailable for new crossings.
    this.step2ApplyGateClosures();

    // Step 3: Resolve simultaneously scheduled combat and structural damage.
    this.step3ResolveCombatAndBreaching();

    // Step 4: Remove incapacitated agents and destroyed structures.
    this.step4RemoveDeadAndDestroyed();

    // Step 5: Update base occupation, capture progress, recovery, and enemy production.
    this.step5UpdateBasesRecoveryAndProduction();

    // Step 6: Resolve victory, defeat, draw, or timeout.
    this.step6ResolveOutcome();
    if (this.outcome !== 'ongoing') {
      return this.outcome;
    }

    // Step 7: Update observations and agent intentions (and collect AI requests).
    const requests: AgentActionRequest[] = [];
    if (this.queuedManualRequests.length > 0) {
      requests.push(...this.queuedManualRequests);
      this.queuedManualRequests = [];
    }
    if (this.aiController) {
      requests.push(...this.aiController(this));
    }

    // Also automatically resume agents waiting for a gate that is now open
    for (const agent of this.agents) {
      if (!agent.alive || agent.move || !agent.waitingForGateEdgeId || !agent.waitingForGateDest) {
        continue;
      }
      const edge = this.edges[agent.waitingForGateEdgeId];
      if (!edge) {
        agent.waitingForGateEdgeId = null;
        agent.waitingForGateDest = null;
        continue;
      }
      if (isEdgeCurrentlyOpen(edge)) {
        const hasManual = requests.some((r) => r.agentId === agent.id);
        if (!hasManual) {
          requests.push({
            kind: 'move',
            agentId: agent.id,
            to: agent.waitingForGateDest,
            edgeId: edge.id,
          });
        }
      }
    }

    // Step 8: Reserve and initiate new movement or other actions.
    this.step8ReserveAndInitiateActions(requests);

    return this.outcome;
  }

  public runToCompletion(maxTicks?: number): BattleOutcome {
    const limit = maxTicks ?? this.params.battleTimeLimit + 10;
    let steps = 0;
    while (this.outcome === 'ongoing' && steps < limit) {
      this.step();
      steps++;
    }
    return this.outcome;
  }

  private step1CompleteMovesAndGateOpenings(): void {
    // 1a. Complete moves arriving on this tick
    for (const agent of this.agents) {
      if (!agent.alive || !agent.move) continue;
      if (agent.move.arriveTick !== this.tick) continue;

      const mv = agent.move;
      const edge = this.edges[mv.edgeId];
      agent.location = mv.to === 'home' ? 'home' : { ...mv.to };
      agent.move = null;
      agent.waitingForGateEdgeId = null;
      agent.waitingForGateDest = null;
      agent.congestedTicks = 0;

      if (agent.faction === 'friendly') {
        this.metrics.friendlyMovesCompleted++;
      } else {
        this.metrics.enemyMovesCompleted++;
      }

      if (mv.from === 'home') {
        this.emit('agent_exit_home', { agentId: agent.id, to: mv.to });
      } else if (mv.to === 'home') {
        this.emit('agent_enter_home', { agentId: agent.id, from: mv.from });
      }

      if (edge) {
        edge.activeCrossings = Math.max(0, edge.activeCrossings - 1);
        if (edge.kind === 'gate' && edge.gateState === 'open') {
          if (agent.faction === 'friendly') {
            edge.gateCloseTick = this.tick + this.params.gateCloseDelay;
            edge.gateClosing = false;
            this.metrics.gateFriendCrossings++;
          } else {
            // Enemy passage does NOT reset the closing deadline
            this.metrics.gateEnemyTailgates++;
            this.emit('gate_tailgate', { agentId: agent.id, edgeId: edge.id });
          }
        }
      }
    }

    // 1b. Complete gate openings scheduled for this tick
    for (const edge of Object.values(this.edges)) {
      if (edge.kind === 'gate' && edge.gateState === 'opening' && edge.gateOpenTick === this.tick) {
        edge.gateState = 'open';
        edge.gateOpenTick = null;
        edge.gateCloseTick = this.tick + this.params.gateCloseDelay;
        edge.gateClosing = false;
        this.emit('gate_open', { edgeId: edge.id });
      }
    }
  }

  private step2ApplyGateClosures(): void {
    for (const edge of Object.values(this.edges)) {
      if (edge.kind !== 'gate' || edge.gateState !== 'open') continue;
      if (edge.gateCloseTick !== null && this.tick >= edge.gateCloseTick) {
        if (edge.activeCrossings === 0) {
          edge.gateState = 'closed';
          edge.gateCloseTick = null;
          edge.gateClosing = false;
          this.emit('gate_close', { edgeId: edge.id });
        } else {
          // Wait for in-progress crossings to finish, but block new non-friendly crossings
          edge.gateClosing = true;
        }
      }
    }
  }

  private step3ResolveCombatAndBreaching(): void {
    // Accumulate all damage simultaneously before applying so ordering cannot create advantages
    const agentDamage = new Map<number, number>();
    const edgeDamage = new Map<string, number>();

    for (const attacker of this.agents) {
      if (!attacker.alive || !attacker.pendingAttack) continue;
      const atk = attacker.pendingAttack;
      attacker.pendingAttack = null;

      if (attacker.location === 'home') continue;
      if (this.tick < attacker.nextAttackTick) continue;

      if (atk.kind === 'agent') {
        const target = this.getAgent(atk.targetId);
        if (!target || !target.alive || target.location === 'home') continue;
        if (target.faction === attacker.faction) continue;

        const eid = edgeIdBetween(attacker.location, target.location);
        if (!eid) continue;
        const edge = this.edges[eid];
        if (!edge || !isEdgeCurrentlyOpen(edge)) continue;

        agentDamage.set(target.id, (agentDamage.get(target.id) ?? 0) + this.params.attackDamage);
        attacker.nextAttackTick = this.tick + this.params.attackInterval;
        this.emit('combat_hit', {
          attackerId: attacker.id,
          targetId: target.id,
          damage: this.params.attackDamage,
        });
      } else if (atk.kind === 'edge') {
        if (attacker.faction !== 'enemy') continue; // Friendly agents don't destroy own structures
        const edge = this.edges[atk.edgeId];
        if (!edge || (edge.kind !== 'wall' && edge.kind !== 'gate')) continue;
        if (edge.durability <= 0) continue;

        const [a, b] = edgeEndpoints(edge);
        if (!coordsEqual(attacker.location, a) && !coordsEqual(attacker.location, b)) continue;

        edgeDamage.set(edge.id, (edgeDamage.get(edge.id) ?? 0) + this.params.attackDamage);
        attacker.nextAttackTick = this.tick + this.params.attackInterval;
        this.emit('structure_hit', {
          attackerId: attacker.id,
          edgeId: edge.id,
          damage: this.params.attackDamage,
        });
      }
    }

    // Resolve armed traps occupied by enemy agents (enemy-only trigger, simultaneous with combat)
    for (const trap of Object.values(this.traps)) {
      if (this.tick < trap.readyTick) continue;
      const occ = this.getOccupant(trap.pos);
      if (!occ || !occ.alive || occ.faction !== 'enemy') continue;

      agentDamage.set(occ.id, (agentDamage.get(occ.id) ?? 0) + this.params.trapDamage);
      trap.readyTick = this.tick + this.params.trapCooldown;
      trap.lastTriggeredTick = this.tick;
      trap.triggerCount += 1;
      this.metrics.trapTriggers += 1;
      this.metrics.trapDamageDealt += this.params.trapDamage;

      if (occ.perceived) {
        occ.perceived.hazards[trap.id] = {
          lastSeenTick: this.tick,
          observedByAgentId: occ.id,
        };
      }

      this.emit('trap_trigger', {
        trapId: trap.id,
        pos: trap.pos,
        targetId: occ.id,
        damage: this.params.trapDamage,
      });
    }

    for (const [targetId, dmg] of agentDamage) {
      const target = this.getAgent(targetId);
      if (target) {
        target.hp -= dmg;
      }
    }

    for (const [edgeId, dmg] of edgeDamage) {
      const edge = this.edges[edgeId];
      if (edge) {
        edge.durability -= dmg;
      }
    }
  }

  private step4RemoveDeadAndDestroyed(): void {
    for (const agent of this.agents) {
      if (!agent.alive) continue;
      if (agent.hp <= 0) {
        agent.alive = false;
        agent.hp = 0;
        if (agent.move) {
          const edge = this.edges[agent.move.edgeId];
          if (edge) {
            edge.activeCrossings = Math.max(0, edge.activeCrossings - 1);
          }
          agent.move = null;
        }
        agent.waitingForGateEdgeId = null;
        agent.waitingForGateDest = null;
        agent.pendingAttack = null;
        if (agent.faction === 'friendly') {
          this.metrics.friendlyCasualties++;
        } else {
          this.metrics.enemyCasualties++;
        }
        this.emit('agent_incapacitated', {
          agentId: agent.id,
          faction: agent.faction,
          location: agent.location,
        });
      }
    }

    for (const edge of Object.values(this.edges)) {
      if ((edge.kind === 'wall' || edge.kind === 'gate') && edge.durability <= 0) {
        const wasKind = edge.kind;
        edge.kind = 'destroyed';
        edge.durability = 0;
        edge.gateState = 'destroyed';
        edge.gateOpenTick = null;
        edge.gateCloseTick = null;
        edge.gateClosing = false;
        if (wasKind === 'wall') {
          this.metrics.wallsDestroyed++;
        } else {
          this.metrics.gatesDestroyed++;
        }
        this.emit('structure_destroyed', { edgeId: edge.id, wasKind });
      }
    }
  }

  private step5UpdateBasesRecoveryAndProduction(): void {
    // 5a. Friendly Home
    const homeOcc = this.getOccupant(this.home.pos);
    if (homeOcc && homeOcc.faction === 'enemy') {
      this.home.occupiedByHostileId = homeOcc.id;
      const contested = this.isBaseContested(this.home.pos, 'friendly');
      this.home.contested = contested;
      if (contested) {
        if (this.home.captureTicks > 0) {
          this.emit('capture_reset', { base: 'home', reason: 'contested' });
        }
        this.home.captureTicks = 0;
      } else {
        if (this.home.captureTicks === 0) {
          this.emit('capture_start', { base: 'home', occupierId: homeOcc.id });
        }
        this.home.captureTicks += 1;
      }
      // Healing suspended during hostile occupation
    } else {
      if (this.home.captureTicks > 0) {
        this.emit('capture_reset', { base: 'home', reason: 'unoccupied' });
      }
      this.home.occupiedByHostileId = null;
      this.home.contested = false;
      this.home.captureTicks = 0;

      // Simultaneous recovery for all friendly agents inside home
      for (const agent of this.agents) {
        if (agent.alive && agent.faction === 'friendly' && agent.location === 'home') {
          if (agent.hp < agent.maxHp) {
            agent.hp = Math.min(agent.maxHp, agent.hp + this.params.homeHealPerTick);
            this.metrics.friendlyRecoveryTicks++;
          }
        }
      }
    }

    // 5b. Enemy Base
    const enemyBaseOcc = this.getOccupant(this.enemyBase.pos);
    if (enemyBaseOcc && enemyBaseOcc.faction === 'friendly') {
      this.enemyBase.occupiedByHostileId = enemyBaseOcc.id;
      const contested = this.isBaseContested(this.enemyBase.pos, 'enemy');
      this.enemyBase.contested = contested;
      if (contested) {
        if (this.enemyBase.captureTicks > 0) {
          this.emit('capture_reset', { base: 'enemyBase', reason: 'contested' });
        }
        this.enemyBase.captureTicks = 0;
      } else {
        if (this.enemyBase.captureTicks === 0) {
          this.emit('capture_start', { base: 'enemyBase', occupierId: enemyBaseOcc.id });
        }
        this.enemyBase.captureTicks += 1;
      }
      // Production and deployment suspended during hostile occupation
    } else {
      if (this.enemyBase.captureTicks > 0) {
        this.emit('capture_reset', { base: 'enemyBase', reason: 'unoccupied' });
      }
      this.enemyBase.occupiedByHostileId = null;
      this.enemyBase.contested = false;
      this.enemyBase.captureTicks = 0;

      // Enemy production & deployment
      if (this.enemyBase.pendingSpawn) {
        if (this.tryDeployEnemy()) {
          this.enemyBase.pendingSpawn = false;
        }
      } else {
        this.enemyBase.spawnProgressTicks += 1;
        const interval =
          this.enemyBase.totalSpawned === 0
            ? this.params.firstEnemySpawnTick
            : this.params.enemyProductionInterval;
        if (this.enemyBase.spawnProgressTicks >= interval) {
          this.enemyBase.spawnProgressTicks = 0;
          if (!this.tryDeployEnemy()) {
            this.enemyBase.pendingSpawn = true;
          }
        }
      }
    }
  }

  private isBaseContested(basePos: Coord, defendingFaction: Faction): boolean {
    const neighbors = getNeighbors(basePos, this.params.boardWidth, this.params.boardHeight);
    for (const n of neighbors) {
      const edge = this.edges[n.edgeId];
      if (!edge || !isEdgeCurrentlyOpen(edge)) continue;
      const occ = this.getOccupant(n.coord);
      if (occ && occ.faction === defendingFaction) {
        return true;
      }
    }
    return false;
  }

  private deployInitialEnemies(count: number): void {
    if (count <= 0) return;
    // BFS outward from enemyBase.pos to find open, unoccupied squares outside buildArea
    const visited = new Set<string>([coordKey(this.enemyBase.pos)]);
    const queue: Coord[] = [this.enemyBase.pos];
    let spawned = 0;

    while (queue.length > 0 && spawned < count) {
      const curr = queue.shift()!;
      const neighbors = getNeighbors(curr, this.params.boardWidth, this.params.boardHeight);
      for (const n of neighbors) {
        const k = coordKey(n.coord);
        if (visited.has(k)) continue;
        visited.add(k);
        const edge = this.edges[n.edgeId];
        if (!edge || !isEdgeCurrentlyOpen(edge)) continue;
        if (coordsEqual(n.coord, this.home.pos)) continue;

        if (this.isSquareAvailable(n.coord) && spawned < count) {
          const enemy = this.createAgent('enemy', n.coord);
          this.enemyBase.totalSpawned += 1;
          this.metrics.enemiesSpawned += 1;
          this.emit('agent_spawn', { agentId: enemy.id, pos: n.coord });
          spawned++;
        }
        queue.push(n.coord);
      }
    }
  }

  private tryDeployEnemy(): boolean {
    const neighbors = getNeighbors(
      this.enemyBase.pos,
      this.params.boardWidth,
      this.params.boardHeight
    );

    // Filter to accessible, unoccupied, unreserved adjacent squares
    const candidates = neighbors.filter((n) => {
      const edge = this.edges[n.edgeId];
      if (!edge || !isEdgeCurrentlyOpen(edge)) return false;
      return this.isSquareAvailable(n.coord);
    });

    if (candidates.length === 0) return false;

    // Prefer square closest to home direction with deterministic tie-breaking
    candidates.sort((a, b) => {
      const ha = SeededRng.tieBreakHash(this.seed, this.tick, a.coord.x * 31 + a.coord.y);
      const hb = SeededRng.tieBreakHash(this.seed, this.tick, b.coord.x * 31 + b.coord.y);
      return ha - hb;
    });

    const chosen = candidates[0];
    const enemy = this.createAgent('enemy', chosen.coord);
    this.enemyBase.totalSpawned += 1;
    this.metrics.enemiesSpawned += 1;
    this.emit('agent_spawn', { agentId: enemy.id, pos: chosen.coord });
    return true;
  }

  private step6ResolveOutcome(): void {
    const enemyCaptured = this.enemyBase.captureTicks >= this.params.baseCaptureDuration;
    const homeCaptured = this.home.captureTicks >= this.params.baseCaptureDuration;
    const friendlyAlive = this.getAliveAgents('friendly').length;

    if (enemyCaptured && homeCaptured) {
      this.outcome = 'draw';
      this.defeatReason = null;
    } else if (enemyCaptured) {
      this.outcome = 'victory';
      this.defeatReason = null;
    } else if (homeCaptured) {
      this.outcome = 'defeat';
      this.defeatReason = 'home_captured';
    } else if (friendlyAlive === 0) {
      this.outcome = 'defeat';
      this.defeatReason = 'all_friendlies_incapacitated';
    } else if (this.tick >= this.params.battleTimeLimit) {
      this.outcome = 'defeat';
      this.defeatReason = 'timeout';
    }

    if (this.outcome !== 'ongoing') {
      this.metrics.outcome = this.outcome;
      this.metrics.defeatReason = this.defeatReason;
      this.metrics.durationTicks = this.tick;
      this.metrics.friendlySurvivors = friendlyAlive;
      this.metrics.enemyEdgesDiscovered = this.countUniqueEnemyDiscoveredEdges();
      this.emit('battle_end', {
        outcome: this.outcome,
        defeatReason: this.defeatReason,
        durationTicks: this.tick,
      });
    }
  }

  private countUniqueEnemyDiscoveredEdges(): number {
    const seen = new Set<string>();
    for (const [eid, info] of Object.entries(this.sharedEnemyMap.edges)) {
      if (info.kind === 'wall' || info.kind === 'gate' || info.kind === 'destroyed') {
        seen.add(eid);
      }
    }
    for (const agent of this.agents) {
      if (agent.perceived) {
        for (const [eid, info] of Object.entries(agent.perceived.edges)) {
          if (info.kind === 'wall' || info.kind === 'gate' || info.kind === 'destroyed') {
            seen.add(eid);
          }
        }
      }
    }
    return seen.size;
  }

  private step8ReserveAndInitiateActions(requests: AgentActionRequest[]): void {
    // Deduplicate: at most one request per agent
    const byAgent = new Map<number, AgentActionRequest>();
    for (const req of requests) {
      if (!byAgent.has(req.agentId)) {
        byAgent.set(req.agentId, req);
      }
    }

    // 8a. Handle attacks and gate openings first (non-conflicting)
    const moveRequests: Array<Extract<AgentActionRequest, { kind: 'move' }>> = [];

    for (const req of byAgent.values()) {
      const agent = this.getAgent(req.agentId);
      if (!agent || !agent.alive || agent.move) continue;

      if (req.kind === 'attack_agent') {
        if (agent.location === 'home') continue;
        if (this.tick < agent.nextAttackTick) continue;
        agent.pendingAttack = { kind: 'agent', targetId: req.targetId };
        agent.waitingForGateEdgeId = null;
        agent.waitingForGateDest = null;
      } else if (req.kind === 'attack_edge') {
        if (agent.location === 'home' || agent.faction !== 'enemy') continue;
        if (this.tick < agent.nextAttackTick) continue;
        agent.pendingAttack = { kind: 'edge', edgeId: req.edgeId };
        agent.waitingForGateEdgeId = null;
        agent.waitingForGateDest = null;
      } else if (req.kind === 'open_gate') {
        if (agent.faction !== 'friendly') continue;
        const edge = this.edges[req.edgeId];
        if (!edge || edge.kind !== 'gate') continue;
        if (!this.isAgentAdjacentToEdge(agent, edge)) continue;

        if (edge.gateState === 'closed') {
          edge.gateState = 'opening';
          edge.gateOpenTick = this.tick + this.params.gateOpenDuration;
          edge.gateClosing = false;
          agent.waitingForGateEdgeId = edge.id;
          agent.waitingForGateDest = req.dest === 'home' ? 'home' : { ...req.dest };
          this.emit('gate_opening', { agentId: agent.id, edgeId: edge.id });
        } else if (edge.gateState === 'opening') {
          agent.waitingForGateEdgeId = edge.id;
          agent.waitingForGateDest = req.dest === 'home' ? 'home' : { ...req.dest };
        } else if (edge.gateState === 'open') {
          // Gate is already open (or closing while friendly legitimately requests passage)
          edge.gateClosing = false;
          edge.gateCloseTick = this.tick + this.params.gateCloseDelay;
          moveRequests.push({
            kind: 'move',
            agentId: agent.id,
            to: req.dest,
            edgeId: edge.id,
          });
        }
      } else if (req.kind === 'move') {
        moveRequests.push(req);
      }
    }

    // 8b. Validate move requests and handle friendly gate auto-opening if a friendly requests a closed gate
    const validMoves: Array<{
      agent: Agent;
      to: Coord | 'home';
      edge: Edge;
    }> = [];

    for (const req of moveRequests) {
      const agent = this.getAgent(req.agentId);
      if (!agent || !agent.alive || agent.move) continue;
      const edge = this.edges[req.edgeId];
      if (!edge) continue;

      if (!this.isValidStep(agent, req.to, edge)) continue;

      // Friendly entering home is blocked when home is occupied by an enemy
      if (req.to === 'home') {
        if (agent.faction !== 'friendly') continue;
        if (this.home.occupiedByHostileId !== null) continue;
      }

      // Check edge traversability
      if (edge.kind === 'wall') continue;
      if (edge.kind === 'gate') {
        if (edge.gateState === 'closed') {
          if (agent.faction === 'friendly') {
            // Friendly opens the closed gate and waits
            edge.gateState = 'opening';
            edge.gateOpenTick = this.tick + this.params.gateOpenDuration;
            edge.gateClosing = false;
            agent.waitingForGateEdgeId = edge.id;
            agent.waitingForGateDest = req.to === 'home' ? 'home' : { ...req.to };
            this.emit('gate_opening', { agentId: agent.id, edgeId: edge.id });
          }
          continue;
        }
        if (edge.gateState === 'opening') {
          if (agent.faction === 'friendly') {
            agent.waitingForGateEdgeId = edge.id;
            agent.waitingForGateDest = req.to === 'home' ? 'home' : { ...req.to };
          }
          continue;
        }
        if (edge.gateState === 'open' && edge.gateClosing) {
          if (agent.faction === 'friendly') {
            // Friendly legitimately requesting passage cancels closing
            edge.gateClosing = false;
            edge.gateCloseTick = this.tick + this.params.gateCloseDelay;
          } else {
            // Closing gate admits no new enemy crossings
            continue;
          }
        }
      }

      validMoves.push({ agent, to: req.to, edge });
    }

    // 8c. Detect atomic friendly position swaps (two adjacent friendly agents moving into each other's squares)
    const handledAgentIds = new Set<number>();
    const moveByAgentId = new Map<number, { agent: Agent; to: Coord | 'home'; edge: Edge }>();
    for (const m of validMoves) {
      moveByAgentId.set(m.agent.id, m);
    }

    // Sort deterministically by fair tie-break hash
    validMoves.sort(
      (a, b) =>
        SeededRng.tieBreakHash(this.seed, this.tick, a.agent.id) -
        SeededRng.tieBreakHash(this.seed, this.tick, b.agent.id)
    );

    for (const m of validMoves) {
      if (handledAgentIds.has(m.agent.id)) continue;
      if (m.agent.faction !== 'friendly' || m.agent.location === 'home' || m.to === 'home') continue;

      const targetOcc = this.getOccupant(m.to);
      if (
        targetOcc &&
        targetOcc.faction === 'friendly' &&
        !targetOcc.move &&
        !handledAgentIds.has(targetOcc.id)
      ) {
        const partnerMove = moveByAgentId.get(targetOcc.id);
        if (
          partnerMove &&
          partnerMove.to !== 'home' &&
          coordsEqual(partnerMove.to, m.agent.location) &&
          partnerMove.edge.id === m.edge.id
        ) {
          // Ensure neither square is reserved by a third agent's incoming move
          if (
            !this.isSquareReservedByMove(m.to, m.agent.id) &&
            !this.isSquareReservedByMove(m.agent.location, targetOcc.id)
          ) {
            this.initiateMove(m.agent, m.to, m.edge, targetOcc.id);
            this.initiateMove(targetOcc, m.agent.location, m.edge, m.agent.id);
            handledAgentIds.add(m.agent.id);
            handledAgentIds.add(targetOcc.id);
          }
        }
      }
    }

    // 8d. Resolve non-swap moves with destination reservation & deterministic arbitration
    const reservedDests = new Set<string>();
    for (const m of validMoves) {
      if (handledAgentIds.has(m.agent.id)) continue;

      if (m.to === 'home') {
        // Multiple friendlies may enter home simultaneously
        this.initiateMove(m.agent, 'home', m.edge, null);
        handledAgentIds.add(m.agent.id);
        continue;
      }

      const destKey = coordKey(m.to);
      if (reservedDests.has(destKey)) {
        m.agent.congestedTicks++;
        if (m.agent.faction === 'friendly') this.metrics.friendlyCongestionTicks++;
        else this.metrics.enemyCongestionTicks++;
        continue;
      }

      if (!this.isSquareAvailable(m.to, m.agent.id)) {
        m.agent.congestedTicks++;
        if (m.agent.faction === 'friendly') this.metrics.friendlyCongestionTicks++;
        else this.metrics.enemyCongestionTicks++;
        continue;
      }

      reservedDests.add(destKey);
      this.initiateMove(m.agent, m.to, m.edge, null);
      handledAgentIds.add(m.agent.id);
    }
  }

  private initiateMove(
    agent: Agent,
    to: Coord | 'home',
    edge: Edge,
    swapPartnerId: number | null
  ): void {
    agent.move = {
      from: agent.location === 'home' ? 'home' : { ...agent.location },
      to: to === 'home' ? 'home' : { ...to },
      edgeId: edge.id,
      startTick: this.tick,
      arriveTick: this.tick + this.params.moveDuration,
      swapPartnerId,
    };
    agent.waitingForGateEdgeId = null;
    agent.waitingForGateDest = null;
    edge.activeCrossings += 1;
  }

  private isAgentAdjacentToEdge(agent: Agent, edge: Edge): boolean {
    const pos = agent.location === 'home' ? this.home.pos : agent.location;
    const [a, b] = edgeEndpoints(edge);
    return coordsEqual(pos, a) || coordsEqual(pos, b);
  }

  private isValidStep(agent: Agent, to: Coord | 'home', edge: Edge): boolean {
    const fromCoord = agent.location === 'home' ? this.home.pos : agent.location;
    const toCoord = to === 'home' ? this.home.pos : to;
    if (agent.location === 'home' && to === 'home') return false;
    if (!inBounds(toCoord, this.params.boardWidth, this.params.boardHeight)) return false;
    const expectedEdgeId = edgeIdBetween(fromCoord, toCoord);
    return expectedEdgeId === edge.id;
  }

  /**
   * Serialize complete simulation state to a plain JSON-safe object.
   */
  public serialize(): SimulationState {
    return structuredClone({
      version: this.version,
      seed: this.seed,
      rngState: this.rng.getState(),
      tick: this.tick,
      params: this.params,
      maze: this.maze,
      home: this.home,
      enemyBase: this.enemyBase,
      edges: this.edges,
      traps: this.traps,
      agents: this.agents,
      nextAgentId: this.nextAgentId,
      collectiveIntent: this.collectiveIntent,
      intentSinceTick: this.intentSinceTick,
      rallyPoint: this.rallyPoint,
      friendlyIntel: this.friendlyIntel,
      sharedEnemyMap: this.sharedEnemyMap,
      outcome: this.outcome,
      defeatReason: this.defeatReason,
      metrics: this.metrics,
    });
  }

  /**
   * Restore a Simulation from a serialized state so subsequent ticks are bit-for-bit identical.
   */
  public static deserialize(
    state: SimulationState,
    aiController: AIController | null = null,
    recordEvents = true
  ): Simulation {
    const cloned = structuredClone(state);
    const sim = new Simulation({
      maze: cloned.maze,
      level: {
        id: 'restored',
        name: 'Restored',
        enemyBasePos: cloned.enemyBase.pos,
        params: cloned.params,
      },
      seed: cloned.seed,
      aiController,
      recordEvents,
    });
    sim.version = cloned.version;
    sim.rng.setState(cloned.rngState);
    sim.tick = cloned.tick;
    sim.home = cloned.home;
    sim.enemyBase = cloned.enemyBase;
    sim.edges = cloned.edges;
    sim.traps = cloned.traps ?? {};
    sim.agents = cloned.agents;
    sim.nextAgentId = cloned.nextAgentId;
    sim.collectiveIntent = cloned.collectiveIntent;
    sim.intentSinceTick = cloned.intentSinceTick;
    sim.rallyPoint = cloned.rallyPoint;
    sim.friendlyIntel = cloned.friendlyIntel;
    sim.sharedEnemyMap = cloned.sharedEnemyMap ?? createEmptyPerceivedMap();
    sim.outcome = cloned.outcome;
    sim.defeatReason = cloned.defeatReason;
    sim.metrics = cloned.metrics;
    sim.events = [];
    return sim;
  }
}
