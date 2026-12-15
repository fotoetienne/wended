import {
  coordKey,
  coordsEqual,
  edgeEndpoints,
  edgeIdBetween,
  getNeighbors,
  hasLineOfSight,
  inBounds,
  isEdgeCurrentlyOpen,
  manhattan,
} from './grid.ts';
import { findEnemyPath, findFriendlyPath } from './pathfinding.ts';
import type { AgentActionRequest, Simulation } from './engine.ts';
import type { Agent, CollectiveIntent, Coord, Edge, PerceivedMap } from './types.ts';

const INTEL_EXPIRY_TICKS = 60;
const SHORT_MEMORY_TICKS = 25;
const TRAIL_MAX_LEN = 6;
const TRAIL_EXPIRY_TICKS = 45;

/**
 * Default autonomous AI controller for Milestone 2+.
 * Implements:
 * - Observation & partial enemy knowledge (never peeking at undiscovered edges)
 * - Friendly self-preservation & recovery hysteresis
 * - Friendly shared collective intent (defend / muster / advance)
 * - Enemy exploration, directional pursuit, combat, breaching, and base defense
 */
export function runAutonomousAI(sim: Simulation): AgentActionRequest[] {
  updateObservations(sim);
  updateCollectiveIntent(sim);

  const requests: AgentActionRequest[] = [];

  for (const agent of sim.agents) {
    if (!agent.alive || agent.move) continue;

    if (agent.faction === 'friendly') {
      const req = decideFriendlyAction(sim, agent);
      if (req) requests.push(req);
    } else {
      const req = decideEnemyAction(sim, agent);
      if (req) requests.push(req);
    }
  }

  return requests;
}

function recordObservedEdge(
  pm: PerceivedMap,
  edge: Edge,
  tick: number,
  observerId: number
): void {
  const prev = pm.edges[edge.id];
  const durabilityRatio = edge.maxDurability > 0 ? edge.durability / edge.maxDurability : 1;
  let gateActivityCount = prev?.gateActivityCount;
  let lastOpenSeenTick = prev?.lastOpenSeenTick;

  if (edge.kind === 'gate' && (edge.gateState === 'open' || edge.gateState === 'opening')) {
    if (
      prev?.gateState !== edge.gateState ||
      lastOpenSeenTick === undefined ||
      tick - lastOpenSeenTick > 6
    ) {
      gateActivityCount = (gateActivityCount ?? 0) + 1;
    }
    lastOpenSeenTick = tick;
  }

  pm.edges[edge.id] = {
    kind: edge.kind,
    gateState: edge.kind === 'gate' ? edge.gateState : undefined,
    lastSeenTick: tick,
    durabilityRatio: edge.kind === 'wall' || edge.kind === 'gate' ? durabilityRatio : undefined,
    lastAttackedTick: prev?.lastAttackedTick,
    gateActivityCount,
    lastOpenSeenTick,
    observedByAgentId: observerId,
  };
}

function recordFriendlyTrail(pm: PerceivedMap, friendlyId: number, pos: Coord, tick: number): void {
  let trail = pm.friendlyTrails[friendlyId];
  if (!trail) {
    trail = [];
    pm.friendlyTrails[friendlyId] = trail;
  }
  const last = trail[trail.length - 1];
  if (!last || last.x !== pos.x || last.y !== pos.y) {
    trail.push({ x: pos.x, y: pos.y, tick });
    if (trail.length > TRAIL_MAX_LEN) {
      trail.shift();
    }
  } else {
    last.tick = tick;
  }
}

