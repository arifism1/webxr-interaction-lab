// Runtime side of the stations: balls and trays, the can pyramid (one InstancedMesh), duck
// targets on rails, the bonus bell, and hit detection that reports to the game through callbacks.
// Positions, motion and hit tests come from the engine-free src/sim/gallery/stations.ts.

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { STATIONS, BELL, BALL_RADIUS, BALLS_PER_TRAY, BULLSEYE_FRACTION, pyramid, railPosition, discHit, canDown, bottlePositions, type P3 } from '../sim/gallery/stations.ts';
import type { Prop } from '../app/room.ts';
import { canvasTex, NEON, addRim, contactShadow } from './world.ts';

export interface Ball extends Prop {
  station: number;
  slot: THREE.Vector3;
  state: 'tray' | 'held' | 'flight';
  throwId: number;
  thrownAt: number;
  prev: THREE.Vector3;
  pop: number;
}

export interface GalleryEvents {
  hit(kind: 'can' | 'bottle' | 'target' | 'bullseye' | 'bell', at: THREE.Vector3, throwId: number | null): void;
  clear(at: THREE.Vector3, what: 'cans' | 'bottles'): void;
  impact(kind: 'can' | 'bounce', at: THREE.Vector3, speed: number): void;
}

type RailT = NonNullable<(typeof STATIONS)[number]['rails']>[number];
interface Duck { group: THREE.Group; face: THREE.Object3D; rail: RailT; down: number; flip: number; center: THREE.Vector3 }
const CANS = STATIONS.find((s) => s.cans)!.cans!;
const BOTTLES = STATIONS.find((s) => s.bottles)!.bottles!;
const RAILS = STATIONS.find((s) => s.rails)!.rails!;

const v = new THREE.Vector3();

export class Gallery {
  readonly balls: Ball[] = [];
  private readonly canMesh: THREE.InstancedMesh;
  private readonly canBodies: CANNON.Body[] = [];
  private readonly canHomes: P3[];
  private readonly canIsDown: boolean[] = [];
  private clearTimer = -1;
  private rebuildTimer = -1;
  private readonly ducks: Duck[] = [];
  private readonly ballMesh: THREE.InstancedMesh;
  private readonly bottleHomes: P3[];
  private readonly bottleMesh: THREE.InstancedMesh;
  private readonly bottleBodies: CANNON.Body[] = [];
  private readonly bottleBroken: boolean[] = [];
  private readonly pendingShatter = new Set<number>();
  private ballBodies = new Set<CANNON.Body>();
  private bottleClear = -1;
  private bottleRebuild = -1;
  private bellCooldown = 0;
  private bellSwing = 0;
  private bellVel = 0;
  private lastThrow = { id: 0, t: -99 };
  private readonly ev: GalleryEvents;
  private readonly bellPivot: THREE.Group;
  private lastClank = 0;
  private time = 0;

