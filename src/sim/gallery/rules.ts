// Round rules for the throwing gallery: timer, scoring, combo multiplier, accuracy and stars.
// Engine-free and deterministic: the app feeds it throws and hits, it returns points and events.

export type HitKind = 'can' | 'target' | 'bullseye' | 'bell' | 'clear';

export interface RoundConfig {
  duration: number; // s
  countdown: number; // s before the round starts
  /** Scoring throws needed per multiplier step. */
  comboStep: number;
  maxMultiplier: number;
  /** A throw that scores nothing within this time counts as a miss and breaks the combo. */
  missTimeout: number; // s
  points: Record<HitKind, number>;
  /** Score thresholds for 1, 2 and 3 stars. */
  stars: readonly [number, number, number];
}

export const DEFAULT_ROUND: RoundConfig = {
  duration: 60,
  countdown: 3,
  comboStep: 2,
  maxMultiplier: 5,
  missTimeout: 2.5,
  points: { can: 100, target: 150, bullseye: 300, bell: 500, clear: 400 },
  stars: [1500, 4000, 7000],
};

export type RoundPhase = 'idle' | 'countdown' | 'playing' | 'ended';

export type RoundEvent =
  | { type: 'countdown'; value: number }
  | { type: 'go' }
  | { type: 'warning'; secondsLeft: number }
  | { type: 'miss'; throwId: number; comboLost: number }
  | { type: 'multiplier'; value: number }
  | { type: 'end' };

export interface HitResult {
  kind: HitKind;
  base: number;
  multiplier: number;
  points: number;
  throwId: number | null;
}

export interface RoundResult {
  score: number;
  throws: number;
  scoringThrows: number;
  accuracy: number; // 0..1
  bestCombo: number;
  hits: Record<HitKind, number>;
  stars: number;
}

interface PendingThrow {
  id: number;
  t: number;
  scored: boolean;
}

export class Round {
  readonly cfg: RoundConfig;
  phase: RoundPhase = 'idle';
  /** Seconds since start() (countdown included). */
  clock = 0;
  score = 0;
  combo = 0;
  bestCombo = 0;
  throws = 0;
  scoringThrows = 0;
  readonly hits: Record<HitKind, number> = { can: 0, target: 0, bullseye: 0, bell: 0, clear: 0 };
  private pending: PendingThrow[] = [];
  private nextId = 1;
  private lastWarning = Infinity;
  private lastCount = Infinity;

  constructor(cfg: RoundConfig = DEFAULT_ROUND) {
    this.cfg = cfg;
  }

  start(): void {
    Object.assign(this, { phase: 'countdown', clock: 0, score: 0, combo: 0, bestCombo: 0, throws: 0, scoringThrows: 0 });
    for (const k of Object.keys(this.hits) as HitKind[]) this.hits[k] = 0;
    this.pending = [];
    this.lastWarning = Infinity;
    this.lastCount = Infinity;
  }

  /** Seconds left in the playing phase (full duration during the countdown). */
  get timeLeft(): number {
    if (this.phase === 'idle') return this.cfg.duration;
    return Math.max(0, Math.min(this.cfg.duration, this.cfg.duration + this.cfg.countdown - this.clock));
  }

  get multiplier(): number {
    return Math.min(this.cfg.maxMultiplier, 1 + Math.floor(this.combo / this.cfg.comboStep));
  }

  get accuracy(): number {
    return this.throws ? this.scoringThrows / this.throws : 0;
  }

  /** Advance time; returns the events that happened during this step. */
  tick(dt: number): RoundEvent[] {
    const ev: RoundEvent[] = [];
    if (this.phase !== 'countdown' && this.phase !== 'playing') return ev;
    this.clock += dt;
    if (this.phase === 'countdown') {
      const left = Math.ceil(this.cfg.countdown - this.clock);
      if (left > 0 && left < this.lastCount) { this.lastCount = left; ev.push({ type: 'countdown', value: left }); }
      if (this.clock >= this.cfg.countdown) { this.phase = 'playing'; ev.push({ type: 'go' }); }
      return ev;
    }
    const left = this.timeLeft;
    const whole = Math.ceil(left);
    if (whole <= 10 && whole > 0 && whole < this.lastWarning) { this.lastWarning = whole; ev.push({ type: 'warning', secondsLeft: whole }); }
    // Expire throws that never scored.
    for (const p of this.pending) {
      if (!p.scored && this.clock - p.t > this.cfg.missTimeout) {
        p.scored = true; // resolved
        const lost = this.combo;
        if (lost > 0) this.combo = 0;
        ev.push({ type: 'miss', throwId: p.id, comboLost: lost });
      }
    }
    this.pending = this.pending.filter((p) => this.clock - p.t <= this.cfg.missTimeout + 1);
    if (left <= 0) { this.phase = 'ended'; ev.push({ type: 'end' }); }
    return ev;
  }

  /** Register a throw; returns its id (0 if the round is not running). */
  registerThrow(): number {
    if (this.phase !== 'playing') return 0;
    const id = this.nextId++;
    this.throws++;
    this.pending.push({ id, t: this.clock, scored: false });
    return id;
  }

  /**
   * Score a hit caused by throw `throwId` (null for hits with no live throw, e.g. a can knocked
   * over by another can after the throw window). The first hit of a throw extends the combo.
   */
  hit(kind: HitKind, throwId: number | null): HitResult | null {
    if (this.phase !== 'playing') return null;
    const p = throwId ? this.pending.find((x) => x.id === throwId) : undefined;
    if (p && !p.scored) {
      p.scored = true;
      this.scoringThrows++;
      this.combo++;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
    }
    const base = this.cfg.points[kind];
    const multiplier = this.multiplier;
    const points = base * multiplier;
    this.score += points;
    this.hits[kind]++;
    return { kind, base, multiplier, points, throwId };
  }

  starsFor(score: number): number {
    return this.cfg.stars.filter((s) => score >= s).length;
  }

  result(): RoundResult {
    return {
      score: this.score, throws: this.throws, scoringThrows: this.scoringThrows, accuracy: this.accuracy,
      bestCombo: this.bestCombo, hits: { ...this.hits }, stars: this.starsFor(this.score),
    };
  }
}

/** Keep the top `n` scores, newest first among equals. Returns the new list and the rank (or -1). */
export function insertBest<T extends { score: number }>(list: readonly T[], entry: T, n = 5): { list: T[]; rank: number } {
  const out = [...list];
  let rank = out.findIndex((e) => entry.score > e.score);
  if (rank < 0) rank = out.length;
  out.splice(rank, 0, entry);
  const kept = out.slice(0, n);
  return { list: kept, rank: rank < n ? rank : -1 };
}
