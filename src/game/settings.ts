// Settings and best scores, persisted in localStorage.
import { insertBest } from '../sim/gallery/rules.ts';

export interface Settings {
  master: number;
  music: number;
  sfx: number;
  vignette: boolean;
  snapTurn: boolean;
  hint: boolean;
  overlay: boolean;
  shake: boolean;
}

export interface BestEntry {
  score: number;
  stars: number;
  accuracy: number;
  bestCombo: number;
  date: string;
}

const SETTINGS_KEY = 'knockdown-alley.settings.v1';
const BEST_KEY = 'knockdown-alley.best.v1';

export const DEFAULT_SETTINGS: Settings = { master: 0.8, music: 0.5, sfx: 0.9, vignette: true, snapTurn: true, hint: true, overlay: false, shake: true };

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export function loadSettings(): Settings {
  return read(SETTINGS_KEY, DEFAULT_SETTINGS);
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

export function loadBest(): BestEntry[] {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    const list = raw ? (JSON.parse(raw) as BestEntry[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Insert a result; returns the rank in the top 5 (0 = new best) or -1. */
export function recordBest(e: BestEntry): number {
  const { list, rank } = insertBest(loadBest(), e, 5);
  try { localStorage.setItem(BEST_KEY, JSON.stringify(list)); } catch { /* private mode */ }
  return rank;
}