function syncSharedEnemyKnowledge(sim: Simulation, aliveEnemies: Agent[]): void {
  const shared = sim.sharedEnemyMap;

  // 1. Merge real observations from each enemy into sharedEnemyMap
  for (const e of aliveEnemies) {
    if (!e.perceived) continue;
    const pm = e.perceived;

    if (pm.knowsHomeExact) {
      shared.knowsHomeExact = true;
    }

    for (const [eid, info] of Object.entries(pm.edges)) {
      const existing = shared.edges[eid];
      if (!existing || info.lastSeenTick > existing.lastSeenTick) {
        shared.edges[eid] = {
          ...info,
          lastAttackedTick:
            existing?.lastAttackedTick !== undefined && info.lastAttackedTick !== undefined
              ? Math.max(existing.lastAttackedTick, info.lastAttackedTick)
              : info.lastAttackedTick ?? existing?.lastAttackedTick,
          gateActivityCount: Math.max(
            existing?.gateActivityCount ?? 0,
            info.gateActivityCount ?? 0
          ) || undefined,
          lastOpenSeenTick:
            existing?.lastOpenSeenTick !== undefined && info.lastOpenSeenTick !== undefined
              ? Math.max(existing.lastOpenSeenTick, info.lastOpenSeenTick)
              : info.lastOpenSeenTick ?? existing?.lastOpenSeenTick,
        };
      } else if (info.lastSeenTick === existing.lastSeenTick) {
        if (
          info.lastAttackedTick !== undefined &&
          (existing.lastAttackedTick === undefined ||
            info.lastAttackedTick > existing.lastAttackedTick)
        ) {
          existing.lastAttackedTick = info.lastAttackedTick;
        }
        if ((info.gateActivityCount ?? 0) > (existing.gateActivityCount ?? 0)) {
          existing.gateActivityCount = info.gateActivityCount;
        }
      }
    }

    for (const [sqKey, t] of Object.entries(pm.observed)) {
      if (shared.observed[sqKey] === undefined || t > shared.observed[sqKey]) {
        shared.observed[sqKey] = t;
      }
    }

    for (const [hKey, hInfo] of Object.entries(pm.hazards)) {
      const existing = shared.hazards[hKey];
      if (!existing || hInfo.lastSeenTick > existing.lastSeenTick) {
        shared.hazards[hKey] = { ...hInfo };
      }
    }
  }

  // 2. Propagate shared structural discoveries back to each enemy's perceived map
  // (Section 12.3: share discovered passages, walls, gates, breaches, hazards, and home location;
  // individual friendly trail following remains strictly personal to the observing enemy.)
  for (const e of aliveEnemies) {
    if (!e.perceived) continue;
    const pm = e.perceived;

    if (shared.knowsHomeExact) {
      pm.knowsHomeExact = true;
    }

    for (const [eid, sInfo] of Object.entries(shared.edges)) {
      const local = pm.edges[eid];
      if (!local || sInfo.lastSeenTick > local.lastSeenTick) {
        pm.edges[eid] = { ...sInfo };
      } else {
        if (
          sInfo.lastAttackedTick !== undefined &&
          (local.lastAttackedTick === undefined || sInfo.lastAttackedTick > local.lastAttackedTick)
        ) {
          local.lastAttackedTick = sInfo.lastAttackedTick;
        }
        if ((sInfo.gateActivityCount ?? 0) > (local.gateActivityCount ?? 0)) {
          local.gateActivityCount = sInfo.gateActivityCount;
        }
        if (
          sInfo.lastOpenSeenTick !== undefined &&
          (local.lastOpenSeenTick === undefined || sInfo.lastOpenSeenTick > local.lastOpenSeenTick)
        ) {
          local.lastOpenSeenTick = sInfo.lastOpenSeenTick;
        }
      }
    }

    for (const [sqKey, t] of Object.entries(shared.observed)) {
      if (pm.observed[sqKey] === undefined || t > pm.observed[sqKey]) {
        pm.observed[sqKey] = t;
      }
    }

    for (const [hKey, hInfo] of Object.entries(shared.hazards)) {
      const local = pm.hazards[hKey];
      if (!local || hInfo.lastSeenTick > local.lastSeenTick) {
        pm.hazards[hKey] = { ...hInfo };
      }
    }
  }
}

