// Run metadata and argv parsing shared by the Node benchmarks.
import os from 'node:os';
import { execSync } from 'node:child_process';

export function runMeta() {
  let gitSha = 'unknown';
  try { gitSha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* no repo yet */ }
  return { cpu: os.cpus()[0]?.model ?? 'unknown', cores: os.cpus().length, loadavg: os.loadavg(), gitSha, node: process.version, platform: `${os.platform()}-${os.arch()}`, startedAt: new Date().toISOString() };
}

export function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = true;
    else { out[a.slice(2)] = next; i++; }
  }
  return out;
}

export const seedList = (s: string | boolean | undefined, dflt: number[]) => (typeof s === 'string' ? s.split(',').map(Number) : dflt);
