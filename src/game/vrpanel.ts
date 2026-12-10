// In-VR menu and results board: a canvas-textured panel driven by the controller ray pointer.
import * as THREE from 'three';
import { NEON } from './world.ts';

export interface PanelButton {
  id: string;
  label: string;
  x: number; y: number; w: number; h: number; // canvas px
  accent?: string;
}

const W = 1024, H = 640;

export class VRPanel {
  readonly mesh: THREE.Mesh;
  private readonly canvas = document.createElement('canvas');
  private readonly tex: THREE.CanvasTexture;
  private buttons: PanelButton[] = [];
  private hover: string | null = null;
  private key = '';
  private title = '';
  private lines: string[] = [];

  constructor() {
    this.canvas.width = W;
    this.canvas.height = H;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.625), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, toneMapped: false }));
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
  }

  set(title: string, lines: string[], buttons: PanelButton[]): void {
    this.title = title;
    this.lines = lines;
    this.buttons = buttons;
    this.draw();
  }

  /** Ray test: returns the button under the ray (and highlights it). */
  pick(ray: THREE.Raycaster): string | null {
    if (!this.mesh.visible) return null;
    const hit = ray.intersectObject(this.mesh, false)[0];
    let id: string | null = null;
    if (hit?.uv) {
      const px = hit.uv.x * W, py = (1 - hit.uv.y) * H;
      id = this.buttons.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h)?.id ?? null;
    }
    if (id !== this.hover) { this.hover = id; this.draw(); }
    return hit ? id ?? '' : null;
  }

  private draw(): void {
    const key = JSON.stringify([this.title, this.lines, this.buttons, this.hover]);
    if (key === this.key) return;
    this.key = key;
    const g = this.canvas.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(18,9,34,0.92)';
    g.strokeStyle = NEON.purple; g.lineWidth = 6;
    g.beginPath(); g.roundRect(6, 6, W - 12, H - 12, 36); g.fill(); g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 72px "Arial Black", Impact, sans-serif';
    g.shadowColor = NEON.pink; g.shadowBlur = 24; g.fillStyle = '#ffffff';
    g.fillText(this.title, W / 2, 80);
    g.shadowBlur = 0;
    g.font = '700 38px system-ui, sans-serif'; g.fillStyle = '#d9ccf5';
    this.lines.forEach((l, i) => g.fillText(l, W / 2, 160 + i * 50));
    for (const b of this.buttons) {
      const on = b.id === this.hover;
      g.fillStyle = on ? (b.accent ?? NEON.cyan) : 'rgba(12,6,23,0.9)';
      g.strokeStyle = b.accent ?? NEON.cyan; g.lineWidth = 5;
      g.shadowColor = b.accent ?? NEON.cyan; g.shadowBlur = on ? 30 : 12;
      g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, b.h / 2); g.fill(); g.stroke();
      g.shadowBlur = 0;
      g.fillStyle = on ? '#0c0617' : '#ffffff';
      g.font = `900 ${b.h > 90 ? 52 : 36}px "Arial Black", Impact, sans-serif`;
      g.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 2);
    }
    this.tex.needsUpdate = true;
  }
}
