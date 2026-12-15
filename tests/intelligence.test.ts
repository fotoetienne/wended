import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BENCHMARK_LAYOUTS } from '../src/bench/layouts.ts';
import { runAutonomousAI } from '../src/sim/ai.ts';
import { Simulation } from '../src/sim/engine.ts';
import { makeEdgeId } from '../src/sim/grid.ts';
import { getLevelById, PROGRESSION_LEVELS } from '../src/sim/levels.ts';
import { findEnemyPath } from '../src/sim/pathfinding.ts';
import type { MazeConfig } from '../src/sim/types.ts';

describe('Milestone 5: Additional Intelligence & Information Erosion', () => {
  it('12.1: enemies follow observed friendly trails and never peek through walls', () => {
    // Wall separating column 4 from column 5 at y=4..6; friendly walks east from (6,5) to (9,5) toward a gate at h:9,5
    const maze: MazeConfig = {
      homePos: { x: 9, y: 10 },
      edges: [
        { orientation: 'v', x: 4, y: 4, kind: 'wall' },
        { orientation: 'v', x: 4, y: 5, kind: 'wall' },
        { orientation: 'v', x: 4, y: 6, kind: 'wall' },
        { orientation: 'h', x: 9, y: 5, kind: 'gate' },
      ],
    };

    const sim = new Simulation({
      maze,
      level: {
        id: 'test-follow',
        name: 'Test Follow',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          enemyFollowing: true,
          enemyTailgating: false,
          enemySharedKnowledge: false,
        },
      },
      seed: 42,
      aiController: runAutonomousAI,
    });

    // Place friendly at (6,5) retreating toward home at (9,10)
    const f = sim.getAliveAgents('friendly')[0];
    f.location = { x: 6, y: 5 };
    f.hp = 25;
    f.retreating = true;

    // Enemy A has clear LOS to friendly from (6,3)
    const enemyVisible = sim.createAgent('enemy', { x: 6, y: 3 });
    // Enemy B is behind the opaque wall at (3,5) with no LOS to friendly
    const enemyHidden = sim.createAgent('enemy', { x: 3, y: 5 });

    let sawFollowingIntention = false;
    let enemyMovedEastAlongTrail = false;

    for (let t = 0; t < 20; t++) {
      sim.step();
      if (enemyVisible.intention === 'Following a friendly agent') {
        sawFollowingIntention = true;
      }
      if (enemyVisible.location !== 'home' && enemyVisible.location.x > 6) {
        enemyMovedEastAlongTrail = true;
      }
      // Enemy behind wall must NEVER have observed friendly's trail while blocked by wall
      if (t < 3) {
        assert.equal(
          enemyHidden.perceived?.friendlyTrails[f.id],
          undefined,
          'Enemy blocked by opaque wall must not observe friendly trail'
        );
      }
    }

    assert.equal(sawFollowingIntention, true, 'Visible enemy should enter following intention');
    assert.ok(
      (enemyVisible.perceived?.friendlyTrails[f.id]?.length ?? 0) >= 1,
      'Visible enemy should record observed friendly trail'
    );
    assert.equal(
      enemyMovedEastAlongTrail,
      true,
      'Following enemy should pursue friendly trail eastward toward shortcut/gate'
    );
  });

  it('12.2: enemy deliberately tailgates through an open gate it observes', () => {
    const gateId = makeEdgeId('h', 7, 6);
    const maze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [
        { orientation: 'h', x: 6, y: 6, kind: 'wall' },
        { orientation: 'h', x: 7, y: 6, kind: 'gate' },
        { orientation: 'h', x: 8, y: 6, kind: 'wall' },
      ],
    };

    const sim = new Simulation({
      maze,
      level: {
        id: 'test-tailgate',
        name: 'Test Tailgate',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          enemyTailgating: true,
          enemyFollowing: false,
        },
      },
      seed: 10,
      aiController: runAutonomousAI,
    });

    // Put friendly just south of the gate so it opens and steps south, leaving gate open
    const f = sim.getAliveAgents('friendly')[0];
    f.location = { x: 7, y: 8 };
    f.hp = 20;
    f.retreating = true;

    // Open the gate physically (simulating friendly just passed through it)
    const gate = sim.edges[gateId];
    gate.gateState = 'open';
    gate.gateCloseTick = 12;

    // Place enemy 1 square north of the gate at (7,5) so it sees the open gate at (7,6)-(7,7)
    const enemy = sim.createAgent('enemy', { x: 7, y: 5 });

    for (let t = 0; t < 20; t++) {
      sim.step();
    }

    assert.ok(
      sim.metrics.gateEnemyTailgates >= 1,
      `Expected enemy to tailgate through open gate, got ${sim.metrics.gateEnemyTailgates}`
    );
    assert.ok(
      enemy.location !== 'home' && enemy.location.y >= 7,
      'Enemy should have crossed south through the open gate'
    );
  });

  it('12.2: enemy records gate location even if gate closes before tailgating succeeds', () => {
    const gateId = makeEdgeId('h', 7, 7);
    const maze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [
        { orientation: 'h', x: 6, y: 7, kind: 'wall' },
        { orientation: 'h', x: 7, y: 7, kind: 'gate' },
        { orientation: 'h', x: 8, y: 7, kind: 'wall' },
      ],
    };

    const sim = new Simulation({
      maze,
      level: {
        id: 'test-tailgate-close',
        name: 'Test Gate Memory',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          enemyTailgating: true,
          enemyMemory: true,
        },
      },
      seed: 12,
      aiController: runAutonomousAI,
    });

    // Gate is open for only 2 ticks, too brief for enemy 1 square away at (7,6) to cross (move takes 5 ticks)
    const gate = sim.edges[gateId];
    gate.gateState = 'open';
    gate.gateCloseTick = 2;

    const enemy = sim.createAgent('enemy', { x: 7, y: 6 });

    let rushedGate = false;
    for (let t = 0; t < 10; t++) {
      sim.step();
      if (enemy.intention === 'Rushing open gate') {
        rushedGate = true;
      }
    }

    assert.equal(rushedGate, true, 'Enemy should rush toward observed open gate');
    assert.equal(gate.gateState, 'closed', 'Gate should have closed before arrival');
    assert.equal(
      enemy.perceived?.edges[gateId]?.kind,
      'gate',
      'Enemy must still remember the gate exists even after it closes'
    );
  });

  it('12.3: enemySharedKnowledge propagates real observations only and never leaks unobserved edges', () => {
    const observedWallId = makeEdgeId('h', 4, 4);
    const unobservedWallId = makeEdgeId('h', 11, 11);
    const maze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [
        { orientation: 'h', x: 4, y: 4, kind: 'wall' },
        { orientation: 'h', x: 11, y: 11, kind: 'wall' },
      ],
    };

    // Case 1: enemySharedKnowledge = false -> Enemy B does NOT learn Enemy A's wall
    const simIsolated = new Simulation({
      maze,
      level: {
        id: 'test-isolated',
        name: 'Isolated',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          enemySharedKnowledge: false,
        },
      },
      seed: 1,
      aiController: runAutonomousAI,
    });
    const isoA = simIsolated.createAgent('enemy', { x: 4, y: 4 });
    const isoB = simIsolated.createAgent('enemy', { x: 12, y: 1 });
    simIsolated.step();

    assert.equal(isoA.perceived?.edges[observedWallId]?.kind, 'wall');
    assert.equal(
      isoB.perceived?.edges[observedWallId],
      undefined,
      'Without shared knowledge, distant enemy must not know about ally-observed wall'
    );

    // Case 2: enemySharedKnowledge = true -> Enemy B learns observed wall, NOT unobserved wall
    const simShared = new Simulation({
      maze,
      level: {
        id: 'test-shared',
        name: 'Shared',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          enemySharedKnowledge: true,
        },
      },
      seed: 1,
      aiController: runAutonomousAI,
    });
    const shA = simShared.createAgent('enemy', { x: 4, y: 4 });
    const shB = simShared.createAgent('enemy', { x: 12, y: 1 });
    simShared.step();

    assert.equal(
      shB.perceived?.edges[observedWallId]?.kind,
      'wall',
      'With shared knowledge, distant enemy should learn ally-observed wall'
    );
    assert.equal(
      shB.perceived?.edges[observedWallId]?.observedByAgentId,
      shA.id,
      'Shared observation must preserve originating enemy observer ID'
    );
    assert.equal(
      simShared.sharedEnemyMap.edges[unobservedWallId],
      undefined,
      'Unobserved wall must NEVER appear in sharedEnemyMap'
    );
    assert.equal(
      shB.perceived?.edges[unobservedWallId],
      undefined,
      'Unobserved wall must NEVER appear in any enemy perceived map'
    );
  });

  it('smarter breaching converges on damaged/fragile gates', () => {
    const intactGateId = makeEdgeId('h', 6, 6);
    const damagedGateId = makeEdgeId('h', 8, 6);
    const maze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [
        { orientation: 'h', x: 5, y: 6, kind: 'wall' },
        { orientation: 'h', x: 6, y: 6, kind: 'gate' },
        { orientation: 'h', x: 7, y: 6, kind: 'wall' },
        { orientation: 'h', x: 8, y: 6, kind: 'gate' },
        { orientation: 'h', x: 9, y: 6, kind: 'wall' },
      ],
    };

    const sim = new Simulation({
      maze,
      level: {
        id: 'test-breach',
        name: 'Test Breach',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 0,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          enemySmartBreaching: true,
        },
      },
      seed: 5,
      aiController: runAutonomousAI,
    });

    // Damage the east gate to 20/60 HP
    sim.edges[damagedGateId].durability = 20;

    // Place enemy equidistant from both gates at (7,5), give it perceived knowledge of the barrier
    const enemy = sim.createAgent('enemy', { x: 7, y: 5 });
    const pm = enemy.perceived!;
    for (const x of [5, 7, 9]) {
      pm.edges[makeEdgeId('h', x, 6)] = { kind: 'wall', lastSeenTick: 0, durabilityRatio: 1 };
    }
    pm.edges[intactGateId] = {
      kind: 'gate',
      gateState: 'closed',
      lastSeenTick: 0,
      durabilityRatio: 1.0,
    };
    pm.edges[damagedGateId] = {
      kind: 'gate',
      gateState: 'closed',
      lastSeenTick: 0,
      durabilityRatio: 20 / 60,
      lastAttackedTick: 0,
    };

    const path = findEnemyPath(sim, enemy, sim.home.pos, pm);
    assert.equal(path.reachable, true);
    const crossedDamagedGate = path.path.some((c) => c.x === 8 && c.y === 7);
    const crossedIntactGate = path.path.some((c) => c.x === 6 && c.y === 7);
    assert.equal(
      crossedDamagedGate,
      true,
      `Expected smart-breaching enemy to route through damaged gate (8,7), got ${JSON.stringify(path.path)}`
    );
    assert.equal(crossedIntactGate, false);
  });

  it('exit blockade holds position adjacent to frequently used gate on cooldown', () => {
    const gateId = makeEdgeId('h', 7, 7);
    const maze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [
        { orientation: 'h', x: 6, y: 7, kind: 'wall' },
        { orientation: 'h', x: 7, y: 7, kind: 'gate' },
        { orientation: 'h', x: 8, y: 7, kind: 'wall' },
      ],
    };

    const sim = new Simulation({
      maze,
      level: {
        id: 'test-blockade',
        name: 'Test Blockade',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          enemyExitBlockade: true,
        },
      },
      seed: 3,
      aiController: runAutonomousAI,
    });

    const enemy = sim.createAgent('enemy', { x: 7, y: 7 });
    enemy.nextAttackTick = 20; // on attack cooldown
    enemy.perceived!.edges[gateId] = {
      kind: 'gate',
      gateState: 'closed',
      lastSeenTick: 0,
      gateActivityCount: 3,
    };

    sim.step();
    assert.equal(enemy.intention, 'Blockading exit');
    assert.deepEqual(enemy.location, { x: 7, y: 7 });
  });

  it('shared knowledge & full Milestone 5 AI remain deterministic across mid-battle serialization', () => {
    const level6 = getLevelById('level-6')!;
    const layout = BENCHMARK_LAYOUTS.find((l) => l.id === 'gate-connected-loop')!;

    const simA = new Simulation({
      maze: layout.maze,
      level: level6,
      seed: 77,
      aiController: runAutonomousAI,
    });
    for (let i = 0; i < 180; i++) simA.step();

    const snapshot = simA.serialize();
    const simB = Simulation.deserialize(snapshot, runAutonomousAI, true);

    simA.runToCompletion();
    simB.runToCompletion();

    assert.deepEqual(simA.metrics, simB.metrics);
    assert.deepEqual(simA.serialize(), simB.serialize());
  });

  it('Section 26.5: gate-heavy layout does not dominate against smarter Milestone 5 enemies', () => {
    const level4 = getLevelById('level-4')!;
    const level6 = getLevelById('level-6')!;
    const gateHeavy = BENCHMARK_LAYOUTS.find((l) => l.id === 'gate-heavy')!;
    const gateLoop = BENCHMARK_LAYOUTS.find((l) => l.id === 'gate-connected-loop')!;
    const seeds = [1, 2, 3, 4, 5];

    let l4HeavyWins = 0;
    let l4HeavyGatesBroken = 0;
    let l4LoopWins = 0;

    let l6HeavyWins = 0;
    let l6HeavyGatesBroken = 0;

    for (const seed of seeds) {
      const simL4Heavy = new Simulation({
        maze: gateHeavy.maze,
        level: level4,
        seed,
        aiController: runAutonomousAI,
        recordEvents: false,
      });
      simL4Heavy.runToCompletion();
      if (simL4Heavy.outcome === 'victory') l4HeavyWins++;
      l4HeavyGatesBroken += simL4Heavy.metrics.gatesDestroyed;

      const simL4Loop = new Simulation({
        maze: gateLoop.maze,
        level: level4,
        seed,
        aiController: runAutonomousAI,
        recordEvents: false,
      });
      simL4Loop.runToCompletion();
      if (simL4Loop.outcome === 'victory') l4LoopWins++;

      const simL6Heavy = new Simulation({
        maze: gateHeavy.maze,
        level: level6,
        seed,
        aiController: runAutonomousAI,
        recordEvents: false,
      });
      simL6Heavy.runToCompletion();
      if (simL6Heavy.outcome === 'victory') l6HeavyWins++;
      l6HeavyGatesBroken += simL6Heavy.metrics.gatesDestroyed;
    }

    assert.ok(
      l4HeavyGatesBroken / seeds.length >= 6,
      `Level 4 smart breaching should shred Gate-Heavy Layout gates (avg broken: ${l4HeavyGatesBroken / seeds.length})`
    );
    assert.ok(
      l4HeavyWins < l4LoopWins,
      `Gate-Heavy Layout (${l4HeavyWins}/5 wins) must not beat Gate-Connected Loop (${l4LoopWins}/5 wins) against Level 4 smart breaching`
    );
    assert.ok(
      l6HeavyGatesBroken / seeds.length >= 5,
      `Level 6 enemies should heavily breach Gate-Heavy Layout (avg broken: ${l6HeavyGatesBroken / seeds.length})`
    );
    assert.ok(
      l6HeavyWins / seeds.length <= 0.4,
      `Gate-Heavy Layout (${l6HeavyWins}/5 wins) must not dominate against Level 6 enemies`
    );
  });

  it('Section 17: 10-level progression ladder is complete and runs cleanly', () => {
    assert.equal(PROGRESSION_LEVELS.length, 10);
    const ids = new Set(PROGRESSION_LEVELS.map((l) => l.id));
    assert.equal(ids.size, 10);

    // Level 9 uses a different enemy approach direction
    const level9 = getLevelById('level-9')!;
    assert.notDeepEqual(level9.enemyBasePos, { x: 7, y: 0 });

    // Smoke-test running 50 ticks on each level
    const layout = BENCHMARK_LAYOUTS.find((l) => l.id === 'gate-connected-loop')!;
    for (const level of PROGRESSION_LEVELS) {
      const sim = new Simulation({
        maze: layout.maze,
        level,
        seed: 1,
        aiController: runAutonomousAI,
        recordEvents: false,
      });
      for (let t = 0; t < 50 && sim.outcome === 'ongoing'; t++) {
        sim.step();
      }
      assert.ok(sim.tick > 0);
    }
  });
});