function updateObservations(sim: Simulation): void {
  const r = sim.params.visionRadius;
  const W = sim.params.boardWidth;
  const H = sim.params.boardHeight;

  // Expire stale friendly intel
  for (const [idStr, sighting] of Object.entries(sim.friendlyIntel.seenEnemies)) {
    const id = Number(idStr);
    const enemy = sim.getAgent(id);
    if (!enemy || !enemy.alive || sim.tick - sighting.tick > INTEL_EXPIRY_TICKS) {
      delete sim.friendlyIntel.seenEnemies[id];
    }
  }

  const aliveEnemies = sim.getAliveAgents('enemy');
  const aliveFriendlies = sim.getAliveAgents('friendly');

  // Friendly observation -> shared friendly intel
  for (const f of aliveFriendlies) {
    const pos = f.location === 'home' ? sim.home.pos : f.location;
    // Agents inside home have short immediate awareness of home exterior square
    const radius = f.location === 'home' ? 1 : r;
    for (const e of aliveEnemies) {
      if (e.location === 'home') continue;
      if (hasLineOfSight(pos, e.location, sim.edges, radius)) {
        sim.friendlyIntel.seenEnemies[e.id] = {
          x: e.location.x,
          y: e.location.y,
          tick: sim.tick,
        };
      }
    }
  }

  // Collect currently open or opening gates so nearby enemies with LOS notice them immediately
  const activeGates: Edge[] = [];
  for (const edge of Object.values(sim.edges)) {
    if (edge.kind === 'gate' && (edge.gateState === 'open' || edge.gateState === 'opening')) {
      activeGates.push(edge);
    }
  }

  // Collect traps that triggered on this tick so nearby enemies with LOS observe the hazard
  const triggeredTraps = Object.values(sim.traps).filter((t) => t.lastTriggeredTick === sim.tick);

  // Enemy observation -> per-agent perceived map
  for (const e of aliveEnemies) {
    if (e.location === 'home' || !e.perceived) continue;
    const pos = e.location;
    const pm = e.perceived;

    // Level 1 (enemyMemory: false): forget old discoveries beyond short-term memory
    if (!sim.params.enemyMemory) {
      for (const [eid, info] of Object.entries(pm.edges)) {
        if (sim.tick - info.lastSeenTick > SHORT_MEMORY_TICKS) {
          delete pm.edges[eid];
        }
      }
      for (const [sqKey, t] of Object.entries(pm.visited)) {
        if (sim.tick - t > SHORT_MEMORY_TICKS) {
          delete pm.visited[sqKey];
        }
      }
      for (const [hKey, info] of Object.entries(pm.hazards)) {
        if (sim.tick - info.lastSeenTick > SHORT_MEMORY_TICKS) {
          delete pm.hazards[hKey];
        }
      }
    }

    const posKey = coordKey(pos);
    const shouldFullScan =
      (sim.tick + e.id) % 5 === 0 || pm.observed[posKey] === undefined;
    pm.visited[posKey] = sim.tick;
    pm.observed[posKey] = sim.tick;

    // Directly observe all 4 edges adjacent to current square (always cheap & up-to-date)
    for (const n of getNeighbors(pos, W, H)) {
      const edge = sim.edges[n.edgeId];
      if (edge) {
        recordObservedEdge(pm, edge, sim.tick, e.id);
      }
    }

    // Real-time LOS check for active (open/opening) gates within vision radius
    for (const gate of activeGates) {
      const [a, b] = edgeEndpoints(gate);
      if (manhattan(pos, a) > r && manhattan(pos, b) > r) continue;
      if (hasLineOfSight(pos, a, sim.edges, r) || hasLineOfSight(pos, b, sim.edges, r)) {
        recordObservedEdge(pm, gate, sim.tick, e.id);
      }
    }

    // Real-time LOS check for traps that triggered on this tick (strictly observed hazards)
    for (const trap of triggeredTraps) {
      if (manhattan(pos, trap.pos) > r) continue;
      if (hasLineOfSight(pos, trap.pos, sim.edges, r)) {
        pm.hazards[trap.id] = {
          lastSeenTick: sim.tick,
          observedByAgentId: e.id,
        };
      }
    }

    // Full radius LOS scan every 5 ticks (or on first observation of this square)
    if (shouldFullScan) {
      const minX = Math.max(0, pos.x - r);
      const maxX = Math.min(W - 1, pos.x + r);
      const minY = Math.max(0, pos.y - r);
      const maxY = Math.min(H - 1, pos.y + r);

      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const target = { x, y };
          if (x === pos.x && y === pos.y) continue;
          if (!hasLineOfSight(pos, target, sim.edges, r)) continue;

          pm.observed[coordKey(target)] = sim.tick;
          if (coordsEqual(target, sim.home.pos)) {
            pm.knowsHomeExact = true;
          }

          // Observe edges incident to this visible square that face the observer
          for (const n of getNeighbors(target, W, H)) {
            const edge = sim.edges[n.edgeId];
            if (!edge) continue;
            if (manhattan(n.coord, pos) <= manhattan(target, pos)) {
              recordObservedEdge(pm, edge, sim.tick, e.id);
            }
          }
        }
      }
    }

    // Observe visible friendly agents & record their movement trails (Section 12.1)
    for (const f of aliveFriendlies) {
      if (f.location === 'home') continue;
      if (hasLineOfSight(pos, f.location, sim.edges, r)) {
        pm.seenFriendlies[f.id] = { x: f.location.x, y: f.location.y, tick: sim.tick };
        recordFriendlyTrail(pm, f.id, f.location, sim.tick);

        // If enemy physically sees a friendly crossing or opening an edge right next to it,
        // the enemy observes that edge (strictly because f.location is in LOS).
        if (f.move) {
          const movedEdge = sim.edges[f.move.edgeId];
          if (movedEdge) {
            recordObservedEdge(pm, movedEdge, sim.tick, e.id);
          }
        } else if (f.waitingForGateEdgeId) {
          const waitEdge = sim.edges[f.waitingForGateEdgeId];
          if (waitEdge) {
            recordObservedEdge(pm, waitEdge, sim.tick, e.id);
          }
        }
      }
    }

    // Prune stale enemy sightings & trails of friendlies
    for (const [fidStr, info] of Object.entries(pm.seenFriendlies)) {
      if (sim.tick - info.tick > 30) {
        delete pm.seenFriendlies[Number(fidStr)];
      }
    }
    for (const [fidStr, trail] of Object.entries(pm.friendlyTrails)) {
      const filtered = trail.filter((pt) => sim.tick - pt.tick <= TRAIL_EXPIRY_TICKS);
      if (filtered.length === 0) delete pm.friendlyTrails[Number(fidStr)];
      else pm.friendlyTrails[Number(fidStr)] = filtered;
    }
  }

  // Section 12.3: Share enemy knowledge originating strictly from real observations
  if (sim.params.enemySharedKnowledge) {
    syncSharedEnemyKnowledge(sim, aliveEnemies);
  }
}

