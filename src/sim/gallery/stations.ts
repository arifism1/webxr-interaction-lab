// Gallery layout: stations, can pyramids, moving targets on rails and the bonus bell.
// Pure data and closed-form motion, so the app, tests and any future bench share one source.

export interface P3 {
  x: number;
  y: number;
  z: number;
}

export interface CanStack {
  /** Shelf top centre. */
  shelf: P3;
  shelfWidth: number;
  rows: number;
  canRadius: number;
  canHeight: number;
}

export interface Rail {
  /** Centre of travel. */
  center: P3;
  /** Half-length of travel along x (m). */
  amplitude: number;
  /** Angular frequency of the ping-pong motion (rad/s). */
  omega: number;
  phase: number;
  radius: number; // target disc radius
}

export interface BottleRack {
  /** Lower tier centre (top of the plank), upper tier centre. */
  lower: P3;
  upper: P3;
  lowerCount: number;
  upperCount: number;
  spacing: number;
  radius: number;
  height: number;
}

export interface Station {
  id: string;
  name: string;
  /** Where the player stands (teleport pad). Facing is -z. */
  pad: P3;
  /** Ball tray, to the right of the pad. */
  tray: P3;
  cans?: CanStack;
  rails?: Rail[];
  bottles?: BottleRack;
}

export const BALL_RADIUS = 0.04;
export const BALLS_PER_TRAY = 5;

export const STATIONS: readonly Station[] = [
  {
    id: 'cans',
    name: 'Can Pyramid',
    pad: { x: -3.6, y: 0, z: 1.2 },
    tray: { x: -3.15, y: 0.95, z: 0.62 },
    cans: { shelf: { x: -3.6, y: 1.05, z: -1.7 }, shelfWidth: 1.2, rows: 4, canRadius: 0.06, canHeight: 0.24 },
  },
  {
    id: 'bottles',
    name: 'Bottle Smash',
    pad: { x: 0, y: 0, z: 1.2 },
    tray: { x: 0.45, y: 0.95, z: 0.62 },
    bottles: { lower: { x: 0, y: 0.95, z: -1.8 }, upper: { x: 0, y: 1.4, z: -2.0 }, lowerCount: 5, upperCount: 4, spacing: 0.2, radius: 0.036, height: 0.3 },
  },
  {
    id: 'ducks',
    name: 'Duck Gallery',
    pad: { x: 3.6, y: 0, z: 1.2 },
    tray: { x: 4.05, y: 0.95, z: 0.62 },
    rails: [
      { center: { x: 3.6, y: 1.15, z: -2.2 }, amplitude: 1.0, omega: 1.1, phase: 0, radius: 0.16 },
      { center: { x: 3.6, y: 1.7, z: -2.6 }, amplitude: 1.0, omega: -1.5, phase: 1.3, radius: 0.13 },
      { center: { x: 3.6, y: 2.25, z: -3.0 }, amplitude: 0.9, omega: 2.0, phase: 2.1, radius: 0.11 },
    ],
  },
];

/** The far bonus bell, above the prize wall, visible from every pad. */
export const BELL: P3 & { radius: number } = { x: 0, y: 3.5, z: -6.6, radius: 0.24 };

/** Bottle bottoms: a lower and an upper tier, centred on their planks. */
export function bottlePositions(r: BottleRack): P3[] {
  const row = (c: P3, n: number) => Array.from({ length: n }, (_, i) => ({ x: c.x + (i - (n - 1) / 2) * r.spacing, y: c.y, z: c.z }));
  return [...row(r.lower, r.lowerCount), ...row(r.upper, r.upperCount)];
}

/** Can positions (bottom centres) for a pyramid: `rows` on the bottom, one fewer each row up. */
export function pyramid(stack: CanStack): P3[] {
  const out: P3[] = [];
  const gap = 0.004;
  const step = 2 * stack.canRadius + gap;
  for (let row = 0; row < stack.rows; row++) {
    const n = stack.rows - row;
    const x0 = stack.shelf.x - ((n - 1) * step) / 2;
    for (let i = 0; i < n; i++) out.push({ x: x0 + i * step, y: stack.shelf.y + row * (stack.canHeight + gap), z: stack.shelf.z });
  }
  return out;
}

/** Target centre on its rail at time t (smooth ping-pong). */
export function railPosition(rail: Rail, t: number): P3 {
  return { x: rail.center.x + rail.amplitude * Math.sin(rail.omega * t + rail.phase), y: rail.center.y, z: rail.center.z };
}

/** Is a can knocked over? (fallen below its row height or pushed off its spot) */
export function canDown(home: P3, pos: P3, tiltCos: number, stack: CanStack): boolean {
  const moved = Math.hypot(pos.x - home.x, pos.z - home.z) > stack.canRadius * 2.5;
  const dropped = pos.y < home.y - stack.canHeight * 0.5;
  const tipped = tiltCos < 0.5; // more than 60 degrees from upright
  return moved || dropped || tipped;
}

/**
 * Ball versus a flat target disc facing +z. Returns null for no hit, otherwise the hit
 * distance from the centre as a fraction of the radius (0 = dead centre).
 */
export function discHit(ball: P3, prev: P3, centre: P3, radius: number, ballRadius = BALL_RADIUS): number | null {
  const plane = centre.z + ballRadius;
  if (!(prev.z > plane && ball.z <= plane)) return null;
  const f = (prev.z - plane) / (prev.z - ball.z);
  const x = prev.x + (ball.x - prev.x) * f, y = prev.y + (ball.y - prev.y) * f;
  const d = Math.hypot(x - centre.x, y - centre.y);
  return d <= radius + ballRadius * 0.5 ? Math.min(1, d / radius) : null;
}

/** Bullseye if the hit lands in the inner 35% of the radius. */
export const BULLSEYE_FRACTION = 0.35;

/** Which station is "hot" (pays double in Rush) at time t; changes every `period` seconds, never twice in a row. */
export function hotStation(t: number, seed: number, period = 8, n = 3): number {
  const pick = (k: number) => {
    let a = (Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(k + 7, 0x85ebca6b)) >>> 0;
    a = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) >>> 0;
    return ((a ^ (a >>> 13)) >>> 0) % n;
  };
  const k = Math.floor(Math.max(0, t) / period);
  let cur = pick(0);
  for (let i = 1; i <= k; i++) { const nx = pick(i); cur = nx === cur ? (nx + 1) % n : nx; }
  return cur;
}

/** The station a hit kind belongs to (the bell belongs to none). */
export function stationOfKind(kind: string): number {
  return kind === 'can' ? 0 : kind === 'bottle' ? 1 : kind === 'target' || kind === 'bullseye' ? 2 : -1;
}

export function stationNearest(x: number, z: number): Station {
  return STATIONS.reduce((best, s) => (Math.hypot(s.pad.x - x, s.pad.z - z) < Math.hypot(best.pad.x - x, best.pad.z - z) ? s : best), STATIONS[0]);
}
