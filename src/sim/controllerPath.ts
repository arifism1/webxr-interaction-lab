// Scripted overhand throw: the hand moves on a circular arc (radius R, about a centre below the
// release point) whose angular speed ramps up with a smoothstep profile, peaks at release and then
// decays in the follow-through. The analytic release velocity is the ground truth.
//
// The tracker samples this path at ~72 Hz with frame-time jitter, occasional dropped frames and
// Gaussian position noise. The release instant falls uniformly inside a frame interval and is
// only detected at the next frame, exactly as with a trigger polled once per XR frame.

import { type Rng, uniform, gaussian, mulberry32 } from './rng.ts';
import { type Vec3, v3, add, sub, scale, norm, dot, rotateAbout } from './vec.ts';
import { launchVelocity } from './ballistics.ts';
import type { PoseSample } from './throwEstimators.ts';

/** World layout shared by the bench and the app (metres, y up, player faces -z). */
export const ARENA = {
  wallZ: -5,
  targetCenter: v3(0, 1.5, -5),
  targetRadius: 0.6,
} as const;

export interface SwingParams {
  releasePos: Vec3;
  releaseVel: Vec3;
  /** Radius of the hand arc near release (m). */
  radius: number;
  /** Duration of the acceleration phase (s). */
  swingTime: number;
  /** Duration of the follow-through (s). */
  followTime: number;
  /** Tilt of the arc plane about the throw direction (rad): 0 = pure overhand. */
  roll: number;
}

export interface TrackingParams {
  hz: number;
  /** Per-axis position noise, 1 sigma (mm). */
  noiseMm: number;
  /** Frame interval jitter, 1 sigma (ms). */
  jitterMs: number;
  /** Probability that a frame interval is doubled (missed frame). */
  dropRate: number;
}

export const DEFAULT_TRACKING: TrackingParams = { hz: 72, noiseMm: 1.5, jitterMs: 1.0, dropRate: 0.02 };

export interface ScriptedThrow {
  swing: SwingParams;
  /** Point on the wall plane the true release velocity hits. */
  aim: Vec3;
  /** Tracked samples (oldest first); the last one is the frame where the release is detected. */
  samples: PoseSample[];
  /** Detection delay: time from true release to the detecting frame (s). */
  detectDelay: number;
}

const smooth = (x: number) => x * x * (3 - 2 * x);

/** Arc angle (rad) and angular speed (rad/s) at time tau relative to release. */
function arcAngle(s: SwingParams, tau: number): { phi: number; omega: number } {
  const w = Math.hypot(s.releaseVel.x, s.releaseVel.y, s.releaseVel.z) / s.radius;
  const T = s.swingTime, F = s.followTime;
  if (tau <= -T) return { phi: -0.5 * w * T, omega: 0 };
  if (tau <= 0) {
    const x = (tau + T) / T;
    return { phi: w * T * (x ** 3 - x ** 4 / 2 - 0.5), omega: w * smooth(x) };
  }
  if (tau < F) {
    const y = tau / F;
    return { phi: w * F * (y - (y ** 3 - y ** 4 / 2)), omega: w * (1 - smooth(y)) };
  }
  return { phi: 0.5 * w * F, omega: 0 };
}

function arcFrame(s: SwingParams) {
  const d = norm(s.releaseVel);
  const up = v3(0, 1, 0);
  const n = rotateAbout(norm(sub(up, scale(d, dot(up, d)))), d, s.roll);
  const centre = sub(s.releasePos, scale(n, s.radius));
  return { d, n, centre };
}

/** True hand position at time tau (s) relative to release. */
export function handPosition(s: SwingParams, tau: number): Vec3 {
  const { d, n, centre } = arcFrame(s);
  const { phi } = arcAngle(s, tau);
  return add(centre, add(scale(n, s.radius * Math.cos(phi)), scale(d, s.radius * Math.sin(phi))));
}

/** True hand velocity at time tau; at tau = 0 it equals `releaseVel` exactly. */
export function handVelocity(s: SwingParams, tau: number): Vec3 {
  const { d, n } = arcFrame(s);
  const { phi, omega } = arcAngle(s, tau);
  return scale(add(scale(n, -Math.sin(phi)), scale(d, Math.cos(phi))), s.radius * omega);
}

/** Random but plausible throw toward the wall target. */
export function randomSwing(rng: Rng, playerX = uniform(rng, -0.6, 0.6)): { swing: SwingParams; aim: Vec3 } {
  const releasePos = v3(playerX + uniform(rng, -0.15, 0.35), uniform(rng, 1.55, 1.85), uniform(rng, -0.45, -0.25));
  const r = 0.4 * Math.sqrt(rng());
  const a = 2 * Math.PI * rng();
  const c = ARENA.targetCenter;
  const aim = v3(c.x + r * Math.cos(a), c.y + r * Math.sin(a), ARENA.wallZ);
  const releaseVel = launchVelocity(releasePos, aim, uniform(rng, 0.45, 0.75));
  const swing: SwingParams = {
    releasePos,
    releaseVel,
    radius: uniform(rng, 0.8, 1.4),
    swingTime: uniform(rng, 0.2, 0.3),
    followTime: 0.15,
    roll: uniform(rng, -0.4, 0.4),
  };
  return { swing, aim };
}

/** Sample the swing like an XR runtime would, up to and including the frame that sees the release. */
export function trackSwing(swing: SwingParams, rng: Rng, tp: TrackingParams = DEFAULT_TRACKING): { samples: PoseSample[]; detectDelay: number } {
  const dt = 1 / tp.hz;
  const sigma = tp.noiseMm / 1000;
  let t = -(swing.swingTime + 0.15) - rng() * dt;
  const samples: PoseSample[] = [];
  for (;;) {
    const p = handPosition(swing, t);
    samples.push({ t, p: v3(p.x + sigma * gaussian(rng), p.y + sigma * gaussian(rng), p.z + sigma * gaussian(rng)) });
    if (t >= 0) break;
    const base = rng() < tp.dropRate ? 2 * dt : dt;
    t += Math.max(0.25 * dt, base + (tp.jitterMs / 1000) * gaussian(rng));
  }
  return { samples, detectDelay: t };
}

/** One complete scripted throw from a seed and throw index (deterministic). */
export function scriptedThrow(seed: number, index: number, tp: TrackingParams = DEFAULT_TRACKING): ScriptedThrow {
  const rng = mulberry32((Math.imul(seed, 2654435761) ^ Math.imul(index + 1, 40503)) >>> 0);
  const { swing, aim } = randomSwing(rng);
  const { samples, detectDelay } = trackSwing(swing, rng, tp);
  return { swing, aim, samples, detectDelay };
}
