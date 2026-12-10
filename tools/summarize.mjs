// Turns results/raw/*.json into results/summary.json, results/tables.md and results/*.svg.
// Every number and every decision below is computed from the raw files: choices are made on the
// tuning seeds (1, 2, 3) by a fixed rule and then checked on the held-out seeds (101, 102, 103).
// Usage: node tools/summarize.mjs [--in results/raw] [--out results] [--quick]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrapCI, fmtCI, mdTable } from './stats.mjs';
import { barChart, lineChart, groupedBars } from './svgchart.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const quick = argv.includes('--quick');
const IN = arg('in', 'results/raw');
const OUT = arg('out', 'results');
const TUNING = [1, 2, 3];
const HELDOUT = [101, 102, 103];
const load = (name) => {
  const f = join(IN, quick ? `${name}-quick.json` : `${name}.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};
const throwRaw = load('throw');
const locoRaw = load('locomotion');
const perfRaw = load('perf');
const sceneRaw = load('scene');
mkdirSync(OUT, { recursive: true });

const ci = (xs) => bootstrapCI(xs);
const f = (s, d = 1) => (s && s.n ? fmtCI(s, d) : 'n/a');
const pick = (rows, pred, key, seeds) => rows.filter((r) => pred(r) && seeds.includes(r.seed)).map((r) => r[key]);
const argmin = (items, fn) => items.reduce((best, x) => (fn(x) < fn(best) ? x : best), items[0]);
/** Paired per-seed difference a - b (same throws / routes / views per seed), with bootstrap CI. */
const pairedDiff = (rows, sel, a, b, key, seeds) => ci(seeds.map((sd) => {
  const ra = rows.find((r) => sel(r, a) && r.seed === sd), rb = rows.find((r) => sel(r, b) && r.seed === sd);
  return ra && rb ? ra[key] - rb[key] : NaN;
}).filter(Number.isFinite));
const sig = (d) => d.n >= 2 && (d.hi < 0 || d.lo > 0);

const summary = {
  project: 'webxr-interaction-lab',
  generatedAt: new Date().toISOString(),
  seeds: { tuning: TUNING, heldOut: HELDOUT },
  headline: [],
  tables: [],
  charts: [],
  decisions: [],
};
const md = ['# Results tables', '', `Generated ${summary.generatedAt} by tools/summarize.mjs. Values are mean [95% bootstrap CI] over seeds.`, ''];
const addTable = (title, columns, rows, note) => {
  summary.tables.push({ title, columns, rows });
  md.push(`## ${title}`, '', ...(note ? [note, ''] : []), mdTable(rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]]))), columns), '');
};
const addChart = (file, title, svg) => {
  writeFileSync(join(OUT, file), svg);
  summary.charts.push({ file, title });
};

// ---------------------------------------------------------------- throw estimators
if (throwRaw) {
  const rows = throwRaw.rows;
  const noise0 = throwRaw.config.defaultNoiseMm;
  const names = throwRaw.config.estimators;
  const allSeeds = [...TUNING, ...HELDOUT];
  const at = (name, noise, key, seeds) => pick(rows, (r) => r.estimator === name && r.noiseMm === noise, key, seeds);
  const stat = (name, noise, key, seeds) => ci(at(name, noise, key, seeds));
  const tuneMiss = (name, noise = noise0) => stat(name, noise, 'missCmMedian', TUNING).mean;
  const heldMiss = (name, noise = noise0) => stat(name, noise, 'missCmMedian', HELDOUT).mean;

  const best = argmin(names, (n) => tuneMiss(n));
  const bestHeld = argmin(names, (n) => (Number.isFinite(heldMiss(n)) ? heldMiss(n) : Infinity));
  const heldRank = [...names].sort((a, b) => heldMiss(a) - heldMiss(b)).indexOf(best) + 1;
  const commonAvg = 'mean-5';

  addTable(
    `Throw estimators at ${noise0} mm tracking noise (${throwRaw.config.throws} throws per seed)`,
    ['Estimator', 'Median miss cm (tuning)', 'Median miss cm (held-out)', 'Velocity error %', 'Speed bias %', 'Direction error °', 'Within 15 cm'],
    names.map((n) => [
      n,
      f(stat(n, noise0, 'missCmMedian', TUNING)),
      f(stat(n, noise0, 'missCmMedian', HELDOUT)),
      f(stat(n, noise0, 'velErrPctMean', allSeeds)),
      f(stat(n, noise0, 'speedBiasPctMean', allSeeds)),
      f(stat(n, noise0, 'angleErrDegMean', allSeeds), 2),
      f({ ...stat(n, noise0, 'hitRate', allSeeds), mean: 100 * stat(n, noise0, 'hitRate', allSeeds).mean, lo: 100 * stat(n, noise0, 'hitRate', allSeeds).lo, hi: 100 * stat(n, noise0, 'hitRate', allSeeds).hi }, 0) + ' %',
    ]),
    'Velocity error, bias, direction error and hit share use all six seeds; the miss columns split tuning and held-out seeds.',
  );

  addChart('throw-miss-by-estimator.svg', 'Median miss distance at the wall by estimator', barChart({
    title: 'Median miss at the target plane, by throw estimator',
    subtitle: `${noise0} mm tracking noise, 72 Hz with jitter; mean of per-seed medians over 6 seeds, 95% bootstrap CI`,
    unit: 'cm',
    bars: names.map((n) => { const s = stat(n, noise0, 'missCmMedian', allSeeds); return { label: n, mean: s.mean, lo: s.lo, hi: s.hi, color: n === best ? '#3fb950' : undefined }; }),
    digits: 1,
  }));

  const fam = (prefix, ns) => ({ name: prefix, points: ns.map((N) => { const n = N === 1 ? 'last-frame' : `${prefix}-${N}`; const s = stat(n, noise0, 'velErrPctMean', allSeeds); return { x: N, y: s.mean, lo: s.lo, hi: s.hi }; }) });
  addChart('throw-velocity-error-vs-window.svg', 'Velocity error % vs window N', lineChart({
    title: 'Release-velocity error vs window size N',
    subtitle: 'N = frame intervals used (N = 1 is last-frame); mean over 6 seeds with 95% CI',
    xLabel: 'window N (frames)', yLabel: 'velocity error %',
    series: [fam('mean', [1, 3, 5, 10]), fam('lsq', [1, 3, 5, 10]), fam('quad', [3, 5, 10])],
    xTicks: [1, 3, 5, 10],
  }));

  const noises = throwRaw.config.noiseMm;
  const sweepNames = names.filter((n) => ['last-frame', 'mean-3', 'mean-5', 'lsq-3', 'quad-3', 'quad-5'].includes(n));
  if (noises.length > 1) {
    addChart('throw-noise-sweep.svg', 'Miss distance vs tracking noise', lineChart({
      title: 'Median miss vs tracking noise',
      subtitle: 'Mean of per-seed medians over 6 seeds; same throws and frame timing at every noise level',
      xLabel: 'tracking noise, 1 sigma per axis (mm)', yLabel: 'median miss (cm)',
      series: sweepNames.map((n) => ({ name: n, points: noises.map((z) => { const s = stat(n, z, 'missCmMedian', allSeeds); return { x: z, y: s.mean, lo: s.lo, hi: s.hi }; }) })),
      xTicks: noises,
    }));
  }
  const sweep = noises.map((z) => ({ z, tune: argmin(names, (n) => tuneMiss(n, z)), held: HELDOUT.some((s) => throwRaw.config.seeds.includes(s)) ? argmin(names, (n) => heldMiss(n, z)) : 'n/a' }));
  addTable(
    'Median miss (cm) vs tracking noise, tuning seeds',
    ['Noise mm', ...sweepNames, 'Best (tuning)', 'Best (held-out)'],
    sweep.map(({ z, tune, held }) => [String(z), ...sweepNames.map((n) => f(stat(n, z, 'missCmMedian', TUNING))), tune, held]),
  );

  const bs = stat(best, noise0, 'missCmMedian', allSeeds);
  const avgS = stat(commonAvg, noise0, 'missCmMedian', allSeeds);
  const lf = stat('last-frame', noise0, 'missCmMedian', allSeeds);
  summary.headline.push({
    label: 'Best throw estimator',
    value: `${best}: ${f(bs)} cm median miss`,
    detail: `vs ${f(avgS)} cm for a 5-frame velocity average and ${f(lf)} cm for last-frame (${noise0} mm noise, 6 seeds)`,
  });
  const m10 = stat('mean-10', noise0, 'speedBiasPctMean', allSeeds);
  summary.headline.push({
    label: 'Averaging lag',
    value: `${f(m10)} % speed bias (mean-10)`,
    detail: `a 10-frame average reports ${f(stat('mean-10', noise0, 'velErrPctMean', allSeeds))} % velocity error vs ${f(stat(best, noise0, 'velErrPctMean', allSeeds))} % for ${best}`,
  });
  const runner = argmin(names.filter((n) => n !== best), (n) => tuneMiss(n));
  const selE = (r, n) => r.estimator === n && r.noiseMm === noise0;
  const dT = pairedDiff(rows, selE, best, runner, 'missCmMedian', TUNING);
  const dH = pairedDiff(rows, selE, best, runner, 'missCmMedian', HELDOUT);
  summary.decisions.push({
    title: 'Throw-velocity estimator',
    choice: sig(dT) ? best : `${best} (tied with ${runner} within 95% CI)`,
    evidence: `Rule: lowest mean per-seed median miss on tuning seeds at ${noise0} mm noise. ${best} ${f(stat(best, noise0, 'missCmMedian', TUNING))} cm vs runner-up ${runner} ${f(stat(runner, noise0, 'missCmMedian', TUNING))} cm; paired difference ${f(dT)} cm (tuning), ${f(dH)} cm (held-out). Held-out: ${best} ${f(stat(best, noise0, 'missCmMedian', HELDOUT))} cm, rank ${heldRank} of ${names.length}${bestHeld === best ? ' (held-out agrees)' : ` (held-out best is ${bestHeld})`}. The common 5-frame average misses by ${f(stat(commonAvg, noise0, 'missCmMedian', TUNING))} cm.`,
  });
  const winners = [...new Set(sweep.map((s) => s.tune))];
  const agree = sweep.every((s) => s.held === 'n/a' || s.held === s.tune);
  summary.decisions.push({
    title: 'Sensitivity to tracking noise',
    choice: winners.length === 1 ? `${winners[0]} at every noise level tested` : sweep.map((s) => `${s.z} mm → ${s.tune}`).join(', '),
    evidence: `Best estimator by tuning-seed median miss at ${noises.join(', ')} mm noise: ${sweep.map((s) => `${s.z} mm ${s.tune} (${f(stat(s.tune, s.z, 'missCmMedian', TUNING))} cm)`).join('; ')}. Held-out seeds ${agree ? 'pick the same estimator at every level' : `differ: ${sweep.map((s) => `${s.z} mm ${s.held}`).join(', ')}`}.`,
  });
}

// ---------------------------------------------------------------- render budget
if (perfRaw) {
  const rows = perfRaw.rows;
  const modes = perfRaw.config.modes;
  const dyns = perfRaw.config.dynamics;
  const budget = perfRaw.config.budgetMs;
  const allSeeds = perfRaw.config.seeds;
  const stat = (mode, dyn, key, seeds = allSeeds) => ci(rows.filter((r) => r.mode === mode && r.dynamic === dyn && seeds.includes(r.seed)).map((r) => r[key]));
  const tableRows = [];
  for (const dyn of dyns) for (const m of modes) tableRows.push([
    m, String(dyn), f(stat(m, dyn, 'drawCallsMax'), 0), f(stat(m, dyn, 'trianglesMax'), 0),
    f(stat(m, dyn, 'renderCpuMsMean'), 3), f(stat(m, dyn, 'syncMsMean'), 2), f(stat(m, dyn, 'frameMsMean'), 2), f(stat(m, dyn, 'frameMsP95'), 2), f(stat(m, dyn, 'updateMsMean'), 3),
  ]);
  addTable(
    `Render budget: ${rows[0]?.props ?? 500} props, ${perfRaw.renderer}`,
    ['Mode', 'Moving props', 'Draw calls', 'Triangles', 'render()+finish ms', 'GPU-synced ms', 'rAF frame ms', 'rAF p95 ms', 'Update ms'],
    tableRows,
    `Chromium launch: ${perfRaw.launch.config} (${perfRaw.launch.headless ? 'headless' : 'headed'}), flags ${perfRaw.launch.args.join(' ')}. Draw calls and triangles are the maximum per frame along the camera path; "GPU-synced" adds a 1-pixel readback that waits for the GPU.`,
  );
  addChart('render-frame-ms-vs-budget.svg', 'Frame cost by render mode vs 13.9 ms budget', barChart({
    title: 'GPU-synced frame cost by render mode vs the 72 Hz budget',
    subtitle: `${rows[0]?.props ?? 500} props, ${perfRaw.renderer.replace(/^ANGLE \(|\)$/g, '')}; mean over ${allSeeds.length} seeds, 95% CI`,
    unit: 'ms',
    bars: dyns.flatMap((d) => modes.map((m) => { const s = stat(m, d, 'syncMsMean'); return { label: `${m}${d ? ` (${d} moving)` : ''}`, mean: s.mean, lo: s.lo, hi: s.hi }; })),
    limit: { value: budget, label: '13.9 ms (72 Hz)' },
    digits: 2,
  }));
  addChart('render-cpu-by-mode.svg', 'CPU cost of render() + finish by mode', barChart({
    title: 'CPU time in render() + gl.finish() by mode',
    subtitle: 'Draw-call submission cost; mean over seeds, 95% CI',
    unit: 'ms',
    bars: dyns.flatMap((d) => modes.map((m) => { const s = stat(m, d, 'renderCpuMsMean'); return { label: `${m}${d ? ` (${d} moving)` : ''}`, mean: s.mean, lo: s.lo, hi: s.hi }; })),
    digits: 3,
  }));
  const d0 = dyns[0], dMax = dyns[dyns.length - 1];
  const tuneCost = (m, d) => stat(m, d, 'renderCpuMsMean', TUNING).mean + stat(m, d, 'updateMsMean', TUNING).mean;
  const heldCost = (m, d) => stat(m, d, 'renderCpuMsMean', HELDOUT).mean + stat(m, d, 'updateMsMean', HELDOUT).mean;
  const staticPick = argmin(modes, (m) => tuneCost(m, d0));
  const dynPick = argmin(modes, (m) => tuneCost(m, dMax));
  const heldStatic = argmin(modes, (m) => (Number.isFinite(heldCost(m, d0)) ? heldCost(m, d0) : Infinity));
  const heldDyn = argmin(modes, (m) => (Number.isFinite(heldCost(m, dMax)) ? heldCost(m, dMax) : Infinity));
  const calls = (m) => stat(m, d0, 'drawCallsMax').mean;
  summary.headline.push({
    label: 'Draw calls for 500 props',
    value: `${modes.map((m) => `${m} ${calls(m).toFixed(0)}`).join(' / ')}`,
    detail: `render()+finish CPU ${modes.map((m) => `${m} ${f(stat(m, d0, 'renderCpuMsMean'), 3)} ms`).join(', ')} on ${perfRaw.renderer}`,
  });
  const perfRunner = (pickM, d) => argmin(modes.filter((m) => m !== pickM), (m) => tuneCost(m, d));
  const perfTie = (pickM, d) => {
    const other = perfRunner(pickM, d);
    const sel = (r, m) => r.mode === m && r.dynamic === d;
    const dd = ci(TUNING.map((sd) => { const a = rows.find((r) => sel(r, pickM) && r.seed === sd), b = rows.find((r) => sel(r, other) && r.seed === sd); return a && b ? a.renderCpuMsMean + a.updateMsMean - b.renderCpuMsMean - b.updateMsMean : NaN; }).filter(Number.isFinite));
    return { other, dd, tied: !sig(dd) };
  };
  const tS = perfTie(staticPick, d0), tD = perfTie(dynPick, dMax);
  // A statistically clear winner can still be practically irrelevant: under 1% of the frame budget.
  const practical = budget * 0.01;
  const choiceFor = (pickM, t, d) => {
    if (t.tied) return `${pickM} or ${t.other} (tied within 95% CI; both ${calls(pickM).toFixed(0)} draw calls)`;
    if (Math.abs(t.dd.mean) < practical) return `${pickM} (${t.other} is practically equivalent: same ${calls(pickM).toFixed(0)} draw calls, ${Math.abs(t.dd.mean).toFixed(3)} ms apart, under 1% of the ${budget.toFixed(1)} ms budget)`;
    return pickM;
  };
  summary.decisions.push({
    title: 'Repeated static props (500 props, 4 geometries)',
    choice: choiceFor(staticPick, tS, d0),
    evidence: `Rule: lowest render()+finish CPU + update ms on tuning seeds with no moving props. ${modes.map((m) => `${m} ${tuneCost(m, d0).toFixed(3)} ms, ${calls(m).toFixed(0)} draw calls`).join('; ')}. Paired difference vs ${tS.other}: ${f(tS.dd, 3)} ms. Held-out picks ${heldStatic}${heldStatic === staticPick ? ' (agrees)' : ''}. All modes are far under the ${budget.toFixed(1)} ms budget on this desktop GPU; the draw-call count is the part that carries over to a standalone headset.`,
  });
  if (dyns.length > 1) summary.decisions.push({
    title: `Repeated dynamic props (${dMax} of 500 moving per frame)`,
    choice: choiceFor(dynPick, tD, dMax),
    evidence: `Rule: lowest render()+finish CPU + per-frame update ms on tuning seeds with ${dMax} props moving. ${modes.map((m) => `${m} ${tuneCost(m, dMax).toFixed(3)} ms (update ${stat(m, dMax, 'updateMsMean', TUNING).mean.toFixed(3)} ms)`).join('; ')}. Paired difference vs ${tD.other}: ${f(tD.dd, 3)} ms. Held-out picks ${heldDyn}${heldDyn === dynPick ? ' (agrees)' : ''}.`,
  });
}

// ---------------------------------------------------------------- locomotion
if (locoRaw) {
  const rows = locoRaw.rows;
  const modes = locoRaw.config.modes;
  const allSeeds = locoRaw.config.seeds;
  const stat = (mode, key, seeds = allSeeds) => ci(rows.filter((r) => r.mode === mode && seeds.includes(r.seed)).map((r) => r[key]));
  addTable(
    `Locomotion comfort proxies (${locoRaw.config.routesPerSeed} routes of ${locoRaw.config.legsPerRoute} legs per seed)`,
    ['Mode', 'Route time s', 'Artificial motion s', 'Peak artificial turn °/s', 'Discontinuities', 'Mean view covered %', 'Visible-flow s'],
    modes.map((m) => [m, f(stat(m, 'routeTime')), f(stat(m, 'vectionSeconds')), f(stat(m, 'peakAngularVelocity'), 0), f(stat(m, 'discontinuities')), f({ ...stat(m, 'meanVignette'), mean: 100 * stat(m, 'meanVignette').mean, lo: 100 * stat(m, 'meanVignette').lo, hi: 100 * stat(m, 'meanVignette').hi }, 0), f(stat(m, 'visibleFlowSeconds'))]),
    'Proxies only, no user study. "View covered" is the vignette (smooth modes) or the teleport fade; "visible-flow" weights artificial-motion seconds by the uncovered share of the view.',
  );
  addChart('locomotion-proxies.svg', 'Locomotion proxies by mode', groupedBars({
    title: 'Locomotion: route time vs exposure to artificial motion',
    subtitle: `Mean over ${allSeeds.length} seeds x ${locoRaw.config.routesPerSeed} routes`,
    categories: modes,
    series: [
      { name: 'route time s', values: modes.map((m) => stat(m, 'routeTime').mean) },
      { name: 'artificial motion s', values: modes.map((m) => stat(m, 'vectionSeconds').mean) },
      { name: 'visible-flow s', values: modes.map((m) => stat(m, 'visibleFlowSeconds').mean) },
    ],
    yLabel: 'seconds',
  }));
  const rule = (seeds) => {
    const t = (m) => stat(m, 'routeTime', seeds).mean;
    const fastest = Math.min(...modes.map(t));
    const ok = modes.filter((m) => t(m) <= 1.25 * fastest);
    return ok.sort((a, b) => stat(a, 'vectionSeconds', seeds).mean - stat(b, 'vectionSeconds', seeds).mean || stat(a, 'discontinuities', seeds).mean - stat(b, 'discontinuities', seeds).mean)[0];
  };
  // Artificial rotation is the stronger discomfort cue, so it is minimised first, then visible flow.
  const smoothRule = (seeds) => argmin(modes.filter((m) => m !== 'teleport'), (m) => stat(m, 'peakAngularVelocity', seeds).mean * 1000 + stat(m, 'visibleFlowSeconds', seeds).mean);
  const pickT = rule(TUNING), pickH = rule(HELDOUT);
  const sPickT = smoothRule(TUNING), sPickH = smoothRule(HELDOUT);
  summary.headline.push({
    label: 'Locomotion',
    value: `teleport ${f(stat('teleport', 'routeTime'))} s vs smooth ${f(stat('smooth', 'routeTime'))} s per route`,
    detail: `artificial motion 0 s vs ${f(stat('smooth', 'vectionSeconds'))} s; teleport costs ${f(stat('teleport', 'discontinuities'))} discontinuities`,
  });
  summary.decisions.push({
    title: 'Default locomotion',
    choice: pickT,
    evidence: `Rule: least artificial motion among modes whose route time is within 25% of the fastest (tuning seeds). ${modes.map((m) => `${m} ${stat(m, 'routeTime', TUNING).mean.toFixed(1)} s route, ${stat(m, 'vectionSeconds', TUNING).mean.toFixed(1)} s motion`).join('; ')}. Held-out picks ${pickH}${pickH === pickT ? ' (agrees)' : ''}.`,
  });
  summary.decisions.push({
    title: 'Smooth-locomotion option',
    choice: sPickT,
    evidence: `Rule: lowest peak artificial turn rate, then least visible-flow seconds, among smooth variants (tuning seeds). ${modes.filter((m) => m !== 'teleport').map((m) => `${m} ${stat(m, 'visibleFlowSeconds', TUNING).mean.toFixed(1)} s visible flow, peak turn ${stat(m, 'peakAngularVelocity', TUNING).mean.toFixed(0)}°/s`).join('; ')}. Held-out picks ${sPickH}${sPickH === sPickT ? ' (agrees)' : ''}.`,
  });
}

// ---------------------------------------------------------------- shipped scene
if (sceneRaw) {
  const rows = sceneRaw.rows;
  const budget = sceneRaw.config.budgetMs;
  const st = (key) => ci(rows.map((r) => r[key]));
  addTable(
    `Shipped scene (Knockdown Alley, scripted round, ${sceneRaw.config.frames} frames per seed), ${sceneRaw.renderer}`,
    ['Metric', 'Mean [95% CI] over seeds'],
    [
      ['Draw calls per frame (mean)', f(st('drawCallsMean'), 1)],
      ['Draw calls per frame (max)', f(st('drawCallsMax'), 0)],
      ['Triangles per frame (mean)', f(st('trianglesMean'), 0)],
      ['Work ms per frame (mean)', f(st('workMsMean'), 2)],
      ['Work ms per frame (p95)', f(st('workMsP95'), 2)],
      ['Work ms per frame (max)', f(st('workMsMax'), 2)],
      ['render() + finish ms (mean)', f(st('renderMsMean'), 2)],
      ['Static meshes before merge', f(st('staticMeshesBefore'), 0)],
      ['Static meshes after merge', f(st('staticMeshesAfter'), 0)],
    ],
    `Work = game update + physics + render() + gl.finish() on the CPU timeline, at 1280x720 and DPR 1, headless Chromium with vsync off. Budget ${budget.toFixed(1)} ms (72 Hz).`,
  );
  const wm = st('workMsMean'), wp = st('workMsP95');
  addChart('scene-work-vs-budget.svg', 'Shipped scene frame work vs 13.9 ms budget', barChart({
    title: 'Knockdown Alley: per-frame work vs the 72 Hz budget',
    subtitle: `Scripted round, ${rows.length} seeds, ${sceneRaw.renderer.replace(/^ANGLE \(|\)$/g, '')}; 95% CI`,
    unit: 'ms',
    bars: [{ label: 'work, mean', mean: wm.mean, lo: wm.lo, hi: wm.hi }, { label: 'work, p95', mean: wp.mean, lo: wp.lo, hi: wp.hi }],
    limit: { value: budget, label: '13.9 ms (72 Hz)' },
    digits: 2,
  }));
  const tuneP95 = ci(rows.filter((r) => TUNING.includes(r.seed)).map((r) => r.workMsP95));
  const heldP95 = ci(rows.filter((r) => HELDOUT.includes(r.seed)).map((r) => r.workMsP95));
  const fits = (x) => x.n > 0 && x.hi < budget;
  summary.decisions.push({
    title: 'Shipped scene budget',
    choice: fits(tuneP95) ? `ships within the ${budget.toFixed(1)} ms budget (unique static scenery merged per material, repeated props instanced)` : `over the ${budget.toFixed(1)} ms budget at p95: needs more batching`,
    evidence: `Rule: the upper 95% CI of per-seed p95 frame work must stay under ${budget.toFixed(1)} ms on the tuning seeds. Tuning p95 ${f(tuneP95, 2)} ms, held-out p95 ${f(heldP95, 2)} ms${heldP95.n === 0 ? ' (no held-out seeds in this run)' : fits(heldP95) === fits(tuneP95) ? ' (held-out agrees)' : ' (held-out disagrees)'}; ${f(st('drawCallsMean'), 0)} draw calls per frame with ${f(st('staticMeshesBefore'), 0)} static meshes merged into ${f(st('staticMeshesAfter'), 0)}. Measured on a desktop GPU, so the draw-call count is the part that transfers to a standalone headset.`,
  });
  summary.headline.push({
    label: 'Shipped scene',
    value: `${f(st('drawCallsMean'), 0)} draw calls, ${f(wm, 2)} ms work per frame`,
    detail: `p95 ${f(wp, 2)} ms against the ${budget.toFixed(1)} ms budget; static meshes merged ${f(st('staticMeshesBefore'), 0)} → ${f(st('staticMeshesAfter'), 0)}`,
  });
}

writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
writeFileSync(join(OUT, 'tables.md'), md.join('\n'));
console.log(`summary: ${summary.headline.length} headline, ${summary.tables.length} tables, ${summary.charts.length} charts, ${summary.decisions.length} decisions -> ${OUT}`);
