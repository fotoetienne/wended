# Wended

*The maze is the weapon.*

A minimalist autonomous strategy game where you construct a labyrinth of walls and gates to help a finite force of friendly agents defeat a numerically superior, continuously reinforcing enemy.

## Quickstart

Requires **Node.js 22.6+** (tested on Node 26; zero external npm dependencies).

```bash
npm test        # Run simulation primitive & AI unit tests
npm run bench   # Run Milestone 3 architecture benchmark suite
npm run dev     # Start visual prototype at http://127.0.0.1:4173
```

## Project Layout

```text
wended/
├── index.html               # Playable Canvas 2D prototype UI
├── styles.css               # Architectural-model minimalist styling
├── server.mjs               # Zero-dependency dev server (strips TS on the fly)
├── docs/
│   ├── design-spec.md       # Full v0.3 game design specification
│   └── next-steps.md        # Milestone 3 findings & Milestone 5–7 roadmap
├── src/
│   ├── sim/                 # Framework-independent deterministic simulation
│   │   ├── types.ts         # Core state, params, events, metrics
│   │   ├── rng.ts           # Seeded Mulberry32 PRNG & fair tie-breaking
│   │   ├── grid.ts          # Shared-edge grid, buildable checks, LOS raycast
│   │   ├── engine.ts        # 8-step deterministic tick engine & serialization
│   │   ├── pathfinding.ts   # Friendly full-map A* & enemy perceived-map A*
│   │   └── ai.ts            # Autonomous agents & friendly collective intent
│   ├── bench/               # Automated architecture benchmark suite
│   │   ├── layouts.ts       # 8 baseline layouts (Section 26.1)
│   │   └── run.ts           # Multi-seed controlled benchmark runner
│   └── ui/                  # Canvas 2D renderer & interactive editor/observer
│       ├── renderer.ts      # Interpolated Canvas 2D board renderer
│       ├── main.ts          # Build tools, battle controls, inspector
│       └── storage.ts       # localStorage maze persistence
└── tests/
    ├── primitives.test.ts   # Milestone 1 essential simulation tests (Section 27)
    └── ai.test.ts           # Milestone 2 knowledge isolation & determinism tests
```

## Status

- **Milestone 1 (Simulation primitives):** Complete (13/13 tests passing)
- **Milestone 2 (Autonomous agents):** Complete (4/4 tests passing)
- **Milestone 3 (Architecture benchmarks):** Complete (primary validation thesis verified)
- **Milestone 4 (Playable visual prototype):** Complete
- **Milestones 5–7 (Additional intelligence, traps, polish/PWA):** Planned — see [docs/next-steps.md](docs/next-steps.md)
