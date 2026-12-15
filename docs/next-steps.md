# Wended — Handoff & Next Steps (Milestones 5–7)

## Current State (Through Milestone 4)

The core deterministic simulation, autonomous agents, automated benchmark harness, and playable Canvas 2D prototype are complete and verified (`npm test` passes 17/17 tests; `npm run bench` runs all 8 baseline layouts).

### Key Findings from Milestone 3 Benchmarks

1. **Initial enemy wave matters for open-field pressure:**
   With `initialEnemies: 0` and `firstEnemySpawnTick: 100` (10s), friendly agents walk 10 squares across an open field and begin capturing the enemy base before the first enemy spawns. Giving the opponent an initial numerically superior wave (`12 initial enemies, 10s spawn`) immediately produces the intended strategic dynamic:
   - **Open Field:** 0% win rate (surrounded and wiped out in ~46s)
   - **Sealed Fortress:** 0% win rate (cannot launch an offensive)
   - **Random Construction:** 0% win rate (~63s defeat)
   - **Single-Gate Fortress / Serpentine Maze:** 0% win rate (bottlenecked / delayed)
   - **Gate-Connected Loop:** 60% win rate (narrow choke + flanking gates + home recovery → counterattack)
2. **Gate-heavy balance to keep tuning:**
   Lowering `enemyGateBreachCost` from `12` to `6` caused enemies to actively breach fragile gates (`5.4` gates destroyed on average in Gate-Heavy Layout), bringing it in line with Gate-Connected Loop (`60%` vs `60%`). Milestone 5's **following + tailgating + shared knowledge** should further penalize gate spam as enemies exploit frequently opened gates.
3. **Collective intent containment:**
   Requiring zero enemies near home before transitioning `defend → muster` caused defenders to stall forever against continuous spawns. Allowing `muster` once immediate home threats are contained (`immediateHomeEnemies === 0` and defenders outnumber near-home enemies) unlocked realistic counterattacks.

## Next Milestones

### Milestone 5: Additional Intelligence (Information Erosion)
- **Following friendly agents (Section 12.1):** When an enemy observes a retreating/moving friendly agent, pursue its trail to discover shortcuts, gates, and routes to Home.
- **Deliberate gate tailgating (Section 12.2):** Enemies actively rush open gates they observe friendly agents using.
- **Enemy knowledge sharing (Section 12.3):** Wire `params.enemySharedKnowledge` so advanced levels propagate observed walls, gates, and breaches across enemy agents (originating strictly from real observations).
- **Smarter breaching & exit blockades:** Coordinate multiple enemies breaching the same weak gate/wall or blockading single-gate bottlenecks.
- **Level progression (Section 17):** Define the 10-level ladder introducing each capability progressively, plus mirrored/rotated benchmark checks (Section 26.2).

### Milestone 6: Traps
- Add the single square-based trap (cost `2`, enemy-only trigger, damage + cooldown, cannot share square with Home).
- Benchmark trap-enabled vs trap-free layouts to confirm traps reward architecture rather than replacing it.

### Milestone 7: Polish & PWA
- Audio feedback (placement clicks, gate slides, structural cracks, capture warnings).
- Visual polish (combat impact flashes, breach debris, smoother mobile touch edge-drawing).
- Diagnostics overlays (movement heatmaps, gate usage, retreat routes).
- Service worker, web manifest, and IndexedDB persistence for offline installable PWA.
