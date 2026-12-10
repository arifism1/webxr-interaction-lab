// Render-budget benchmark: loads the built page (vite preview) in Chromium for every
// mode x seed x dynamic-count and records window.__perfResult.
// If the headless renderer is software (SwiftShader), it retries with other launch configs and
// records which one was used. Usage:
//   node bench/perf.mjs --seeds 1,2,3,101,102,103 --frames 300 --out results/raw [--quick]
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runMeta, parseArgs, seedList } from './meta.ts';

const args = parseArgs(process.argv.slice(2));
const quick = Boolean(args.quick);
const seeds = seedList(args.seeds, quick ? [1] : [1, 2, 3, 101, 102, 103]);
const frames = Number(args.frames ?? (quick ? 60 : 300));
const dynamics = typeof args.dynamic === 'string' ? args.dynamic.split(',').map(Number) : quick ? [0] : [0, 50];
const MODES = ['plain', 'instanced', 'merged'];
const outDir = String(args.out ?? 'results/raw');
const PORT = 4174;
const BASE = `http://localhost:${PORT}/`;
// Uncapped rAF so frame time is not pinned to the display refresh.
const FLAGS = ['--disable-gpu-vsync', '--disable-frame-rate-limit', '--ignore-gpu-blocklist', '--enable-gpu'];
const CONFIGS = [
  { name: 'headless-shell', opts: { headless: true, args: FLAGS } },
  { name: 'chromium-new-headless', opts: { headless: true, channel: 'chromium', args: FLAGS } },
  { name: 'headed', opts: { headless: false, args: FLAGS } },
];
const isSoftware = (r) => /swiftshader|llvmpipe|software/i.test(r);

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
const stop = () => { try { server.kill(); } catch {} };
process.on('exit', stop);
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(BASE)).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

async function runOne(browser, q) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}?bench=perf&${new URLSearchParams(q)}`);
  await page.waitForFunction(() => window.__perfResult, null, { timeout: 180_000 });
  const r = await page.evaluate(() => window.__perfResult);
  await page.close();
  if (errors.length) throw new Error(errors.join('\n'));
  return r;
}

const meta = runMeta();
const probes = [];
let browser, chosen;
for (const cfg of CONFIGS) {
  try {
    const b = await chromium.launch(cfg.opts);
    const r = await runOne(b, { mode: 'plain', seed: 1, frames: 5 });
    probes.push({ config: cfg.name, renderer: r.gpu.renderer });
    console.log(`[perf] probe ${cfg.name}: ${r.gpu.renderer}`);
    if (!isSoftware(r.gpu.renderer) || cfg === CONFIGS[CONFIGS.length - 1]) { browser = b; chosen = cfg; break; }
    await b.close();
  } catch (e) {
    probes.push({ config: cfg.name, error: String(e).slice(0, 300) });
    console.log(`[perf] probe ${cfg.name} failed: ${String(e).slice(0, 200)}`);
  }
}
if (!browser) { console.error('[perf] no usable browser config'); stop(); process.exit(1); }

const t0 = performance.now();
const rows = [];
for (const seed of seeds) {
  for (const dynamic of dynamics) {
    // Rotate mode order per seed so no mode always runs first.
    const order = MODES.map((_, k) => MODES[(k + seed) % MODES.length]);
    for (const mode of order) {
      const r = await runOne(browser, { mode, seed, frames, dynamic });
      rows.push(r);
      console.log(`[perf] seed ${seed} dyn ${dynamic} ${mode.padEnd(9)} calls ${r.drawCallsMax} tris ${r.trianglesMax} frame ${r.frameMsMean.toFixed(2)} ms render+finish ${r.renderCpuMsMean.toFixed(3)} ms sync ${r.syncMsMean.toFixed(3)} upd ${r.updateMsMean.toFixed(3)}`);
    }
  }
}
await browser.close();
stop();
const renderer = rows[0]?.gpu.renderer ?? 'unknown';
const out = {
  bench: 'perf', quick, meta, elapsedMs: performance.now() - t0,
  launch: { config: chosen.name, headless: chosen.opts.headless, channel: chosen.opts.channel ?? null, args: FLAGS, probes },
  renderer, software: isSoftware(renderer),
  config: { seeds, frames, dynamics, modes: MODES, budgetMs: 1000 / 72 },
  rows,
};
mkdirSync(outDir, { recursive: true });
const file = join(outDir, quick ? 'perf-quick.json' : 'perf.json');
writeFileSync(file, JSON.stringify(out, null, 1));
console.log(`[perf] ${rows.length} runs with ${chosen.name} (${renderer}) -> ${file}`);
process.exit(0);
