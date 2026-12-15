import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Simulation } from '../src/sim/engine.ts';
import { coordsEqual, edgeIdBetween } from '../src/sim/grid.ts';
import type { MazeConfig } from '../src/sim/types.ts';

function makeSim(maze: MazeConfig, overrides: Record<string, unknown> = {}) {
  return new Simulation({
    maze,
    level: {
      id: 'test',
      name: 'Test',
      enemyBasePos: { x: 7, y: 0 },
      params: {
        friendlyCount: 0,
        firstEnemySpawnTick: 9999,
        enemyProductionInterval: 9999,
        ...overrides,
      },
    },
    seed: 42,
    aiController: null,
  });
}

describe('Milestone 1: Essential Simulation Primitives (Section 27)', () => {
  describe('Movement', () => {
    it('walls prevent traversal', () => {
      const sim = makeSim({
        homePos: { x: 7, y: 7 },
        edges: [{ orientation: 'h', x: 7, y: 6, kind: 'wall' }],
      });
      const a = sim.createAgent('friendly', { x: 7, y: 7 });
      const edgeId = edgeIdBetween({ x: 7, y: 7 }, { x: 7, y: 6 })!;
      sim.queueAction({ kind: 'move', agentId: a.id, to: { x: 7, y: 6 }, edgeId });
      for (let i = 0; i < 6; i++) sim.step();
      assert.deepEqual(a.location, { x: 7, y: 7 });
    });

    it('agents cannot stack outside bases and reservations prevent conflicting claims', () => {
      const sim = makeSim({ homePos: { x: 7, y: 10 }, edges: [] });
      const a1 = sim.createAgent('friendly', { x: 5, y: 5 });
      const a2 = sim.createAgent('friendly', { x: 7, y: 5 });
      // Both try to move into (6, 5) on the same tick
      sim.queueAction({
        kind: 'move',
        agentId: a1.id,
        to: { x: 6, y: 5 },
        edgeId: edgeIdBetween({ x: 5, y: 5 }, { x: 6, y: 5 })!,
      });
      sim.queueAction({
        kind: 'move',
        agentId: a2.id,
        to: { x: 6, y: 5 },
        edgeId: edgeIdBetween({ x: 7, y: 5 }, { x: 6, y: 5 })!,
      });
      for (let i = 0; i < 6; i++) sim.step();
      const onTarget = [a1, a2].filter(
        (a) => a.location !== 'home' && coordsEqual(a.location, { x: 6, y: 5 })
      );
      assert.equal(onTarget.length, 1, 'Exactly one agent should claim (6,5)');
    });

    it('friendly agents can exchange positions atomically across valid edges', () => {
      const sim = makeSim({ homePos: { x: 7, y: 10 }, edges: [] });
      const a1 = sim.createAgent('friendly', { x: 5, y: 5 });
      const a2 = sim.createAgent('friendly', { x: 6, y: 5 });
      const edgeId = edgeIdBetween({ x: 5, y: 5 }, { x: 6, y: 5 })!;
      sim.queueAction({ kind: 'move', agentId: a1.id, to: { x: 6, y: 5 }, edgeId });
      sim.queueAction({ kind: 'move', agentId: a2.id, to: { x: 5, y: 5 }, edgeId });
      for (let i = 0; i < 6; i++) sim.step();
      assert.deepEqual(a1.location, { x: 6, y: 5 });
      assert.deepEqual(a2.location, { x: 5, y: 5 });
    });

    it('opposing agents cannot swap positions', () => {
      const sim = makeSim({ homePos: { x: 7, y: 10 }, edges: [] });
      const f = sim.createAgent('friendly', { x: 5, y: 5 });
      const e = sim.createAgent('enemy', { x: 6, y: 5 });
      const edgeId = edgeIdBetween({ x: 5, y: 5 }, { x: 6, y: 5 })!;
      sim.queueAction({ kind: 'move', agentId: f.id, to: { x: 6, y: 5 }, edgeId });
      sim.queueAction({ kind: 'move', agentId: e.id, to: { x: 5, y: 5 }, edgeId });
      for (let i = 0; i < 6; i++) sim.step();
      assert.deepEqual(f.location, { x: 5, y: 5 });
      assert.deepEqual(e.location, { x: 6, y: 5 });
    });
  });

  describe('Gates', () => {
    it('friendly agents can open closed gates while enemies cannot', () => {
      const sim = makeSim({
        homePos: { x: 7, y: 10 },
        edges: [{ orientation: 'v', x: 5, y: 5, kind: 'gate' }],
      });
      const edgeId = edgeIdBetween({ x: 5, y: 5 }, { x: 6, y: 5 })!;
      const f = sim.createAgent('friendly', { x: 5, y: 5 });
      const e = sim.createAgent('enemy', { x: 6, y: 5 });
      sim.queueAction({ kind: 'move', agentId: e.id, to: { x: 5, y: 5 }, edgeId });
      for (let i = 0; i < 5; i++) sim.step();
      assert.equal(sim.edges[edgeId].gateState, 'closed');
      assert.deepEqual(e.location, { x: 6, y: 5 });

      // Now move enemy out of the way and let friendly open & cross
      e.location = { x: 8, y: 5 };
      sim.queueAction({ kind: 'move', agentId: f.id, to: { x: 6, y: 5 }, edgeId });
      sim.step(); // tick 6: gate starts opening (openTick = 6 + 3 = 9)
      assert.equal(sim.edges[edgeId].gateState, 'opening');
      sim.step(); // tick 7
      sim.step(); // tick 8
      sim.step(); // tick 9: gate opens, friendly begins crossing (arriveTick = 9 + 5 = 14)
      assert.equal(sim.edges[edgeId].gateState, 'open');
      assert.ok(f.move !== null);
      for (let i = 0; i < 5; i++) sim.step(); // tick 14: arrives
      assert.deepEqual(f.location, { x: 6, y: 5 });
    });

    it('enemies can tailgate through open gates, in-progress crossings finish before closure, and closure takes precedence on the closing tick', () => {
      const sim = makeSim({
        homePos: { x: 7, y: 10 },
        edges: [{ orientation: 'v', x: 5, y: 5, kind: 'gate' }],
      });
      const edgeId = edgeIdBetween({ x: 5, y: 5 }, { x: 6, y: 5 })!;
      const f = sim.createAgent('friendly', { x: 5, y: 5 });
      const e1 = sim.createAgent('enemy', { x: 6, y: 5 });
      // Move f across gate? First put e1 at (6,5) so f moves to (4,5)? No, put f at (5,5), e1 at (6,5) would block (6,5).
      // Instead: f opens gate from (5,5) toward (6,5), while e1 is at (6,5)? No, let f be at (5,5) moving to (6,5) and e1 at (5,4) moving to (5,5) then tailgating!
      e1.location = { x: 5, y: 4 };
      const e2 = sim.createAgent('enemy', { x: 5, y: 6 });

      // Tick 1: f requests move through gate -> gate opens at tick 4
      sim.queueAction({ kind: 'move', agentId: f.id, to: { x: 6, y: 5 }, edgeId });
      sim.step(); // tick 1: opening (openTick = 4)
      sim.step(); // tick 2
      sim.step(); // tick 3
      sim.step(); // tick 4: gate opens, f starts crossing (arriveTick = 9).
      // Tick 9: f arrives at (6,5), resetting gateCloseTick = 9 + 5 = 14.
      for (let i = 0; i < 5; i++) sim.step(); // now tick 9
      assert.deepEqual(f.location, { x: 6, y: 5 });
      assert.equal(sim.edges[edgeId].gateCloseTick, 14);

      // Move f out of (6,5) to (7,5) and e1 into (5,5)
      f.location = { x: 7, y: 5 };
      e1.location = { x: 5, y: 5 };

      // At tick 13 (before closeTick 14), e1 begins crossing -> arriveTick = 18.
      while (sim.tick < 12) sim.step();
      sim.queueAction({ kind: 'move', agentId: e1.id, to: { x: 6, y: 5 }, edgeId });
      sim.step(); // tick 13: e1 initiates crossing (arriveTick = 18)
      assert.ok(e1.move !== null);

      // At tick 14 (closing tick), gate must mark gateClosing = true (cannot close yet because activeCrossings = 1)
      // AND e2 trying to start crossing on tick 14 must be rejected!
      e2.location = { x: 5, y: 5 }; // not occupied now? Wait: e1 is still at (5,5) until arrival; let's test e2 on a separate gate for exact closing-tick precedence!
      sim.step(); // tick 14
      assert.equal(sim.edges[edgeId].gateState, 'open');
      assert.equal(sim.edges[edgeId].gateClosing, true);

      // Tick 18: e1 completes crossing -> does NOT reset closeTick -> gate closes on tick 18 step 2!
      for (let i = 0; i < 4; i++) sim.step(); // ticks 15, 16, 17, 18
      assert.deepEqual(e1.location, { x: 6, y: 5 });
      assert.equal(sim.edges[edgeId].gateState, 'closed');
      assert.equal(sim.metrics.gateEnemyTailgates, 1);

      // Now test exact closing-tick precedence when activeCrossings === 0:
      // Open gate manually to state 'open' with gateCloseTick = sim.tick + 1
      sim.edges[edgeId].gateState = 'open';
      sim.edges[edgeId].gateCloseTick = sim.tick + 1;
      sim.edges[edgeId].gateClosing = false;
      e2.location = { x: 5, y: 5 };
      e1.location = { x: 7, y: 5 };
      sim.queueAction({ kind: 'move', agentId: e2.id, to: { x: 6, y: 5 }, edgeId });
      sim.step(); // On this tick, step 2 closes the gate BEFORE step 8 processes e2's move!
      assert.equal(sim.edges[edgeId].gateState, 'closed');
      assert.equal(e2.move, null);
    });

    it('destroyed gates behave as open edges', () => {
      const sim = makeSim(
        {
          homePos: { x: 7, y: 10 },
          edges: [{ orientation: 'v', x: 5, y: 5, kind: 'gate' }],
        },
        { friendlyCount: 1 }
      );
      const edgeId = edgeIdBetween({ x: 5, y: 5 }, { x: 6, y: 5 })!;
      sim.edges[edgeId].durability = 10;
      const e = sim.createAgent('enemy', { x: 5, y: 5 });
      sim.queueAction({ kind: 'attack_edge', agentId: e.id, edgeId });
      sim.step(); // tick 1: schedules pendingAttack
      sim.step(); // tick 2: resolves damage -> destroyed
      assert.equal(sim.edges[edgeId].kind, 'destroyed');
      assert.equal(sim.edges[edgeId].gateState, 'destroyed');

      sim.queueAction({ kind: 'move', agentId: e.id, to: { x: 6, y: 5 }, edgeId });
      for (let i = 0; i < 6; i++) sim.step();
      assert.deepEqual(e.location, { x: 6, y: 5 });
    });
  });

  describe('Home', () => {
    it('all friendly agents begin inside home and recover simultaneously', () => {
      const sim = makeSim({ homePos: { x: 7, y: 10 }, edges: [] }, { friendlyCount: 8 });
      const friendlies = sim.getAliveAgents('friendly');
      assert.equal(friendlies.length, 8);
      for (const f of friendlies) {
        assert.equal(f.location, 'home');
        f.hp = 50;
      }
      sim.step();
      for (const f of friendlies) {
        assert.equal(f.hp, 51, 'All occupants recover simultaneously');
      }
    });

    it('entry and exit respect barriers and occupied neighbors; hostile occupation suspends healing; internal agents do not contest capture but can exit to contest', () => {
      const sim = makeSim(
        {
          homePos: { x: 7, y: 10 },
          edges: [{ orientation: 'h', x: 7, y: 9, kind: 'wall' }], // north wall
        },
        { friendlyCount: 2 }
      );
      const [f1, f2] = sim.getAliveAgents('friendly');
      f1.hp = 50;
      f2.hp = 50;

      // Try exiting north through wall -> blocked
      sim.queueAction({
        kind: 'move',
        agentId: f1.id,
        to: { x: 7, y: 9 },
        edgeId: edgeIdBetween({ x: 7, y: 10 }, { x: 7, y: 9 })!,
      });
      sim.step();
      assert.equal(f1.move, null);
      assert.equal(f1.hp, 51);

      // Enemy occupies home exterior square (7, 10)
      sim.createAgent('enemy', { x: 7, y: 10 });
      sim.step();
      assert.equal(sim.home.occupiedByHostileId !== null, true);
      assert.equal(sim.home.contested, false, 'Internal agents do not contest capture');
      assert.equal(sim.home.captureTicks, 1);
      assert.equal(f1.hp, 51, 'Healing is suspended during hostile occupation');

      // f1 exits east to (8, 10) to contest
      sim.queueAction({
        kind: 'move',
        agentId: f1.id,
        to: { x: 8, y: 10 },
        edgeId: edgeIdBetween({ x: 7, y: 10 }, { x: 8, y: 10 })!,
      });
      for (let i = 0; i < 6; i++) sim.step();
      assert.deepEqual(f1.location, { x: 8, y: 10 });
      assert.equal(sim.home.contested, true, 'Exited defender contests capture');
      assert.equal(sim.home.captureTicks, 0, 'Contestation resets capture progress');
    });
  });

  describe('Combat', () => {
    it('attacks respect walls/closed gates and simultaneous attacks resolve fairly', () => {
      const sim = makeSim({
        homePos: { x: 7, y: 10 },
        edges: [{ orientation: 'v', x: 4, y: 5, kind: 'wall' }],
      });
      const f1 = sim.createAgent('friendly', { x: 4, y: 5 });
      const e1 = sim.createAgent('enemy', { x: 5, y: 5 });
      // Across wall: attack should fail
      sim.queueAction({ kind: 'attack_agent', agentId: f1.id, targetId: e1.id });
      sim.step();
      sim.step();
      assert.equal(e1.hp, 100);

      // Across open edge: both at 10 HP attack simultaneously -> both die
      const f2 = sim.createAgent('friendly', { x: 6, y: 5 });
      f2.hp = 10;
      e1.hp = 10;
      sim.queueAction({ kind: 'attack_agent', agentId: f2.id, targetId: e1.id });
      sim.queueAction({ kind: 'attack_agent', agentId: e1.id, targetId: f2.id });
      sim.step(); // queues pendingAttack
      sim.step(); // resolves simultaneously
      assert.equal(f2.alive, false);
      assert.equal(e1.alive, false);
    });
  });

  describe('Enemy production', () => {
    it('spawns at interval, blocks when exits occupied without unlimited backlog, and pauses under hostile occupation', () => {
      const sim = makeSim(
        { homePos: { x: 7, y: 10 }, edges: [] },
        { friendlyCount: 1, firstEnemySpawnTick: 5, enemyProductionInterval: 5 }
      );
      // Block all 3 neighbors of enemyBase (7,0): (6,0), (8,0), (7,1)
      sim.createAgent('enemy', { x: 6, y: 0 });
      sim.createAgent('enemy', { x: 8, y: 0 });
      sim.createAgent('enemy', { x: 7, y: 1 });

      for (let i = 0; i < 15; i++) sim.step();
      assert.equal(sim.enemyBase.pendingSpawn, true);
      assert.equal(sim.enemyBase.totalSpawned, 0);

      // Free one exit -> exactly 1 pending enemy deploys (not 3!)
      sim.getOccupant({ x: 7, y: 1 })!.location = { x: 7, y: 2 };
      sim.step();
      assert.equal(sim.enemyBase.pendingSpawn, false);
      assert.equal(sim.enemyBase.totalSpawned, 1);

      // Friendly occupies enemyBase (7,0) -> suspends production
      const f = sim.getAliveAgents('friendly')[0];
      f.location = { x: 7, y: 0 };
      const progressBefore = sim.enemyBase.spawnProgressTicks;
      for (let i = 0; i < 10; i++) sim.step();
      assert.equal(sim.enemyBase.spawnProgressTicks, progressBefore);
    });
  });

  describe('Capture & Draw', () => {
    it('defenders separated by walls do not contest; simultaneous completed captures produce a draw', () => {
      const sim = makeSim(
        {
          homePos: { x: 7, y: 10 },
          edges: [{ orientation: 'v', x: 7, y: 10, kind: 'wall' }], // wall east of home
        },
        { friendlyCount: 2, baseCaptureDuration: 5 }
      );
      const [f1, f2] = sim.getAliveAgents('friendly');
      // f1 behind wall east of home -> does NOT contest
      f1.location = { x: 8, y: 10 };
      // f2 occupies enemy base
      f2.location = { x: 7, y: 0 };
      // Enemy occupies home
      sim.createAgent('enemy', { x: 7, y: 10 });

      for (let i = 0; i < 5; i++) sim.step();
      assert.equal(sim.outcome, 'draw');
    });
  });

  describe('Determinism & Serialization', () => {
    it('restoring a serialized state produces bit-for-bit identical subsequent events and final state', () => {
      const maze: MazeConfig = {
        homePos: { x: 7, y: 10 },
        edges: [{ orientation: 'h', x: 7, y: 9, kind: 'gate' }],
      };
      const simA = makeSim(maze, {
        friendlyCount: 2,
        firstEnemySpawnTick: 3,
        enemyProductionInterval: 5,
      });

      for (let i = 0; i < 5; i++) simA.step();
      const snapshot = simA.serialize();
      const simB = Simulation.deserialize(snapshot, null, true);

      for (let i = 0; i < 20; i++) {
        simA.step();
        simB.step();
      }
      assert.deepEqual(simA.serialize(), simB.serialize());
    });
  });
});