function updateCollectiveIntent(sim: Simulation): void {
  const friendlies = sim.getAliveAgents('friendly');
  if (friendlies.length === 0) return;

  const musterTarget = Math.min(4, Math.ceil(friendlies.length / 2));

  // Ensure rally point is computed (near front of build area toward enemy base, reachable from home)
  if (!sim.rallyPoint || sim.tick % 40 === 0) {
    sim.rallyPoint = computeRallyPoint(sim);
  }

  const homeOccupied = sim.home.occupiedByHostileId !== null;
  const seenEnemies = Object.values(sim.friendlyIntel.seenEnemies);
  const nearHomeEnemies = seenEnemies.filter(
    (e) => sim.tick - e.tick <= 25 && manhattan(e, sim.home.pos) <= 5
  );
  const immediateHomeEnemies = seenEnemies.filter(
    (e) => sim.tick - e.tick <= 20 && manhattan(e, sim.home.pos) <= 3
  );
  const criticalHomeThreat =
    homeOccupied || immediateHomeEnemies.length >= 2;

  const healthyReady = friendlies.filter(
    (f) => !f.retreating && f.hp > sim.params.retreatHpThreshold
  );
  const healthyExterior = healthyReady.filter((f) => f.location !== 'home');

  const timeInIntent = sim.tick - sim.intentSinceTick;
  let nextIntent: CollectiveIntent = sim.collectiveIntent;

  // Check if home even has an exit path to enemy base (sealed fortress check)
  const canExit = sim.rallyPoint !== null;

  if (homeOccupied) {
    nextIntent = 'defend';
  } else if (!canExit) {
    nextIntent = 'defend';
  } else if (sim.collectiveIntent === 'defend') {
    // Section 10.2: "The team need not eliminate every enemy before preparing an offensive."
    // Once immediate threats are contained (we outnumber near-home enemies by >= 2x and none are right at home),
    // prepare a muster/counterattack!
    const threatsContained =
      immediateHomeEnemies.length === 0 &&
      nearHomeEnemies.length <= Math.max(1, Math.floor(healthyReady.length / 3));
    if (
      threatsContained &&
      healthyReady.length >= musterTarget &&
      timeInIntent >= 25 &&
      sim.tick >= 40
    ) {
      nextIntent = 'muster';
    }
  } else if (sim.collectiveIntent === 'muster') {
    if (criticalHomeThreat || nearHomeEnemies.length >= 4) {
      nextIntent = 'defend';
    } else if (sim.rallyPoint) {
      const atRally = healthyExterior.filter(
        (f) => f.location !== 'home' && manhattan(f.location, sim.rallyPoint!) <= 5
      );
      if (
        atRally.length >= musterTarget ||
        (timeInIntent >= 45 && healthyExterior.length >= Math.max(2, musterTarget - 1))
      ) {
        nextIntent = 'advance';
        if (sim.metrics.firstOffensiveTick === null) {
          sim.metrics.firstOffensiveTick = sim.tick;
        }
        sim.metrics.maxOffensiveGroupSize = Math.max(
          sim.metrics.maxOffensiveGroupSize,
          healthyExterior.length
        );
      }
    }
  } else if (sim.collectiveIntent === 'advance') {
    // Commit to offensive; only abort if home is critically threatened or offensive group is depleted
    const nearEnemyBase = healthyExterior.some(
      (f) => f.location !== 'home' && manhattan(f.location, sim.enemyBase.pos) <= 4
    );
    if (criticalHomeThreat && !nearEnemyBase) {
      nextIntent = 'defend';
    } else if (
      timeInIntent >= 30 &&
      healthyExterior.length < Math.max(1, Math.floor(musterTarget / 2))
    ) {
      nextIntent = 'defend';
    }
  }

  if (nextIntent !== sim.collectiveIntent) {
    const prev = sim.collectiveIntent;
    sim.collectiveIntent = nextIntent;
    sim.intentSinceTick = sim.tick;
    sim.emit('intent_change', { from: prev, to: nextIntent });
  }
}

function computeRallyPoint(sim: Simulation): Coord | null {
  // Find a path from home to enemyBase and pick a point ~2 squares outside home (or 35% of the way)
  const pathRes = findFriendlyPath(sim, sim.home.pos, sim.enemyBase.pos);
  if (!pathRes.reachable || pathRes.path.length === 0) {
    return null;
  }
  const idx = Math.min(pathRes.path.length - 1, Math.max(1, Math.floor(pathRes.path.length * 0.4)));
  return pathRes.path[idx];
}

