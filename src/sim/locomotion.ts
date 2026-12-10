// Locomotion comfort proxies over a scripted waypoint route.
// These are proxies (exposure to artificial motion, angular velocity, discontinuities), not a
// measurement of sickness; no people were tested.

import { type Rng, uniform, gaussian } from './rng.ts';

export type LocoMode = 'teleport' | 'smooth' | 'smooth-vignette' | 'smooth-vignette-snap';
export const LOCO_MODES: readonly LocoMode[] = ['teleport', 'smooth', 'smooth-vignette', 'smooth-vignette-snap'];

export interface LocoParams {
  walkSpeed: number; // m/s
  accel: number; // m/s^2
  turnRate: number; // rad/s, smooth (thumbstick) turning
  snapAngle: number; // rad
  snapPause: number; // s per snap (flick + settle)
  teleportRange: number; // m, max hop
  aimTime: number; // s, mean time to aim a teleport
  aimSd: number; // s
  fadeTime: number; // s, blackout per teleport
  vignetteMax: number; // fraction of view covered at full speed or turn rate
  vignetteTau: number; // s, vignette fade time constant
}

export const DEFAULT_LOCO: LocoParams = {
  walkSpeed: 2.0,
  accel: 4.0,
  turnRate: (90 * Math.PI) / 180,
  snapAngle: (45 * Math.PI) / 180,
  snapPause: 0.25,
  teleportRange: 4.0,
  aimTime: 0.8,
  aimSd: 0.2,
  fadeTime: 0.15,
  vignetteMax: 0.6,
  vignetteTau: 0.15,
};

export interface Waypoint {
  x: number;
  z: number;
}

export interface LocoMetrics {
  mode: LocoMode;
  routeLength: number;
  routeTime: number; // s
  vectionSeconds: number; // s of artificial continuous motion (translation or rotation)
  peakAngularVelocity: number; // deg/s of artificial rotation
  discontinuities: number; // teleports + snap turns
  meanVignette: number; // mean fraction of view covered (vignette or teleport fade) over the route
  visibleFlowSeconds: number; // vection seconds weighted by the uncovered share of the view
}

/** Seeded route: `n` legs of 3-8 m with heading changes of 20-150 degrees. */
export function makeRoute(rng: Rng, n = 10): Waypoint[] {
  const pts: Waypoint[] = [{ x: 0, z: 0 }];
  let heading = 0;
  for (let i = 0; i < n; i++) {
    const turn = ((uniform(rng, 20, 150) * Math.PI) / 180) * (rng() < 0.5 ? -1 : 1);
    if (i > 0) heading += turn;
    const L = uniform(rng, 3, 8);
    const p = pts[pts.length - 1];
    pts.push({ x: p.x + L * Math.sin(heading), z: p.z - L * Math.cos(heading) });
  }
  return pts;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const headingTo = (a: Waypoint, b: Waypoint) => Math.atan2(b.x - a.x, -(b.z - a.z));
const legLength = (a: Waypoint, b: Waypoint) => Math.hypot(b.x - a.x, b.z - a.z);

export function routeLength(route: readonly Waypoint[]): number {
  let L = 0;
  for (let i = 1; i < route.length; i++) L += legLength(route[i - 1], route[i]);
  return L;
}

function teleportRoute(route: readonly Waypoint[], p: LocoParams, rng: Rng): LocoMetrics {
  let time = 0, disc = 0, covered = 0, yaw = 0;
  for (let i = 1; i < route.length; i++) {
    const err = wrap(headingTo(route[i - 1], route[i]) - yaw);
    const snaps = Math.round(Math.abs(err) / p.snapAngle);
    disc += snaps;
    time += snaps * p.snapPause;
    yaw = headingTo(route[i - 1], route[i]); // the residual is covered by a real head turn
    const hops = Math.ceil(legLength(route[i - 1], route[i]) / p.teleportRange - 1e-9);
    for (let h = 0; h < hops; h++) {
      time += Math.max(0.3, p.aimTime + p.aimSd * gaussian(rng)) + p.fadeTime;
      covered += p.fadeTime;
    }
    disc += hops;
  }
  return {
    mode: 'teleport', routeLength: routeLength(route), routeTime: time, vectionSeconds: 0,
    peakAngularVelocity: 0, discontinuities: disc, meanVignette: covered / time, visibleFlowSeconds: 0,
  };
}

function smoothRoute(route: readonly Waypoint[], mode: LocoMode, p: LocoParams, dt: number): LocoMetrics {
  const vignette = mode !== 'smooth';
  const snap = mode === 'smooth-vignette-snap';
  let x = route[0].x, z = route[0].z, yaw = 0, speed = 0, time = 0;
  let vection = 0, peakW = 0, disc = 0, cov = 0, covInt = 0, flow = 0;
  const step = (moving: boolean, w: number) => {
    const target = vignette ? p.vignetteMax * Math.min(1, Math.max(speed / p.walkSpeed, Math.abs(w) / p.turnRate)) : 0;
    cov += (target - cov) * (1 - Math.exp(-dt / p.vignetteTau));
    covInt += cov * dt;
    if (moving) { vection += dt; flow += (1 - cov) * dt; }
    peakW = Math.max(peakW, Math.abs(w));
    time += dt;
  };
  for (let i = 1; i < route.length; i++) {
    const wp = route[i];
    if (snap) {
      // Snap so the leg is roughly ahead, then walk straight (steering covers the residual).
      const err = wrap(headingTo({ x, z }, wp) - yaw);
      const snaps = Math.round(Math.abs(err) / p.snapAngle);
      disc += snaps;
      yaw += Math.sign(err) * snaps * p.snapAngle;
      // The player stops to flick the stick: no translation during the snap pause.
      if (snaps > 0) speed = 0;
      for (let k = 0; k < Math.round((snaps * p.snapPause) / dt); k++) step(false, 0);
    }
    const isLast = i === route.length - 1;
    for (let guard = 0; guard < 1e6; guard++) {
      const dx = wp.x - x, dz = wp.z - z;
      const d = Math.hypot(dx, dz);
      if (d < 0.25) break;
      const err = wrap(Math.atan2(dx, -dz) - yaw);
      // Smooth modes turn with the thumbstick; with snap turning the small residual is taken by a real head turn.
      const w = snap ? 0 : Math.max(-p.turnRate, Math.min(p.turnRate, err / dt));
      yaw += snap ? err : w * dt;
      const brake = isLast ? Math.sqrt(2 * p.accel * d) : Infinity;
      const want = Math.min(p.walkSpeed * Math.max(0, Math.cos(err)), brake);
      speed += Math.max(-p.accel * dt, Math.min(p.accel * dt, want - speed));
      x += speed * dt * Math.sin(yaw);
      z -= speed * dt * Math.cos(yaw);
      step(speed > 1e-3 || Math.abs(w) > 1e-3, w);
    }
  }
  return {
    mode, routeLength: routeLength(route), routeTime: time, vectionSeconds: vection,
    peakAngularVelocity: (peakW * 180) / Math.PI, discontinuities: disc, meanVignette: covInt / time, visibleFlowSeconds: flow,
  };
}

export function simulateRoute(route: readonly Waypoint[], mode: LocoMode, rng: Rng, p: LocoParams = DEFAULT_LOCO, dt = 1 / 90): LocoMetrics {
  return mode === 'teleport' ? teleportRoute(route, p, rng) : smoothRoute(route, mode, p, dt);
}
