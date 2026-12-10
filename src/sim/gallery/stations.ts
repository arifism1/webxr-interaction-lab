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

export interface Station {
  id: string;
  name: string;
  /** Where the player stands (teleport pad). Facing is -z. */
  pad: P3;
  /** Ball tray, to the right of the pad. */
  tray: P3;
  cans?: CanStack;
  rails?: Rail[];
}

export const BALL_RADIUS = 0.04;
export const BALLS_PER_TRAY = 5;

export const STATIONS: readonly Station[] = [
  {
    id: 'cans',
    name: 'Can Pyramid',
    pad: { x: -2.4, y: 0, z: 1.2 },
    tray: { x: -1.95, y: 0.95, z: 0.85 },
    cans: { shelf: { x: -2.4, y: 1.05, z: -2.6 }, shelfWidth: 1.4, rows: 4, canRadius: 0.06, canHeight: 0.24 },
  },
  {
    id: 'ducks',
    name: 'Shooting Gallery',
    pad: { x: 2.4, y: 0, z: 1.2 },
    tray: { x: 2.85, y: 0.95, z: 0.85 },
    rails: [
      { center: { x: 2.4, y: 1.15, z: -3.2 }, amplitude: 1.1, omega: 1.1, phase: 0, radius: 0.16 },
      { center: { x: 2.4, y: 1.75, z: -3.6 }, amplitude: 1.1, omega: -1.5, phase: 1.3, radius: 0.13 },
      { center: { x: 2.4, y: 2.35, z: -4.0 }, amplitude: 1.0, omega: 2.0, phase: 2.1, radius: 0.11 },
    ],
  },
];

/** The far bonus bell, visible from both stations. */
export const BELL: P3 & { radius: number } = { x: 0, y: 3.3, z: -7.2, radius: 0.22 };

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

export function stationNearest(x: number, z: number): Station {
  return STATIONS.reduce((best, s) => (Math.hypot(s.pad.x - x, s.pad.z - z) < Math.hypot(best.pad.x - x, best.pad.z - z) ? s : best), STATIONS[0]);
}