function decideFriendlyAction(sim: Simulation, agent: Agent): AgentActionRequest | null {
  // 1. Update retreat hysteresis
  if (agent.hp <= sim.params.retreatHpThreshold) {
    agent.retreating = true;
  } else if (agent.location === 'home' && agent.hp >= sim.params.recoveryHpThreshold) {
    agent.retreating = false;
  }

  // 2. If inside home
  if (agent.location === 'home') {
    // Emergency: home is occupied by enemy and uncontested -> emerge immediately!
    if (sim.home.occupiedByHostileId !== null && !sim.home.contested) {
      agent.intention = 'Emerging to contest home';
      return tryExitHome(sim, agent, sim.home.pos);
    }

    if (agent.retreating || agent.hp < sim.params.recoveryHpThreshold) {
      agent.intention = 'Recovering at home';
      return null;
    }

    // Healthy and ready: emerge toward current objective
    const goal =
      sim.collectiveIntent === 'advance'
        ? sim.enemyBase.pos
        : sim.rallyPoint ?? sim.enemyBase.pos;
    agent.intention =
      sim.collectiveIntent === 'advance'
        ? 'Advancing toward the enemy base'
        : 'Emerging from home';
    return tryExitHome(sim, agent, goal);
  }

  const pos = agent.location;

  // 3. Check adjacent enemies across open edges
  const adjEnemies = getAdjacentOpponents(sim, agent);

  // If standing on enemy base: capture if uncontested, or fight contesting enemy!
  if (coordsEqual(pos, sim.enemyBase.pos)) {
    if (adjEnemies.length > 0 && !agent.retreating) {
      agent.intention = 'Fighting at enemy base';
      return { kind: 'attack_agent', agentId: agent.id, targetId: adjEnemies[0].id };
    }
    if (!agent.retreating) {
      agent.intention = 'Capturing enemy base';
      return null;
    }
  }

  // 4. Self-preservation / retreat
  if (agent.retreating) {
    // If adjacent to home and home not occupied by hostile -> enter home!
    const homeEdgeId = edgeIdBetween(pos, sim.home.pos);
    if (
      homeEdgeId &&
      sim.edges[homeEdgeId] &&
      sim.edges[homeEdgeId].kind !== 'wall' &&
      sim.home.occupiedByHostileId === null
    ) {
      agent.intention = 'Returning home to recover';
      return { kind: 'move', agentId: agent.id, to: 'home', edgeId: homeEdgeId };
    }

    const retreatPath = findFriendlyPath(sim, pos, sim.home.pos, {
      avoidThreats: true,
      selfAgentId: agent.id,
      stopAdjacent: false,
    });
    if (retreatPath.reachable && retreatPath.path.length > 0) {
      const next = retreatPath.path[0];
      const eid = edgeIdBetween(pos, next)!;
      // Don't walk into an enemy-occupied square
      const occ = sim.getOccupant(next);
      if (!occ || occ.faction === 'friendly') {
        agent.intention = 'Returning home to recover';
        return { kind: 'move', agentId: agent.id, to: next, edgeId: eid };
      }
    }

    // Cornered: fight back if adjacent to an enemy
    if (adjEnemies.length > 0) {
      agent.intention = 'Fighting while cornered';
      return { kind: 'attack_agent', agentId: agent.id, targetId: adjEnemies[0].id };
    }
    agent.intention = 'Seeking retreat route';
    return null;
  }

  // 5. Healthy exterior combat check
  if (adjEnemies.length > 0) {
    agent.intention = 'Engaging enemy';
    return { kind: 'attack_agent', agentId: agent.id, targetId: adjEnemies[0].id };
  }

  // 6. Execute collective intent
  if (sim.collectiveIntent === 'defend') {
    if (sim.home.occupiedByHostileId !== null) {
      agent.intention = 'Defending home';
      return moveFriendlyToward(sim, agent, sim.home.pos, true);
    }

    // Target closest known enemy to home
    const nearestThreat = findClosestKnownEnemy(sim, sim.home.pos);
    if (nearestThreat) {
      agent.intention = 'Intercepting threat';
      return moveFriendlyToward(sim, agent, nearestThreat, false);
    }

    // Otherwise hold near rally point
    if (sim.rallyPoint && manhattan(pos, sim.rallyPoint) > 2) {
      agent.intention = 'Patrolling labyrinth';
      return moveFriendlyToward(sim, agent, sim.rallyPoint, false);
    }
    agent.intention = 'Guarding labyrinth';
    return null;
  }

  if (sim.collectiveIntent === 'muster') {
    // Intercept any very close enemy (within 3 squares)
    const closeThreat = findClosestKnownEnemy(sim, pos, 3);
    if (closeThreat) {
      agent.intention = 'Clearing nearby threat';
      return moveFriendlyToward(sim, agent, closeThreat, false);
    }

    if (sim.rallyPoint) {
      if (manhattan(pos, sim.rallyPoint) > 2) {
        agent.intention = 'Assembling with allies';
        return moveFriendlyToward(sim, agent, sim.rallyPoint, false);
      }
      agent.intention = 'Waiting for allies to assemble';
      return null;
    }
  }

  // collectiveIntent === 'advance'
  // Loose cohesion: if this agent is far ahead of other advancing allies, wait briefly
  const otherAdvancing = sim
    .getAliveAgents('friendly')
    .filter((f) => f.id !== agent.id && f.location !== 'home' && !f.retreating);
  if (otherAdvancing.length > 0 && manhattan(pos, sim.enemyBase.pos) > 3) {
    const myDist = manhattan(pos, sim.enemyBase.pos);
    const closestAllyDist = Math.min(
      ...otherAdvancing.map((f) => manhattan(f.location as Coord, sim.enemyBase.pos))
    );
    if (closestAllyDist - myDist >= 5) {
      agent.intention = 'Waiting for offensive group';
      return null;
    }
  }

  // If a known enemy is blocking nearby (within 2 squares) and not on enemy base, engage it
  const blockingEnemy = findClosestKnownEnemy(sim, pos, 2);
  if (blockingEnemy && manhattan(pos, sim.enemyBase.pos) > 2) {
    agent.intention = 'Engaging enemy on advance';
    return moveFriendlyToward(sim, agent, blockingEnemy, false);
  }

  agent.intention = 'Advancing toward the enemy base';
  return moveFriendlyToward(sim, agent, sim.enemyBase.pos, false);
}

function tryExitHome(
  sim: Simulation,
  agent: Agent,
  goal: Coord
): AgentActionRequest | null {
  const pathRes = findFriendlyPath(sim, sim.home.pos, goal, { selfAgentId: agent.id });
  const neighbors = getNeighbors(sim.home.pos, sim.params.boardWidth, sim.params.boardHeight);

  // Prefer the first step of the planned path if available
  const ordered = [...neighbors].sort((a, b) => {
    const aFirst = pathRes.path.length > 0 && coordsEqual(a.coord, pathRes.path[0]) ? 0 : 1;
    const bFirst = pathRes.path.length > 0 && coordsEqual(b.coord, pathRes.path[0]) ? 0 : 1;
    if (aFirst !== bFirst) return aFirst - bFirst;
    return manhattan(a.coord, goal) - manhattan(b.coord, goal);
  });

  for (const n of ordered) {
    const edge = sim.edges[n.edgeId];
    if (!edge || edge.kind === 'wall') continue;
    if (!sim.isSquareAvailable(n.coord, agent.id)) continue;
    return { kind: 'move', agentId: agent.id, to: n.coord, edgeId: n.edgeId };
  }
  return null;
}

function moveFriendlyToward(
  sim: Simulation,
  agent: Agent,
  goal: Coord,
  stopAdjacent: boolean
): AgentActionRequest | null {
  if (agent.location === 'home') return tryExitHome(sim, agent, goal);
  const pathRes = findFriendlyPath(sim, agent.location, goal, {
    selfAgentId: agent.id,
    stopAdjacent,
  });
  if (!pathRes.reachable || pathRes.path.length === 0) return null;
  const next = pathRes.path[0];
  const eid = edgeIdBetween(agent.location, next);
  if (!eid) return null;
  return { kind: 'move', agentId: agent.id, to: next, edgeId: eid };
}

