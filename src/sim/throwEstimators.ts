// Throw-velocity estimators: given the tracked hand poses up to the frame where the grab is
// released, estimate the release velocity. All work on real (jittered) timestamps.
//
// Window N = number of frame intervals used, i.e. the last N + 1 pose samples.

import { type Vec3, v3 } from './vec.ts';

export interface PoseSample {
  t: number;
  p: Vec3;
}

export interface ThrowEstimator {
  readonly name: string;
  readonly window: number;
  /** `samples` are oldest first; the last one is the release frame. Needs at least window + 1 samples. */
  estimate(samples: readonly PoseSample[]): Vec3;
}

function tail(samples: readonly PoseSample[], n: number): readonly PoseSample[] {
  if (samples.length < 2) throw new Error('need at least 2 samples');
  return samples.slice(Math.max(0, samples.length - n));
}

/** Velocity of the newest frame interval only. Lowest lag, full noise. */
export const lastFrame: ThrowEstimator = {
  name: 'last-frame',
  window: 1,
  estimate(samples) {
    const [a, b] = tail(samples, 2);
    const dt = b.t - a.t;
    return v3((b.p.x - a.p.x) / dt, (b.p.y - a.p.y) / dt, (b.p.z - a.p.z) / dt);
  },
};

/** Mean of the last N per-frame velocities (the common ring-buffer approach). */
export function meanOfLast(n: number): ThrowEstimator {
  return {
    name: `mean-${n}`,
    window: n,
    estimate(samples) {
      const s = tail(samples, n + 1);
      const out = v3();
      for (let i = 1; i < s.length; i++) {
        const dt = s[i].t - s[i - 1].t;
        out.x += (s[i].p.x - s[i - 1].p.x) / dt;
        out.y += (s[i].p.y - s[i - 1].p.y) / dt;
        out.z += (s[i].p.z - s[i - 1].p.z) / dt;
      }
      const k = s.length - 1;
      return v3(out.x / k, out.y / k, out.z / k);
    },
  };
}

/** Least-squares straight line through the last N + 1 positions; the slope is the velocity. */
export function lsqSlope(n: number): ThrowEstimator {
  return {
    name: `lsq-${n}`,
    window: n,
    estimate(samples) {
      const s = tail(samples, n + 1);
      const t0 = s[s.length - 1].t;
      let st = 0, stt = 0;
      const sp = v3(), stp = v3();
      for (const { t, p } of s) {
        const x = t - t0;
        st += x; stt += x * x;
        sp.x += p.x; sp.y += p.y; sp.z += p.z;
        stp.x += x * p.x; stp.y += x * p.y; stp.z += x * p.z;
      }
      const m = s.length;
      const den = m * stt - st * st;
      return v3((m * stp.x - st * sp.x) / den, (m * stp.y - st * sp.y) / den, (m * stp.z - st * sp.z) / den);
    },
  };
}

/** Solve a 3x3 linear system (Gaussian elimination with partial pivoting). */
function solve3(A: number[][], b: number[]): number[] {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < 3; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let acc = M[r][3];
    for (let k = r + 1; k < 3; k++) acc -= M[r][k] * x[k];
    x[r] = acc / M[r][r];
  }
  return x;
}

/**
 * Least-squares quadratic through the last N + 1 positions, differentiated at the expected
 * release instant (middle of the newest frame interval). Models the acceleration instead of lagging it.
 */
export function lsqQuadratic(n: number): ThrowEstimator {
  if (n < 2) throw new Error('quadratic fit needs N >= 2');
  return {
    name: `quad-${n}`,
    window: n,
    estimate(samples) {
      const s = tail(samples, n + 1);
      const last = s[s.length - 1].t;
      const te = last - 0.5 * (last - s[s.length - 2].t);
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      const bx = [0, 0, 0], by = [0, 0, 0], bz = [0, 0, 0];
      for (const { t, p } of s) {
        const x = t - te;
        const basis = [1, x, x * x];
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) A[i][j] += basis[i] * basis[j];
          bx[i] += basis[i] * p.x; by[i] += basis[i] * p.y; bz[i] += basis[i] * p.z;
        }
      }
      // Derivative of a + b x + c x^2 at x = 0 is b.
      return v3(solve3(A, bx)[1], solve3(A, by)[1], solve3(A, bz)[1]);
    },
  };
}

export const WINDOWS = [3, 5, 10] as const;

/** Every estimator variant the benchmark compares, in display order. */
export const ESTIMATORS: readonly ThrowEstimator[] = [
  lastFrame,
  ...WINDOWS.map(meanOfLast),
  ...WINDOWS.map(lsqSlope),
  ...WINDOWS.map(lsqQuadratic),
];

export function estimatorByName(name: string): ThrowEstimator {
  const e = ESTIMATORS.find((x) => x.name === name);
  if (!e) throw new Error(`unknown estimator ${name}`);
  return e;
}
