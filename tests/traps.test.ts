import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runAutonomousAI } from '../src/sim/ai.ts';
import { Simulation } from '../src/sim/engine.ts';
import { coordKey } from '../src/sim/grid.ts';
import { getLevelById } from '../src/sim/levels.ts';
import { findEnemyPath } from '../src/sim/pathfinding.ts';
import type { MazeConfig } from '../src/sim/types.ts';

describe('Milestone 6: Traps', () => {
  it('enforces placement rules: buildArea only, never on Home or Enemy Base, deduplicated', () => {
    const maze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [],
      traps: [
        { x: 7, y: 6 }, // valid
        { x: 7, y: 6 }, // duplicate
        { x: 7, y: 10 }, // invalid: shares square with Home
        { x: 7, y: 0 }, // invalid: outside buildArea & on Enemy Base
        { x: 0, y: 5 }, // invalid: outside buildArea
      ],
    };

    const sim = new Simulation({ maze, seed: 1, aiController: null });
    assert.deepEqual(Object.keys(sim.traps), [coordKey({ x: 7, y: 6 })]);
  });

  it('triggers on enemies only, applies damage, respects cooldown, and resets after cooldown', () => {
    const trapPos = { x: 7, y: 6 };
    const sim = new Simulation({
      maze: { homePos: { x: 7, y: 10 }, edges: [], traps: [trapPos] },
      level: {
        id: 'test-trap',
        name: 'Test Trap',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          trapDamage: 30,
          trapCooldown: 10,
        },
      },
      seed: 2,
      aiController: null,
    });

    // 1. Friendly standing on trap does NOT trigger it and takes no damage
    const f = sim.getAliveAgents('friendly')[0];
    f.location = { ...trapPos };
    sim.step();
    assert.equal(f.hp, 100);
    assert.equal(sim.metrics.trapTriggers, 0);

    // Move friendly away, place enemy on trap
    f.location = 'home';
    const e = sim.createAgent('enemy', trapPos);

    // 2. Enemy triggers trap on tick 2 -> 30 damage, cooldown until tick 12
    sim.step();
    assert.equal(e.hp, 70);
    assert.equal(sim.metrics.trapTriggers, 1);
    assert.equal(sim.metrics.trapDamageDealt, 30);

    // 3. During cooldown (ticks 3..11), trap does NOT re-trigger
    for (let i = 0; i < 9; i++) {
      sim.step();
    }
    assert.equal(e.hp, 70);
    assert.equal(sim.metrics.trapTriggers, 1);

    // 4. On tick 12 (readyTick), trap resets and triggers again!
    sim.step();
    assert.equal(e.hp, 40);
    assert.equal(sim.metrics.trapTriggers, 2);
  });

  it('enemies do not peek at unobserved traps, learn hazards on trigger, share them, and route around known traps', () => {
    const triggeredTrap = { x: 7, y: 6 };
    const hiddenTrap = { x: 11, y: 11 };
    const sim = new Simulation({
      maze: {
        homePos: { x: 7, y: 10 },
        edges: [],
        traps: [triggeredTrap, hiddenTrap],
      },
      level: {
        id: 'test-trap-knowledge',
        name: 'Test Trap Knowledge',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          initialEnemies: 0,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
          enemySharedKnowledge: true,
        },
      },
      seed: 3,
      aiController: runAutonomousAI,
    });

    // Before triggering, enemy at (7,5) heading to (7,10) routes straight through (7,6)
    const scout = sim.createAgent('enemy', { x: 7, y: 5 });
    const distantAlly = sim.createAgent('enemy', { x: 2, y: 1 });
    const beforePath = findEnemyPath(sim, scout, sim.home.pos, scout.perceived!);
    assert.equal(beforePath.path[0].x, 7);
    assert.equal(beforePath.path[0].y, 6);

    // Place a victim on (7,6) so it triggers in LOS of scout
    const victim = sim.createAgent('enemy', triggeredTrap);
    sim.step();

    const triggeredKey = coordKey(triggeredTrap);
    const hiddenKey = coordKey(hiddenTrap);

    assert.ok(victim.perceived?.hazards[triggeredKey], 'Victim should know triggered trap');
    assert.ok(scout.perceived?.hazards[triggeredKey], 'Observing ally should know triggered trap');
    assert.ok(
      distantAlly.perceived?.hazards[triggeredKey],
      'With shared knowledge, distant ally should learn observed hazard'
    );
    assert.equal(
      sim.sharedEnemyMap.hazards[hiddenKey],
      undefined,
      'Untriggered trap must NEVER leak into sharedEnemyMap'
    );

    // Now scout at (7,5) should route around the known hazard at (7,6)!
    scout.location = { x: 7, y: 5 };
    const afterPath = findEnemyPath(sim, scout, sim.home.pos, scout.perceived!);
    assert.equal(afterPath.reachable, true);
    assert.equal(
      afterPath.path.some((c) => c.x === 7 && c.y === 6),
      false,
      `Expected enemy to route around known trap (7,6), got ${JSON.stringify(afterPath.path)}`
    );
  });

  it('traps and cooldowns serialize deterministically mid-battle', () => {
    const level6 = getLevelById('level-6')!;
    const maze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [
        { orientation: 'v', x: 6, y: 6, kind: 'wall' },
        { orientation: 'v', x: 7, y: 6, kind: 'wall' },
      ],
      traps: [
        { x: 7, y: 6 },
        { x: 7, y: 7 },
      ],
    };

    const simA = new Simulation({ maze, level: level6, seed: 55, aiController: runAutonomousAI });
    for (let i = 0; i < 120; i++) simA.step();

    const snap = simA.serialize();
    const simB = Simulation.deserialize(snap, runAutonomousAI, true);

    simA.runToCompletion();
    simB.runToCompletion();

    assert.deepEqual(simA.metrics, simB.metrics);
    assert.deepEqual(simA.serialize(), simB.serialize());
  });
});
