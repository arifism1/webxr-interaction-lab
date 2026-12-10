// Throw-velocity estimator benchmark (Node, no rendering).
// For each seed: N scripted throws, each tracked at 72 Hz with jitter and noise, then every
// estimator is scored against the analytic release velocity and by miss distance at the wall.
// Usage: node bench/throw.ts --seeds 1,2,3,101,102,103 --throws 500 --out results/raw [--quick]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scriptedThrow, DEFAULT_TRACKING } from '../src/sim/controllerPath.ts';
import { ESTIMATORS } from '../src/sim/throwEstimators.ts';
import { missDistance } from '../src/sim/ballistics.ts';
import { len, sub, dot } from '../src/sim/vec.ts';
import { runMeta, parseArgs, seedList } from './meta.ts';

const args = parseArgs(process.argv.slice(2));
const quick = Boolean(args.quick);
const seeds = seedList(args.seeds, quick ? [1] : [1, 2, 3, 101, 102, 103]);
const throws = Number(args.throws ?? (quick ? 60 : 500));
const outDir = String(args.out ?? 'results/raw');
const NOISE_MM = quick ? [DEFAULT_TRACKING.noiseMm] : [0.5, DEFAULT_TRACKING.noiseMm, 3, 5];
const HIT_RADIUS = 0.15; // m: ball lands within the inner rings

const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

const meta = runMeta();
const t0 = performance.now();
const rows: Record<string, unknown>[] = [];
let estimates = 0;
for (const seed of seeds) {
  for (const noiseMm of NOISE_MM) {
    const tp = { ...DEFAULT_TRACKING, noiseMm };
    const acc = ESTIMATORS.map(() => ({ velErr: [] as number[], speedBias: [] as number[], angle: [] as number[], miss: [] as number[], noReach: 0, ns: 0 }));
    for (let i = 0; i < throws; i++) {
      const th = scriptedThrow(seed, i, tp);
      const vTrue = th.swing.releaseVel;
      const sTrue = len(vTrue);
      ESTIMATORS.forEach((est, k) => {
        const a = acc[k];
        const ts = performance.now();
        const v = est.estimate(th.samples);
        a.ns += (performance.now() - ts) * 1e6;
        estimates++;
        a.velErr.push((100 * len(sub(v, vTrue))) / sTrue);
        a.speedBias.push((100 * (len(v) - sTrue)) / sTrue);
        a.angle.push((Math.acos(Math.max(-1, Math.min(1, dot(v, vTrue) / (len(v) * sTrue)))) * 180) / Math.PI);
        const m = missDistance(th.swing.releasePos, v, th.aim);
        if (!Number.isFinite(m)) a.noReach++;
        a.miss.push(Number.isFinite(m) ? m : 10);
      });
    }
    ESTIMATORS.forEach((est, k) => {
      const a = acc[k];
      rows.push({
        seed, noiseMm, estimator: est.name, family: est.name.split('-')[0], window: est.window, throws,
        velErrPctMean: avg(a.velErr), velErrPctP90: pct(a.velErr, 0.9), speedBiasPctMean: avg(a.speedBias), angleErrDegMean: avg(a.angle),
        missCmMedian: 100 * pct(a.miss, 0.5), missCmMean: 100 * avg(a.miss), missCmP90: 100 * pct(a.miss, 0.9),
        hitRate: a.miss.filter((m) => m <= HIT_RADIUS).length / throws, noReach: a.noReach, nsPerEstimate: a.ns / throws,
      });
    });
  }
}
const out = {
  bench: 'throw', quick, meta, elapsedMs: performance.now() - t0, estimates,
  config: { seeds, throws, noiseMm: NOISE_MM, defaultNoiseMm: DEFAULT_TRACKING.noiseMm, tracking: DEFAULT_TRACKING, hitRadiusM: HIT_RADIUS, estimators: ESTIMATORS.map((e) => e.name) },
  rows,
};
mkdirSync(outDir, { recursive: true });
const file = join(outDir, quick ? 'throw-quick.json' : 'throw.json');
writeFileSync(file, JSON.stringify(out, null, 1));
console.log(`throw bench: ${rows.length} rows, ${estimates} estimates in ${(out.elapsedMs / 1000).toFixed(1)} s -> ${file}`);
