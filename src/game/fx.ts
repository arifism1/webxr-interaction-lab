// Juice: pooled particles (one InstancedMesh, one draw call), floating score pop-ups and camera shake.
import * as THREE from 'three';

const MAX = 600;

export class Particles {
  readonly mesh: THREE.InstancedMesh;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private life = new Float32Array(MAX);
  private maxLife = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private next = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly c = new THREE.Color();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.OctahedronGeometry(1, 0);
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < MAX; i++) { this.mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); this.mesh.setColorAt(i, this.c.set('#ffffff')); }
    scene.add(this.mesh);
  }

  burst(at: THREE.Vector3, color: THREE.ColorRepresentation, n = 24, speed = 2.5, size = 0.02, up = 1): void {
    const col = new THREE.Color(color);
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX;
      this.pos.set([at.x, at.y, at.z], i * 3);
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      const v = speed * (0.4 + 0.6 * Math.random());
      this.vel.set([v * Math.sin(ph) * Math.cos(th), v * Math.abs(Math.cos(ph)) * up + 0.5, v * Math.sin(ph) * Math.sin(th)], i * 3);
      this.maxLife[i] = this.life[i] = 0.5 + Math.random() * 0.5;
      this.size[i] = size * (0.6 + Math.random() * 0.8);
      this.c.copy(col).offsetHSL((Math.random() - 0.5) * 0.08, 0, (Math.random() - 0.5) * 0.2);
      this.mesh.setColorAt(i, this.c);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number): void {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const j = i * 3;
      this.vel[j + 1] -= 6 * dt;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < 0.01) { this.pos[j + 1] = 0.01; this.vel[j + 1] *= -0.3; this.vel[j] *= 0.6; this.vel[j + 2] *= 0.6; }
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      this.s.setScalar(this.life[i] > 0 ? this.size[i] * k : 0);
      this.q.setFromAxisAngle(this.p.set(0.3, 1, 0.2).normalize(), this.life[i] * 12);
      this.mesh.setMatrixAt(i, this.m.compose(this.p.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]), this.q, this.s));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Camera-facing text pop-ups ("+300 x3") that rise and fade. */
export class Popups {
  private items: { sprite: THREE.Sprite; age: number; life: number; vy: number; base: number; canvas: HTMLCanvasElement }[] = [];
  private readonly scene: THREE.Scene;
  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  private byKey = new Map<number, { sprite: THREE.Sprite; age: number; life: number; vy: number; base: number; canvas: HTMLCanvasElement }>();

  /** Create or update the pop-up for `key` (e.g. one per throw), re-popping it on every update. */
  upsert(key: number, at: THREE.Vector3, text: string, color: string, scale: number, sub?: string): void {
    const it = this.byKey.get(key);
    if (it && this.items.includes(it)) {
      Popups.paint(it.canvas, text, color, sub);
      (it.sprite.material as THREE.SpriteMaterial).map!.needsUpdate = true;
      it.age = Math.min(it.age, 0.05);
      it.base = Math.max(it.base, scale);
      it.sprite.position.x += (at.x - it.sprite.position.x) * 0.5;
      return;
    }
    // Stack above any live pop-up nearby so consecutive throws do not print over each other.
    const pos = at.clone();
    for (let k = 0; k < 4; k++) {
      if (!this.items.some((o) => o.age < o.life * 0.85 && Math.abs(o.sprite.position.x - pos.x) < 0.6 && Math.abs(o.sprite.position.y - pos.y) < 0.26)) break;
      pos.y += 0.26;
    }
    this.spawn(pos, text, color, scale, sub);
    this.byKey.set(key, this.items[this.items.length - 1]);
  }

  private static paint(c: HTMLCanvasElement, text: string, color: string, sub?: string): void {
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 104px "Arial Black", Impact, system-ui, sans-serif';
    g.lineJoin = 'round'; g.lineWidth = 14; g.strokeStyle = '#140a24';
    g.shadowColor = color; g.shadowBlur = 24;
    g.strokeText(text, 256, sub ? 80 : 96);
    g.fillStyle = color; g.fillText(text, 256, sub ? 80 : 96);
    if (sub) { g.font = `800 ${sub.length > 22 ? 34 : 44}px system-ui, sans-serif`; g.shadowBlur = 10; g.lineWidth = 8; g.strokeText(sub, 256, 160); g.fillStyle = '#ffffff'; g.fillText(sub, 256, 160); }
  }

  spawn(at: THREE.Vector3, text: string, color = '#ffe66d', scale = 0.5, sub?: string): void {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 192;
    Popups.paint(c, text, color, sub);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, toneMapped: false }));
    sprite.renderOrder = 900;
    sprite.position.copy(at);
    sprite.scale.set(scale * 2.67, scale, 1);
    this.scene.add(sprite);
    this.items.push({ sprite, age: 0, life: 1.5, vy: 0.55, base: scale, canvas: c });
  }

  update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.age += dt;
      it.sprite.position.y += it.vy * dt;
      it.vy *= 0.94;
      const pop = Math.min(1, it.age / 0.12);
      const s = 0.6 + 0.4 * (1 - (1 - pop) ** 3) + (it.age < 0.2 ? 0.15 * Math.sin((it.age / 0.2) * Math.PI) : 0);
      it.sprite.scale.set(s * 2.67 * it.base, s * it.base, 1);
      (it.sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, (it.life - it.age) / 0.35);
      if (it.age > it.life) {
        this.scene.remove(it.sprite);
        (it.sprite.material as THREE.SpriteMaterial).map?.dispose();
        it.sprite.material.dispose();
        this.items.splice(i, 1);
        for (const [k, v] of this.byKey) if (v === it) this.byKey.delete(k);
      }
    }
  }
}

/** Trauma-based screen shake for the desktop camera (never applied in XR). */
export class Shake {
  trauma = 0;
  enabled = true;
  private t = 0;
  add(amount: number): void {
    if (this.enabled) this.trauma = Math.min(1, this.trauma + amount);
  }
  /** Returns a small rotation offset (rad) to apply this frame. */
  update(dt: number): { x: number; y: number } {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.8);
    const k = this.trauma * this.trauma * 0.025;
    return { x: k * Math.sin(this.t * 53.1), y: k * Math.sin(this.t * 47.7 + 1.3) };
  }
}
