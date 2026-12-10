// Moves the player rig: teleport (parabolic arc + floor marker + short fade) or smooth locomotion
// with a speed/turn-driven vignette. Vignette and fade are meshes on the camera, so they also
// render inside an XR session (DOM overlays do not). Constants match src/sim/locomotion.ts.

import * as THREE from 'three';
import { DEFAULT_LOCO } from '../sim/locomotion.ts';
import { ROOM, TABLE } from './room.ts';

export type RigMode = 'teleport' | 'smooth';

const ARC_SPEED = 7;
const ARC_STEPS = 60;
const ARC_DT = 0.025;

function overlay(fragment: string): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    uniforms: { amount: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 vUv; uniform float amount; ${fragment}`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), mat);
  m.position.z = -0.1;
  m.renderOrder = 1000;
  m.frustumCulled = false;
  m.visible = false;
  return m;
}

export class LocomotionRig {
  // Defaults follow the benchmark decisions (results/summary.json): teleport by default; the
  // smooth option uses the vignette and snap turning.
  mode: RigMode = 'teleport';
  vignetteOn = true;
  /** Snap turning (true) or continuous thumbstick turning (false) for the right stick. */
  snapTurn = true;
  /** Smoothed fraction of the view covered by the vignette. */
  coverage = 0;
  readonly rig: THREE.Group;
  private readonly camera: THREE.Camera;
  private readonly arc: THREE.Line;
  private readonly marker: THREE.Mesh;
  private readonly vignette = overlay('void main(){ float r = length(vUv - 0.5) * 2.0; float inner = 1.05 - amount * 1.15; gl_FragColor = vec4(0.0, 0.0, 0.0, smoothstep(inner, inner + 0.22, r)); }');
  private readonly fade = overlay('void main(){ gl_FragColor = vec4(0.0, 0.0, 0.0, amount); }');
  private fadeT = 0;
  private targetCoverage = 0;
  teleports = 0;

  /** Where a teleport may land; the lab uses its room bounds, the game passes its own. */
  isValid: (p: THREE.Vector3) => boolean = LocomotionRig.valid;

  constructor(scene: THREE.Scene, rig: THREE.Group, camera: THREE.Camera) {
    this.rig = rig;
    this.camera = camera;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ARC_STEPS * 3), 3));
    this.arc = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#39c5cf' }));
    this.arc.frustumCulled = false;
    this.arc.visible = false;
    this.marker = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.25, 32), new THREE.MeshBasicMaterial({ color: '#39c5cf', side: THREE.DoubleSide }));
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.visible = false;
    scene.add(this.arc, this.marker);
    camera.add(this.vignette, this.fade);
  }

  private static valid(p: THREE.Vector3): boolean {
    const m = 0.3;
    if (p.x < ROOM.minX + m || p.x > ROOM.maxX - m || p.z < ROOM.minZ + m || p.z > ROOM.maxZ - m) return false;
    return !(Math.abs(p.x - TABLE.x) < TABLE.w / 2 + 0.25 && Math.abs(p.z - TABLE.z) < TABLE.d / 2 + 0.25);
  }

  /** Show the teleport arc from `origin` along `dir`; returns the landing point if valid. */
  aim(origin: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 | null {
    const arr = this.arc.geometry.getAttribute('position') as THREE.BufferAttribute;
    const p = origin.clone();
    const v = dir.clone().normalize().multiplyScalar(ARC_SPEED);
    let n = 0, landing: THREE.Vector3 | null = null;
    for (; n < ARC_STEPS; n++) {
      arr.setXYZ(n, p.x, p.y, p.z);
      const next = p.clone().addScaledVector(v, ARC_DT);
      v.y -= 9.81 * ARC_DT;
      if (next.y <= 0) {
        const f = p.y / (p.y - next.y);
        landing = p.clone().lerp(next, f);
        landing.y = 0;
        arr.setXYZ(++n, landing.x, 0.01, landing.z);
        n++;
        break;
      }
      p.copy(next);
    }
    arr.needsUpdate = true;
    this.arc.geometry.setDrawRange(0, n);
    const ok = landing !== null && this.isValid(landing);
    (this.arc.material as THREE.LineBasicMaterial).color.set(ok ? '#39c5cf' : '#f85149');
    this.arc.visible = true;
    this.marker.visible = ok;
    if (ok) this.marker.position.set(landing!.x, 0.01, landing!.z);
    return ok ? landing : null;
  }

  hideArc(): void {
    this.arc.visible = false;
    this.marker.visible = false;
  }

  private headWorld(): THREE.Vector3 {
    return this.camera.getWorldPosition(new THREE.Vector3());
  }

  /** Move the rig so the head lands on `point` (xz), behind a short fade. */
  teleportTo(point: THREE.Vector3): void {
    const head = this.headWorld();
    this.rig.position.x += point.x - head.x;
    this.rig.position.z += point.z - head.z;
    this.fadeT = DEFAULT_LOCO.fadeTime;
    this.teleports++;
    this.hideArc();
  }

  /** Rotate the rig about the head (snap or smooth turning). */
  turn(angle: number): void {
    const head = this.headWorld();
    this.rig.position.sub(head).applyAxisAngle(new THREE.Vector3(0, 1, 0), angle).add(head);
    this.rig.rotation.y += angle;
  }

  /** Smooth locomotion: `move` is a world-space xz velocity (m/s), `yawRate` in rad/s. */
  smooth(move: THREE.Vector3, yawRate: number, dt: number): void {
    const speed = Math.hypot(move.x, move.z);
    if (speed > 0) {
      this.rig.position.x += move.x * dt;
      this.rig.position.z += move.z * dt;
      const head = this.headWorld();
      const cx = THREE.MathUtils.clamp(head.x, ROOM.minX + 0.3, ROOM.maxX - 0.3);
      const cz = THREE.MathUtils.clamp(head.z, ROOM.minZ + 0.3, ROOM.maxZ - 0.3);
      this.rig.position.x += cx - head.x;
      this.rig.position.z += cz - head.z;
    }
    if (yawRate !== 0) this.turn(yawRate * dt);
    this.targetCoverage = Math.max(this.targetCoverage, DEFAULT_LOCO.vignetteMax * Math.min(1, Math.max(speed / DEFAULT_LOCO.walkSpeed, Math.abs(yawRate) / DEFAULT_LOCO.turnRate)));
  }

  update(dt: number): void {
    const target = this.vignetteOn && this.mode === 'smooth' ? this.targetCoverage : 0;
    this.coverage += (target - this.coverage) * (1 - Math.exp(-dt / DEFAULT_LOCO.vignetteTau));
    this.targetCoverage = 0;
    this.vignette.visible = this.coverage > 0.005;
    this.vignette.material.uniforms.amount.value = this.coverage;
    this.fadeT = Math.max(0, this.fadeT - dt);
    this.fade.visible = this.fadeT > 0;
    this.fade.material.uniforms.amount.value = this.fadeT > 0 ? 1 : 0;
  }
}
