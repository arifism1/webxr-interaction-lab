// Drag-free projectile flight to a vertical target plane (z = const), y up.
// The app's cannon-es ball uses the same gravity with linearDamping = 0, so both agree.

import { type Vec3, v3, dist } from './vec.ts';

export const GRAVITY = 9.81;

export function positionAt(p0: Vec3, v: Vec3, t: number, g = GRAVITY): Vec3 {
  return v3(p0.x + v.x * t, p0.y + v.y * t - 0.5 * g * t * t, p0.z + v.z * t);
}

/** Launch velocity that reaches `target` from `p0` after exactly `flightTime` seconds. */
export function launchVelocity(p0: Vec3, target: Vec3, flightTime: number, g = GRAVITY): Vec3 {
  const T = flightTime;
  return v3((target.x - p0.x) / T, (target.y - p0.y + 0.5 * g * T * T) / T, (target.z - p0.z) / T);
}

/** Where the ball crosses the plane z = planeZ, or null if it never gets there. */
export function crossPlaneZ(p0: Vec3, v: Vec3, planeZ: number, g = GRAVITY): { t: number; point: Vec3 } | null {
  const dz = planeZ - p0.z;
  if (Math.abs(v.z) < 1e-9 || dz / v.z <= 0) return null;
  const t = dz / v.z;
  return { t, point: positionAt(p0, v, t, g) };
}

/** Distance in the target plane between where the throw lands and the aimed point. Infinity if it never arrives. */
export function missDistance(p0: Vec3, v: Vec3, target: Vec3, g = GRAVITY): number {
  const hit = crossPlaneZ(p0, v, target.z, g);
  return hit ? dist(hit.point, target) : Infinity;
}

/** Polyline samples of the flight up to the plane (or `maxT`), for debug traces. */
export function sampleFlight(p0: Vec3, v: Vec3, planeZ: number, n = 32, maxT = 2, g = GRAVITY): Vec3[] {
  const hit = crossPlaneZ(p0, v, planeZ, g);
  const T = hit ? Math.min(hit.t, maxT) : maxT;
  const pts: Vec3[] = [];
  for (let i = 0; i <= n; i++) pts.push(positionAt(p0, v, (T * i) / n, g));
  return pts;
}
