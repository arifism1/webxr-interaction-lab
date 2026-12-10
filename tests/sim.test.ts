import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { mulberry32, gaussian } from '../src/sim/rng.ts';
import { ESTIMATORS, lastFrame, meanOfLast, type PoseSample } from '../src/sim/throwEstimators.ts';
import { scriptedThrow, handPosition, handVelocity, DEFAULT_TRACKING } from '../src/sim/controllerPath.ts';
import { missDistance, launchVelocity, crossPlaneZ } from '../src/sim/ballistics.ts';
import { makeRoute, simulateRoute, LOCO_MODES, DEFAULT_LOCO } from '../src/sim/locomotion.ts';
import { len, sub, v3 } from '../src/sim/vec.ts';

const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

/** Constant-velocity samples with jittered timestamps and optional noise. */
function linearSamples(v: { x: number; y: number; z: number }, n: number, rng = mulberry32(7), noise = 0): PoseSample[] {
  const out: PoseSample[] = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    out.push({ t, p: v3(0.1 + v.x * t + noise * gaussian(rng), 1.2 + v.y * t + noise * gaussian(rng), -0.3 + v.z * t + noise * gaussian(rng)) });
    t += (1 / 72) * (1 + 0.2 * (rng() - 0.5));
  }
  return out;
}

describe('throw estimators', () => {
  it('are exact on noise-free linear motion, even with jittered timestamps', () => {
    const v = v3(1.5, 3.2, -7.4);
    const samples = linearSamples(v, 16);
    for (const est of ESTIMATORS) {
      const e = est.estimate(samples);
      expect(len(sub(e, v)), est.name).toBeLessThan(1e-6);
    }
  });

  it('noise hurts last-frame more than a 5-frame mean', () => {
    const v = v3(0, 2, -6);
    const err = (est: typeof lastFrame, noise: number) => {
      const rng = mulberry32(11);
      let s = 0;
      for (let k = 0; k < 300; k++) s += len(sub(est.estimate(linearSamples(v, 12, rng, noise)), v));
      return s / 300;
    };
    const mean5 = meanOfLast(5);
    const dLast = err(lastFrame, 0.003) - err(lastFrame, 0);
    const dMean = err(mean5, 0.003) - err(mean5, 0);
    expect(dLast).toBeGreaterThan(2 * dMean);
  });
});

describe('controller path and ballistics', () => {
  it('the analytic release velocity hits the aimed point', () => {
    for (let i = 0; i < 50; i++) {
      const th = scriptedThrow(3, i);
      expect(missDistance(th.swing.releasePos, th.swing.releaseVel, th.aim)).toBeLessThan(1e-9);
      expect(len(sub(handVelocity(th.swing, 0), th.swing.releaseVel))).toBeLessThan(1e-9);
      expect(len(sub(handPosition(th.swing, 0), th.swing.releasePos))).toBeLessThan(1e-9);
    }
  });

  it('hand velocity is the derivative of hand position', () => {
    const { swing } = scriptedThrow(5, 0);
    for (const tau of [-0.2, -0.1, -0.01, 0.05]) {
      const h = 1e-6;
      const num = len(sub(handPosition(swing, tau + h), handPosition(swing, tau - h))) / (2 * h);
      expect(Math.abs(num - len(handVelocity(swing, tau)))).toBeLessThan(1e-4);
    }
  });

  it('tracking ends on the first frame at or after release, within two frame intervals', () => {
    for (let i = 0; i < 100; i++) {
      const th = scriptedThrow(1, i);
      const last = th.samples[th.samples.length - 1];
      expect(last.t).toBeGreaterThanOrEqual(0);
      expect(th.samples[th.samples.length - 2].t).toBeLessThan(0);
      expect(th.detectDelay).toBeLessThan(2.5 / DEFAULT_TRACKING.hz);
      expect(th.samples.length).toBeGreaterThan(11);
    }
  });

  it('launchVelocity and crossPlaneZ agree', () => {
    const p0 = v3(0.2, 1.7, -0.3), target = v3(-0.1, 1.4, -5);
    const hit = crossPlaneZ(p0, launchVelocity(p0, target, 0.6), -5)!;
    expect(hit.t).toBeCloseTo(0.6, 9);
    expect(len(sub(hit.point, target))).toBeLessThan(1e-9);
    expect(crossPlaneZ(p0, v3(0, 1, 2), -5)).toBeNull();
  });
});

describe('locomotion proxies', () => {
  it('produce sane values for every mode', () => {
    const route = makeRoute(mulberry32(4), 10);
    for (const mode of LOCO_MODES) {
      const m = simulateRoute(route, mode, mulberry32(9));
      expect(m.routeTime).toBeGreaterThan(0);
      expect(m.meanVignette).toBeGreaterThanOrEqual(0);
      expect(m.meanVignette).toBeLessThanOrEqual(1);
      expect(m.vectionSeconds).toBeLessThanOrEqual(m.routeTime + 1e-9);
      expect(m.peakAngularVelocity).toBeLessThanOrEqual((DEFAULT_LOCO.turnRate * 180) / Math.PI + 1e-6);
      if (mode === 'teleport') {
        expect(m.vectionSeconds).toBe(0);
        expect(m.discontinuities).toBeGreaterThanOrEqual(10);
      } else {
        expect(m.routeTime).toBeGreaterThanOrEqual(m.routeLength / DEFAULT_LOCO.walkSpeed);
        expect(m.vectionSeconds).toBeGreaterThan(0.9 * (m.routeLength / DEFAULT_LOCO.walkSpeed));
      }
      if (mode === 'smooth') expect(m.meanVignette).toBe(0);
      if (mode === 'smooth-vignette-snap') expect(m.peakAngularVelocity).toBe(0);
    }
  });
});

describe('determinism', () => {
  it('same seed gives identical throws and routes; different seeds differ', () => {
    expect(hash(scriptedThrow(101, 17))).toBe(hash(scriptedThrow(101, 17)));
    expect(hash(scriptedThrow(101, 17))).not.toBe(hash(scriptedThrow(102, 17)));
    const run = (seed: number) => LOCO_MODES.map((m) => simulateRoute(makeRoute(mulberry32(seed)), m, mulberry32(seed + 1)));
    expect(hash(run(2))).toBe(hash(run(2)));
    expect(hash(run(2))).not.toBe(hash(run(3)));
  });

  it('estimates for a fixed seed match a stored digest (catches silent behaviour changes)', () => {
    const vals = ESTIMATORS.map((e) => { const v = e.estimate(scriptedThrow(1, 0).samples); return [v.x, v.y, v.z].map((x) => x.toFixed(6)); });
    expect(hash(vals)).toBe('921549944fb4539a32276b245f3683a79fa322fa4ea5b687df9dc15fc80f59c6');
  });
});
