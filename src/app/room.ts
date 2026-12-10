// The lab room: floor, walls, table, wall target with score rings and ~10 grabbable props.
// Procedural canvas textures only (no external assets). Physics bodies are created alongside.

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { ARENA } from '../sim/controllerPath.ts';

export const ROOM = { minX: -4, maxX: 4, minZ: ARENA.wallZ, maxZ: 5, height: 3 } as const;
export const TABLE = { x: 0.9, z: -0.6, w: 1.4, d: 0.7, h: 0.75 } as const;

export interface Prop {
  mesh: THREE.Mesh;
  body: CANNON.Body;
  radius: number;
  home: THREE.Vector3;
  held: boolean;
  /** Set when thrown; cleared when it scores or settles. */
  inFlight: boolean;
}

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  return tex;
}

const gridTexture = (bg: string, line: string, repeat: number) =>
  canvasTexture(256, (g, s) => {
    g.fillStyle = bg; g.fillRect(0, 0, s, s);
    g.strokeStyle = line; g.lineWidth = 2; g.strokeRect(1, 1, s - 2, s - 2);
    g.globalAlpha = 0.35; g.lineWidth = 1;
    g.beginPath(); g.moveTo(s / 2, 0); g.lineTo(s / 2, s); g.moveTo(0, s / 2); g.lineTo(s, s / 2); g.stroke();
  }, repeat);

/** Ring radii (m) and the points each ring scores, innermost first. */
export const RINGS = [
  { r: 0.15, points: 10, color: '#f85149' },
  { r: 0.3, points: 5, color: '#f0f6fc' },
  { r: 0.45, points: 3, color: '#58a6ff' },
  { r: ARENA.targetRadius, points: 1, color: '#f0f6fc' },
] as const;

export function ringScore(offset: number): number {
  for (const ring of RINGS) if (offset <= ring.r) return ring.points;
  return 0;
}

function targetTexture(): THREE.CanvasTexture {
  return canvasTexture(512, (g, s) => {
    g.clearRect(0, 0, s, s);
    for (let i = RINGS.length - 1; i >= 0; i--) {
      g.beginPath();
      g.arc(s / 2, s / 2, (RINGS[i].r / ARENA.targetRadius) * (s / 2 - 2), 0, Math.PI * 2);
      g.fillStyle = RINGS[i].color; g.fill();
      g.lineWidth = 3; g.strokeStyle = '#0d1117'; g.stroke();
    }
  });
}

