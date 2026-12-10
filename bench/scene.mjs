// Shipped-scene benchmark: the actual game scene (all stations, prize wall, particles) running a
// scripted round with real physics at 1280x720, DPR 1. Records draw calls, triangles and per-frame
// work (update + render + gl.finish) against the 13.9 ms budget of a 72 Hz headset.
// Usage: node bench/scene.mjs --seeds 1,2,3,101,102,103 --frames 600 --out results/raw [--quick]
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runMeta, parseArgs, seedList } from './meta.ts';

const args = parseArgs(process.argv.slice(2));
const quick = Boolean(args.quick);
const seeds = seedList(args.seeds, quick ? [1] : [1, 2, 3, 101, 102, 103]);
const frames = Number(args.frames ?? (quick ? 120 : 600));
const outDir = String(args.out ?? 'results/raw');
const PORT = 4176;
const BASE = `http://localhost:${PORT}/`;
const FLAGS = ['--disable-gpu-vsync', '--disable-frame-rate-limit', '--ignore-gpu-blocklist', '--enable-gpu', '--autoplay-policy=no-user-gesture-required'];

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
const stop = () => { try { server.kill(); } catch {} };
process.on('exit', stop);
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(BASE)).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}
const meta = runMeta();
const browser = await chromium.launch({ headless: true, args: FLAGS });
const t0 = performance.now();
const rows = [];
for (const seed of seeds) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}?bench=scene&seed=${seed}&frames=${frames}`);
  await page.waitForFunction(() => window.__sceneResult, null, { timeout: 240_000 });
  const r = await page.evaluate(() => window.__sceneResult);
  await page.close();
  if (errors.length) throw new Error(errors.join('\n'));
  rows.push(r);
  console.log(`[scene] seed ${seed}: calls ${r.drawCallsMean.toFixed(1)} tris ${Math.round(r.trianglesMean)} work ${r.workMsMean.toFixed(2)} ms (p95 ${r.workMsP95.toFixed(2)}) on ${r.gpu}`);
}
await browser.close();
stop();
const out = { bench: 'scene', quick, meta, elapsedMs: performance.now() - t0, launch: { headless: true, args: FLAGS }, renderer: rows[0]?.gpu ?? 'unknown', config: { seeds, frames, budgetMs: 1000 / 72, size: [1280, 720] }, rows };
mkdirSync(outDir, { recursive: true });
const file = join(outDir, quick ? 'scene-quick.json' : 'scene.json');
writeFileSync(file, JSON.stringify(out, null, 1));
console.log(`[scene] ${rows.length} runs -> ${file}`);
process.exit(0);