function decideEnemyAction(sim: Simulation, agent: Agent): AgentActionRequest | null {
  if (agent.location === 'home' || !agent.perceived) return null;
  const pos = agent.location;
  const pm = agent.perceived;

  // 1. Adjacent combat check across open edges
  const adjFriendlies = getAdjacentOpponents(sim, agent);
  if (adjFriendlies.length > 0) {
    agent.intention = 'Engaging defender';
    return { kind: 'attack_agent', agentId: agent.id, targetId: adjFriendlies[0].id };
  }

  // 2. If standing on friendly home, stay and capture!
  if (coordsEqual(pos, sim.home.pos)) {
    agent.intention = 'Capturing friendly home';
    return null;
  }

  // 3. Defend own enemy base if occupied by friendly (or approached under coordinated defense)
  const distToEnemyBase = manhattan(pos, sim.enemyBase.pos);
  if (sim.enemyBase.occupiedByHostileId !== null) {
    const defendRadius = sim.params.enemyCoordinated ? 11 : 7;
    if (distToEnemyBase <= defendRadius) {
      agent.intention = 'Defending enemy base';
      return stepEnemyToward(sim, agent, sim.enemyBase.pos);
    }
  } else if (sim.params.enemyCoordinated && distToEnemyBase <= 8) {
    // Coordinated defense: intercept observed friendlies threatening the enemy base
    let baseThreat: Coord | null = null;
    let bestThreatDist = 5;
    for (const info of Object.values(pm.seenFriendlies)) {
      if (sim.tick - info.tick > 15) continue;
      const d = manhattan(info, sim.enemyBase.pos);
      if (d < bestThreatDist) {
        bestThreatDist = d;
        baseThreat = { x: info.x, y: info.y };
      }
    }
    if (baseThreat) {
      // Only send the 4 closest enemies to intercept so the rest keep pressuring Home
      const nearbyAllies = sim
        .getAliveAgents('enemy')
        .filter((e) => e.location !== 'home' && manhattan(e.location, sim.enemyBase.pos) <= 8)
        .sort(
          (a, b) =>
            manhattan(a.location as Coord, sim.enemyBase.pos) -
              manhattan(b.location as Coord, sim.enemyBase.pos) || a.id - b.id
        );
      if (nearbyAllies.slice(0, 4).some((e) => e.id === agent.id)) {
        agent.intention = 'Defending enemy base';
        return stepEnemyToward(sim, agent, baseThreat);
      }
    }
  }

  // 4. Deliberate gate tailgating (Section 12.2)
  if (sim.params.enemyTailgating) {
    const tailgateReq = tryDeliberateTailgate(sim, agent);
    if (tailgateReq) return tailgateReq;
  }

  // 4b. Smart breaching commitment: if already adjacent to a damaged gate leading toward home
  // (and no already-destroyed breach adjacent leading closer to home), finish breaching it.
  if (sim.params.enemySmartBreaching) {
    const myHomeDist = manhattan(pos, sim.home.pos);
    const neighbors = getNeighbors(pos, sim.params.boardWidth, sim.params.boardHeight);
    const hasOpenBreachCloser = neighbors.some((n) => {
      const e = sim.edges[n.edgeId];
      return e && e.kind === 'destroyed' && manhattan(n.coord, sim.home.pos) < myHomeDist;
    });
    if (!hasOpenBreachCloser) {
      for (const n of neighbors) {
        const edge = sim.edges[n.edgeId];
        if (
          edge &&
          edge.kind === 'gate' &&
          edge.gateState !== 'open' &&
          edge.durability < edge.maxDurability &&
          manhattan(n.coord, sim.home.pos) <= myHomeDist
        ) {
          markEdgeAttacked(sim, agent, edge.id);
          agent.intention = 'Breaching a gate';
          return { kind: 'attack_edge', agentId: agent.id, edgeId: edge.id };
        }
      }
    }
  }

  // 5. Following observed friendly trails (Section 12.1)
  // Follow when exploring for routes/shortcuts (don't get kited away once already adjacent/close to known Home)
  if (
    sim.params.enemyFollowing &&
    manhattan(pos, sim.home.pos) > (pm.knowsHomeExact ? 4 : 2)
  ) {
    const followReq = tryFollowFriendlyTrail(sim, agent);
    if (followReq) return followReq;
  }

  // 6. Short-range pursuit of closely seen friendly (within 2 squares) unless very close to home
  if (!sim.params.enemyFollowing && manhattan(pos, sim.home.pos) > 2) {
    let closestFriendlyPos: Coord | null = null;
    let bestDist = 3;
    for (const info of Object.values(pm.seenFriendlies)) {
      if (sim.tick - info.tick > 10) continue;
      const d = manhattan(pos, info);
      if (d < bestDist) {
        bestDist = d;
        closestFriendlyPos = { x: info.x, y: info.y };
      }
    }
    if (closestFriendlyPos) {
      agent.intention = 'Pursuing defender';
      return stepEnemyToward(sim, agent, closestFriendlyPos);
    }
  }

  // 7. Exit blockades (Level 7+): surround/hold observed active gates when congested
  if (sim.params.enemyExitBlockade && manhattan(pos, sim.home.pos) > 2) {
    const blockadeReq = tryExitBlockade(sim, agent);
    if (blockadeReq !== undefined) return blockadeReq;
  }

  // 8. Explore / navigate / breach toward general direction of friendly home
  return stepEnemyToward(sim, agent, sim.home.pos);
}

/**
 * Section 12.2: Actively slip through an adjacent open gate, or rush toward a recently
 * observed open/opening gate within 3 squares.
 */
