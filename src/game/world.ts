// "Knockdown Alley" art direction: a late-night neon arcade. Dark plum room, glossy checker
// floor picking up the neon through a RoomEnvironment PMREM, striped carnival booths, string
// lights, glowing signs. Few real lights (hemi + one shadowed key + two coloured fills); the
// rest is emissive or baked into canvas textures. Everything here is procedural.

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { STATIONS, BELL } from '../sim/gallery/stations.ts';

export const HALL = { minX: -5, maxX: 5, minZ: -8.5, maxZ: 3.5, height: 4.6 } as const;
export const NEON = { pink: '#ff3fa4', cyan: '#2de2e6', yellow: '#ffd23f', purple: '#9b5de5', orange: '#ff8c42' } as const;

export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Neon text on a transparent canvas, drawn with layered glow. */
export function neonSign(text: string, color: string, width = 2, sub?: string): THREE.Mesh {
  const W = 1024, H = sub ? 384 : 256;
  const tex = canvasTex(W, H, (g) => {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${sub ? 150 : 170}px "Arial Black", Impact, system-ui, sans-serif`;
    for (const [blur, alpha] of [[60, 0.9], [30, 1], [10, 1]] as const) {
      g.shadowColor = color; g.shadowBlur = blur; g.globalAlpha = alpha;
      g.strokeStyle = color; g.lineWidth = 10; g.strokeText(text, W / 2, sub ? 130 : H / 2);
    }
    g.shadowBlur = 0; g.globalAlpha = 1; g.fillStyle = '#ffffff'; g.lineWidth = 3; g.strokeStyle = '#ffffff';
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

function stripeTex(a: string, b: string, n: number, vertical = true): THREE.CanvasTexture {
  return canvasTex(256, 256, (g) => {
    for (let i = 0; i < n; i++) {
      g.fillStyle = i % 2 ? b : a;
      if (vertical) g.fillRect((i * 256) / n, 0, 256 / n + 1, 256);
      else g.fillRect(0, (i * 256) / n, 256, 256 / n + 1);
    }
  });
}

export interface WorldBuild {
  statics: CANNON.Body[];
  pads: THREE.Mesh[];
  animated: ((t: number) => void)[];
  bellPivot: THREE.Group;
  scoreboard: { mesh: THREE.Mesh; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture };
}

export function buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer, world: CANNON.World, shadows: boolean): WorldBuild {
  const animated: ((t: number) => void)[] = [];
  const statics: CANNON.Body[] = [];
  scene.background = new THREE.Color('#0c0617');
  scene.fog = new THREE.Fog('#0c0617', 9, 22);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.32;
  pmrem.dispose();

  scene.add(new THREE.HemisphereLight('#6a4bd6', '#1a0d22', 0.7));
  const key = new THREE.DirectionalLight('#ffe2c4', 1.7);
  key.position.set(1.5, 6, 3);
  key.target.position.set(0, 0.5, -3);
  if (shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const sc = key.shadow.camera;
    sc.left = -5; sc.right = 5; sc.top = 6; sc.bottom = -4; sc.near = 1; sc.far = 16;
    key.shadow.bias = -0.0005;
    key.shadow.radius = 4;
  }
  scene.add(key, key.target);
  const fillA = new THREE.PointLight(NEON.pink, 6, 9, 1.6);
  fillA.position.set(-2.4, 2.8, -1.5);
  const fillB = new THREE.PointLight(NEON.cyan, 6, 9, 1.6);
  fillB.position.set(2.4, 2.8, -1.8);
  scene.add(fillA, fillB);

  // ---------- shell ----------
  const W = HALL.maxX - HALL.minX, D = HALL.maxZ - HALL.minZ, H = HALL.height;
  const floorTex = canvasTex(512, 512, (g) => {
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { g.fillStyle = (i + j) % 2 ? '#1b1030' : '#0e0818'; g.fillRect(i * 64, j * 64, 64, 64); }
    g.strokeStyle = 'rgba(155,93,229,0.25)'; g.lineWidth = 2;
    for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, 512); g.moveTo(0, i * 64); g.lineTo(512, i * 64); g.stroke(); }
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(W / 4, D / 4);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.22, metalness: 0.2 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((HALL.minX + HALL.maxX) / 2, 0, (HALL.minZ + HALL.maxZ) / 2);
  floor.receiveShadow = shadows;
  scene.add(floor);

  const wallTex = canvasTex(256, 256, (g) => {
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#120a22'); grd.addColorStop(1, '#22123a');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, 4, 256);
    g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(4, 0, 2, 256);
  });
  wallTex.wrapS = THREE.RepeatWrapping;
  wallTex.repeat.set(10, 1);
  const shell = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9, side: THREE.BackSide }));
  shell.position.set(floor.position.x, H / 2, floor.position.z);
  shell.receiveShadow = shadows;
  scene.add(shell);

  // Neon trim along the walls at head height and the floor line.
  const trimMat = (c: string) => new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
  const trim = (x: number, z: number, len: number, rotY: number, y: number, color: string) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.025, 0.025), trimMat(color));
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    scene.add(m);
  };
  for (const [y, c] of [[0.06, NEON.purple], [3.9, NEON.pink]] as const) {
    trim(0, HALL.minZ + 0.02, W, 0, y, c);
    trim(HALL.minX + 0.02, (HALL.minZ + HALL.maxZ) / 2, D, Math.PI / 2, y, c);
    trim(HALL.maxX - 0.02, (HALL.minZ + HALL.maxZ) / 2, D, Math.PI / 2, y, c);
  }

  // Big title sign on the back wall and the bell alcove.
  const title = neonSign('KNOCKDOWN', NEON.pink, 4.2);
  title.position.set(0, 2.15, HALL.minZ + 0.05);
  const title2 = neonSign('ALLEY', NEON.cyan, 2.6);
  title2.position.set(0, 1.45, HALL.minZ + 0.05);
  scene.add(title, title2);
  animated.push((t) => {
    // Neon flicker: mostly steady with the odd stutter.
    const f = Math.sin(t * 31) > 0.985 || (t % 7 > 6.85 && Math.sin(t * 90) > 0) ? 0.35 : 1;
    (title2.material as THREE.MeshBasicMaterial).opacity = f;
  });

  // ---------- string lights ----------
  const bulbs: THREE.Vector3[] = [];
  for (const z of [-0.6, -3.6, -6.4]) for (let i = 0; i <= 22; i++) {
    const x = HALL.minX + 0.3 + (i / 22) * (W - 0.6);
    const sag = 0.35 * (1 - ((x / (W / 2)) ** 2));
    bulbs.push(new THREE.Vector3(x, 4.3 - sag, z));
  }
  const bulbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.045, 10, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), bulbs.length);
  const palette = [NEON.yellow, NEON.pink, NEON.cyan, NEON.orange, NEON.purple].map((c) => new THREE.Color(c).multiplyScalar(1.6));
  bulbs.forEach((p, i) => { bulbMesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)); bulbMesh.setColorAt(i, palette[i % palette.length]); });
  scene.add(bulbMesh);
  animated.push((t) => {
    const c = new THREE.Color();
    bulbs.forEach((_, i) => { const k = 0.55 + 0.45 * Math.max(0, Math.sin(t * 2.2 - i * 0.55)); bulbMesh.setColorAt(i, c.copy(palette[i % palette.length]).multiplyScalar(k)); });
    bulbMesh.instanceColor!.needsUpdate = true;
  });

  // ---------- booths ----------
  const wood = canvasTex(256, 256, (g) => {
    g.fillStyle = '#5b2a1a'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(${30 + Math.random() * 40},${10 + Math.random() * 20},5,0.35)`; g.lineWidth = 1 + Math.random() * 3; g.beginPath(); const y = Math.random() * 256; g.moveTo(0, y); g.bezierCurveTo(80, y + 6, 170, y - 6, 256, y + 3); g.stroke(); }
  });
  const counterFront = stripeTex('#d7263d', '#f4e9d8', 12);
  const awning = stripeTex('#d7263d', '#f4e9d8', 10);
  const panelMat = (a: string, b: string) => new THREE.MeshStandardMaterial({ map: stripeTex(a, b, 16), roughness: 0.8 });
  const addStatic = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material | THREE.Material[], cast = true) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = cast && shadows;
    m.receiveShadow = shadows;
    scene.add(m);
    const b = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)) });
    b.position.set(x, y, z);
    world.addBody(b);
    statics.push(b);
    return m;
  };
  const woodMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.55 });
  const frontMat = new THREE.MeshStandardMaterial({ map: counterFront, roughness: 0.7 });
  const pads: THREE.Mesh[] = [];
  STATIONS.forEach((s, si) => {
    const color = si === 0 ? NEON.pink : NEON.cyan;
    // Counter the player throws over, with the ball tray on it.
    addStatic(1.9, 0.08, 0.5, s.pad.x, 0.94, 0.55, woodMat);
    addStatic(1.9, 0.9, 0.06, s.pad.x, 0.45, 0.78, [frontMat, frontMat, woodMat, woodMat, frontMat, frontMat]);
    // Booth frame: back panel, side walls, awning, posts.
    // Back panels stay low enough that the far bell is in view (and in reach) from both pads.
    const backZ = s.cans ? -3.05 : -4.45;
    const backH = s.cans ? 2.3 : 2.7;
    addStatic(3.4, backH, 0.1, s.pad.x, backH / 2, backZ, si === 0 ? panelMat('#2a1240', '#331650') : panelMat('#0f2438', '#132c45'), false);
    for (const side of [-1, 1]) {
      addStatic(0.1, backH, Math.abs(backZ) + 0.6, s.pad.x + side * 1.7, backH / 2, backZ / 2 + 0.25, new THREE.MeshStandardMaterial({ color: '#1d0f2e', roughness: 0.8 }), false);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.9, 8), trimMat(color));
      post.position.set(s.pad.x + side * 1.64, 1.45, 0.52);
      scene.add(post);
    }
    const aw = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.0), new THREE.MeshStandardMaterial({ map: awning, roughness: 0.8, side: THREE.DoubleSide }));
    aw.position.set(s.pad.x, 3.05, 0.25);
    aw.rotation.x = -Math.PI / 2 + 0.5;
    scene.add(aw);
    const scallops = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.05, 0.05), trimMat(color));
    scallops.position.set(s.pad.x, 2.84, 0.68);
    scene.add(scallops);
    const sign = neonSign(s.cans ? 'CANS' : 'DUCKS', color, 1.5, s.cans ? 'KNOCK EM ALL' : 'HIT THE CENTRE');
    sign.position.set(s.pad.x, 3.55, 0.6);
    scene.add(sign);
    // Teleport pad.
    const pad = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.42, 48), new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(s.pad.x, 0.012, s.pad.z);
    pad.userData.station = si;
    scene.add(pad);
    pads.push(pad);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(0.3, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, toneMapped: false }));
    inner.rotation.x = -Math.PI / 2;
    inner.position.set(s.pad.x, 0.011, s.pad.z);
    scene.add(inner);
    animated.push((t) => { (pad.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.35 * Math.sin(t * 3 + si); });
    // Tray.
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.22), new THREE.MeshStandardMaterial({ color: '#2b2b33', metalness: 0.6, roughness: 0.35 }));
    tray.position.set(s.tray.x, s.tray.y - 0.01, s.tray.z);
    scene.add(tray);
  });

  // Can shelf.
  const cans = STATIONS[0].cans!;
  addStatic(cans.shelfWidth, 0.06, 0.34, cans.shelf.x, cans.shelf.y - 0.03, cans.shelf.z, woodMat);
  addStatic(0.08, cans.shelf.y - 0.06, 0.08, cans.shelf.x, (cans.shelf.y - 0.06) / 2, cans.shelf.z, new THREE.MeshStandardMaterial({ color: '#333', metalness: 0.7, roughness: 0.4 }));
  // Duck rails.
  for (const r of STATIONS[1].rails!) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(r.amplitude * 2 + 0.6, 0.03, 0.03), new THREE.MeshStandardMaterial({ color: '#8a8f99', metalness: 0.9, roughness: 0.3 }));
    rail.position.set(r.center.x, r.center.y - r.radius - 0.08, r.center.z);
    scene.add(rail);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(r.amplitude * 2 + 0.6, 0.012, 0.012), trimMat(NEON.cyan));
    glow.position.set(r.center.x, r.center.y - r.radius - 0.1, r.center.z + 0.03);
    scene.add(glow);
  }

  // Bell alcove at the far wall.
  const alcove = neonSign('BONUS BELL', NEON.yellow, 2.2, 'x500');
  alcove.position.set(BELL.x, BELL.y + 0.75, HALL.minZ + 0.06);
  scene.add(alcove);
  const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, Math.abs(HALL.minZ - BELL.z)), new THREE.MeshStandardMaterial({ color: '#555', metalness: 0.8, roughness: 0.3 }));
  bracket.position.set(BELL.x, BELL.y + 0.32, (HALL.minZ + BELL.z) / 2);
  scene.add(bracket);
  const bellPivot = new THREE.Group();
  bellPivot.position.set(BELL.x, BELL.y + 0.3, BELL.z);
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector2(0.06 + 0.17 * t ** 1.8 + (t > 0.9 ? 0.03 * (t - 0.9) * 10 : 0), -t * 0.36)); }
  const bell = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), new THREE.MeshStandardMaterial({ color: '#ffc94a', metalness: 1, roughness: 0.22, side: THREE.DoubleSide, emissive: '#3a2600' }));
  bell.castShadow = shadows;
  bellPivot.add(bell);
  const clapper = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), new THREE.MeshStandardMaterial({ color: '#8a6a20', metalness: 1, roughness: 0.4 }));
  clapper.position.y = -0.33;
  bellPivot.add(clapper);
  scene.add(bellPivot);
  const halo = neonSign('◯', NEON.yellow, 1.1);
  halo.position.set(BELL.x, BELL.y + 0.1, HALL.minZ + 0.05);
  scene.add(halo);

  // Physics shell.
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

  // In-world scoreboard (the HUD inside VR).
  const sbCanvas = document.createElement('canvas');
  sbCanvas.width = 1024; sbCanvas.height = 384;
  const sbTex = new THREE.CanvasTexture(sbCanvas);
  sbTex.colorSpace = THREE.SRGBColorSpace;
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.9, 0.06), new THREE.MeshStandardMaterial({ color: '#120a1f', roughness: 0.5, metalness: 0.4 }));
  frame.position.set(0, 3.3, -1.2);
  scene.add(frame);
  const sb = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.825), new THREE.MeshBasicMaterial({ map: sbTex, toneMapped: false }));
  sb.position.set(0, 3.3, -1.16);
  scene.add(sb);
  const sbTrim = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.02, 0.02), trimMat(NEON.yellow));
  sbTrim.position.set(0, 3.77, -1.17);
  scene.add(sbTrim);

  return { statics, pads, animated, bellPivot, scoreboard: { mesh: sb, canvas: sbCanvas, tex: sbTex } };
}