  constructor(scene: THREE.Scene, world: CANNON.World, bellPivot: THREE.Group, shadows: boolean, ev: GalleryEvents) {
    this.ev = ev;
    this.bellPivot = bellPivot;

    // ---------- balls ----------
    const ballTex = canvasTex(256, 128, (g) => {
      g.fillStyle = '#f7f3ea'; g.fillRect(0, 0, 256, 128);
      g.strokeStyle = '#e0263f'; g.lineWidth = 5;
      for (const off of [0, 128]) { g.beginPath(); for (let x = 0; x <= 128; x += 4) { const y = 64 + 38 * Math.sin((x / 128) * Math.PI * 2); if (x) g.lineTo(off + x, y); else g.moveTo(off + x, y); } g.stroke(); }
    });
    const ballGeo = new THREE.SphereGeometry(BALL_RADIUS, 20, 14);
    const ballMat = new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.45 });
    STATIONS.forEach((s, si) => {
      for (let k = 0; k < BALLS_PER_TRAY; k++) {
        const slot = new THREE.Vector3(s.tray.x - 0.18 + k * 0.09, s.tray.y + BALL_RADIUS + 0.012, s.tray.z);
        // Logic/raycast proxy only: all balls draw through one InstancedMesh.
        const mesh = new THREE.Mesh(ballGeo, ballMat);
        mesh.position.copy(slot);
        mesh.updateMatrixWorld();
        const body = new CANNON.Body({ mass: 0.15, shape: new CANNON.Sphere(BALL_RADIUS), linearDamping: 0, angularDamping: 0.3, type: CANNON.Body.KINEMATIC });
        body.position.set(slot.x, slot.y, slot.z);
        world.addBody(body);
        const ball: Ball = { mesh, body, radius: BALL_RADIUS, home: slot.clone(), held: false, inFlight: false, station: si, slot, state: 'tray', throwId: 0, thrownAt: 0, prev: slot.clone(), pop: 1 };
        body.addEventListener('collide', (e: { contact: CANNON.ContactEquation }) => {
          if (ball.state !== 'flight') return;
          const sp = Math.abs(e.contact.getImpactVelocityAlongNormal());
          if (sp > 1.2) this.ev.impact('bounce', mesh.position, sp);
        });
        this.balls.push(ball);
      }
    });

    this.ballMesh = new THREE.InstancedMesh(ballGeo, ballMat, this.balls.length);
    this.ballMesh.castShadow = shadows;
    this.ballMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.ballMesh.frustumCulled = false;
    scene.add(this.ballMesh);

    // ---------- cans ----------
    const stack = CANS;
    this.canHomes = pyramid(stack);
    const label = canvasTex(256, 128, (g) => {
      g.fillStyle = '#c0c4cc'; g.fillRect(0, 0, 256, 128);
      g.fillStyle = '#ffffff'; g.fillRect(0, 18, 256, 92);
      g.fillStyle = '#1b1b2f'; g.fillRect(0, 30, 256, 68);
      g.fillStyle = '#ffffff';
      g.font = '900 40px "Arial Black", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('POP!', 64, 64); g.fillText('POP!', 192, 64);
      g.fillStyle = '#c0c4cc'; g.fillRect(0, 0, 256, 6); g.fillRect(0, 122, 256, 6);
    });
    this.canMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(stack.canRadius, stack.canRadius, stack.canHeight, 20),
      addRim(new THREE.MeshStandardMaterial({ map: label, metalness: 0.55, roughness: 0.3 }), '#ffd6f0', 0.7),
      this.canHomes.length,
    );
    this.canMesh.castShadow = shadows;
    this.canMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const canColors = [NEON.pink, NEON.cyan, NEON.yellow, NEON.orange, '#ff5e5b', NEON.purple].map((c) => new THREE.Color(c));
    this.canHomes.forEach((_, i) => {
      this.canMesh.setColorAt(i, canColors[i % canColors.length]);
      const body = new CANNON.Body({ mass: 0.035, shape: new CANNON.Cylinder(stack.canRadius, stack.canRadius, stack.canHeight, 12), angularDamping: 0.1, allowSleep: true, sleepSpeedLimit: 0.08, sleepTimeLimit: 0.4 });
      body.addEventListener('collide', (e: { contact: CANNON.ContactEquation }) => {
        const sp = Math.abs(e.contact.getImpactVelocityAlongNormal());
        if (sp > 0.8 && this.time - this.lastClank > 0.04) {
          this.lastClank = this.time;
          this.ev.impact('can', new THREE.Vector3(body.position.x, body.position.y, body.position.z), sp);
        }
      });
      world.addBody(body);
      this.canBodies.push(body);
      this.canIsDown.push(false);
    });
    scene.add(this.canMesh);
    const cs = contactShadow(stack.shelfWidth * 0.8, 0.3, 0.5);
    cs.position.set(stack.shelf.x, stack.shelf.y + 0.002, stack.shelf.z);
    scene.add(cs);
    this.rebuildCans();

    // ---------- bottles ----------
    this.bottleHomes = bottlePositions(BOTTLES);
    const prof: THREE.Vector2[] = [];
    const R = BOTTLES.radius, Hb = BOTTLES.height;
    for (const [r, y] of [[0, 0], [R, 0], [R, 0.55], [R * 0.95, 0.62], [R * 0.4, 0.78], [R * 0.32, 0.95], [R * 0.36, 1], [0, 1]] as const) prof.push(new THREE.Vector2(r, y * Hb - Hb / 2));
    this.bottleMesh = new THREE.InstancedMesh(
      new THREE.LatheGeometry(prof, 18),
      addRim(new THREE.MeshStandardMaterial({ roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.78, envMapIntensity: 2 }), '#c8fff0', 1.1, 2),
      this.bottleHomes.length,
    );
    const glass = ['#2bb673', '#c97a1c', '#2f8fd8', '#2bb673', '#9be15d'].map((c) => new THREE.Color(c));
    this.bottleHomes.forEach((_, i) => {
      this.bottleMesh.setColorAt(i, glass[i % glass.length]);
      const body = new CANNON.Body({ mass: 0.25, shape: new CANNON.Cylinder(R, R, Hb, 10), allowSleep: true, sleepSpeedLimit: 0.08, sleepTimeLimit: 0.4 });
      body.addEventListener('collide', (e: { body: CANNON.Body; contact: CANNON.ContactEquation }) => {
        if (this.bottleBroken[i]) return;
        const sp = Math.abs(e.contact.getImpactVelocityAlongNormal());
        if (this.ballBodies.has(e.body) ? sp > 0.5 : sp > 2.2) this.pendingShatter.add(i);
      });
      world.addBody(body);
      this.bottleBodies.push(body);
      this.bottleBroken.push(false);
    });
    this.bottleMesh.castShadow = shadows;
    this.bottleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.bottleMesh);
    for (const c of [BOTTLES.lower, BOTTLES.upper]) {
      const sh = contactShadow(1.1, 0.22, 0.45);
      sh.position.set(c.x, c.y + 0.002, c.z);
      scene.add(sh);
    }
    this.rebuildBottles();
    this.ballBodies = new Set(this.balls.map((b) => b.body));

    // ---------- ducks ----------
    const duckTex = canvasTex(256, 256, (g) => {
      g.translate(128, 140);
      g.fillStyle = '#ffd23f'; g.strokeStyle = '#2b1a00'; g.lineWidth = 8;
      g.beginPath(); g.ellipse(0, 20, 100, 78, 0, 0, Math.PI * 2); g.fill(); g.stroke();
      g.beginPath(); g.arc(52, -62, 46, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#ff8c42'; g.beginPath(); g.moveTo(92, -66); g.lineTo(128, -54); g.lineTo(92, -44); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#1a1a1a'; g.beginPath(); g.arc(62, -70, 8, 0, Math.PI * 2); g.fill();
      for (const [r, c] of [[62, '#ffffff'], [46, '#e0263f'], [30, '#ffffff'], [15, '#e0263f']] as const) { g.fillStyle = c; g.beginPath(); g.arc(-8, 22, r, 0, Math.PI * 2); g.fill(); }
    });
    for (const rail of RAILS) {
      const group = new THREE.Group();
      // Texture ring (outer radius 62 px of 256, centre at px (120, 162)) is scaled to the rail's
      // hit radius and centred on the group origin; the pivot sits at the duck's base for the flip.
      const size = (rail.radius * 256) / 62;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: duckTex, transparent: true, alphaTest: 0.5, roughness: 0.6, side: THREE.DoubleSide }));
      face.castShadow = shadows;
      const pivot = new THREE.Group();
      pivot.position.y = -0.297 * size;
      face.position.set(0.03125 * size, 0.43 * size, 0);
      pivot.add(face);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 6), new THREE.MeshStandardMaterial({ color: '#777', metalness: 0.8 }));
      stick.position.y = -0.05;
      pivot.add(stick);
      group.add(pivot);
      scene.add(group);
      this.ducks.push({ group, face: pivot, rail, down: 0, flip: 0, center: new THREE.Vector3() });
    }
  }

  /** The game tells the gallery which throw is live, so knock-on hits can be attributed. */
  noteThrow(id: number, t: number): void {
    this.lastThrow = { id, t };
  }

  private attribution(): number | null {
    return this.time - this.lastThrow.t < 3 && this.lastThrow.id ? this.lastThrow.id : null;
  }

  rebuildCans(): void {
    this.canHomes.forEach((h, i) => {
      const b = this.canBodies[i];
      b.position.set(h.x, h.y + CANS.canHeight / 2 + 0.002, h.z);
      b.quaternion.set(0, 0, 0, 1);
      b.velocity.setZero();
      b.angularVelocity.setZero();
      b.sleep();
      this.canIsDown[i] = false;
    });
    this.clearTimer = this.rebuildTimer = -1;
  }

  rebuildBottles(): void {
    this.bottleHomes.forEach((h, i) => {
      const b = this.bottleBodies[i];
      b.collisionResponse = true;
      b.type = CANNON.Body.DYNAMIC;
      b.position.set(h.x, h.y + BOTTLES.height / 2 + 0.002, h.z);
      b.quaternion.set(0, 0, 0, 1);
      b.velocity.setZero();
      b.angularVelocity.setZero();
      b.sleep();
      this.bottleBroken[i] = false;
    });
    this.pendingShatter.clear();
    this.bottleClear = this.bottleRebuild = -1;
  }

  get bottlesStanding(): number {
    return this.bottleBroken.filter((b) => !b).length;
  }

  /** Return every ball to its tray (round start). */
  resetBalls(): void {
    for (const b of this.balls) this.returnBall(b);
  }

  returnBall(b: Ball): void {
    b.state = 'tray';
    b.held = b.inFlight = false;
    b.body.type = CANNON.Body.KINEMATIC;
    b.body.velocity.setZero();
    b.body.angularVelocity.setZero();
    b.body.position.set(b.slot.x, b.slot.y, b.slot.z);
    b.pop = 0;
  }

  /** Nearest tray ball to `p` within `maxDist`. */
  trayBallNear(p: THREE.Vector3, maxDist: number): Ball | null {
    let best: Ball | null = null, bd = maxDist;
    for (const b of this.balls) {
      if (b.state !== 'tray') continue;
      const d = v.set(b.body.position.x, b.body.position.y, b.body.position.z).distanceTo(p);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  /** Any tray ball of a station (desktop auto-grab). */
  trayBall(station: number): Ball | null {
    return this.balls.find((b) => b.station === station && b.state === 'tray') ?? null;
  }

  /** Position of a can that is still standing (for the scripted thrower), or null. */
  standingCan(): THREE.Vector3 | null {
    const i = this.canIsDown.findIndex((d) => !d);
    if (i < 0) return null;
    const b = this.canBodies[i].position;
    return new THREE.Vector3(b.x, b.y, b.z);
  }

  get cansStanding(): number {
    return this.canIsDown.filter((d) => !d).length;
  }

  update(dt: number): void {
    this.time += dt;
    // Balls: sync proxies and instances, hit tests, return to tray.
    let bi = 0;
    for (const b of this.balls) {
      const p = b.body.position;
      b.mesh.position.set(p.x, p.y, p.z);
      b.mesh.quaternion.set(b.body.quaternion.x, b.body.quaternion.y, b.body.quaternion.z, b.body.quaternion.w);
      if (b.pop < 1) { b.pop = Math.min(1, b.pop + dt * 4); const s = 1 - (1 - b.pop) ** 3; b.mesh.scale.setScalar(Math.max(0.01, s)); } else b.mesh.scale.setScalar(1);
      b.mesh.updateMatrixWorld();
      this.ballMesh.setMatrixAt(bi++, b.mesh.matrixWorld);
      if (b.held && b.state !== 'held') b.state = 'held';
      if (!b.held && b.state === 'held') { b.state = 'flight'; b.thrownAt = this.time; }
      if (b.state === 'flight') {
        const cur = new THREE.Vector3(p.x, p.y, p.z);
        this.testDucks(b, cur);
        this.testBell(b, cur);
        const age = this.time - b.thrownAt;
        const out = !Number.isFinite(p.x + p.y + p.z) || p.y < -0.2 || Math.abs(p.x) > 6.5 || p.z < -8.5 || p.z > 4.5 || p.y > 6;
        if (out || age > 4 || (age > 1.2 && b.body.velocity.length() < 0.15)) this.returnBall(b);
      }
      b.prev.set(p.x, p.y, p.z);
    }
    this.ballMesh.instanceMatrix.needsUpdate = true;
    // Cans.
    const stack = CANS;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1);
    this.canBodies.forEach((b, i) => {
      const bp = b.position, bq = b.quaternion;
      q.set(bq.x, bq.y, bq.z, bq.w);
      this.canMesh.setMatrixAt(i, m.compose(v.set(bp.x, bp.y, bp.z), q, s1));
      if (!this.canIsDown[i]) {
        const upY = 1 - 2 * (bq.x * bq.x + bq.z * bq.z);
        const home = this.canHomes[i];
        if (canDown({ x: home.x, y: home.y + stack.canHeight / 2, z: home.z }, { x: bp.x, y: bp.y, z: bp.z }, upY, stack)) {
          this.canIsDown[i] = true;
          this.ev.hit('can', new THREE.Vector3(bp.x, bp.y + 0.15, bp.z), this.attribution());
        }
      }
    });
    this.canMesh.instanceMatrix.needsUpdate = true;
    if (this.clearTimer < 0 && this.rebuildTimer < 0 && this.canIsDown.every((d) => d)) this.clearTimer = 0.6;
    if (this.clearTimer >= 0) {
      this.clearTimer -= dt;
      if (this.clearTimer < 0) { this.ev.clear(new THREE.Vector3(stack.shelf.x, stack.shelf.y + 0.5, stack.shelf.z), 'cans'); this.rebuildTimer = 1.4; }
    }
    if (this.rebuildTimer >= 0) {
      this.rebuildTimer -= dt;
      if (this.rebuildTimer < 0) this.rebuildCans();
    }
    // Bottles: shatter on a ball hit, a hard landing or a fall.
    for (let i = 0; i < this.bottleBodies.length; i++) {
      const b = this.bottleBodies[i];
      if (this.bottleBroken[i]) { this.bottleMesh.setMatrixAt(i, m.makeScale(0, 0, 0)); continue; }
      if (b.position.y < this.bottleHomes[i].y - 0.25) this.pendingShatter.add(i);
      if (this.pendingShatter.has(i)) {
        this.bottleBroken[i] = true;
        const at = new THREE.Vector3(b.position.x, b.position.y, b.position.z);
        b.collisionResponse = false;
        b.type = CANNON.Body.STATIC;
        b.position.set(0, -10 - i, 0);
        this.ev.hit('bottle', at, this.attribution());
        this.bottleMesh.setMatrixAt(i, m.makeScale(0, 0, 0));
        continue;
      }
      q.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      this.bottleMesh.setMatrixAt(i, m.compose(v.set(b.position.x, b.position.y, b.position.z), q, s1));
    }
    this.pendingShatter.clear();
    this.bottleMesh.instanceMatrix.needsUpdate = true;
    if (this.bottleClear < 0 && this.bottleRebuild < 0 && this.bottleBroken.every((x) => x)) this.bottleClear = 0.5;
    if (this.bottleClear >= 0) {
      this.bottleClear -= dt;
      if (this.bottleClear < 0) { this.ev.clear(new THREE.Vector3(BOTTLES.lower.x, BOTTLES.upper.y + 0.4, BOTTLES.lower.z), 'bottles'); this.bottleRebuild = 1.4; }
    }
    if (this.bottleRebuild >= 0) {
      this.bottleRebuild -= dt;
      if (this.bottleRebuild < 0) this.rebuildBottles();
    }
    // Ducks.
    for (const d of this.ducks) {
      const rp = railPosition(d.rail, this.time);
      d.group.position.set(rp.x, rp.y, rp.z);
      d.center.set(rp.x, rp.y, rp.z);
      if (d.down > 0) d.down -= dt;
      const target = d.down > 0 ? -Math.PI / 2 : 0;
      d.flip += (target - d.flip) * (1 - Math.exp(-dt * (d.down > 0 ? 25 : 10)));
      d.face.rotation.x = d.flip;
    }
    // Bell swing (damped pendulum).
    this.bellCooldown -= dt;
    this.bellVel += (-30 * this.bellSwing - 1.2 * this.bellVel) * dt;
    this.bellSwing += this.bellVel * dt;
    this.bellPivot.rotation.x = this.bellSwing;
  }

  private testDucks(b: Ball, cur: THREE.Vector3): void {
    for (const d of this.ducks) {
      if (d.down > 0) continue;
      const frac = discHit(cur, b.prev, d.center, d.rail.radius);
      if (frac === null) continue;
      d.down = 1.8;
      b.body.velocity.z = Math.abs(b.body.velocity.z) * 0.3;
      b.body.position.z = d.center.z + BALL_RADIUS + 0.01;
      this.ev.hit(frac <= BULLSEYE_FRACTION ? 'bullseye' : 'target', d.center.clone(), b.throwId || this.attribution());
    }
  }

  private testBell(b: Ball, cur: THREE.Vector3): void {
    if (this.bellCooldown > 0) return;
    const c = v.set(BELL.x, BELL.y, BELL.z);
    if (cur.distanceTo(c) > BELL.radius + BALL_RADIUS) return;
    this.bellCooldown = 1;
    this.bellVel += -2.5 * Math.sign(b.body.velocity.z || -1);
    const n = cur.clone().sub(c).normalize();
    const vel = new THREE.Vector3(b.body.velocity.x, b.body.velocity.y, b.body.velocity.z);
    vel.reflect(n).multiplyScalar(0.4);
    b.body.velocity.set(vel.x, vel.y, vel.z);
    this.ev.hit('bell', c.clone(), b.throwId || this.attribution());
  }
}
