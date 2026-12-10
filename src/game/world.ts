// "Knockdown Alley" art direction: a late-night neon carnival arcade. Dark plum hall, glossy
// patterned floor with neon spill, three striped booths, a prize wall of plush toys under the
// bonus bell, arcade cabinets, posters, light cones with dust motes and string lights.
// Budget: few real lights (hemi + shadowed key + two coloured fills); everything static is merged
// per material at the end, repeats are instanced, the rest is emissive or baked into textures.

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { STATIONS, BELL } from '../sim/gallery/stations.ts';
import { mulberry32 } from '../sim/rng.ts';

export const HALL = { minX: -6, maxX: 6, minZ: -8, maxZ: 4, height: 4.6 } as const;
export const NEON = { pink: '#ff3fa4', cyan: '#2de2e6', yellow: '#ffd23f', purple: '#9b5de5', orange: '#ff8c42', green: '#5dff8b' } as const;
const STATION_COLORS = [NEON.pink, NEON.green, NEON.cyan];

export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Fresnel rim light injected into a standard material (cheap backlight look, no extra light). */
export function addRim(mat: THREE.MeshStandardMaterial, color: THREE.ColorRepresentation, strength = 0.9, power = 2.5): THREE.MeshStandardMaterial {
  const c = new THREE.Color(color);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.rimColor = { value: c };
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform vec3 rimColor;\nvoid main() {')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n{ float rim = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), ${power.toFixed(2)}); gl_FragColor.rgb += rimColor * rim * ${strength.toFixed(2)}; }`);
  };
  mat.customProgramCacheKey = () => `rim-${c.getHexString()}-${strength}-${power}`;
  return mat;
}

/** Neon text on a transparent canvas, drawn with layered glow. */
export function neonSign(text: string, color: string, width = 2, sub?: string): THREE.Mesh {
  const W = 1024, H = sub ? 384 : 256;
  const tex = canvasTex(W, H, (g) => {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = sub ? 150 : 170;
    g.font = `900 ${size}px "Arial Black", Impact, system-ui, sans-serif`;
    const tw = g.measureText(text).width;
    if (tw > W * 0.88) { size = Math.floor((size * W * 0.88) / tw); g.font = `900 ${size}px "Arial Black", Impact, system-ui, sans-serif`; }
    for (const [blur, alpha] of [[60, 0.9], [30, 1], [10, 1]] as const) {
      g.shadowColor = color; g.shadowBlur = blur; g.globalAlpha = alpha;
      g.strokeStyle = color; g.lineWidth = 10; g.strokeText(text, W / 2, sub ? 130 : H / 2);
    }
    g.shadowBlur = 0; g.globalAlpha = 1; g.lineWidth = 3; g.strokeStyle = '#ffffff';
    g.strokeText(text, W / 2, sub ? 130 : H / 2);
    if (sub) {
      g.font = '800 72px system-ui, sans-serif';
      g.shadowColor = color; g.shadowBlur = 24; g.fillStyle = '#ffffff';
      g.fillText(sub, W / 2, 290);
    }
  });
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, (width * H) / W),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }),
  );
  mesh.renderOrder = 5;
  return mesh;
}

function stripeTex(a: string, b: string, n: number): THREE.CanvasTexture {
  return canvasTex(256, 256, (g) => { for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? b : a; g.fillRect((i * 256) / n, 0, 256 / n + 1, 256); } });
}