export function buildRoom(scene: THREE.Scene, world: CANNON.World): { props: Prop[]; wallBodies: CANNON.Body[] } {
  scene.background = new THREE.Color('#0b0f14');
  scene.add(new THREE.HemisphereLight('#c9d1d9', '#1f2428', 1.6));
  const sun = new THREE.DirectionalLight('#ffffff', 1.6);
  sun.position.set(2, 5, 3);
  scene.add(sun);

  const W = ROOM.maxX - ROOM.minX, D = ROOM.maxZ - ROOM.minZ, H = ROOM.height;
  const cx = (ROOM.minX + ROOM.maxX) / 2, cz = (ROOM.minZ + ROOM.maxZ) / 2;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: gridTexture('#161b22', '#30363d', 1), roughness: 0.9 }));
  (floor.material as THREE.MeshStandardMaterial).map!.repeat.set(W, D);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(cx, 0, cz);
  floor.name = 'floor';
  scene.add(floor);

  const wallMat = new THREE.MeshStandardMaterial({ map: gridTexture('#1c2128', '#2d333b', 1), roughness: 1, side: THREE.BackSide });
  wallMat.map!.repeat.set(W / 2, H / 2);
  const shell = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), wallMat);
  shell.position.set(cx, H / 2, cz);
  scene.add(shell);

  const target = new THREE.Mesh(new THREE.CircleGeometry(ARENA.targetRadius, 64), new THREE.MeshBasicMaterial({ map: targetTexture(), transparent: true }));
  target.position.set(ARENA.targetCenter.x, ARENA.targetCenter.y, ARENA.wallZ + 0.005);
  scene.add(target);

  const tableMat = new THREE.MeshStandardMaterial({ color: '#3d444d', roughness: 0.6, metalness: 0.2 });
  const table = new THREE.Mesh(new THREE.BoxGeometry(TABLE.w, 0.05, TABLE.d), tableMat);
  table.position.set(TABLE.x, TABLE.h - 0.025, TABLE.z);
  scene.add(table);
  const legGeo = new THREE.BoxGeometry(0.05, TABLE.h - 0.05, 0.05);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const leg = new THREE.Mesh(legGeo, tableMat);
    leg.position.set(TABLE.x + sx * (TABLE.w / 2 - 0.05), (TABLE.h - 0.05) / 2, TABLE.z + sz * (TABLE.d / 2 - 0.05));
    scene.add(leg);
  }

  // Physics: floor, four walls, ceiling and the table top (static).
  const statics: CANNON.Body[] = [];
  const plane = (pos: CANNON.Vec3, axis: CANNON.Vec3, angle: number) => {
    const b = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
    b.position.copy(pos);
    b.quaternion.setFromAxisAngle(axis, angle);
    world.addBody(b);
    statics.push(b);
    return b;
  };
  plane(new CANNON.Vec3(0, 0, 0), new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
  plane(new CANNON.Vec3(0, H, 0), new CANNON.Vec3(1, 0, 0), Math.PI / 2);
  plane(new CANNON.Vec3(0, 0, ROOM.minZ), new CANNON.Vec3(0, 1, 0), 0);
  plane(new CANNON.Vec3(0, 0, ROOM.maxZ), new CANNON.Vec3(0, 1, 0), Math.PI);
  plane(new CANNON.Vec3(ROOM.minX, 0, 0), new CANNON.Vec3(0, 1, 0), Math.PI / 2);
  plane(new CANNON.Vec3(ROOM.maxX, 0, 0), new CANNON.Vec3(0, 1, 0), -Math.PI / 2);
  const tableBody = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(TABLE.w / 2, TABLE.h / 2, TABLE.d / 2)) });
  tableBody.position.set(TABLE.x, TABLE.h / 2, TABLE.z);
  world.addBody(tableBody);

  // Grabbable props on the table.
  const checker = canvasTexture(64, (g, s) => {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#f0883e' : '#d29922'; g.fillRect((i * s) / 4, (j * s) / 4, s / 4, s / 4); }
  });
  const specs: { kind: 'ball' | 'cube' | 'can'; size: number; color: string }[] = [
    { kind: 'ball', size: 0.06, color: '#58a6ff' }, { kind: 'ball', size: 0.06, color: '#3fb950' }, { kind: 'ball', size: 0.07, color: '#f778ba' },
    { kind: 'ball', size: 0.05, color: '#a371f7' }, { kind: 'cube', size: 0.09, color: '#ffffff' }, { kind: 'cube', size: 0.08, color: '#ffffff' },
    { kind: 'cube', size: 0.1, color: '#ffffff' }, { kind: 'can', size: 0.05, color: '#39c5cf' }, { kind: 'can', size: 0.045, color: '#ff7b72' },
    { kind: 'ball', size: 0.065, color: '#d29922' },
  ];
  const props: Prop[] = specs.map((s, i) => {
    let geo: THREE.BufferGeometry, shape: CANNON.Shape, radius: number;
    if (s.kind === 'ball') { geo = new THREE.SphereGeometry(s.size, 24, 16); shape = new CANNON.Sphere(s.size); radius = s.size; }
    else if (s.kind === 'cube') { geo = new THREE.BoxGeometry(s.size, s.size, s.size); shape = new CANNON.Box(new CANNON.Vec3(s.size / 2, s.size / 2, s.size / 2)); radius = s.size * 0.6; }
    else { geo = new THREE.CylinderGeometry(s.size, s.size, s.size * 2.4, 20); shape = new CANNON.Cylinder(s.size, s.size, s.size * 2.4, 12); radius = s.size * 1.2; }
    const mat = new THREE.MeshStandardMaterial({ color: s.color, map: s.kind === 'cube' ? checker : null, roughness: 0.45, metalness: 0.1 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.propIndex = i;
    const col = i % 5, row = Math.floor(i / 5);
    const home = new THREE.Vector3(TABLE.x - 0.5 + col * 0.25, TABLE.h + radius + 0.02, TABLE.z - 0.15 + row * 0.3);
    const body = new CANNON.Body({ mass: 0.2, shape, linearDamping: 0, angularDamping: 0.2, allowSleep: true, sleepSpeedLimit: 0.05 });
    body.position.set(home.x, home.y, home.z);
    world.addBody(body);
    mesh.position.copy(home);
    scene.add(mesh);
    return { mesh, body, radius, home, held: false, inFlight: false };
  });
  return { props, wallBodies: statics };
}

export function resetProp(p: Prop): void {
  p.body.type = CANNON.Body.DYNAMIC;
  p.body.position.set(p.home.x, p.home.y, p.home.z);
  p.body.velocity.setZero();
  p.body.angularVelocity.setZero();
  p.body.quaternion.set(0, 0, 0, 1);
  p.held = false;
  p.inFlight = false;
  p.body.wakeUp();
}
