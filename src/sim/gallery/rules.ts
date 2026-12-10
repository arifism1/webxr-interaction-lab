// Round rules for the throwing gallery: timer, scoring, combo multiplier, accuracy and stars.
// Engine-free and deterministic: the app feeds it throws and hits, it returns points and events.

export type HitKind = 'can' | 'bottle' | 'target' | 'bullseye' | 'bell' | 'clear';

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
  /** Rush mode: seconds added to the clock per hit kind, and the most the clock may hold. */
  timeBonus?: Partial<Record<HitKind, number>>;
  maxTime?: number;
}

export const DEFAULT_ROUND: RoundConfig = {
  duration: 60,
  countdown: 3,
  comboStep: 2,
  maxMultiplier: 5,
  missTimeout: 2.5,
  points: { can: 100, bottle: 150, target: 150, bullseye: 300, bell: 500, clear: 400 },
  stars: [2000, 5000, 9000],
};

/** Rush: a 30 s clock that hits extend (up to 45 s held), and a "hot" station that pays double. */
export const RUSH_ROUND: RoundConfig = {
  ...DEFAULT_ROUND,
  duration: 30,
  stars: [3000, 7000, 12000],
  timeBonus: { can: 0.5, bottle: 0.75, target: 1, bullseye: 2, bell: 4, clear: 3 },
  maxTime: 45,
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
  /** Seconds added to the clock (Rush). */
  timeBonus: number;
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
  readonly hits: Record<HitKind, number> = { can: 0, bottle: 0, target: 0, bullseye: 0, bell: 0, clear: 0 };
  private pending: PendingThrow[] = [];
  private nextId = 1;
  private bonusTime = 0;
  private lastWarning = Infinity;
  private lastCount = Infinity;

  constructor(cfg: RoundConfig = DEFAULT_ROUND) {
    this.cfg = cfg;
  }

  start(): void {
    Object.assign(this, { phase: 'countdown', clock: 0, score: 0, combo: 0, bestCombo: 0, throws: 0, scoringThrows: 0, bonusTime: 0 });
    for (const k of Object.keys(this.hits) as HitKind[]) this.hits[k] = 0;
    this.pending = [];
    this.lastWarning = Infinity;
    this.lastCount = Infinity;
  }

  /** Seconds left in the playing phase (full duration during the countdown). */
  get timeLeft(): number {
    const total = this.cfg.duration + this.bonusTime;
    if (this.phase === 'idle') return this.cfg.duration;
    return Math.max(0, Math.min(total, total + this.cfg.countdown - this.clock));
  }

  /** Seconds spent in the playing phase. */
  get elapsed(): number {
    return Math.max(0, this.clock - this.cfg.countdown);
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
    if (whole > 10) this.lastWarning = Infinity;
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
  hit(kind: HitKind, throwId: number | null, factor = 1): HitResult | null {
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
    const points = base * multiplier * factor;
    this.score += points;
    this.hits[kind]++;
    let timeBonus = 0;
    const add = this.cfg.timeBonus?.[kind] ?? 0;
    if (add > 0) {
      timeBonus = Math.max(0, Math.min(add, (this.cfg.maxTime ?? Infinity) - this.timeLeft));
      this.bonusTime += timeBonus;
    }
    return { kind, base, multiplier, points, throwId, timeBonus };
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

/** One combined pop-up for everything a single throw knocked over. */
export interface Tally {
  key: number;
  points: number;
  multiplier: number;
  counts: Partial<Record<HitKind, number>>;
  at: { x: number; y: number; z: number };
}

/**
 * Groups hits by throw so the player sees one "+900 x2 · 9 cans" instead of nine "+100"s.
 * A tally closes `window` seconds after its latest hit.
 */
export class HitTally {
  private open = new Map<number, { t: number; points: number; multiplier: number; counts: Partial<Record<HitKind, number>>; sx: number; sy: number; sz: number; n: number }>();
  private anon = -1;
  readonly window: number;
  constructor(window = 0.35) {
    this.window = window;
  }

  /** Adds a hit; returns the tally key (the throw id, or a fresh key for unattributed hits). */
  add(throwId: number | null, hit: HitResult, at: { x: number; y: number; z: number }, t: number): number {
    const key = throwId ?? this.anon--;
    const e = this.open.get(key) ?? { t, points: 0, multiplier: 1, counts: {}, sx: 0, sy: 0, sz: 0, n: 0 };
    e.t = t;
    e.points += hit.points;
    e.multiplier = Math.max(e.multiplier, hit.multiplier);
    e.counts[hit.kind] = (e.counts[hit.kind] ?? 0) + 1;
    e.sx += at.x; e.sy += at.y; e.sz += at.z; e.n++;
    this.open.set(key, e);
    return key;
  }

  /** The running total of an open tally (for a pop-up that counts up live). */
  current(key: number): Tally | null {
    const e = this.open.get(key);
    return e ? { key, points: e.points, multiplier: e.multiplier, counts: { ...e.counts }, at: { x: e.sx / e.n, y: e.sy / e.n, z: e.sz / e.n } } : null;
  }

  /** Tallies whose last hit is older than the window. */
  flush(t: number, force = false): Tally[] {
    const out: Tally[] = [];
    for (const [key, e] of this.open) {
      if (!force && t - e.t < this.window) continue;
      out.push({ key, points: e.points, multiplier: e.multiplier, counts: e.counts, at: { x: e.sx / e.n, y: e.sy / e.n, z: e.sz / e.n } });
      this.open.delete(key);
    }
    return out;
  }
}

/** Sub-line for a tally pop-up, e.g. "x2 COMBO · 9 CANS". */
export function tallyLabel(t: Tally): string {
  const names: [HitKind, string, string][] = [['can', 'CAN', 'CANS'], ['bottle', 'BOTTLE', 'BOTTLES'], ['bullseye', 'BULLSEYE', 'BULLSEYES'], ['target', 'DUCK', 'DUCKS'], ['bell', 'BELL', 'BELLS'], ['clear', 'CLEAR', 'CLEARS']];
  const parts = names.filter(([k]) => t.counts[k]).map(([k, one, many]) => `${t.counts[k]! > 1 ? `${t.counts[k]} ` : ''}${t.counts[k] === 1 ? one : many}`);
  return [t.multiplier > 1 ? `x${t.multiplier} COMBO` : '', ...parts].filter(Boolean).join(' · ');
}

export type TutorialStep = 'grab' | 'throw' | 'hit' | 'move' | 'done';
const STEPS: TutorialStep[] = ['grab', 'throw', 'hit', 'move', 'done'];

/** Linear tutorial: each step completes on its matching event; returns true when it advanced. */
export class Tutorial {
  step: TutorialStep = 'grab';
  advance(event: Exclude<TutorialStep, 'done'>): boolean {
    if (this.step !== event) return false;
    this.step = STEPS[STEPS.indexOf(this.step) + 1];
    return true;
  }
  get done(): boolean {
    return this.step === 'done';
  }
}
