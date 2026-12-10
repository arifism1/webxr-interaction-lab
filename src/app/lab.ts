// Interactive lab: room, physics, XR controllers and the desktop fallback, all driving the same
// Hand (grab/throw) and LocomotionRig code. Only standard WebXR APIs are used, so it also runs
// with the Immersive Web Emulator.

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { ESTIMATORS, estimatorByName } from '../sim/throwEstimators.ts';
import { scriptedThrow, ARENA } from '../sim/controllerPath.ts';
import { missDistance } from '../sim/ballistics.ts';
import { DEFAULT_LOCO } from '../sim/locomotion.ts';
import { buildRoom, resetProp, ringScore, type Prop } from './room.ts';
import { Hand, TraceLayer, type ThrowRecord } from './throwing.ts';
import { LocomotionRig } from './locomotionRig.ts';
import { Hud, type HudState } from './hud.ts';

/** Default estimator for the demo (set from the benchmark's decision). */
export const DEFAULT_ESTIMATOR = 'quad-3';
/** Mouse flicks sweep a shorter arc than an arm swing, so desktop throws get a fixed boost. */
const DESKTOP_THROW_GAIN = 1.6;

const tmpV = new THREE.Vector3();
const tmpDir = new THREE.Vector3();

export function runLab(): void {
  const params = new URLSearchParams(location.search);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  document.getElementById('app')!.appendChild(renderer.domElement);
  const vrButton = VRButton.createButton(renderer);
  vrButton.addEventListener('click', (e) => e.stopPropagation());
  document.body.appendChild(vrButton);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.02, 60);
  camera.position.set(0, 1.6, 0);
  const rig = new THREE.Group();
  rig.position.set(0, 0, 0.6);
  rig.add(camera);
  scene.add(rig);

  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.81, 0) });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = true;
  world.defaultContactMaterial.restitution = 0.35;
  world.defaultContactMaterial.friction = 0.4;
  const { props } = buildRoom(scene, world);
  const traces = new TraceLayer(scene);
  const loco = new LocomotionRig(scene, rig, camera);
  if (params.get('loco') === 'smooth') loco.mode = 'smooth';
  if (params.get('vignette') === '0') loco.vignetteOn = false;
  if (params.get('turn') === 'smooth') loco.snapTurn = false;
  const hud = new Hud(renderer);

  let estimator = estimatorByName(params.get('estimator') ?? DEFAULT_ESTIMATOR);
  const state: HudState = { estimator: estimator.name, locomotion: '', lastThrow: '-', hits: 0, throws: 0, score: 0, message: '' };
  let messageT = 0;
  const say = (m: string, secs = 5) => { state.message = m; messageT = secs; };
  const cycleEstimator = () => {
    estimator = ESTIMATORS[(ESTIMATORS.indexOf(estimator) + 1) % ESTIMATORS.length];
    state.estimator = estimator.name;
  };
  const toggleMode = () => { loco.mode = loco.mode === 'smooth' ? 'teleport' : 'smooth'; loco.hideArc(); };
  const onThrow = (rec: ThrowRecord | null) => {
    if (!rec) return;
    state.lastThrow = `${rec.speed.toFixed(1)} m/s (${rec.estimator})`;
    if (rec.speed < 1) return; // a drop, not a throw
    state.throws++;
    traces.follow(rec.prop);
  };

  // ---------- Desktop fallback: pointer lock, WASD, hold left mouse to grab, release to throw ----------
  // Mouse look with pointer lock; if the browser refuses the lock (sandboxed iframe, headless),
  // fall back to free mouse look with a visible cursor so the lab stays playable.
  const startEl = document.getElementById('start')!;
  const look = new THREE.Euler(0, 0, 0, 'YXZ');
  let looking = false;
  let fallback = false;
  const enterFallback = () => {
    fallback = looking = true;
    startEl.classList.add('hidden');
    say('pointer lock unavailable: move the mouse to look, Esc for help', 6);
  };
  startEl.addEventListener('click', () => {
    try {
      const r = renderer.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') r.catch(enterFallback);
    } catch {
      enterFallback();
    }
  });
  document.addEventListener('pointerlockchange', () => {
    looking = document.pointerLockElement === renderer.domElement || fallback;
    startEl.classList.toggle('hidden', looking);
  });
  document.addEventListener('pointerlockerror', enterFallback);
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && fallback) { fallback = looking = false; startEl.classList.remove('hidden'); } });
  addEventListener('mousemove', (e) => {
    if (!looking || renderer.xr.isPresenting) return;
    look.setFromQuaternion(camera.quaternion);
    look.y -= e.movementX * 0.002;
    look.x = THREE.MathUtils.clamp(look.x - e.movementY * 0.002, -1.5, 1.5);
    camera.quaternion.setFromEuler(look);
  });
  const desktopHand = new Hand();
  let holdDist = 1;
  let aimingDesktop = false;
  const keys = new Set<string>();
  const raycaster = new THREE.Raycaster();
  const grabbable = () => props.filter((p) => !p.held).map((p) => p.mesh);
  const propOf = (o: THREE.Object3D) => props[o.userData.propIndex as number];
  const desktopHandPoint = (out: THREE.Vector3) => {
    camera.getWorldPosition(out);
    camera.getWorldDirection(tmpDir);
    return out.addScaledVector(tmpDir, holdDist).add(tmpV.set(0, -0.08, 0));
  };

  addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.repeat) return;
    if (e.code === 'KeyE') cycleEstimator();
    if (e.code === 'KeyT') toggleMode();
    if (e.code === 'KeyV') loco.vignetteOn = !loco.vignetteOn;
    if (e.code === 'KeyG') loco.snapTurn = !loco.snapTurn;
    if (e.code === 'KeyF') fireScripted();
    if (e.code === 'KeyR') { props.forEach(resetProp); state.hits = state.throws = state.score = 0; }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('mousedown', (e) => {
    if (!looking) return;
    if (e.button === 0 && !desktopHand.held) {
      raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
      const hit = raycaster.intersectObjects(grabbable(), false)[0];
      if (hit && hit.distance < 3.5) {
        holdDist = THREE.MathUtils.clamp(hit.distance, 0.5, 1.2);
        desktopHand.grab(propOf(hit.object), desktopHandPoint(new THREE.Vector3()));
      }
    }
    if (e.button === 2 && loco.mode === 'teleport') aimingDesktop = true;
  });
  addEventListener('mouseup', (e) => {
    if (e.button === 0) onThrow(desktopHand.release(estimator, DESKTOP_THROW_GAIN));
    if (e.button === 2 && aimingDesktop) {
      aimingDesktop = false;
      const landing = aimDesktop();
      if (landing) { loco.teleportTo(landing); desktopHand.clearHistory(); } else loco.hideArc();
    }
  });
  const aimDesktop = () => {
    camera.getWorldPosition(tmpV);
    camera.getWorldDirection(tmpDir);
    return loco.aim(tmpV.clone().add(new THREE.Vector3(0, -0.3, 0)), tmpDir.clone());
  };

  // ---------- XR controllers: trigger or grip grabs (near or by ray), thumbsticks move ----------
  const xrHands = [new Hand(), new Hand()];
  const sources: (XRInputSource | null)[] = [null, null];
  const grips: THREE.Group[] = [];
  const rays: THREE.Group[] = [];
  const prevButtons = [[false, false], [false, false]];
  const stick = { aiming: false, snapArmed: true };
  const handMat = new THREE.MeshStandardMaterial({ color: '#8b949e', roughness: 0.5 });
  for (let i = 0; i < 2; i++) {
    const ray = renderer.xr.getController(i);
    const grip = renderer.xr.getControllerGrip(i);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.03, 0.11), handMat);
    body.position.z = 0.02;
    grip.add(body);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: '#58a6ff', transparent: true, opacity: 0.6 }));
    line.scale.z = 0.6;
    ray.add(line);
    ray.addEventListener('connected', (e) => { sources[i] = (e as unknown as { data: XRInputSource }).data; });
    ray.addEventListener('disconnected', () => { sources[i] = null; });
    const grab = () => {
      const hand = xrHands[i];
      if (hand.held) return;
      const gp = grip.getWorldPosition(new THREE.Vector3());
      let best: Prop | null = null, bestD = 0.2;
      for (const p of props) {
        const d = tmpV.set(p.body.position.x, p.body.position.y, p.body.position.z).distanceTo(gp);
        if (!p.held && d < bestD) { best = p; bestD = d; }
      }
      if (!best) {
        // Distance grab along the controller ray; the prop snaps into the hand.
        ray.getWorldPosition(tmpV);
        ray.getWorldDirection(tmpDir).negate();
        raycaster.set(tmpV, tmpDir);
        const hit = raycaster.intersectObjects(grabbable(), false)[0];
        if (hit && hit.distance < 6) { best = propOf(hit.object); best.body.position.set(gp.x, gp.y, gp.z); }
      }
      if (best) hand.grab(best, gp);
    };
    ray.addEventListener('selectstart', grab);
    ray.addEventListener('squeezestart', grab);
    ray.addEventListener('selectend', () => onThrow(xrHands[i].release(estimator)));
    ray.addEventListener('squeezeend', () => onThrow(xrHands[i].release(estimator)));
    rig.add(ray, grip);
    grips.push(grip);
    rays.push(ray);
  }
  renderer.xr.addEventListener('sessionend', () => { camera.position.set(0, 1.6, 0); camera.quaternion.identity(); loco.hideArc(); });

  const pollXR = (dt: number) => {
    for (let i = 0; i < 2; i++) {
      const src = sources[i];
      const gp = src?.gamepad;
      if (!gp) continue;
      const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] ?? 0;
      const ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] ?? 0;
      const b4 = gp.buttons[4]?.pressed ?? false, b5 = gp.buttons[5]?.pressed ?? false;
      if (b4 && !prevButtons[i][0]) toggleMode();
      if (b5 && !prevButtons[i][1]) cycleEstimator();
      prevButtons[i] = [b4, b5];
      if (src.handedness === 'left') {
        if (loco.mode === 'smooth') {
          if (Math.hypot(ax, ay) > 0.15) {
            camera.getWorldDirection(tmpDir);
            tmpDir.y = 0;
            tmpDir.normalize();
            const right = new THREE.Vector3(-tmpDir.z, 0, tmpDir.x);
            const move = tmpDir.multiplyScalar(-ay).addScaledVector(right, ax).multiplyScalar(DEFAULT_LOCO.walkSpeed);
            loco.smooth(move, 0, dt);
          }
        } else if (ay < -0.6) {
          stick.aiming = true;
          rays[i].getWorldPosition(tmpV);
          rays[i].getWorldDirection(tmpDir).negate();
          loco.aim(tmpV.clone(), tmpDir.clone());
        } else if (stick.aiming && Math.abs(ay) < 0.3) {
          stick.aiming = false;
          rays[i].getWorldPosition(tmpV);
          rays[i].getWorldDirection(tmpDir).negate();
          const landing = loco.aim(tmpV.clone(), tmpDir.clone());
          if (landing) { loco.teleportTo(landing); xrHands.forEach((h) => h.clearHistory()); } else loco.hideArc();
        }
      } else if (src.handedness === 'right') {
        if (loco.mode === 'smooth' && !loco.snapTurn) {
          if (Math.abs(ax) > 0.15) loco.smooth(new THREE.Vector3(), -ax * DEFAULT_LOCO.turnRate, dt);
        } else if (stick.snapArmed && Math.abs(ax) > 0.7) {
          loco.turn(-Math.sign(ax) * DEFAULT_LOCO.snapAngle);
          stick.snapArmed = false;
          xrHands.forEach((h) => h.clearHistory());
        } else if (Math.abs(ax) < 0.3) stick.snapArmed = true;
      }
    }
  };

  // ---------- Scripted benchmark throw: the sim's swing, true vs estimated flight ----------
  let scriptIdx = 0;
  const aimMarker = new THREE.Mesh(new THREE.RingGeometry(0.03, 0.045, 24), new THREE.MeshBasicMaterial({ color: '#3fb950' }));
  aimMarker.visible = false;
  scene.add(aimMarker);
  function fireScripted(): void {
    const th = scriptedThrow(1, scriptIdx++);
    const v = estimator.estimate(th.samples);
    const miss = missDistance(th.swing.releasePos, v, th.aim);
    const p0 = new THREE.Vector3(th.swing.releasePos.x, th.swing.releasePos.y, th.swing.releasePos.z);
    traces.points(th.samples, '#c9d1d9');
    traces.predicted(p0, new THREE.Vector3(th.swing.releaseVel.x, th.swing.releaseVel.y, th.swing.releaseVel.z), '#3fb950');
    traces.predicted(p0, new THREE.Vector3(v.x, v.y, v.z), '#f0883e', 8, false);
    aimMarker.position.set(th.aim.x, th.aim.y, ARENA.wallZ + 0.01);
    aimMarker.visible = true;
    const ball = props.find((p) => !p.held)!;
    resetProp(ball);
    ball.body.position.set(p0.x, p0.y, p0.z);
    ball.body.velocity.set(v.x, v.y, v.z);
    ball.inFlight = true;
    traces.follow(ball, '#f0883e');
    state.throws++;
    state.lastThrow = `scripted #${scriptIdx}: miss ${Number.isFinite(miss) ? (miss * 100).toFixed(1) + ' cm' : 'never reached'}`;
    say(`green = true release velocity, orange = ${estimator.name}`);
  }

  // ---------- Main loop ----------
  let prev = performance.now();
  let frame = 0;
  const timing = { frameMs: 0, physicsMs: 0, renderMs: 0 };
  const handPoint = new THREE.Vector3();
  renderer.setAnimationLoop((time) => {
    const now = performance.now();
    const dtMs = now - prev;
    prev = now;
    const dt = Math.min(0.05, dtMs / 1000);
    const t = time / 1000;

    if (renderer.xr.isPresenting) {
      pollXR(dt);
      for (let i = 0; i < 2; i++) {
        grips[i].getWorldPosition(handPoint);
        xrHands[i].track(t, handPoint);
        xrHands[i].carry(handPoint);
      }
    } else {
      if (looking && loco.mode === 'smooth') {
        const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
        const s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
        if (f || s) {
          camera.getWorldDirection(tmpDir);
          tmpDir.y = 0;
          tmpDir.normalize();
          const right = new THREE.Vector3(-tmpDir.z, 0, tmpDir.x);
          const move = tmpDir.multiplyScalar(f).addScaledVector(right, s).normalize().multiplyScalar(DEFAULT_LOCO.walkSpeed);
          loco.smooth(move, 0, dt);
        }
      }
      if (aimingDesktop) aimDesktop();
      desktopHandPoint(handPoint);
      desktopHand.track(t, handPoint);
      desktopHand.carry(handPoint);
    }

    const tPhys = performance.now();
    world.step(1 / 120, dt, 8);
    timing.physicsMs += 0.1 * (performance.now() - tPhys - timing.physicsMs);
    for (const p of props) {
      p.mesh.position.set(p.body.position.x, p.body.position.y, p.body.position.z);
      p.mesh.quaternion.set(p.body.quaternion.x, p.body.quaternion.y, p.body.quaternion.z, p.body.quaternion.w);
      if (!p.inFlight || p.held) continue;
      const pos = p.body.position;
      if (pos.z - p.radius <= ARENA.wallZ + 0.03) {
        const off = Math.hypot(pos.x - ARENA.targetCenter.x, pos.y - ARENA.targetCenter.y);
        const pts = ringScore(off);
        if (pts > 0) state.hits++;
        state.score += pts;
        state.lastThrow += ` → ${(off * 100).toFixed(0)} cm from centre${pts ? ` (+${pts})` : ''}`;
        p.inFlight = false;
      } else if (p.body.velocity.length() < 0.3 && pos.y < 1) p.inFlight = false;
    }
    traces.update(dt);
    loco.update(dt);
    messageT -= dt;
    if (messageT <= 0) state.message = '';
    state.locomotion = loco.mode === 'smooth' ? `smooth${loco.vignetteOn ? ' + vignette' : ''}${loco.snapTurn ? ' + snap turn' : ''}` : 'teleport';

    const tRender = performance.now();
    renderer.render(scene, camera);
    timing.renderMs += 0.1 * (performance.now() - tRender - timing.renderMs);
    timing.frameMs += 0.1 * (dtMs - timing.frameMs);
    hud.tick(dtMs, state, renderer.info.render, timing);
    frame++;
  });

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  (window as unknown as { __game: unknown }).__game = {
    get frame() { return frame; },
    get state() { return { ...state, vignette: loco.coverage, teleports: loco.teleports }; },
    get info() { return { ...renderer.info.render }; },
    get timing() { return { ...timing }; },
    estimators: ESTIMATORS.map((e) => e.name),
    setEstimator(name: string) { estimator = estimatorByName(name); state.estimator = name; },
    scriptedThrow: fireScripted,
  };
}
