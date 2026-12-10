// Grab and throw, shared by the XR controllers and the desktop fallback.
// Each hand records its pose history (world space, frame timestamps) and, on release, hands it to
// the selected ThrowEstimator from the sim. Thrown props leave a fading trajectory trace.

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import type { PoseSample, ThrowEstimator } from '../sim/throwEstimators.ts';
import { lastFrame } from '../sim/throwEstimators.ts';
import { sampleFlight } from '../sim/ballistics.ts';
import { ARENA } from '../sim/controllerPath.ts';
import type { Prop } from './room.ts';

const HISTORY = 16;
const MAX_THROW_SPEED = 20; // m/s, guards against tracking glitches

export interface ThrowRecord {
  estimator: string;
  speed: number;
  prop: Prop;
}

export class Hand {
  readonly history: PoseSample[] = [];
  held: Prop | null = null;
  private readonly offset = new THREE.Vector3();

  /** Record the hand point for this frame (t in seconds). */
  track(t: number, p: THREE.Vector3): void {
    const last = this.history[this.history.length - 1];
    if (last && t <= last.t) return;
    this.history.push({ t, p: { x: p.x, y: p.y, z: p.z } });
    if (this.history.length > HISTORY) this.history.shift();
  }

  /** Forget the history, e.g. after a teleport (the jump is not hand motion). */
  clearHistory(): void {
    this.history.length = 0;
  }

  grab(prop: Prop, handPoint: THREE.Vector3): void {
    this.held = prop;
    prop.held = true;
    prop.inFlight = false;
    prop.body.type = CANNON.Body.KINEMATIC;
    prop.body.velocity.setZero();
    prop.body.angularVelocity.setZero();
    const bp = prop.body.position;
    this.offset.set(bp.x - handPoint.x, bp.y - handPoint.y, bp.z - handPoint.z);
    if (this.offset.length() > 0.15) this.offset.setLength(0.05);
  }

  /** Keep the held prop glued to the hand. */
  carry(handPoint: THREE.Vector3): void {
    if (!this.held) return;
    const b = this.held.body;
    b.position.set(handPoint.x + this.offset.x, handPoint.y + this.offset.y, handPoint.z + this.offset.z);
    b.velocity.setZero();
  }

  /**
   * Release with the estimator's velocity. Returns what was thrown, if anything.
   * `gain` is 1 for tracked controllers; the desktop fallback scales its short mouse flicks.
   */
  release(estimator: ThrowEstimator, gain = 1): ThrowRecord | null {
    const prop = this.held;
    if (!prop) return null;
    this.held = null;
    prop.held = false;
    const est = this.history.length >= estimator.window + 1 ? estimator : this.history.length >= 2 ? lastFrame : null;
    const v = est ? est.estimate(this.history) : { x: 0, y: 0, z: 0 };
    const vel = new THREE.Vector3(v.x, v.y, v.z).multiplyScalar(gain);
    if (vel.length() > MAX_THROW_SPEED) vel.setLength(MAX_THROW_SPEED);
    prop.body.type = CANNON.Body.DYNAMIC;
    prop.body.velocity.set(vel.x, vel.y, vel.z);
    prop.body.wakeUp();
    prop.inFlight = vel.length() > 1;
    return { estimator: est?.name ?? 'none', speed: vel.length(), prop };
  }
}

/** Fading polylines: the recorded flight of each throw, plus optional analytic predictions. */
export class TraceLayer {
  private readonly traces: { line: THREE.Line; age: number; life: number; follow?: Prop; n: number }[] = [];
  private readonly scene: THREE.Scene;
  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  private add(points: number, color: string, life: number, follow?: Prop, dashed = false): THREE.Line {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points * 3), 3));
    geo.setDrawRange(0, 0);
    const mat = dashed
      ? new THREE.LineDashedMaterial({ color, transparent: true, dashSize: 0.08, gapSize: 0.05 })
      : new THREE.LineBasicMaterial({ color, transparent: true });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this.traces.push({ line, age: 0, life, follow, n: 0 });
    if (this.traces.length > 24) this.dispose(this.traces.shift()!);
    return line;
  }

  /** Trace that records a prop's position every frame while it flies. */
  follow(prop: Prop, color = '#f0883e'): void {
    for (const tr of this.traces) if (tr.follow === prop) tr.follow = undefined;
    this.add(240, color, 6, prop);
  }

  /** Static analytic flight from p0 with velocity v up to the target wall. */
  predicted(p0: THREE.Vector3, v: THREE.Vector3, color: string, life = 8, dashed = true): void {
    const pts = sampleFlight(p0, v, ARENA.wallZ, 48);
    const line = this.add(pts.length, color, life, undefined, dashed);
    const arr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
    pts.forEach((p, i) => arr.setXYZ(i, p.x, p.y, p.z));
    arr.needsUpdate = true;
    line.geometry.setDrawRange(0, pts.length);
    if (dashed) line.computeLineDistances();
  }

  /** Small markers for tracked hand samples (e.g. the scripted swing). */
  points(samples: readonly PoseSample[], color: string, life = 8): void {
    const geo = new THREE.BufferGeometry().setFromPoints(samples.map((s) => new THREE.Vector3(s.p.x, s.p.y, s.p.z)));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.012, transparent: true }));
    this.scene.add(pts);
    this.traces.push({ line: pts as unknown as THREE.Line, age: 0, life, n: samples.length });
  }

  update(dt: number): void {
    for (let i = this.traces.length - 1; i >= 0; i--) {
      const tr = this.traces[i];
      tr.age += dt;
      if (tr.follow && tr.follow.inFlight && tr.n < 240) {
        const arr = tr.line.geometry.getAttribute('position') as THREE.BufferAttribute;
        const p = tr.follow.body.position;
        arr.setXYZ(tr.n++, p.x, p.y, p.z);
        arr.needsUpdate = true;
        tr.line.geometry.setDrawRange(0, tr.n);
      }
      const mat = tr.line.material as THREE.Material;
      mat.opacity = Math.max(0, 1 - Math.max(0, tr.age - tr.life * 0.5) / (tr.life * 0.5));
      if (tr.age > tr.life) {
        this.dispose(tr);
        this.traces.splice(i, 1);
      }
    }
  }

  private dispose(tr: { line: THREE.Line }): void {
    this.scene.remove(tr.line);
    tr.line.geometry.dispose();
    (tr.line.material as THREE.Material).dispose();
  }
}
