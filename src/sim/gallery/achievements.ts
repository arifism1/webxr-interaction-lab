// Achievements: pure checks over a round's stats, so they are testable and identical everywhere.

export type Mode = 'classic' | 'rush';

export interface RoundStats {
  mode: Mode;
  score: number;
  throws: number;
  accuracy: number; // 0..1
  maxMultiplier: number;
  bellHits: number;
  bullseyes: number;
  /** Most cans knocked down by a single throw. */
  maxCansOneThrow: number;
  bottleClears: number;
  /** Stations (0..2) where something scored. */
  stationsScored: number[];
  /** Seconds survived (Rush). */
  survived: number;
}

export interface Achievement {
  id: string;
  name: string;
  desc: string;
  test: (s: RoundStats) => boolean;
}

export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: 'sweep', name: 'Clean Sweep', desc: 'Knock all 10 cans down with a single throw', test: (s) => s.maxCansOneThrow >= 10 },
  { id: 'ding3', name: 'Ding Ding Ding', desc: 'Ring the bonus bell 3 times in one round', test: (s) => s.bellHits >= 3 },
  { id: 'glass', name: 'Glass Act', desc: 'Smash every bottle on the rack', test: (s) => s.bottleClears >= 1 },
  { id: 'deadeye', name: 'Dead Eye', desc: 'Hit 3 duck bullseyes in one round', test: (s) => s.bullseyes >= 3 },
  { id: 'fire', name: 'On Fire', desc: 'Reach the x5 multiplier', test: (s) => s.maxMultiplier >= 5 },
  { id: 'sharp', name: 'Sharpshooter', desc: '80% accuracy over at least 15 throws', test: (s) => s.throws >= 15 && s.accuracy >= 0.8 },
  { id: 'triple', name: 'Grand Tour', desc: 'Score at all three stations and ring the bell in one round', test: (s) => [0, 1, 2].every((i) => s.stationsScored.includes(i)) && s.bellHits >= 1 },
  { id: 'big', name: 'High Roller', desc: 'Score 10,000 in one round', test: (s) => s.score >= 10000 },
  { id: 'rush', name: 'Rush Hour', desc: 'Keep a Rush round alive for 90 seconds', test: (s) => s.mode === 'rush' && s.survived >= 90 },
];

/** Achievements this round earned that were not already unlocked. */
export function newlyUnlocked(stats: RoundStats, already: ReadonlySet<string>): Achievement[] {
  return ACHIEVEMENTS.filter((a) => !already.has(a.id) && a.test(stats));
}
