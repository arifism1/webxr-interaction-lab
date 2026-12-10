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
  id: number;
  initials: string;
  score: number;
  stars: number;
  accuracy: number;
  bestCombo: number;
  date: string;
}

export type Mode = 'classic' | 'rush';
const SETTINGS_KEY = 'knockdown-alley.settings.v1';
const bestKey = (mode: Mode) => `knockdown-alley.best.${mode}.v2`;
const INITIALS_KEY = 'knockdown-alley.initials.v1';
const ACH_KEY = 'knockdown-alley.achievements.v1';

export const DEFAULT_SETTINGS: Settings = { master: 0.8, music: 0.5, sfx: 0.9, vignette: true, snapTurn: true, hint: true, overlay: false, shake: true };

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } };

export function loadSettings(): Settings {
  return read(SETTINGS_KEY, DEFAULT_SETTINGS);
}

export function saveSettings(s: Settings): void {
  write(SETTINGS_KEY, s);
}

export function loadBest(mode: Mode = 'classic'): BestEntry[] {
  try {
    const raw = localStorage.getItem(bestKey(mode));
    const list = raw ? (JSON.parse(raw) as BestEntry[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Insert a result into the mode's top 10; returns the rank (0 = new best) or -1. */
export function recordBest(mode: Mode, e: BestEntry): number {
  const { list, rank } = insertBest(loadBest(mode), e, 10);
  write(bestKey(mode), list);
  return rank;
}

/** Change the initials of a saved entry (entered after the results appear). */
export function setInitials(mode: Mode, id: number, initials: string): void {
  const list = loadBest(mode).map((e) => (e.id === id ? { ...e, initials } : e));
  write(bestKey(mode), list);
  try { localStorage.setItem(INITIALS_KEY, initials); } catch { /* ignore */ }
}

export function lastInitials(): string {
  try { return localStorage.getItem(INITIALS_KEY) ?? 'YOU'; } catch { return 'YOU'; }
}

export function loadAchievements(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(ACH_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}

export function saveAchievements(s: Set<string>): void {
  write(ACH_KEY, [...s]);
}
