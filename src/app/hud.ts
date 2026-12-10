// DOM debug overlay: fps, frame ms with sparkline, renderer.info draw calls and triangles,
// estimator, last throw and score. Updated a few times per second to stay cheap.

import type * as THREE from 'three';

export interface HudState {
  estimator: string;
  locomotion: string;
  lastThrow: string;
  hits: number;
  throws: number;
  score: number;
  message: string;
}

export class Hud {
  private readonly el: HTMLElement;
  private readonly spark: HTMLCanvasElement;
  private readonly frameMs: number[] = [];
  private acc = 0;
  private frames = 0;
  private fps = 0;
  private renderer: THREE.WebGLRenderer;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.el = document.getElementById('hud')!;
    this.spark = document.createElement('canvas');
    this.spark.width = 180;
    this.spark.height = 36;
    this.spark.className = 'spark';
  }

  /** Call once per frame after rendering. */
  tick(dtMs: number, s: HudState, info: { calls: number; triangles: number }, t: { physicsMs: number; renderMs: number }): void {
    this.frameMs.push(dtMs);
    if (this.frameMs.length > 120) this.frameMs.shift();
    this.acc += dtMs;
    this.frames++;
    if (this.acc < 250) return;
    this.fps = (1000 * this.frames) / this.acc;
    const mean = this.acc / this.frames;
    this.acc = 0;
    this.frames = 0;
    const xr = this.renderer.xr.isPresenting ? 'XR' : 'desktop';
    this.el.innerHTML = `
      <div class="row"><b>${this.fps.toFixed(0)}</b> fps <span class="dim">·</span> <b>${mean.toFixed(1)}</b> ms <span class="dim">(72 Hz budget 13.9)</span></div>
      <div class="sparkwrap"></div>
      <div class="row">physics <b>${t.physicsMs.toFixed(2)}</b> ms <span class="dim">·</span> render() <b>${t.renderMs.toFixed(2)}</b> ms</div>
      <div class="row">draw calls <b>${info.calls}</b> <span class="dim">·</span> tris <b>${info.triangles.toLocaleString()}</b> <span class="dim">· ${xr}</span></div>
      <div class="row">estimator <b class="acc">${s.estimator}</b> <span class="dim">[E]</span></div>
      <div class="row">locomotion <b>${s.locomotion}</b> <span class="dim">[T/V/G]</span></div>
      <div class="row">last throw <b>${s.lastThrow}</b></div>
      <div class="row">hits <b>${s.hits}</b>/${s.throws} <span class="dim">·</span> score <b>${s.score}</b></div>
      ${s.message ? `<div class="row msg">${s.message}</div>` : ''}`;
    this.el.querySelector('.sparkwrap')!.appendChild(this.spark);
    this.drawSpark();
  }

  private drawSpark(): void {
    const g = this.spark.getContext('2d')!;
    const { width: w, height: h } = this.spark;
    g.clearRect(0, 0, w, h);
    const maxMs = 33.3;
    const y = (ms: number) => h - (Math.min(ms, maxMs) / maxMs) * h;
    g.strokeStyle = '#f85149';
    g.setLineDash([3, 3]);
    g.beginPath(); g.moveTo(0, y(13.9)); g.lineTo(w, y(13.9)); g.stroke();
    g.setLineDash([]);
    g.strokeStyle = '#58a6ff';
    g.beginPath();
    this.frameMs.forEach((ms, i) => { const x = (i / 119) * w; if (i) g.lineTo(x, y(ms)); else g.moveTo(x, y(ms)); });
    g.stroke();
  }
}