function tryDeliberateTailgate(sim: Simulation, agent: Agent): AgentActionRequest | null {
  if (agent.location === 'home' || !agent.perceived) return null;
  const pos = agent.location;
  const pm = agent.perceived;
  const myHomeDist = manhattan(pos, sim.home.pos);

  // 4a. Immediately slip through an adjacent open (non-closing) gate if it advances toward home or new territory
  for (const n of getNeighbors(pos, sim.params.boardWidth, sim.params.boardHeight)) {
    const info = pm.edges[n.edgeId];
    if (!info || info.kind !== 'gate') continue;
    const edge = sim.edges[n.edgeId];
    if (!edge || edge.kind !== 'gate' || edge.gateState !== 'open' || edge.gateClosing) continue;
    if (!sim.isSquareAvailable(n.coord, agent.id)) continue;

    const nextHomeDist = manhattan(n.coord, sim.home.pos);
    const recentlyVisited =
      pm.visited[coordKey(n.coord)] !== undefined && sim.tick - pm.visited[coordKey(n.coord)] < 15;
    if (nextHomeDist <= myHomeDist || !recentlyVisited) {
      agent.intention = 'Tailgating through open gate';
      return { kind: 'move', agentId: agent.id, to: n.coord, edgeId: n.edgeId };
    }
  }

  // 4b. Rush toward a recently observed open/opening gate within 3 squares (strictly from perceived map)
  let bestTarget: Coord | null = null;
  let bestScore = Infinity;

  for (const [eid, info] of Object.entries(pm.edges)) {
    if (info.kind !== 'gate') continue;
    if (info.gateState !== 'open' && info.gateState !== 'opening') continue;
    if (sim.tick - info.lastSeenTick > 2) continue;

    const edge = sim.edges[eid];
    if (!edge) continue;
    const [a, b] = edgeEndpoints(edge);
    const da = manhattan(pos, a);
    const db = manhattan(pos, b);
    const minDist = Math.min(da, db);
    // Only rush gates close enough to plausibly tailgate before closure
    // (moving 1 square takes 5 ticks; an opening gate gives ~8-13 ticks, an open gate ~5 ticks)
    const maxRushDist = info.gateState === 'opening' ? 2 : 1;
    if (minDist === 0 || minDist > maxRushDist) continue;

    // Target the far endpoint of the gate (preferring the side closer to home)
    const farEnd =
      da < db
        ? b
        : db < da
          ? a
          : manhattan(a, sim.home.pos) <= manhattan(b, sim.home.pos)
            ? a
            : b;

    const score = minDist * 2 + (manhattan(farEnd, sim.home.pos) - myHomeDist);
    if (score < bestScore) {
      bestScore = score;
      bestTarget = farEnd;
    }
  }

  if (bestTarget) {
    const req = stepEnemyToward(sim, agent, bestTarget);
    if (req && req.kind === 'move') {
      agent.intention = 'Rushing open gate';
      return req;
    }
  }

  return null;
}

/**
 * Section 12.1: Follow an observed friendly agent's trail to discover shortcuts, gates,
 * and routes toward Home (strictly using observed positions in perceived.friendlyTrails).
 */
function tryFollowFriendlyTrail(sim: Simulation, agent: Agent): AgentActionRequest | null {
  if (agent.location === 'home' || !agent.perceived) return null;
  const pos = agent.location;
  const pm = agent.perceived;
  const myHomeDist = manhattan(pos, sim.home.pos);

  let bestTarget: Coord | null = null;
  let bestScore = Infinity;

  for (const [fidStr, trail] of Object.entries(pm.friendlyTrails)) {
    if (trail.length === 0) continue;
    const latest = trail[trail.length - 1];
    if (sim.tick - latest.tick > 25) continue;

    const distToLatest = manhattan(pos, latest);
    if (distToLatest > 7) continue;

    // Pick the earliest point on the trail that we haven't visited since the friendly passed through
    let waypoint: Coord | null = null;
    for (const pt of trail) {
      if (coordsEqual(pos, pt)) continue;
      const ourVis = pm.visited[coordKey(pt)] ?? -1;
      if (ourVis < pt.tick) {
        waypoint = { x: pt.x, y: pt.y };
        break;
      }
    }
    if (!waypoint) {
      if (coordsEqual(pos, latest)) continue;
      waypoint = { x: latest.x, y: latest.y };
    }

    // Strongly prefer following friendlies heading toward Home (e.g., retreating defenders!)
    const friendlyHomeDist = manhattan(latest, sim.home.pos);
    const towardHomeBonus = friendlyHomeDist < myHomeDist ? -3.0 : 0;
    const score = distToLatest + towardHomeBonus + Number(fidStr) * 0.0001;
    if (score < bestScore) {
      bestScore = score;
      bestTarget = waypoint;
    }
  }

  if (!bestTarget) return null;

  const req = stepEnemyToward(sim, agent, bestTarget);
  if (req && (req.kind === 'move' || req.kind === 'attack_edge')) {
    agent.intention = 'Following a friendly agent';
    return req;
  }
  return null;
}

/**
 * Level 7+: Exit blockades. When congested near an observed frequently-used gate,
 * position on an adjacent square to surround/blockade the exit rather than wandering away.
 * Returns undefined if not blockading (so normal navigation continues).
 */
