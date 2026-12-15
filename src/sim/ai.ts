import {
  coordKey,
  coordsEqual,
  edgeIdBetween,
  getNeighbors,
  hasLineOfSight,
  inBounds,
  isEdgeCurrentlyOpen,
  manhattan,
} from './grid.ts';
import { findEnemyPath, findFriendlyPath } from './pathfinding.ts';
import type { AgentActionRequest, Simulation } from './engine.ts';
import type { Agent, CollectiveIntent, Coord } from './types.ts';

const INTEL_EXPIRY_TICKS = 60;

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

  // Enemy observation -> per-agent perceived map
  for (const e of aliveEnemies) {
    if (e.location === 'home' || !e.perceived) continue;
    const pos = e.location;
    const pm = e.perceived;
    const posKey = coordKey(pos);
    const shouldFullScan =
      (sim.tick + e.id) % 5 === 0 || pm.observed[posKey] === undefined;
    pm.visited[posKey] = sim.tick;
    pm.observed[posKey] = sim.tick;

    // Directly observe all 4 edges adjacent to current square (always cheap & up-to-date)
    for (const n of getNeighbors(pos, W, H)) {
      const edge = sim.edges[n.edgeId];
      if (edge) {
        pm.edges[n.edgeId] = {
          kind: edge.kind,
          gateState: edge.kind === 'gate' ? edge.gateState : undefined,
          lastSeenTick: sim.tick,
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
              pm.edges[n.edgeId] = {
                kind: edge.kind,
                gateState: edge.kind === 'gate' ? edge.gateState : undefined,
                lastSeenTick: sim.tick,
              };
            }
          }
        }
      }
    }

    // Observe visible friendly agents
    for (const f of aliveFriendlies) {
      if (f.location === 'home') continue;
      if (hasLineOfSight(pos, f.location, sim.edges, r)) {
        pm.seenFriendlies[f.id] = { x: f.location.x, y: f.location.y, tick: sim.tick };
      }
    }
    // Prune stale enemy sightings of friendlies
    for (const [fidStr, info] of Object.entries(pm.seenFriendlies)) {
      if (sim.tick - info.tick > 30) {
        delete pm.seenFriendlies[Number(fidStr)];
      }
    }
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

  // 3. Defend own enemy base if occupied by friendly and nearby
  if (sim.enemyBase.occupiedByHostileId !== null && manhattan(pos, sim.enemyBase.pos) <= 7) {
    agent.intention = 'Defending enemy base';
    return stepEnemyToward(sim, agent, sim.enemyBase.pos);
  }

  // 4. Pursue closely seen friendly (within 2 squares) unless already very close to home
  if (manhattan(pos, sim.home.pos) > 2) {
    let closestFriendlyPos: Coord | null = null;
    let bestDist = 3;
    for (const info of Object.values(agent.perceived.seenFriendlies)) {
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

  // 5. Explore / navigate / breach toward general direction of friendly home
  const req = stepEnemyToward(sim, agent, sim.home.pos);
  return req;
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
    agent.intention = 'Breaching a wall';
    return { kind: 'attack_edge', agentId: agent.id, edgeId: eid };
  }

  if (edge.kind === 'gate') {
    if (edge.gateState === 'open' && !edge.gateClosing) {
      agent.intention = 'Tailgating through open gate';
      return { kind: 'move', agentId: agent.id, to: next, edgeId: eid };
    }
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
