import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runAutonomousAI } from '../src/sim/ai.ts';
import { Simulation } from '../src/sim/engine.ts';
import { findEnemyPath } from '../src/sim/pathfinding.ts';
import type { MazeConfig } from '../src/sim/types.ts';

describe('Milestone 2: Autonomous Agents & Knowledge Rules', () => {
  it('enemies cannot navigate using undiscovered map information', () => {
    // Build a huge wall barrier across row y=5..6 that the enemy at (7,0) cannot see yet
    const edges = [];
    for (let x = 2; x <= 12; x++) {
      edges.push({ orientation: 'h' as const, x, y: 6, kind: 'wall' as const });
    }
    const sim = new Simulation({
      maze: { homePos: { x: 7, y: 10 }, edges },
      seed: 1,
      aiController: runAutonomousAI,
    });
    const enemy = sim.createAgent('enemy', { x: 7, y: 1 });
    // Before seeing the wall at y=6 (distance 5 > visionRadius 4), enemy path should go straight south through (7,6)->(7,7)
    const res = findEnemyPath(sim, enemy, sim.home.pos, enemy.perceived!);
    assert.equal(res.reachable, true);
    assert.equal(res.path[0].x, 7);
    assert.equal(res.path[0].y, 2);
    // And total cost should reflect unknown edges (no 60-cost wall penalty yet!)
    assert.ok(res.cost < 20, `Expected cost < 20 without peeking at unseen wall, got ${res.cost}`);
  });

  it('injured friendly retreats home and recovers to >= 90 HP before re-emerging', () => {
    const sim = new Simulation({
      maze: { homePos: { x: 7, y: 10 }, edges: [] },
      level: {
        id: 'test',
        name: 'Test',
        enemyBasePos: { x: 7, y: 0 },
        params: {
          friendlyCount: 1,
          firstEnemySpawnTick: 9999,
          enemyProductionInterval: 9999,
        },
      },
      seed: 7,
      aiController: runAutonomousAI,
    });
    const f = sim.getAliveAgents('friendly')[0];
    f.location = { x: 7, y: 8 };
    f.hp = 25; // below retreat threshold (30)

    let enteredHome = false;
    let exitedAfterRecovery = false;
    for (let i = 0; i < 150; i++) {
      sim.step();
      if (f.location === 'home') {
        enteredHome = true;
      }
      if (enteredHome && f.location !== 'home') {
        assert.ok(f.hp >= 90, `Agent exited home early at ${f.hp} HP`);
        exitedAfterRecovery = true;
        break;
      }
    }
    assert.equal(enteredHome, true, 'Injured agent should retreat into home');
    assert.equal(exitedAfterRecovery, true, 'Agent should re-emerge once recovered');
  });

  it('sealed fortress cannot produce victory', () => {
    const sealedMaze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [
        { orientation: 'h', x: 7, y: 9, kind: 'wall' },
        { orientation: 'h', x: 7, y: 10, kind: 'wall' },
        { orientation: 'v', x: 6, y: 10, kind: 'wall' },
        { orientation: 'v', x: 7, y: 10, kind: 'wall' },
      ],
    };
    const sim = new Simulation({
      maze: sealedMaze,
      seed: 11,
      aiController: runAutonomousAI,
    });
    const outcome = sim.runToCompletion();
    assert.equal(outcome, 'defeat', 'Sealed fortress must not win');
  });

  it('full autonomous battle is deterministic and survives mid-battle serialization', () => {
    const maze: MazeConfig = {
      homePos: { x: 7, y: 10 },
      edges: [
        { orientation: 'h', x: 6, y: 8, kind: 'wall' },
        { orientation: 'h', x: 7, y: 8, kind: 'gate' },
        { orientation: 'h', x: 8, y: 8, kind: 'wall' },
      ],
    };
    const simA = new Simulation({ maze, seed: 123, aiController: runAutonomousAI });
    const simB = new Simulation({ maze, seed: 123, aiController: runAutonomousAI });

    for (let i = 0; i < 200; i++) {
      simA.step();
      simB.step();
    }
    const snap = simA.serialize();
    const simC = Simulation.deserialize(snap, runAutonomousAI, true);

    simA.runToCompletion();
    simB.runToCompletion();
    simC.runToCompletion();

    assert.deepEqual(simA.metrics, simB.metrics);
    assert.deepEqual(simA.serialize(), simC.serialize());
  });
});