function tryExitBlockade(
  sim: Simulation,
  agent: Agent
): AgentActionRequest | null | undefined {
  if (agent.location === 'home' || !agent.perceived) return undefined;
  const pos = agent.location;
  const pm = agent.perceived;

  // Check if we are already adjacent to an observed active gate
  for (const n of getNeighbors(pos, sim.params.boardWidth, sim.params.boardHeight)) {
    const info = pm.edges[n.edgeId];
    if (!info || info.kind !== 'gate' || (info.gateActivityCount ?? 0) < 2) continue;
    const edge = sim.edges[n.edgeId];
    if (!edge || edge.kind !== 'gate') continue;

    // If gate is closed and we're on attack cooldown, hold the blockade square
    if (edge.gateState !== 'open' && sim.tick < agent.nextAttackTick) {
      agent.intention = 'Blockading exit';
      return null;
    }
  }

  // If congested, look for a nearby active gate (within 3 squares) and move to flank/blockade its exterior
  if (agent.congestedTicks >= 3) {
    for (const [eid, info] of Object.entries(pm.edges)) {
      if (info.kind !== 'gate' || (info.gateActivityCount ?? 0) < 2) continue;
      const edge = sim.edges[eid];
      if (!edge || edge.kind !== 'gate') continue;
      const [a, b] = edgeEndpoints(edge);
      // Exterior endpoint is the one further from home
      const exterior = manhattan(a, sim.home.pos) >= manhattan(b, sim.home.pos) ? a : b;
      const dist = manhattan(pos, exterior);
      if (dist >= 1 && dist <= 3) {
        // Find an open square adjacent to the exterior endpoint to tighten the blockade
        const flankCandidates = getNeighbors(
          exterior,
          sim.params.boardWidth,
          sim.params.boardHeight
        ).filter((n) => {
          const eInfo = pm.edges[n.edgeId];
          return (
            (!eInfo || eInfo.kind === 'open' || eInfo.kind === 'destroyed') &&
            sim.isSquareAvailable(n.coord, agent.id)
          );
        });
        if (flankCandidates.length > 0) {
          flankCandidates.sort((u, v) => manhattan(pos, u.coord) - manhattan(pos, v.coord));
          const req = stepEnemyToward(sim, agent, flankCandidates[0].coord);
          if (req && req.kind === 'move') {
            agent.intention = 'Blockading exit';
            return req;
          }
        }
      }
    }
  }

  return undefined;
}

function stepEnemyToward(
  sim: Simulation,
  agent: Agent,
  goal: Coord
): AgentActionRequest | null {
  if (agent.location === 'home' || !agent.perceived) return null;
  const pos = agent.location;

  const pathRes = findEnemyPath(sim, agent, goal, agent.perceived);
  if (!pathRes.reachable || pathRes.path.length === 0) {
    agent.intention = 'Searching for a route';
    return null;
  }

  const next = pathRes.path[0];
  const eid = edgeIdBetween(pos, next);
  if (!eid) return null;

  // Enemy is standing right next to `eid` (already observed in updateObservations),
  // so check its physical state to decide move vs breach.
  const edge = sim.edges[eid];
  if (!edge) return null;

  if (edge.kind === 'wall') {
    markEdgeAttacked(sim, agent, eid);
    agent.intention = 'Breaching a wall';
    return { kind: 'attack_edge', agentId: agent.id, edgeId: eid };
  }

  if (edge.kind === 'gate') {
    if (edge.gateState === 'open' && !edge.gateClosing) {
      agent.intention = 'Tailgating through open gate';
      return { kind: 'move', agentId: agent.id, to: next, edgeId: eid };
    }
    markEdgeAttacked(sim, agent, eid);
    agent.intention = 'Breaching a gate';
    return { kind: 'attack_edge', agentId: agent.id, edgeId: eid };
  }

  // Open or destroyed edge
  if (agent.intention === 'Exploring' || !agent.intention) {
    agent.intention = agent.perceived.knowsHomeExact
      ? 'Advancing toward home'
      : 'Exploring an unknown passage';
  } else if (goal === sim.home.pos) {
    agent.intention = agent.perceived.knowsHomeExact
      ? 'Advancing toward home'
      : 'Exploring an unknown passage';
  }
  return { kind: 'move', agentId: agent.id, to: next, edgeId: eid };
}

function markEdgeAttacked(sim: Simulation, agent: Agent, edgeId: string): void {
  if (!agent.perceived) return;
  const local = agent.perceived.edges[edgeId];
  if (local) {
    local.lastAttackedTick = sim.tick;
  }
  if (sim.params.enemySharedKnowledge) {
    const shared = sim.sharedEnemyMap.edges[edgeId];
    if (shared) {
      shared.lastAttackedTick = sim.tick;
    }
  }
}

function getAdjacentOpponents(sim: Simulation, agent: Agent): Agent[] {
  if (agent.location === 'home') return [];
  const opponents: Agent[] = [];
  for (const n of getNeighbors(agent.location, sim.params.boardWidth, sim.params.boardHeight)) {
    const edge = sim.edges[n.edgeId];
    if (!edge || !isEdgeCurrentlyOpen(edge)) continue;
    const occ = sim.getOccupant(n.coord);
    if (occ && occ.faction !== agent.faction) {
      opponents.push(occ);
    }
  }
  // Focus fire on lowest-HP adjacent opponent, deterministic tie-break by id
  opponents.sort((a, b) => a.hp - b.hp || a.id - b.id);
  return opponents;
}

function findClosestKnownEnemy(
  sim: Simulation,
  refPos: Coord,
  maxDist = Infinity
): Coord | null {
  let best: Coord | null = null;
  let bestDist = maxDist + 1;
  for (const info of Object.values(sim.friendlyIntel.seenEnemies)) {
    if (sim.tick - info.tick > 35) continue;
    const d = manhattan(refPos, info);
    if (d < bestDist) {
      bestDist = d;
      best = { x: info.x, y: info.y };
    }
  }
  return best;
}

/**
 * Helper to verify inbounds when testing.
 */
export function isValidCoord(c: Coord, sim: Simulation): boolean {
  return inBounds(c, sim.params.boardWidth, sim.params.boardHeight);
}
