import { runAutonomousAI } from '../sim/ai.ts';
import { Simulation } from '../sim/engine.ts';
import { getLevelById, PROGRESSION_LEVELS } from '../sim/levels.ts';
import type { BattleMetrics, LevelConfig } from '../sim/types.ts';
import { DEFAULT_LEVEL, DEFAULT_SIM_PARAMS } from '../sim/types.ts';
import { BENCHMARK_LAYOUTS } from './layouts.ts';

export interface BenchmarkSummary {
  layoutId: string;
  layoutName: string;
  allowanceUsed: number;
  runs: number;
  winRate: number;
  avgDurationSec: number;
  avgSurvivors: number;
  avgEnemyCasualties: number;
  avgWallsDestroyed: number;
  avgGatesDestroyed: number;
  avgFirstOffensiveSec: number | null;
  avgGateCrossings: number;
  avgTailgates: number;
  avgEdgesDiscovered: number;
  avgRecoverySec: number;
}

export function runBenchmarkSuite(
  seeds: number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  level: LevelConfig = DEFAULT_LEVEL
): BenchmarkSummary[] {
  const summaries: BenchmarkSummary[] = [];

  for (const layout of BENCHMARK_LAYOUTS) {
    const results: BattleMetrics[] = [];
    for (const seed of seeds) {
      const sim = new Simulation({
        maze: layout.maze,
        level,
        seed,
        aiController: runAutonomousAI,
        recordEvents: false,
      });
      sim.runToCompletion();
      results.push(sim.metrics);
    }

    const n = results.length;
    const wins = results.filter((r) => r.outcome === 'victory').length;
    const avg = (fn: (m: BattleMetrics) => number) =>
      results.reduce((acc, m) => acc + fn(m), 0) / n;

    const offensiveTicks = results
      .map((r) => r.firstOffensiveTick)
      .filter((t): t is number => t !== null);

    const trapCost = level.params.trapCost ?? DEFAULT_SIM_PARAMS.trapCost;
    summaries.push({
      layoutId: layout.id,
      layoutName: layout.name,
      allowanceUsed: layout.maze.edges.length + (layout.maze.traps?.length ?? 0) * trapCost,
      runs: n,
      winRate: wins / n,
      avgDurationSec: avg((m) => m.durationTicks) / 10,
      avgSurvivors: avg((m) => m.friendlySurvivors),
      avgEnemyCasualties: avg((m) => m.enemyCasualties),
      avgWallsDestroyed: avg((m) => m.wallsDestroyed),
      avgGatesDestroyed: avg((m) => m.gatesDestroyed),
      avgFirstOffensiveSec:
        offensiveTicks.length > 0
          ? offensiveTicks.reduce((a, b) => a + b, 0) / offensiveTicks.length / 10
          : null,
      avgGateCrossings: avg((m) => m.gateFriendCrossings),
      avgTailgates: avg((m) => m.gateEnemyTailgates),
      avgEdgesDiscovered: avg((m) => m.enemyEdgesDiscovered),
      avgRecoverySec: avg((m) => m.friendlyRecoveryTicks) / 10,
    });
  }

  return summaries;
}

function pad(s: string, len: number): string {
  return s.length >= len ? s.slice(0, len) : s + ' '.repeat(len - s.length);
}

function printTable(title: string, summaries: BenchmarkSummary[]): void {
  console.log(`\n=== ${title} ===`);
  console.log(
    [
      pad('Layout', 22),
      pad('Cost', 5),
      pad('Win%', 6),
      pad('Dur(s)', 7),
      pad('Surv', 5),
      pad('EKill', 6),
      pad('W/G Br', 7),
      pad('1stOff', 7),
      pad('GateX', 6),
      pad('Tailg', 6),
      pad('DiscE', 6),
      pad('Heal(s)', 7),
    ].join(' ')
  );
  console.log('-'.repeat(103));
  for (const s of summaries) {
    console.log(
      [
        pad(s.layoutName, 22),
        pad(String(s.allowanceUsed), 5),
        pad(`${Math.round(s.winRate * 100)}%`, 6),
        pad(s.avgDurationSec.toFixed(1), 7),
        pad(s.avgSurvivors.toFixed(1), 5),
        pad(s.avgEnemyCasualties.toFixed(1), 6),
        pad(`${s.avgWallsDestroyed.toFixed(1)}/${s.avgGatesDestroyed.toFixed(1)}`, 7),
        pad(s.avgFirstOffensiveSec !== null ? `${s.avgFirstOffensiveSec.toFixed(1)}s` : '-', 7),
        pad(s.avgGateCrossings.toFixed(1), 6),
        pad(s.avgTailgates.toFixed(1), 6),
        pad(s.avgEdgesDiscovered.toFixed(1), 6),
        pad(s.avgRecoverySec.toFixed(1), 7),
      ].join(' ')
    );
  }
}

// Run when executed directly
const isMain = process.argv[1]?.endsWith('run.ts');
if (isMain) {
  const args = process.argv.slice(2);
  const seedArg = args.find((a) => a.startsWith('--seeds='));
  const seedCount = seedArg ? Math.max(1, Number(seedArg.split('=')[1]) || 5) : 5;
  const seeds = Array.from({ length: seedCount }, (_, i) => i + 1);

  const levelArg = args.find((a) => a.startsWith('--level='));
  const runAll = args.includes('--all-levels');

  let levelsToRun: LevelConfig[];
  if (levelArg) {
    const id = levelArg.split('=')[1];
    const found = getLevelById(id);
    if (!found) {
      console.error(`Unknown level: ${id}`);
      process.exit(1);
    }
    levelsToRun = [found];
  } else if (runAll) {
    levelsToRun = PROGRESSION_LEVELS;
  } else {
    // Default Milestone 5 progression comparison across key capability tiers
    const keyIds = ['level-2', 'level-4', 'level-5', 'level-6', 'level-8'];
    levelsToRun = keyIds
      .map((id) => getLevelById(id))
      .filter((l): l is LevelConfig => l !== undefined);
  }

  for (const level of levelsToRun) {
    const summaries = runBenchmarkSuite(seeds, level);
    const subtitle = level.description ? ` — ${level.description}` : '';
    printTable(`${level.name}${subtitle}`, summaries);
  }
}