/** Soft round shadow decal texture (contact shadows). */
export const blobTexture = (() => {
  let t: THREE.CanvasTexture | null = null;
  return () => t ?? (t = canvasTex(128, 128, (g) => {
    const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grd.addColorStop(0, 'rgba(0,0,0,0.75)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  }, false));
})();

export function contactShadow(w: number, d: number, opacity = 0.6): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity, toneMapped: false }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 2;
  return m;
}

export interface WorldBuild {
  statics: CANNON.Body[];
  pads: THREE.Mesh[];
  animated: ((t: number, dt: number) => void)[];
  bellPivot: THREE.Group;
  scoreboard: { mesh: THREE.Mesh; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; group: THREE.Group };
  merged: { before: number; after: number };
}

export function buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer, world: CANNON.World, shadows: boolean): WorldBuild {
  const animated: ((t: number, dt: number) => void)[] = [];
  const statics: CANNON.Body[] = [];
  const staticRoot = new THREE.Group(); // merged at the end
  scene.add(staticRoot);
  scene.background = new THREE.Color('#0c0617');
  scene.fog = new THREE.Fog('#0c0617', 10, 24);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.32;
  pmrem.dispose();

  scene.add(new THREE.HemisphereLight('#6a4bd6', '#1a0d22', 0.75));
  const key = new THREE.DirectionalLight('#ffe2c4', 1.8);
  key.position.set(1.5, 7, 4);
  key.target.position.set(0, 0.5, -2.5);
  if (shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const sc = key.shadow.camera;
    sc.left = -6; sc.right = 6; sc.top = 6; sc.bottom = -4; sc.near = 1; sc.far = 18;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.03; // no acne stripes on the glossy floor at grazing angles
  }
  scene.add(key, key.target);
  const fillA = new THREE.PointLight(NEON.pink, 7, 10, 1.6);
  fillA.position.set(-3.6, 3, -0.8);
  const fillB = new THREE.PointLight(NEON.cyan, 7, 10, 1.6);
  fillB.position.set(3.6, 3, -1.0);
  scene.add(fillA, fillB);

  // Material caches so the static merge can batch by material.
  const basicCache = new Map<string, THREE.MeshBasicMaterial>();
  const glow = (c: string) => basicCache.get(c) ?? basicCache.set(c, new THREE.MeshBasicMaterial({ color: c, toneMapped: false })).get(c)!;
  const stdCache = new Map<string, THREE.MeshStandardMaterial>();
  const std = (c: string, rough = 0.7, metal = 0) => { const k = `${c}${rough}${metal}`; return stdCache.get(k) ?? stdCache.set(k, new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal })).get(k)!; };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material | THREE.Material[], opts: { body?: boolean; cast?: boolean; rotY?: number } = {}) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (opts.rotY) m.rotation.y = opts.rotY;
    m.castShadow = (opts.cast ?? true) && shadows;
    m.receiveShadow = shadows;
    staticRoot.add(m);
    if (opts.body) {
      const b = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)) });
      b.position.set(x, y, z);
      if (opts.rotY) b.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), opts.rotY);
      world.addBody(b);
      statics.push(b);
    }
    return m;
  };

  // ---------- shell ----------
  const W = HALL.maxX - HALL.minX, D = HALL.maxZ - HALL.minZ, H = HALL.height;
  const cx = (HALL.minX + HALL.maxX) / 2, cz = (HALL.minZ + HALL.maxZ) / 2;
  const floorTex = canvasTex(512, 512, (g) => {
    g.fillStyle = '#120a20'; g.fillRect(0, 0, 512, 512);
    // Diamond carpet-tile pattern.
    for (let i = -1; i < 5; i++) for (let j = -1; j < 5; j++) {
      const x = i * 128 + (j % 2) * 64, y = j * 64;
      g.fillStyle = (i + j) % 3 === 0 ? '#1d1036' : (i + j) % 3 === 1 ? '#160c2a' : '#221242';
      g.beginPath(); g.moveTo(x + 64, y); g.lineTo(x + 128, y + 64); g.lineTo(x + 64, y + 128); g.lineTo(x, y + 64); g.closePath(); g.fill();
    }
    g.strokeStyle = 'rgba(255,63,164,0.18)'; g.lineWidth = 2;
    for (let k = -512; k < 1024; k += 64) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + 512, 512); g.stroke(); g.beginPath(); g.moveTo(k + 512, 0); g.lineTo(k, 512); g.stroke(); }
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(W / 3, D / 3);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.18, metalness: 0.25 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cx, 0, cz);
  floor.receiveShadow = shadows;
  scene.add(floor);
  const wallTex = canvasTex(256, 256, (g) => {
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#120a22'); grd.addColorStop(1, '#25143f');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, 4, 256);
    g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(4, 0, 2, 256);
  });
  wallTex.wrapS = THREE.RepeatWrapping;
  wallTex.repeat.set(12, 1);
  const shell = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9, side: THREE.BackSide }));
  shell.position.set(cx, H / 2, cz);
  shell.receiveShadow = shadows;
  scene.add(shell);

  // Neon trim at the floor line and near the ceiling.
  for (const [y, c] of [[0.06, NEON.purple], [4.1, NEON.pink]] as const) {
    box(W, 0.025, 0.025, cx, y, HALL.minZ + 0.02, glow(c), { cast: false });
    box(W, 0.025, 0.025, cx, y, HALL.maxZ - 0.02, glow(c), { cast: false });
    box(0.025, 0.025, D, HALL.minX + 0.02, y, cz, glow(c), { cast: false });
    box(0.025, 0.025, D, HALL.maxX - 0.02, y, cz, glow(c), { cast: false });
  }

  // The big title sign hangs on the back wall, behind the player (kept out of the title shot).
  const title = neonSign('KNOCKDOWN', NEON.pink, 4.4);
  title.position.set(0, 3.1, HALL.maxZ - 0.05);
  title.rotation.y = Math.PI;
  const title2 = neonSign('ALLEY', NEON.cyan, 2.6);
  title2.position.set(0, 2.35, HALL.maxZ - 0.05);
  title2.rotation.y = Math.PI;
  scene.add(title, title2);
  animated.push((t) => { (title2.material as THREE.MeshBasicMaterial).opacity = Math.sin(t * 31) > 0.985 || (t % 7 > 6.85 && Math.sin(t * 90) > 0) ? 0.35 : 1; });

  // ---------- string lights (instanced) ----------
  const bulbs: THREE.Vector3[] = [];
  for (const z of [-0.2, -3.0, -5.8]) for (let i = 0; i <= 26; i++) {
    const x = HALL.minX + 0.3 + (i / 26) * (W - 0.6);
    bulbs.push(new THREE.Vector3(x, 4.45 - 0.35 * (1 - (x / (W / 2)) ** 2), z));
  }
  const bulbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.045, 10, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), bulbs.length);
  const palette = [NEON.yellow, NEON.pink, NEON.cyan, NEON.orange, NEON.purple].map((c) => new THREE.Color(c).multiplyScalar(1.6));
  bulbs.forEach((p, i) => { bulbMesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)); bulbMesh.setColorAt(i, palette[i % palette.length]); });
  scene.add(bulbMesh);
  const tc = new THREE.Color();
  animated.push((t) => {
    bulbs.forEach((_, i) => bulbMesh.setColorAt(i, tc.copy(palette[i % palette.length]).multiplyScalar(0.55 + 0.45 * Math.max(0, Math.sin(t * 2.2 - i * 0.55)))));
    bulbMesh.instanceColor!.needsUpdate = true;
  });

  // ---------- booths ----------
  const wood = canvasTex(256, 256, (g) => {
    g.fillStyle = '#5b2a1a'; g.fillRect(0, 0, 256, 256);
    const r = mulberry32(7);
    for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(${30 + r() * 40},${10 + r() * 20},5,0.35)`; g.lineWidth = 1 + r() * 3; g.beginPath(); const y = r() * 256; g.moveTo(0, y); g.bezierCurveTo(80, y + 6, 170, y - 6, 256, y + 3); g.stroke(); }
  });
  const woodMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.55 });
  const frontMat = new THREE.MeshStandardMaterial({ map: stripeTex('#d7263d', '#f4e9d8', 12), roughness: 0.7 });
  const awningMat = new THREE.MeshStandardMaterial({ map: stripeTex('#d7263d', '#f4e9d8', 10), roughness: 0.8, side: THREE.DoubleSide });
  const panelMats = [stripeTex('#2a1240', '#331650', 16), stripeTex('#0f2a1a', '#123622', 16), stripeTex('#0f2438', '#132c45', 16)].map((t) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.8 }));
  const sideMat = std('#1d0f2e', 0.8);
  const pads: THREE.Mesh[] = [];
  const backZs = [-2.2, -2.45, -3.4];
  const backHs = [2.0, 2.0, 2.5];
  STATIONS.forEach((s, si) => {
    const color = STATION_COLORS[si];
    const x = s.pad.x;
    box(1.9, 0.08, 0.5, x, 0.94, 0.55, woodMat, { body: true });
    box(1.9, 0.9, 0.06, x, 0.45, 0.78, [frontMat, frontMat, woodMat, woodMat, frontMat, frontMat], { body: true });
    const backZ = backZs[si], backH = backHs[si];
    box(3.0, backH, 0.1, x, backH / 2, backZ, panelMats[si], { body: true, cast: false });
    for (const side of [-1, 1]) {
      box(0.1, backH, Math.abs(backZ) + 0.6, x + side * 1.5, backH / 2, backZ / 2 + 0.25, sideMat, { body: true, cast: false });
      box(0.04, 3.0, 0.04, x + side * 1.45, 1.5, 0.52, glow(color), { cast: false });
    }
    const aw = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.0), awningMat);
    aw.position.set(x, 3.05, 0.25);
    aw.rotation.x = -Math.PI / 2 + 0.5;
    staticRoot.add(aw);
    box(3.0, 0.05, 0.05, x, 2.84, 0.68, glow(color), { cast: false });
    const names = ['CANS', 'BOTTLES', 'DUCKS'], subs = ['KNOCK EM ALL', 'SMASH EM', 'HIT THE CENTRE'];
    const sign = neonSign(names[si], color, 1.35, subs[si]);
    sign.position.set(x, 3.42, 0.62);
    scene.add(sign);
    // Teleport pad.
    const pad = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.42, 48), new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(x, 0.012, s.pad.z);
    pad.userData.station = si;
    scene.add(pad);
    pads.push(pad);
    animated.push((t) => { (pad.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.35 * Math.sin(t * 3 + si); });
    // Neon spill on the glossy floor in front of the counter (fake reflection).
    const spill = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.2), new THREE.MeshBasicMaterial({ map: canvasTex(128, 64, (g) => { const grd = g.createRadialGradient(64, 8, 4, 64, 8, 64); grd.addColorStop(0, 'rgba(255,255,255,0.6)'); grd.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grd; g.fillRect(0, 0, 128, 64); }, false), color, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(x, 0.008, 1.35);
    scene.add(spill);
    // Tray.
    box(0.5, 0.04, 0.22, s.tray.x, s.tray.y - 0.01, s.tray.z, std('#2b2b33', 0.35, 0.6), { cast: false });
    // Light cone from the ceiling onto the targets, with dust motes drifting through it.
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 1.15, 3.6, 32, 1, true), new THREE.MeshBasicMaterial({ map: canvasTex(8, 128, (g) => { const grd = g.createLinearGradient(0, 0, 0, 128); grd.addColorStop(0, 'rgba(255,255,255,0.9)'); grd.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grd; g.fillRect(0, 0, 8, 128); }, false), color: '#ffe9c4', transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    cone.position.set(x, 4.6 - 1.8, backZ + 0.9);
    scene.add(cone);
  });

  // Can shelf, bottle planks, duck rails.
  const cans = STATIONS[0].cans!;
  // A sturdy carnival stand: wooden top, striped skirt, dark plinth, and a soft floor shadow.
  box(cans.shelfWidth + 0.06, 0.06, 0.4, cans.shelf.x, cans.shelf.y - 0.03, cans.shelf.z, woodMat, { body: true });
  box(cans.shelfWidth, cans.shelf.y - 0.14, 0.36, cans.shelf.x, (cans.shelf.y - 0.14) / 2 + 0.08, cans.shelf.z, [frontMat, frontMat, woodMat, woodMat, frontMat, frontMat], { body: true });
  box(cans.shelfWidth + 0.04, 0.08, 0.4, cans.shelf.x, 0.04, cans.shelf.z, std('#1a0f12', 0.6), { body: false, cast: false });
  box(cans.shelfWidth + 0.08, 0.03, 0.03, cans.shelf.x, cans.shelf.y - 0.075, cans.shelf.z + 0.2, glow(NEON.pink), { cast: false });
  const standShadow = contactShadow(cans.shelfWidth + 0.7, 0.9, 0.7);
  standShadow.position.set(cans.shelf.x, 0.006, cans.shelf.z);
  scene.add(standShadow);
  const bot = STATIONS[1].bottles!;
  // Bottle rack: two planks on a stack of crates with a striped skirt.
  const crateTex = canvasTex(128, 128, (g) => {
    g.fillStyle = '#7a4a26'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#5a3418'; for (let i = 0; i < 4; i++) g.fillRect(0, i * 32 + 28, 128, 4);
    g.strokeStyle = '#3a200c'; g.lineWidth = 8; g.strokeRect(4, 4, 120, 120);
    g.beginPath(); g.moveTo(8, 8); g.lineTo(120, 120); g.stroke();
  });
  const crateMat = new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.8 });
  for (const [c, n] of [[bot.lower, bot.lowerCount], [bot.upper, bot.upperCount]] as const) {
    const w = n * bot.spacing + 0.2;
    box(w, 0.05, 0.28, c.x, c.y - 0.025, c.z, woodMat, { body: true });
  }
  const lw = bot.lowerCount * bot.spacing + 0.2;
  box(lw, bot.lower.y - 0.05, 0.3, bot.lower.x, (bot.lower.y - 0.05) / 2, bot.lower.z, [frontMat, frontMat, woodMat, woodMat, frontMat, frontMat], { body: true });
  for (const dx of [-0.32, 0, 0.32]) box(0.3, bot.upper.y - bot.lower.y - 0.05, 0.3, bot.upper.x + dx, bot.lower.y + (bot.upper.y - bot.lower.y - 0.05) / 2, bot.upper.z, crateMat, { body: true });
  box(bot.upperCount * bot.spacing + 0.2, bot.lower.y, 0.3, bot.upper.x, bot.lower.y / 2, bot.upper.z, crateMat, { body: true, cast: false });
  box(lw + 0.04, 0.03, 0.03, bot.lower.x, bot.lower.y - 0.07, bot.lower.z + 0.16, glow(NEON.green), { cast: false });
  const rackShadow = contactShadow(lw + 0.8, 1.1, 0.7);
  rackShadow.position.set(bot.lower.x, 0.006, (bot.lower.z + bot.upper.z) / 2);
  scene.add(rackShadow);
  for (const r of STATIONS[2].rails!) {
    box(r.amplitude * 2 + 0.6, 0.03, 0.03, r.center.x, r.center.y - r.radius - 0.08, r.center.z, std('#8a8f99', 0.3, 0.9), { cast: false });
    box(r.amplitude * 2 + 0.6, 0.012, 0.012, r.center.x, r.center.y - r.radius - 0.1, r.center.z + 0.03, glow(NEON.cyan), { cast: false });
  }

  // ---------- prize wall under the bell (far wall), plush toys instanced ----------
  const plushRng = mulberry32(42);
  const plushParts: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const eyes: THREE.Matrix4[] = [];
  const plushColors = ['#ff8fc8', '#8fd3ff', '#ffe27a', '#b892ff', '#9dffb0', '#ffb37a', '#ff6b6b'];
  for (const side of [-1, 1]) {
    const x0 = side * 3.4;
    for (const y of [2.15, 2.85, 3.55]) {
      box(4.0, 0.05, 0.35, x0, y, HALL.minZ + 0.18, woodMat, { cast: false });
      box(4.0, 0.02, 0.02, x0, y - 0.035, HALL.minZ + 0.36, glow(side < 0 ? NEON.pink : NEON.cyan), { cast: false });
      for (let k = 0; k < 9; k++) {
        const px = x0 - 1.8 + k * 0.45 + (plushRng() - 0.5) * 0.08;
        const s = 0.75 + plushRng() * 0.5;
        const col = new THREE.Color(plushColors[Math.floor(plushRng() * plushColors.length)]);
        const pz = HALL.minZ + 0.2;
        const base = new THREE.Vector3(px, y + 0.025, pz);
        const part = (dx: number, dy: number, dz: number, sx: number, sy: number, sz: number, c = col) =>
          plushParts.push({ m: new THREE.Matrix4().compose(base.clone().add(new THREE.Vector3(dx * s, dy * s, dz * s)), new THREE.Quaternion(), new THREE.Vector3(sx * s, sy * s, sz * s)), c });
        part(0, 0.11, 0, 0.12, 0.13, 0.1); // body
        part(0, 0.27, 0.01, 0.09, 0.085, 0.085); // head
        part(-0.065, 0.34, 0, 0.032, 0.032, 0.02); part(0.065, 0.34, 0, 0.032, 0.032, 0.02); // ears
        part(-0.1, 0.12, 0.03, 0.035, 0.06, 0.035); part(0.1, 0.12, 0.03, 0.035, 0.06, 0.035); // arms
        part(0, 0.25, 0.08, 0.035, 0.028, 0.02, new THREE.Color('#fff1e6')); // snout
        for (const ex of [-0.03, 0.03]) eyes.push(new THREE.Matrix4().compose(base.clone().add(new THREE.Vector3(ex * s, 0.29 * s, 0.078 * s)), new THREE.Quaternion(), new THREE.Vector3().setScalar(0.012 * s)));
      }
    }
  }
  const sphere = new THREE.SphereGeometry(1, 10, 7);
  const plush = new THREE.InstancedMesh(sphere, new THREE.MeshStandardMaterial({ roughness: 0.95 }), plushParts.length);
  plushParts.forEach((p, i) => { plush.setMatrixAt(i, p.m); plush.setColorAt(i, p.c); });
  plush.castShadow = false;
  scene.add(plush);
  const eyeMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshStandardMaterial({ color: '#111111', roughness: 0.2 }), eyes.length);
  eyes.forEach((m, i) => eyeMesh.setMatrixAt(i, m));
  scene.add(eyeMesh);
  const prizeSign = neonSign('PRIZES', NEON.purple, 1.6);
  prizeSign.position.set(-3.4, 4.05, HALL.minZ + 0.06);
  const prizeSign2 = neonSign('WIN BIG', NEON.yellow, 1.6);
  prizeSign2.position.set(3.4, 4.05, HALL.minZ + 0.06);
  scene.add(prizeSign, prizeSign2);

  // Bell alcove.
  const alcove = neonSign('BONUS BELL', NEON.yellow, 1.8, 'x500');
  alcove.position.set(BELL.x, BELL.y + 0.72, HALL.minZ + 0.06);
  scene.add(alcove);
  box(0.06, 0.06, Math.abs(HALL.minZ - BELL.z), BELL.x, BELL.y + 0.32, (HALL.minZ + BELL.z) / 2, std('#555555', 0.3, 0.8), { cast: false });
  const bellPivot = new THREE.Group();
  bellPivot.position.set(BELL.x, BELL.y + 0.3, BELL.z);
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector2(0.06 + 0.19 * t ** 1.8 + (t > 0.9 ? 0.3 * (t - 0.9) : 0), -t * 0.38)); }
  const bell = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), addRim(new THREE.MeshStandardMaterial({ color: '#ffc94a', metalness: 1, roughness: 0.22, side: THREE.DoubleSide, emissive: '#3a2600' }), NEON.yellow, 0.6));
  bell.castShadow = shadows;
  bellPivot.add(bell);
  const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), std('#8a6a20', 0.4, 1));
  clapper.position.y = -0.35;
  bellPivot.add(clapper);
  scene.add(bellPivot);

  // ---------- arcade cabinets and posters along the side walls ----------
  const cabinetScreen = (title: string, c1: string, c2: string) => canvasTex(256, 192, (g) => {
    g.fillStyle = '#05010c'; g.fillRect(0, 0, 256, 192);
    for (let r = 0; r < 4; r++) for (let k = 0; k < 8; k++) { g.fillStyle = r % 2 ? c1 : c2; const x = 22 + k * 28, y = 30 + r * 22; g.fillRect(x, y, 14, 8); g.fillRect(x - 4, y + 8, 22, 4); g.fillRect(x, y + 12, 4, 4); g.fillRect(x + 10, y + 12, 4, 4); }
    g.fillStyle = '#ffffff'; g.fillRect(118, 160, 20, 8); g.fillRect(126, 152, 4, 8);
    g.font = '900 20px monospace'; g.textAlign = 'center'; g.fillStyle = c2; g.fillText(title, 128, 20);
    g.fillStyle = 'rgba(255,255,255,0.06)'; for (let y = 0; y < 192; y += 3) g.fillRect(0, y, 256, 1);
  });
  const cabinets: [number, string, string, string, string][] = [[-1, 'SPACE DUCKS', NEON.green, NEON.yellow, NEON.pink], [1, 'NEON INVADE', NEON.pink, NEON.cyan, NEON.cyan]];
  for (const [side, name, c1, c2, trim] of cabinets) {
    for (let k = 0; k < 2; k++) {
      const x = side * (HALL.maxX - 0.45), z = 2.0 + k * 1.05, rot = -side * Math.PI / 2;
      box(0.75, 1.75, 0.8, x, 0.875, z, std('#1a1030', 0.5, 0.3), { body: true, rotY: rot });
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.42), new THREE.MeshBasicMaterial({ map: cabinetScreen(name, k ? c2 : c1, k ? c1 : c2), toneMapped: false }));
      scr.position.set(x - side * 0.41, 1.32, z);
      scr.rotation.y = rot;
      scene.add(scr);
      const marquee = neonSign(name, trim, 0.7);
      marquee.position.set(x - side * 0.42, 1.68, z);
      marquee.rotation.y = rot;
      scene.add(marquee);
      box(0.78, 0.03, 0.03, x - side * 0.41, 0.98, z, glow(trim), { cast: false, rotY: rot });
    }
  }
  const poster = (lines: string[], bg: string, fg: string) => canvasTex(256, 360, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, 256, 360);
    g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(12, 12, 232, 336);
    g.fillStyle = fg; g.textAlign = 'center';
    lines.forEach((l, i) => { g.font = `900 ${i === 0 ? 46 : 30}px "Arial Black", Impact, sans-serif`; g.fillText(l, 128, 90 + i * 70); });
    for (let i = 0; i < 12; i++) { g.beginPath(); g.arc(128 + Math.cos((i / 12) * 6.28) * 60, 300 + Math.sin((i / 12) * 6.28) * 22, 5, 0, 6.28); g.fill(); }
  });
  const posters: [string[], string, string, number, number][] = [
    [['STEP', 'RIGHT UP!', '3 BALLS', 'A PLAY'], '#d7263d', '#ffe9c4', -1, -0.4],
    [['TEST', 'YOUR ARM', 'RING THE', 'BELL'], '#1b4b8a', '#ffd23f', 1, -0.4],
    [['TOP', 'SCORE', 'WINS', 'A BEAR'], '#3a1466', '#5dff8b', -1, 0.9],
    [['NO', 'REFUNDS', 'ALL', 'SALES FINAL'], '#7a3b00', '#ffffff', 1, 0.9],
  ];
  for (const [lines, bg, fg, side, z] of posters) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.98), new THREE.MeshStandardMaterial({ map: poster(lines, bg, fg), roughness: 0.85 }));
    p.position.set(side * (HALL.maxX - 0.02), 1.9, z);
    p.rotation.y = -side * Math.PI / 2;
    scene.add(p);
  }

  // ---------- dust motes in the light (one Points draw) ----------
  const MOTES = 360;
  const mp = new Float32Array(MOTES * 3), seeds = new Float32Array(MOTES);
  const mr = mulberry32(3);
  for (let i = 0; i < MOTES; i++) { const s = STATIONS[i % 3]; mp.set([s.pad.x + (mr() - 0.5) * 2.2, 0.5 + mr() * 3.5, backZs[i % 3] + 0.9 + (mr() - 0.5) * 1.6], i * 3); seeds[i] = mr() * 100; }
  const motesGeo = new THREE.BufferGeometry();
  motesGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3));
  const motes = new THREE.Points(motesGeo, new THREE.PointsMaterial({ color: '#ffe9c4', size: 0.018, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  motes.frustumCulled = false;
  scene.add(motes);
  animated.push((t, dt) => {
    const a = motesGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < MOTES; i++) {
      const k = seeds[i];
      a.setXYZ(i, a.getX(i) + Math.sin(t * 0.3 + k) * 0.03 * dt, a.getY(i) + (Math.sin(t * 0.2 + k * 2) * 0.04 - 0.012) * dt, a.getZ(i) + Math.cos(t * 0.25 + k) * 0.03 * dt);
      if (a.getY(i) < 0.3) a.setY(i, 4.2);
    }
    a.needsUpdate = true;
  });

  // ---------- physics shell ----------
  const plane = (pos: CANNON.Vec3, axis: CANNON.Vec3, angle: number) => {
    const b = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
    b.position.copy(pos);
    b.quaternion.setFromAxisAngle(axis, angle);
    world.addBody(b);
    statics.push(b);
  };
  plane(new CANNON.Vec3(0, 0, 0), new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
  plane(new CANNON.Vec3(0, H, 0), new CANNON.Vec3(1, 0, 0), Math.PI / 2);
  plane(new CANNON.Vec3(0, 0, HALL.minZ), new CANNON.Vec3(0, 1, 0), 0);
  plane(new CANNON.Vec3(0, 0, HALL.maxZ), new CANNON.Vec3(0, 1, 0), Math.PI);
  plane(new CANNON.Vec3(HALL.minX, 0, 0), new CANNON.Vec3(0, 1, 0), Math.PI / 2);
  plane(new CANNON.Vec3(HALL.maxX, 0, 0), new CANNON.Vec3(0, 1, 0), -Math.PI / 2);

  // ---------- scoreboard (the HUD inside VR), hung high in the middle ----------
  const sbCanvas = document.createElement('canvas');
  sbCanvas.width = 1024; sbCanvas.height = 384;
  const sbTex = new THREE.CanvasTexture(sbCanvas);
  sbTex.colorSpace = THREE.SRGBColorSpace;
  const sbGroup = new THREE.Group();
  const sbFrame = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.9, 0.06), std('#120a1f', 0.5, 0.4));
  sbFrame.position.set(0, 3.75, -2.65);
  const sb = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.825), new THREE.MeshBasicMaterial({ map: sbTex, toneMapped: false }));
  sb.position.set(0, 3.75, -2.61);
  const sbTrim = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.02, 0.02), glow(NEON.yellow));
  sbTrim.position.set(0, 4.22, -2.62);
  sbGroup.add(sbFrame, sb, sbTrim);
  scene.add(sbGroup);

  const merged = mergeStatic(staticRoot);
  return { statics, pads, animated, bellPivot, scoreboard: { mesh: sb, canvas: sbCanvas, tex: sbTex, group: sbGroup }, merged };
}

/** Bake every mesh under `root` into one mesh per material (group-material meshes are kept). */
function mergeStatic(root: THREE.Group): { before: number; after: number } {
  root.updateMatrixWorld(true);
  const groups = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean }>();
  const keep: THREE.Mesh[] = [];
  let before = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    before++;
    if (Array.isArray(m.material)) { keep.push(m); return; }
    const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
    const e = groups.get(m.material) ?? { geos: [], cast: false, receive: false };
    e.geos.push(g.index ? g : g);
    e.cast ||= m.castShadow;
    e.receive ||= m.receiveShadow;
    groups.set(m.material, e);
  });
  const kept = keep.map((m) => { const c = m.clone(); c.matrix.copy(m.matrixWorld); c.matrix.decompose(c.position, c.quaternion, c.scale); return c; });
  root.clear();
  for (const [mat, e] of groups) {
    const geo = mergeGeometries(e.geos, false);
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = e.cast;
    mesh.receiveShadow = e.receive;
    root.add(mesh);
  }
  kept.forEach((m) => root.add(m));
  return { before, after: root.children.length };
}
