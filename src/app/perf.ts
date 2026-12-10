// Render-budget benchmark page: ?bench=perf&mode=plain|instanced|merged&seed=N&frames=300&dynamic=0
// 500 seeded props from 4 geometry types, drawn as individual meshes, one InstancedMesh per
// geometry, or one merged BufferGeometry per geometry. A fixed, frame-indexed camera orbit makes
// every mode render the same views. Results land on window.__perfResult for bench/perf.mjs.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, uniform } from '../sim/rng.ts';

export type PerfMode = 'plain' | 'instanced' | 'merged';
const COUNT = 500;
const WARMUP = 30;

const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function runPerf(params: URLSearchParams): void {
  const mode = (params.get('mode') ?? 'instanced') as PerfMode;
  const seed = Number(params.get('seed') ?? 1);
  const frames = Number(params.get('frames') ?? 300);
  const dynamic = Math.min(COUNT, Number(params.get('dynamic') ?? 0));
  document.getElementById('start')?.remove();

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(1280, 720);
  document.getElementById('app')!.appendChild(renderer.domElement);
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = {
    renderer: dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)),
    vendor: dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR)),
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b0f14');
  scene.add(new THREE.HemisphereLight('#c9d1d9', '#1f2428', 1.6));
  const sun = new THREE.DirectionalLight('#ffffff', 1.5);
  sun.position.set(2, 5, 3);
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 12), new THREE.MeshStandardMaterial({ color: '#161b22' }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const geos = [
    new THREE.BoxGeometry(0.2, 0.2, 0.2),
    new THREE.SphereGeometry(0.12, 16, 12),
    new THREE.CylinderGeometry(0.09, 0.09, 0.25, 16),
    new THREE.IcosahedronGeometry(0.13, 1),
  ];
  const mats = ['#58a6ff', '#f0883e', '#3fb950', '#f778ba'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 }));
  const rng = mulberry32(seed);
  const items = Array.from({ length: COUNT }, (_, i) => {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(uniform(rng, -4, 4), uniform(rng, 0.1, 2.8), uniform(rng, -5, 5)),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 6.28, rng() * 6.28, rng() * 6.28)),
      new THREE.Vector3().setScalar(uniform(rng, 0.7, 1.3)),
    );
    return { type: i % geos.length, matrix: m };
  });
  const movers = items.map((_, i) => i).filter((i) => i % Math.max(1, Math.floor(COUNT / Math.max(1, dynamic))) === 0).slice(0, dynamic);

  // Build the chosen representation; `move(i, dy)` shifts prop i vertically (dynamic props).
  let move: (i: number, dy: number) => void = () => {};
  let finishFrame: () => void = () => {};
  if (mode === 'plain') {
    const meshes = items.map((it) => {
      const mesh = new THREE.Mesh(geos[it.type], mats[it.type]);
      it.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
      scene.add(mesh);
      return mesh;
    });
    move = (i, dy) => { meshes[i].position.y += dy; };
  } else if (mode === 'instanced') {
    const perType = geos.map((g, t) => {
      const idx = items.map((it, i) => (it.type === t ? i : -1)).filter((i) => i >= 0);
      const im = new THREE.InstancedMesh(g, mats[t], idx.length);
      idx.forEach((i, k) => im.setMatrixAt(k, items[i].matrix));
      im.computeBoundingSphere();
      scene.add(im);
      return { im, slot: new Map(idx.map((i, k) => [i, k])) };
    });
    const m = new THREE.Matrix4();
    const dirty = new Set<THREE.InstancedMesh>();
    move = (i, dy) => {
      const { im, slot } = perType[items[i].type];
      const k = slot.get(i)!;
      im.getMatrixAt(k, m);
      m.elements[13] += dy;
      im.setMatrixAt(k, m);
      dirty.add(im);
    };
    finishFrame = () => { dirty.forEach((im) => { im.instanceMatrix.needsUpdate = true; }); dirty.clear(); };
  } else {
    const ranges = new Map<number, { geo: THREE.BufferGeometry; start: number; count: number }>();
    geos.forEach((g, t) => {
      const parts: THREE.BufferGeometry[] = [];
      let start = 0;
      items.forEach((it, i) => {
        if (it.type !== t) return;
        const c = g.clone().applyMatrix4(it.matrix);
        parts.push(c);
        ranges.set(i, { geo: null as unknown as THREE.BufferGeometry, start, count: c.getAttribute('position').count });
        start += c.getAttribute('position').count;
      });
      const merged = mergeGeometries(parts, false)!;
      parts.forEach((p) => p.dispose());
      items.forEach((it, i) => { if (it.type === t) ranges.get(i)!.geo = merged; });
      scene.add(new THREE.Mesh(merged, mats[t]));
    });
    const dirty = new Set<THREE.BufferGeometry>();
    move = (i, dy) => {
      const r = ranges.get(i)!;
      const pos = r.geo.getAttribute('position') as THREE.BufferAttribute;
      for (let v = r.start; v < r.start + r.count; v++) pos.setY(v, pos.getY(v) + dy);
      dirty.add(r.geo);
    };
    finishFrame = () => { dirty.forEach((g) => { g.getAttribute('position').needsUpdate = true; }); dirty.clear(); };
  }

  const camera = new THREE.PerspectiveCamera(75, 1280 / 720, 0.05, 40);
  const frameMs: number[] = [], renderMs: number[] = [], submitMs: number[] = [], syncMs: number[] = [], updateMs: number[] = [];
  const px = new Uint8Array(4);
  let calls = 0, triangles = 0, n = 0, prev = 0;
  const total = WARMUP + frames;
  const tick = (now: number) => {
    if (n > 0 && n > WARMUP) frameMs.push(now - prev);
    prev = now;
    const a = (n / total) * Math.PI * 2;
    camera.position.set(Math.cos(a) * 2.5, 1.6 + 0.3 * Math.sin(2 * a), Math.sin(a) * 3);
    camera.lookAt(Math.cos(a + 1.2) * 4, 1.2, Math.sin(a + 1.2) * 5);
    const tu = performance.now();
    if (dynamic) {
      const dy = 0.01 * Math.sin(n * 0.2);
      for (const i of movers) move(i, dy);
      finishFrame();
    }
    const t0 = performance.now();
    renderer.render(scene, camera);
    const ts = performance.now();
    gl.finish();
    const t1 = performance.now();
    // A 1-pixel readback cannot return before the GPU has finished the frame.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t2 = performance.now();
    if (n >= WARMUP) {
      renderMs.push(t1 - t0);
      submitMs.push(ts - t0);
      syncMs.push(t2 - t0);
      updateMs.push(t0 - tu);
      calls = Math.max(calls, renderer.info.render.calls);
      triangles = Math.max(triangles, renderer.info.render.triangles);
    }
    n++;
    if (n < total) requestAnimationFrame(tick);
    else {
      (window as unknown as { __perfResult: unknown }).__perfResult = {
        mode, seed, frames, dynamic, props: COUNT, geometryTypes: geos.length,
        drawCallsMax: calls, trianglesMax: triangles,
        frameMsMean: avg(frameMs), frameMsP95: pct(frameMs, 0.95),
        renderCpuMsMean: avg(renderMs), renderCpuMsP95: pct(renderMs, 0.95),
        submitMsMean: avg(submitMs), syncMsMean: avg(syncMs), syncMsP95: pct(syncMs, 0.95),
        updateMsMean: avg(updateMs),
        gpu, dpr: 1, size: [1280, 720], userAgent: navigator.userAgent,
      };
    }
  };
  requestAnimationFrame(tick);
  (window as unknown as { __game: unknown }).__game = { get frame() { return n; } };
}
