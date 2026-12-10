// Locomotion comfort-proxy benchmark (Node, no rendering).
// Each seed generates ROUTES scripted waypoint routes; every mode runs the same routes.
// Usage: node bench/locomotion.ts --seeds 1,2,3,101,102,103 --out results/raw [--quick]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRoute, simulateRoute, LOCO_MODES, DEFAULT_LOCO, type LocoMetrics } from '../src/sim/locomotion.ts';
import { substream } from '../src/sim/rng.ts';
import { runMeta, parseArgs, seedList } from './meta.ts';

const args = parseArgs(process.argv.slice(2));
const quick = Boolean(args.quick);
const seeds = seedList(args.seeds, quick ? [1] : [1, 2, 3, 101, 102, 103]);
const ROUTES = Number(args.routes ?? (quick ? 5 : 50));
const outDir = String(args.out ?? 'results/raw');
const KEYS = ['routeLength', 'routeTime', 'vectionSeconds', 'peakAngularVelocity', 'discontinuities', 'meanVignette', 'visibleFlowSeconds'] as const;

const meta = runMeta();
const t0 = performance.now();
const rows: Record<string, unknown>[] = [];
for (const seed of seeds) {
  const sums = new Map<string, Record<string, number>>();
  for (let r = 0; r < ROUTES; r++) {
    const route = makeRoute(substream(seed, 2 * r), 10);
    for (const mode of LOCO_MODES) {
      const m: LocoMetrics = simulateRoute(route, mode, substream(seed, 2 * r + 1));
      const s = sums.get(mode) ?? Object.fromEntries(KEYS.map((k) => [k, 0]));
      for (const k of KEYS) s[k] += m[k] / ROUTES;
      sums.set(mode, s);
    }
  }
  for (const mode of LOCO_MODES) rows.push({ seed, mode, routes: ROUTES, ...sums.get(mode) });
}
const out = { bench: 'locomotion', quick, meta, elapsedMs: performance.now() - t0, config: { seeds, routesPerSeed: ROUTES, legsPerRoute: 10, params: DEFAULT_LOCO, modes: LOCO_MODES }, rows };
mkdirSync(outDir, { recursive: true });
const file = join(outDir, quick ? 'locomotion-quick.json' : 'locomotion.json');
writeFileSync(file, JSON.stringify(out, null, 1));
console.log(`locomotion bench: ${rows.length} rows in ${(out.elapsedMs / 1000).toFixed(1)} s -> ${file}`);
