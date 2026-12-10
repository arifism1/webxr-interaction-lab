import { describe, it, expect } from 'vitest';
import { Round, DEFAULT_ROUND, RUSH_ROUND, insertBest, HitTally, tallyLabel, Tutorial, type RoundEvent } from '../src/sim/gallery/rules.ts';
import { ACHIEVEMENTS, newlyUnlocked, type RoundStats } from '../src/sim/gallery/achievements.ts';
import { STATIONS, BELL, pyramid, railPosition, discHit, canDown, stationNearest, bottlePositions, hotStation, stationOfKind } from '../src/sim/gallery/stations.ts';

const run = (r: Round, seconds: number, dt = 1 / 72) => {
  const ev: RoundEvent[] = [];
  for (let t = 0; t < seconds; t += dt) ev.push(...r.tick(dt));
  return ev;
};

describe('round rules', () => {
  it('counts down 3-2-1, then goes, then ends after the duration', () => {
    const r = new Round();
    r.start();
    const ev = run(r, DEFAULT_ROUND.countdown + 0.01);
    expect(ev.filter((e) => e.type === 'countdown').map((e) => (e as { value: number }).value)).toEqual([3, 2, 1]);
    expect(ev.some((e) => e.type === 'go')).toBe(true);
    expect(r.phase).toBe('playing');
    expect(r.registerThrow()).toBeGreaterThan(0);
    const rest = run(r, DEFAULT_ROUND.duration + 0.1);
    expect(rest.filter((e) => e.type === 'warning')).toHaveLength(10);
    expect(rest[rest.length - 1].type).toBe('end');
    expect(r.phase).toBe('ended');
    expect(r.registerThrow()).toBe(0);
  });

  it('ignores throws and hits outside the playing phase', () => {
    const r = new Round();
    r.start();
    expect(r.registerThrow()).toBe(0);
    expect(r.hit('can', null)).toBeNull();
  });

  it('builds a combo multiplier from consecutive scoring throws and breaks it on a miss', () => {
    const r = new Round();
    r.start();
    run(r, DEFAULT_ROUND.countdown + 0.01);
    const mults: number[] = [];
    for (let i = 0; i < 6; i++) {
      const id = r.registerThrow();
      mults.push(r.hit('can', id)!.multiplier);
      r.hit('can', id); // a second can from the same throw does not extend the combo
    }
    // combo after each throw: 1..6 -> multiplier 1 + floor(combo / 2), applied after the combo update
    expect(mults).toEqual([1, 2, 2, 3, 3, 4]);
    expect(r.combo).toBe(6);
    expect(r.bestCombo).toBe(6);
    r.registerThrow(); // never scores
    const ev = run(r, DEFAULT_ROUND.missTimeout + 0.1);
    expect(ev.some((e) => e.type === 'miss' && e.comboLost === 6)).toBe(true);
    expect(r.combo).toBe(0);
    expect(r.multiplier).toBe(1);
    expect(r.accuracy).toBeCloseTo(6 / 7, 9);
    const res = r.result();
    expect(res.hits.can).toBe(12);
    expect(res.bestCombo).toBe(6);
  });

  it('caps the multiplier and awards stars by threshold', () => {
    const r = new Round();
    r.start();
    run(r, DEFAULT_ROUND.countdown + 0.01);
    for (let i = 0; i < 30; i++) r.hit('bell', r.registerThrow());
    expect(r.multiplier).toBe(DEFAULT_ROUND.maxMultiplier);
    expect(r.starsFor(0)).toBe(0);
    expect(r.starsFor(DEFAULT_ROUND.stars[0])).toBe(1);
    expect(r.starsFor(DEFAULT_ROUND.stars[2])).toBe(3);
  });

  it('keeps a sorted top-5 best list and reports the rank', () => {
    let list: { score: number }[] = [];
    for (const s of [500, 900, 100, 700, 300]) list = insertBest(list, { score: s }).list;
    expect(list.map((e) => e.score)).toEqual([900, 700, 500, 300, 100]);
    const a = insertBest(list, { score: 800 });
    expect(a.rank).toBe(1);
    expect(a.list).toHaveLength(5);
    expect(insertBest(a.list, { score: 50 }).rank).toBe(-1);
  });
});

describe('stations', () => {
  it('builds a pyramid of rows*(rows+1)/2 cans standing on the shelf', () => {
    const stack = STATIONS[0].cans!;
    const cans = pyramid(stack);
    expect(cans).toHaveLength((stack.rows * (stack.rows + 1)) / 2);
    expect(Math.min(...cans.map((c) => c.y))).toBeCloseTo(stack.shelf.y, 9);
    for (const c of cans) expect(Math.abs(c.x - stack.shelf.x)).toBeLessThan(stack.shelfWidth / 2);
  });

  it('moves rail targets within their amplitude', () => {
    for (const rail of STATIONS[2].rails!) {
      for (let t = 0; t < 10; t += 0.37) {
        const p = railPosition(rail, t);
        expect(Math.abs(p.x - rail.center.x)).toBeLessThanOrEqual(rail.amplitude + 1e-9);
        expect(p.y).toBe(rail.center.y);
      }
    }
  });

  it('detects disc hits only when the ball crosses the target plane inside the radius', () => {
    const c = { x: 0, y: 1.5, z: -3 }, r = 0.15;
    expect(discHit({ x: 0, y: 1.5, z: -3.1 }, { x: 0, y: 1.5, z: -2.8 }, c, r)).toBeCloseTo(0, 9);
    expect(discHit({ x: 0.1, y: 1.5, z: -3.1 }, { x: 0.1, y: 1.5, z: -2.8 }, c, r)).toBeCloseTo(0.1 / 0.15, 9);
    expect(discHit({ x: 0.5, y: 1.5, z: -3.1 }, { x: 0.5, y: 1.5, z: -2.8 }, c, r)).toBeNull();
    expect(discHit({ x: 0, y: 1.5, z: -2.5 }, { x: 0, y: 1.5, z: -2.4 }, c, r)).toBeNull();
  });

  it('classifies knocked-down cans', () => {
    const stack = STATIONS[0].cans!;
    const home = { x: 0, y: 1, z: 0 };
    expect(canDown(home, home, 1, stack)).toBe(false);
    expect(canDown(home, { x: 0, y: 0.5, z: 0 }, 1, stack)).toBe(true);
    expect(canDown(home, home, 0.2, stack)).toBe(true);
    expect(canDown(home, { x: 0.3, y: 1, z: 0 }, 1, stack)).toBe(true);
  });

  it('finds the nearest station and keeps the bell in front of both', () => {
    expect(stationNearest(-3, 1).id).toBe('cans');
    expect(stationNearest(0.2, 1).id).toBe('bottles');
    expect(stationNearest(3, 0).id).toBe('ducks');
    for (const s of STATIONS) expect(BELL.z).toBeLessThan(s.pad.z - 5);
  });
});

describe('bottles, tallies and tutorial', () => {
  it('places bottles on two tiers without overlap', () => {
    const r = STATIONS[1].bottles!;
    const b = bottlePositions(r);
    expect(b).toHaveLength(r.lowerCount + r.upperCount);
    for (let i = 1; i < r.lowerCount; i++) expect(b[i].x - b[i - 1].x).toBeGreaterThan(2 * r.radius);
  });

  it('combines the hits of one throw into a single tally after the window', () => {
    const r = new Round();
    r.start();
    run(r, DEFAULT_ROUND.countdown + 0.01);
    const tally = new HitTally(0.35);
    const id = r.registerThrow();
    for (let i = 0; i < 3; i++) expect(tally.add(id, r.hit('can', id)!, { x: i, y: 1, z: 0 }, 0.1 * i)).toBe(id);
    expect(tally.current(id)!.points).toBe(300);
    expect(tally.flush(0.3)).toHaveLength(0);
    const [t] = tally.flush(0.6);
    expect(t.points).toBe(300);
    expect(t.counts.can).toBe(3);
    expect(t.at.x).toBeCloseTo(1, 9);
    expect(tallyLabel(t)).toBe('3 CANS');
    expect(tally.flush(10)).toHaveLength(0);
  });

  it('runs the tutorial steps in order only', () => {
    const tut = new Tutorial();
    expect(tut.advance('throw')).toBe(false);
    for (const s of ['grab', 'throw', 'hit', 'move'] as const) expect(tut.advance(s)).toBe(true);
    expect(tut.done).toBe(true);
  });
});

describe('rush mode and achievements', () => {
  it('extends the clock on hits, capped at maxTime, and pays a factor', () => {
    const r = new Round(RUSH_ROUND);
    r.start();
    run(r, RUSH_ROUND.countdown + 0.01);
    expect(r.timeLeft).toBeCloseTo(RUSH_ROUND.duration, 1);
    const h = r.hit('bell', r.registerThrow(), 2)!;
    expect(h.points).toBe(RUSH_ROUND.points.bell * 2);
    expect(h.timeBonus).toBe(RUSH_ROUND.timeBonus!.bell!);
    expect(r.timeLeft).toBeCloseTo(RUSH_ROUND.duration + RUSH_ROUND.timeBonus!.bell!, 1);
    for (let i = 0; i < 20; i++) r.hit('bell', r.registerThrow());
    expect(r.timeLeft).toBeLessThanOrEqual(RUSH_ROUND.maxTime! + 1e-9);
    run(r, RUSH_ROUND.maxTime! + 0.1);
    expect(r.phase).toBe('ended');
    expect(r.elapsed).toBeGreaterThan(RUSH_ROUND.duration);
  });

  it('classic rounds get no time bonus', () => {
    const r = new Round();
    r.start();
    run(r, DEFAULT_ROUND.countdown + 0.01);
    expect(r.hit('bell', r.registerThrow())!.timeBonus).toBe(0);
  });

  it('rotates the hot station deterministically and never repeats it back to back', () => {
    const seq = Array.from({ length: 12 }, (_, k) => hotStation(k * 8 + 1, 42));
    expect(seq).toEqual(Array.from({ length: 12 }, (_, k) => hotStation(k * 8 + 1, 42)));
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    for (const s of seq) expect(s).toBeGreaterThanOrEqual(0);
    expect(stationOfKind('can')).toBe(0);
    expect(stationOfKind('bullseye')).toBe(2);
    expect(stationOfKind('bell')).toBe(-1);
  });

  it('unlocks achievements from round stats, once', () => {
    const base: RoundStats = { mode: 'classic', score: 0, throws: 0, accuracy: 0, maxMultiplier: 1, bellHits: 0, bullseyes: 0, maxCansOneThrow: 0, bottleClears: 0, stationsScored: [], survived: 0 };
    expect(newlyUnlocked(base, new Set())).toHaveLength(0);
    const great: RoundStats = { ...base, score: 12000, throws: 20, accuracy: 0.85, maxMultiplier: 5, bellHits: 3, bullseyes: 3, maxCansOneThrow: 10, bottleClears: 1, stationsScored: [0, 1, 2] };
    const got = newlyUnlocked(great, new Set()).map((a) => a.id);
    expect(got).toEqual(ACHIEVEMENTS.filter((a) => a.id !== 'rush').map((a) => a.id));
    expect(newlyUnlocked(great, new Set(got))).toHaveLength(0);
    expect(newlyUnlocked({ ...base, mode: 'rush', survived: 95 }, new Set()).map((a) => a.id)).toEqual(['rush']);
  });
});
