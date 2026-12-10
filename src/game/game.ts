// Knockdown Alley: game flow (loading → title/attract → tutorial → round → results), desktop,
// touch and XR input, scoring through the engine-free Round rules, juice, audio, the in-VR panel,
// the engineering overlay and the shipped-scene benchmark (?bench=scene).

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { estimatorByName } from '../sim/throwEstimators.ts';
import { launchVelocity, sampleFlight } from '../sim/ballistics.ts';
import { DEFAULT_LOCO } from '../sim/locomotion.ts';
import { mulberry32, gaussian, type Rng } from '../sim/rng.ts';
import { Round, HitTally, tallyLabel, Tutorial, DEFAULT_ROUND, RUSH_ROUND, type HitKind, type RoundEvent } from '../sim/gallery/rules.ts';
import { newlyUnlocked, type RoundStats } from '../sim/gallery/achievements.ts';
import { STATIONS, BELL, pyramid, railPosition, bottlePositions, hotStation, stationOfKind } from '../sim/gallery/stations.ts';
import { DEFAULT_ESTIMATOR } from '../app/lab.ts';
import { Hand, TraceLayer } from '../app/throwing.ts';
import { LocomotionRig } from '../app/locomotionRig.ts';
import { buildWorld, neonSign, HALL, NEON } from './world.ts';
import { Gallery, type Ball } from './gallery.ts';
import { AudioEngine } from './audio.ts';
import { Particles, Popups, Shake } from './fx.ts';
import { UI } from './ui.ts';
import { VRPanel, type PanelButton } from './vrpanel.ts';
import { loadSettings, saveSettings, loadBest, recordBest, setInitials, lastInitials, loadAchievements, saveAchievements, type Settings, type Mode } from './settings.ts';

type State = 'loading' | 'title' | 'tutorial' | 'playing' | 'results';

/** Mouse flicks sweep a shorter arc than an arm swing; desktop throws are scaled by this. */
const DESKTOP_GAIN = 1.25;
/** Metres of virtual-hand travel per pixel of mouse motion while holding a ball. */
const HAND_PER_PX = 0.0025;
const TOUCH_PER_PX = 0.004;
/**
 * Desktop/touch aim assist: the flick sets power and loft, but a mouse flick also drifts sideways,
 * so the horizontal heading is pulled this far toward where the crosshair points. VR is untouched.
 */
const FLAT_AIM_ASSIST = 0.75;
const FOV_PLAY = 58, FOV_TITLE = 55;
const TUTORIAL_KEY = 'knockdown-alley.tutorial.v1';
const KIND_COLOR: Record<string, string> = { can: NEON.pink, bottle: NEON.green, target: NEON.cyan, bullseye: '#ffffff', bell: NEON.yellow, clear: NEON.yellow };

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export function runGame(): void {
  const ui = new UI();
  ui.screen('loading');
  const settings = loadSettings();
  const audio = new AudioEngine();
  audio.setVolumes(settings);
  void boot(ui, settings, audio);
}

/** GPU time of the render pass via EXT_disjoint_timer_query_webgl2, when the browser exposes it. */
class GpuTimer {
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private gl: WebGL2RenderingContext;
  private pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  ms = NaN;
  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }
  begin(): void {
    if (!this.ext || this.active || this.pending.length > 3) return;
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }
  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
    const q = this.pending[0];
    if (this.gl.getQueryParameter(q, this.gl.QUERY_RESULT_AVAILABLE)) {
      const disjoint = this.gl.getParameter(this.ext.GPU_DISJOINT_EXT);
      const ns = this.gl.getQueryParameter(q, this.gl.QUERY_RESULT) as number;
      if (!disjoint) this.ms = Number.isNaN(this.ms) ? ns / 1e6 : this.ms + 0.1 * (ns / 1e6 - this.ms);
      this.gl.deleteQuery(q);
      this.pending.shift();
    }
  }
}

async function boot(ui: UI, settings: Settings, audio: AudioEngine): Promise<void> {
  const params = new URLSearchParams(location.search);
  const benchScene = params.get('bench') === 'scene';
  const attract = params.has('attract') || benchScene;
  if (attract) document.body.classList.add('attract');
  ui.progress(0.08, 'starting renderer');
  await nextFrame();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(benchScene ? 1 : Math.min(devicePixelRatio, 2));
  if (benchScene) renderer.setSize(1280, 720); else renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  document.getElementById('app')!.appendChild(renderer.domElement);
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const gpu = new GpuTimer(gl);
  const vrButton = VRButton.createButton(renderer);
  vrButton.style.display = 'none';
  document.body.appendChild(vrButton);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV_TITLE, benchScene ? 1280 / 720 : innerWidth / innerHeight, 0.03, 40);
  camera.position.set(0, 1.6, 0);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.81, 0) });
  // Naive broadphase: with ~50 bodies it is cheap, and SAP missed pairs whose AABBs were stale
  // (bodies placed by setting position while asleep), letting balls pass through cans.
  world.broadphase = new CANNON.NaiveBroadphase();
  world.allowSleep = true;
  world.defaultContactMaterial.restitution = 0.3;
  world.defaultContactMaterial.friction = 0.35;

  ui.progress(0.25, 'lighting the neon');
  await nextFrame();
  const built = buildWorld(scene, renderer, world, true);

  ui.progress(0.5, 'stacking cans and bottles');
  await nextFrame();
  const particles = new Particles(scene);
  const popups = new Popups(scene);
  const shake = new Shake();
  const traces = new TraceLayer(scene);
  let round = new Round();
  let mode: Mode = 'classic';
  const rushSeed = Math.floor(Date.now() / 86400000); // the hot-station schedule changes daily
  let hotIdx = -1;
  const tallyTime = new Map<number, number>(); // Rush: seconds a throw added, shown in its pop-up
  const stats = { maxCans: 0, bottleClears: 0, maxMult: 1, stations: new Set<number>() };
  const hotSign = neonSign('HOT x2', NEON.yellow, 1.1);
  hotSign.visible = false;
  scene.add(hotSign);
  const tally = new HitTally(0.35);
  const tutorial = new Tutorial();
  const estimator = estimatorByName(params.get('estimator') ?? DEFAULT_ESTIMATOR);
  let state: State = 'loading';
  let paused = false;
  let station = 0;
  let vrStartArmed = false;
  let galleryClock = 0; // advances exactly like the gallery's own clock
  let hitStop = 0;
  const throwHand = new Map<number, number>(); // throwId -> XR hand index (-1 desktop/touch)
  const sources: (XRInputSource | null)[] = [null, null];

  const pulse = (hand: number, intensity: number, ms: number) => {
    const gp = sources[hand]?.gamepad;
    if (!gp) return;
    try {
      const act = (gp as unknown as { hapticActuators?: { pulse?: (v: number, d: number) => void }[] }).hapticActuators?.[0];
      if (act && typeof act.pulse === 'function') act.pulse(intensity, ms);
      else (gp.vibrationActuator as unknown as { playEffect?: (t: string, o: object) => void } | null)?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: intensity, weakMagnitude: intensity });
    } catch { /* not supported */ }
  };

  const gallery = new Gallery(scene, world, built.bellPivot, true, {
    hit(kind, at, throwId) {
      // Kind-specific feedback first (always, even outside a round).
      if (kind === 'can') {
        particles.burst(at, '#fff3c4', 10, 3.2, 0.008, 0.6); // metallic sparks
        particles.burst(at, NEON.pink, 8, 1.8, 0.016);
        audio.play('dent', at, 0.8, 0.9 + Math.random() * 0.25);
      } else if (kind === 'bottle') {
        particles.burst(at, '#b8ffe0', 34, 3.0, 0.014, 0.8);
        particles.burst(at, NEON.green, 14, 2.2, 0.02);
        audio.play('bottle', at);
      } else {
        particles.burst(at, KIND_COLOR[kind], kind === 'bell' ? 60 : kind === 'bullseye' ? 40 : 20, kind === 'bell' ? 3.5 : 2.4, kind === 'bell' ? 0.03 : 0.02);
        audio.play(kind, at);
        if (kind === 'target' || kind === 'bullseye') audio.play('quack', at, 1, kind === 'bullseye' ? 1.25 : 1);
      }
      if (state === 'tutorial' && tutorial.advance('hit')) tutorialPrompt();
      const before = round.multiplier;
      const factor = mode === 'rush' && stationOfKind(kind) === hotIdx ? 2 : 1;
      const res = round.hit(kind as HitKind, throwId, factor);
      if (res && stationOfKind(kind) >= 0) stats.stations.add(stationOfKind(kind));

      if (res) {
        const key = tally.add(throwId, res, at, galleryClock);
        const cur = tally.current(key)!;
        if (res.timeBonus) tallyTime.set(key, (tallyTime.get(key) ?? 0) + res.timeBonus);
        const extra = tallyTime.get(key) ? ` · +${+tallyTime.get(key)!.toFixed(1)}s` : '';
        const main = (['bell', 'bullseye', 'bottle', 'target', 'can'] as HitKind[]).find((k) => cur.counts[k]) ?? 'can';
        // Small and above the target, so the topple itself stays visible.
        popups.upsert(key, new THREE.Vector3(cur.at.x, Math.max(cur.at.y, 1.0) + 0.55, cur.at.z), `+${cur.points.toLocaleString()}`, KIND_COLOR[main], Math.min(0.42, 0.2 + cur.points / 6000), tallyLabel(cur) + extra);
        if (state === 'playing') { stats.maxCans = Math.max(stats.maxCans, cur.counts.can ?? 0); stats.maxMult = Math.max(stats.maxMult, round.multiplier); }
        if (cur.points >= 800 && cur.points - res.points < 800) shake.add(0.25);
        if (round.multiplier > before) { audio.play('combo', undefined, 1, 1 + round.multiplier * 0.15); ui.toast(`COMBO x${round.multiplier}`, 1.2); }
      }
      hitStop = Math.max(hitStop, kind === 'bell' ? 0.12 : kind === 'bullseye' ? 0.08 : 0.035);
      shake.add(kind === 'bell' ? 0.6 : kind === 'can' || kind === 'bottle' ? 0.14 : 0.25);
      const h = throwId ? throwHand.get(throwId) : undefined;
      if (h !== undefined && h >= 0) pulse(h, kind === 'bell' ? 1 : 0.6, kind === 'bell' ? 160 : 60);
      if (kind === 'bell') ui.big('DING!', 0.9);
    },
    clear(at, what) {
      if (state === 'playing' && what === 'bottles') stats.bottleClears++;
      particles.burst(at, NEON.yellow, 90, 4, 0.025);
      particles.burst(at, what === 'cans' ? NEON.pink : NEON.green, 60, 3, 0.02);
      audio.play('clear', at);
      const res = round.hit('clear', null);
      if (res) popups.spawn(at.clone().add(new THREE.Vector3(0, 0.6, 0)), 'CLEAR!', NEON.yellow, 0.45, `+${res.points}`);
      shake.add(0.35);
    },
    impact(kind, at, speed) {
      audio.play(kind === 'can' ? 'can' : 'bounce', at, speed / 4, kind === 'can' ? 0.8 + Math.random() * 0.5 : 1);
      if (kind === 'can' && speed > 2) particles.burst(at, '#fff3c4', 4, 2, 0.006, 0.5);
    },
  });

  // ---------- locomotion ----------
  const loco = new LocomotionRig(scene, rig, camera);
  loco.mode = 'teleport';
  loco.vignetteOn = settings.vignette;
  loco.snapTurn = settings.snapTurn;
  loco.isValid = (p) => p.x > HALL.minX + 0.4 && p.x < HALL.maxX - 0.4 && p.z > 0.95 && p.z < HALL.maxZ - 0.4;
  let yaw = 0, pitch = -0.1;
  const stationLabel = () => ui.station(`${STATIONS[station].name.toUpperCase()} · ${station + 1}/${STATIONS.length} · 1-3 or Q/E to switch`);
  const goStation = (i: number, fade = true) => {
    station = (i + STATIONS.length) % STATIONS.length;
    const pad = STATIONS[station].pad;
    if (fade) { loco.teleportTo(new THREE.Vector3(pad.x, 0, pad.z)); audio.play('teleport'); }
    else rig.position.set(pad.x, 0, pad.z);
    if (!renderer.xr.isPresenting) { yaw = 0; pitch = -0.1; rig.rotation.y = 0; }
    desktopHand.clearHistory();
    xrHands.forEach((h) => h.clearHistory());
    stationLabel();
    if (state === 'tutorial' && station !== 0 && tutorial.advance('move')) tutorialPrompt();
    placePanel();
  };

  // ---------- desktop look and virtual hand ----------
  let looking = false;
  let fallbackLook = false;
  let lastTouch = -1e9;
  const desktopHand = new Hand();
  const handOffset = new THREE.Vector2(); // x: right, y: flick axis (up + forward)
  const handPoint = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const desktopHandWorld = (out: THREE.Vector3) => {
    const a = handOffset.y;
    return camera.localToWorld(out.set(0.17 + handOffset.x, -0.17 + a * 0.6, -0.42 - a * 0.8));
  };
  const canvas = renderer.domElement;
  const isTouch = matchMedia('(pointer: coarse)').matches;
  if (isTouch) document.body.classList.add('touch');
  const lockPointer = () => {
    if (isTouch || attract) { looking = true; return; }
    fallbackLook = false;
    try {
      const r = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') r.catch(() => { fallbackLook = looking = true; });
    } catch { fallbackLook = looking = true; }
  };
  const canPlay = () => state === 'playing' || state === 'tutorial';
  document.addEventListener('pointerlockchange', () => {
    looking = document.pointerLockElement === canvas || fallbackLook;
    if (!looking && canPlay() && !paused && !renderer.xr.isPresenting) setPaused(true);
  });
  document.addEventListener('pointerlockerror', () => { fallbackLook = looking = true; });
  const moveHand = (dx: number, dy: number, k: number) => {
    handOffset.x = THREE.MathUtils.clamp(handOffset.x + dx * k, -0.45, 0.45);
    handOffset.y = THREE.MathUtils.clamp(handOffset.y - dy * k, -0.3, 1.3);
    // Sample the virtual hand on input events too (rate-limited to ~120 Hz), so a flick is captured
    // even when rendering is slow; frame samples still cover the moments with no input.
    const nowS = performance.now() / 1000;
    const last = desktopHand.history[desktopHand.history.length - 1];
    if (!last || nowS - last.t >= 0.008) desktopHand.track(nowS, desktopHandWorld(handPoint));
  };
  addEventListener('mousemove', (e) => {
    if (!looking || renderer.xr.isPresenting || paused || performance.now() - lastTouch < 800) return;
    if (desktopHand.held) moveHand(e.movementX, e.movementY, HAND_PER_PX);
    else { yaw -= e.movementX * 0.0022; pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0022, -1.3, 1.3); }
  });
  const grabDesktop = () => {
    const ball = gallery.trayBall(station);
    if (!ball) { audio.play('miss'); return; }
    handOffset.set(0, 0);
    desktopHand.clearHistory();
    desktopHand.grab(ball, desktopHandWorld(handPoint));
    audio.play('grab');
    if (state === 'tutorial' && tutorial.advance('grab')) tutorialPrompt();
    else onboarding('grabbed');
  };
  const releaseDesktop = () => {
    if (!desktopHand.held) return;
    // On desktop the release instant is known exactly: add a sample at the event, so the estimator
    // sees the hand where it was let go rather than where it was at the last rendered frame.
    // Only when the hand moved since that frame and enough time passed, or a near-duplicate sample
    // would flatten the fitted curve and weaken the throw.
    const last = desktopHand.history[desktopHand.history.length - 1];
    const nowS = performance.now() / 1000;
    desktopHandWorld(handPoint);
    if (last && nowS - last.t > 0.006 && Math.hypot(handPoint.x - last.p.x, handPoint.y - last.p.y, handPoint.z - last.p.z) > 1e-4) desktopHand.track(nowS, handPoint);
    const ball = desktopHand.held as Ball;
    throwFrom(desktopHand, -1, DESKTOP_GAIN);
    if (ball.state !== 'tray' && ball.body.type === CANNON.Body.DYNAMIC) {
      const v = ball.body.velocity;
      const hs = Math.hypot(v.x, v.z);
      camera.getWorldDirection(tmp);
      const ah = Math.atan2(tmp.x, tmp.z), vh = Math.atan2(v.x, v.z);
      let d = ah - vh;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const h = vh + d * FLAT_AIM_ASSIST;
      v.x = Math.sin(h) * hs;
      v.z = Math.cos(h) * hs;
    }
    handOffset.set(0, 0);
  };
  canvas.addEventListener('mousedown', (e) => {
    audio.unlock();
    if (!canPlay() || paused || performance.now() - lastTouch < 800 || attract) return;
    if (!looking) { lockPointer(); return; }
    if (e.button === 0 && !desktopHand.held) grabDesktop();
  });
  addEventListener('mouseup', (e) => {
    if (e.button !== 0 || performance.now() - lastTouch < 800) return;
    if (paused) { dropHeld(); return; } // never throw from behind the pause menu
    releaseDesktop();
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------- touch: drag to look, swipe up from the lower part of the screen to throw ----------
  let touchId: number | null = null, touchMode: 'look' | 'throw' = 'look', tx = 0, ty = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    lastTouch = performance.now();
    audio.unlock();
    if (touchId !== null || !canPlay() || paused) return;
    touchId = e.pointerId; tx = e.clientX; ty = e.clientY;
    touchMode = e.clientY > innerHeight * 0.55 && !desktopHand.held ? 'throw' : 'look';
    if (touchMode === 'throw') grabDesktop();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== touchId) return;
    lastTouch = performance.now();
    const dx = e.clientX - tx, dy = e.clientY - ty;
    tx = e.clientX; ty = e.clientY;
    if (touchMode === 'throw' && desktopHand.held) moveHand(dx, dy, TOUCH_PER_PX);
    else { yaw -= dx * 0.004; pitch = THREE.MathUtils.clamp(pitch - dy * 0.004, -1.3, 1.3); }
  });
  const touchEnd = (e: PointerEvent) => {
    if (e.pointerId !== touchId) return;
    lastTouch = performance.now();
    if (touchMode === 'throw') releaseDesktop();
    touchId = null;
  };
  canvas.addEventListener('pointerup', touchEnd);
  canvas.addEventListener('pointercancel', touchEnd);

  const throwFrom = (hand: Hand, handIndex: number, gain: number, override?: THREE.Vector3) => {
    const ball = hand.held as Ball | null;
    const rec = hand.release(estimator, gain);
    if (!rec || !ball) return;
    if (override) { ball.body.velocity.set(override.x, override.y, override.z); ball.inFlight = true; rec.speed = override.length(); }
    lastRelease = { speed: rec.speed, samples: hand.history.map((h) => [+h.t.toFixed(3), +h.p.x.toFixed(3), +h.p.y.toFixed(3), +h.p.z.toFixed(3)]) };
    if (rec.speed < 0.8) { audio.play('bounce', ball.mesh.position, 0.3); return; }
    const id = round.registerThrow();
    ball.throwId = id;
    if (id) { throwHand.set(id, handIndex); gallery.noteThrow(id, galleryClock); }
    audio.play('throw', ball.mesh.position, rec.speed / 9);
    if (handIndex >= 0) pulse(handIndex, 0.35, 40);
    lastThrowInfo = { speed: rec.speed, samples: hand.history.length };
    if (settings.overlay) {
      traces.points(hand.history.slice(-estimator.window - 1), '#ffffff', 5);
      const v = ball.body.velocity;
      traces.predicted(ball.mesh.position.clone(), new THREE.Vector3(v.x, v.y, v.z), '#f0883e', 5, true);
      traces.follow(ball, '#3fb950');
    }
    if (state === 'tutorial' && tutorial.advance('throw')) tutorialPrompt();
    else onboarding('thrown');
  };
  let lastThrowInfo = { speed: 0, samples: 0 };
  let lastRelease: { speed: number; samples: number[][] } = { speed: 0, samples: [] };

  // ---------- trajectory hint (desktop and touch) ----------
  const HINT_N = 48;
  const hintGeo = new THREE.BufferGeometry();
  hintGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(HINT_N * 3), 3));
  const hint = new THREE.Line(hintGeo, new THREE.LineDashedMaterial({ color: NEON.cyan, dashSize: 0.06, gapSize: 0.05, transparent: true, opacity: 0.8, toneMapped: false }));
  hint.frustumCulled = false;
  hint.visible = false;
  scene.add(hint);
  const updateHint = () => {
    if (!desktopHand.held || renderer.xr.isPresenting) { hint.visible = false; ui.power(null); return; }
    const h = desktopHand.history;
    let v: THREE.Vector3 | null = null;
    if (pad.using) v = padVelocity();
    else if (h.length >= estimator.window + 1) { const e = estimator.estimate(h); v = new THREE.Vector3(e.x, e.y, e.z).multiplyScalar(DESKTOP_GAIN); }
    const live = v !== null && v.length() > 1.5;
    if (!live) {
      camera.getWorldDirection(tmp);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
      v = tmp.multiplyScalar(0.8).addScaledVector(up, 0.6).normalize().multiplyScalar(7);
    }
    ui.power(live ? Math.min(1, v!.length() / 14) : 0);
    if (!settings.hint) { hint.visible = false; return; }
    const pts = sampleFlight(handPoint, v!, HALL.minZ, HINT_N - 1, 1.4);
    const arr = hintGeo.getAttribute('position') as THREE.BufferAttribute;
    let n = 0;
    for (const p of pts) { arr.setXYZ(n++, p.x, p.y, p.z); if (p.y < 0) break; }
    arr.needsUpdate = true;
    hintGeo.setDrawRange(0, n);
    hint.computeLineDistances();
    const mat = hint.material as THREE.LineDashedMaterial;
    mat.opacity = live ? 0.95 : 0.35;
    mat.color.set(live ? NEON.yellow : NEON.cyan);
    hint.visible = true;
  };

  // ---------- gamepad on desktop: right stick looks, hold RT to grab and charge, release to throw ----------
  // The pad has no hand motion to estimate, so it throws along the crosshair with a charged speed.
  const pad = { using: false, charge: 0, prev: [false, false, false, false, false, false] };
  const padVelocity = () => {
    const power = 0.5 - 0.5 * Math.cos(pad.charge * 2.4); // ping-pongs 0..1 while held
    camera.getWorldDirection(tmp);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    return tmp.clone().multiplyScalar(0.9).addScaledVector(up, 0.42).normalize().multiplyScalar(4 + 10 * power);
  };
  const pollPad = (dt: number) => {
    if (renderer.xr.isPresenting || attract || !navigator.getGamepads) return;
    const gp = [...navigator.getGamepads()].find((g) => g && g.connected && g.mapping === 'standard');
    if (!gp) return;
    const ax = (i: number) => (Math.abs(gp.axes[i] ?? 0) > 0.15 ? gp.axes[i] : 0);
    const btn = (i: number) => gp.buttons[i]?.pressed ?? false;
    const now = [btn(0), btn(9), btn(4), btn(5), (gp.buttons[7]?.value ?? 0) > 0.4 || btn(7), btn(1)];
    const rt = now[4];
    const edge = (i: number) => now[i] && !pad.prev[i];
    audio.unlock();
    if (edge(1) && canPlay()) setPaused(!paused);
    if (edge(0)) {
      if (paused) { ui.modal('m-pause', false); paused = false; }
      else if (state === 'title' && !ui.anyModal()) play();
      else if (state === 'results') { saveInitials(); startRound(); }
    }
    if (edge(5) && state === 'results') { saveInitials(); toTitle(); }
    if (canPlay() && !paused) {
      looking = true;
      yaw -= ax(2) * 2.4 * dt;
      pitch = THREE.MathUtils.clamp(pitch - ax(3) * 1.8 * dt, -1.3, 1.3);
      if (edge(2)) goStation(station - 1);
      if (edge(3)) goStation(station + 1);
      if (edge(4) && !desktopHand.held) { grabDesktop(); pad.using = Boolean(desktopHand.held); pad.charge = 0; }
      if (rt && pad.using && desktopHand.held) pad.charge += dt;
      if (!rt && pad.prev[4] && pad.using && desktopHand.held) { throwFrom(desktopHand, -1, 1, padVelocity()); pad.using = false; }
    }
    pad.prev = now;
  };

  // ---------- XR controllers ----------
  const xrHands = [new Hand(), new Hand()];
  const grips: THREE.Group[] = [];
  const rays: THREE.Group[] = [];
  const prevButtons = [[false, false], [false, false]];
  const stick = { aiming: false, snapArmed: true };
  const raycaster = new THREE.Raycaster();
  const panel = new VRPanel();
  scene.add(panel.mesh);
  const gloveMat = new THREE.MeshStandardMaterial({ color: '#2de2e6', emissive: '#0b4a4c', roughness: 0.4, metalness: 0.2 });
  const rayFrom = (i: number) => {
    rays[i].getWorldPosition(tmp);
    raycaster.set(tmp.clone(), rays[i].getWorldDirection(new THREE.Vector3()).negate());
    return raycaster;
  };
  for (let i = 0; i < 2; i++) {
    const ray = renderer.xr.getController(i);
    const grip = renderer.xr.getControllerGrip(i);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.08, 4, 10), gloveMat);
    body.rotation.x = Math.PI / 2;
    body.position.z = 0.03;
    grip.add(body);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: NEON.pink, transparent: true, opacity: 0.5, toneMapped: false }));
    line.scale.z = 0.5;
    ray.add(line);
    ray.addEventListener('connected', (e) => { sources[i] = (e as unknown as { data: XRInputSource }).data; });
    ray.addEventListener('disconnected', () => { sources[i] = null; });
    const grab = () => {
      audio.unlock();
      // Panel first: pointing at the menu and pulling the trigger presses a button.
      const pick = panel.pick(rayFrom(i));
      if (pick !== null) { if (pick) { pulse(i, 0.3, 30); panelClick(pick); } return; }
      const hand = xrHands[i];
      if (hand.held || paused) return;
      const gp = grip.getWorldPosition(new THREE.Vector3());
      let ball = gallery.trayBallNear(gp, 0.16);
      if (!ball) {
        const hit = rayFrom(i).intersectObjects(gallery.balls.filter((b) => b.state === 'tray').map((b) => b.mesh), false)[0];
        if (hit && hit.distance < 4) ball = gallery.balls.find((b) => b.mesh === hit.object) ?? null;
        if (ball) ball.body.position.set(gp.x, gp.y, gp.z);
      }
      if (!ball) return;
      hand.clearHistory();
      hand.grab(ball, gp);
      audio.play('grab', gp);
      pulse(i, 0.25, 25);
      if (state === 'tutorial' && tutorial.advance('grab')) tutorialPrompt();
      if (vrStartArmed && (state === 'title' || state === 'results')) { vrStartArmed = false; startRound(); }
    };
    ray.addEventListener('selectstart', grab);
    ray.addEventListener('squeezestart', grab);
    ray.addEventListener('selectend', () => throwFrom(xrHands[i], i, 1));
    ray.addEventListener('squeezeend', () => throwFrom(xrHands[i], i, 1));
    rig.add(ray, grip);
    grips.push(grip);
    rays.push(ray);
  }
  const placePanel = () => {
    const pad = STATIONS[station].pad;
    panel.mesh.position.set(pad.x, 1.45, pad.z - 0.85);
    panel.mesh.rotation.set(-0.15, 0, 0);
  };
  const refreshPanel = () => {
    const show = renderer.xr.isPresenting && (state === 'title' || state === 'results' || paused);
    panel.mesh.visible = show;
    if (!show) return;
    const b = (id: string, label: string, x: number, y: number, w: number, h: number, accent?: string): PanelButton => ({ id, label, x, y, w, h, accent });
    const opts = [
      b('turn', `TURN: ${loco.snapTurn ? 'SNAP' : 'SMOOTH'}`, 60, 500, 280, 80),
      b('vignette', `VIGNETTE: ${loco.vignetteOn ? 'ON' : 'OFF'}`, 372, 500, 280, 80),
      b('music', `MUSIC: ${settings.music > 0 ? 'ON' : 'OFF'}`, 684, 500, 280, 80),
    ];
    if (paused) panel.set('PAUSED', ['Point and pull the trigger'], [b('resume', 'RESUME', 262, 300, 500, 120, NEON.pink), ...opts]);
    else if (state === 'results') {
      const r = round.result();
      panel.set(`${'★'.repeat(r.stars)}${'☆'.repeat(3 - r.stars)}  ${r.score.toLocaleString()}`, [`${mode.toUpperCase()} · accuracy ${Math.round(r.accuracy * 100)}% · best combo ${r.bestCombo}`, `top score ${(loadBest(mode)[0]?.score ?? 0).toLocaleString()}`], [b('play', 'PLAY AGAIN', 262, 300, 500, 120, NEON.pink), ...opts]);
    } else panel.set('KNOCKDOWN ALLEY', ['Grab a ball or press PLAY', loadBest()[0] ? `best ${loadBest()[0].score.toLocaleString()}` : '60 seconds · 3 stations · 1 bell'], [b('play', 'CLASSIC', 50, 300, 290, 120, NEON.pink), b('rush', 'RUSH', 367, 300, 290, 120, NEON.yellow), b('tutorial', 'TUTORIAL', 684, 300, 290, 120, NEON.cyan), ...opts]);
  };
  const panelClick = (id: string) => {
    audio.play('click');
    if (id === 'play') startRound();
    if (id === 'rush') startRound('rush');
    if (id === 'tutorial') startTutorial();
    if (id === 'resume') setPaused(false);
    if (id === 'turn') { settings.snapTurn = !settings.snapTurn; ui.syncSetting('snapTurn', settings.snapTurn); applySettings(); }
    if (id === 'vignette') { settings.vignette = !settings.vignette; ui.syncSetting('vignette', settings.vignette); applySettings(); }
    if (id === 'music') { settings.music = settings.music > 0 ? 0 : 0.5; applySettings(); }
    refreshPanel();
  };
  renderer.xr.addEventListener('sessionstart', () => {
    ui.closeModals();
    goStation(station, false);
    rig.rotation.y = 0;
    if (!canPlay()) { vrStartArmed = true; state = state === 'results' ? 'results' : 'title'; }
    refreshPanel();
    renderer.xr.getSession()?.addEventListener('visibilitychange', (e) => {
      const vs = (e as unknown as { session: XRSession }).session.visibilityState;
      if (canPlay()) setPaused(vs !== 'visible');
    });
  });
  renderer.xr.addEventListener('sessionend', () => {
    camera.position.set(0, 1.6, 0);
    camera.quaternion.identity();
    loco.hideArc();
    panel.mesh.visible = false;
    if (canPlay()) setPaused(true);
  });
  const pollXR = (dt: number) => {
    for (let i = 0; i < 2; i++) {
      const src = sources[i];
      const gp = src?.gamepad;
      if (panel.mesh.visible && rays[i]) panel.pick(rayFrom(i));
      if (!gp) continue;
      const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] ?? 0;
      const ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] ?? 0;
      const b4 = gp.buttons[4]?.pressed ?? false, b5 = gp.buttons[5]?.pressed ?? false;
      if (b4 && !prevButtons[i][0]) { loco.mode = loco.mode === 'teleport' ? 'smooth' : 'teleport'; loco.hideArc(); }
      if (b5 && !prevButtons[i][1] && canPlay()) setPaused(!paused);
      prevButtons[i] = [b4, b5];
      if (src.handedness === 'left') {
        if (loco.mode === 'smooth') {
          if (Math.hypot(ax, ay) > 0.15) {
            camera.getWorldDirection(tmp); tmp.y = 0; tmp.normalize();
            const right = new THREE.Vector3(-tmp.z, 0, tmp.x);
            loco.smooth(tmp.clone().multiplyScalar(-ay).addScaledVector(right, ax).multiplyScalar(DEFAULT_LOCO.walkSpeed), 0, dt);
          }
        } else if (ay < -0.6) {
          stick.aiming = true;
          rays[i].getWorldPosition(tmp);
          loco.aim(tmp.clone(), rays[i].getWorldDirection(new THREE.Vector3()).negate());
        } else if (stick.aiming && Math.abs(ay) < 0.3) {
          stick.aiming = false;
          rays[i].getWorldPosition(tmp);
          const landing = loco.aim(tmp.clone(), rays[i].getWorldDirection(new THREE.Vector3()).negate());
          if (landing) {
            const near = STATIONS.findIndex((s) => Math.hypot(s.pad.x - landing.x, s.pad.z - landing.z) < 0.9);
            if (near >= 0) { landing.set(STATIONS[near].pad.x, 0, STATIONS[near].pad.z); station = near; if (state === 'tutorial' && near !== 0 && tutorial.advance('move')) tutorialPrompt(); }
            loco.teleportTo(landing);
            audio.play('teleport');
            xrHands.forEach((h) => h.clearHistory());
            placePanel();
          } else loco.hideArc();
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

  // ---------- scoreboard (in-world HUD, what VR players see) ----------
  let sbKey = '';
  let sbMessage = 'INSERT COIN';
  const drawScoreboard = () => {
    const key = `${round.score}|${Math.ceil(round.timeLeft)}|${round.multiplier}|${sbMessage}`;
    if (key === sbKey) return;
    sbKey = key;
    const g = built.scoreboard.canvas.getContext('2d')!;
    const W = 1024;
    g.fillStyle = '#0b0614'; g.fillRect(0, 0, W, 384);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const col = (x: number, label: string, value: string, color: string) => {
      g.font = '700 30px system-ui, sans-serif'; g.fillStyle = '#b7a6d9'; g.shadowBlur = 0; g.fillText(label, x, 60);
      g.font = '900 104px "Arial Black", Impact, sans-serif'; g.shadowColor = color; g.shadowBlur = 26; g.fillStyle = '#ffffff'; g.fillText(value, x, 150);
    };
    col(190, 'SCORE', round.score.toLocaleString(), NEON.pink);
    col(512, 'TIME', String(Math.ceil(round.timeLeft)), round.timeLeft <= 10 && state === 'playing' ? '#ff5e5b' : NEON.cyan);
    col(834, 'COMBO', `x${round.multiplier}`, NEON.yellow);
    g.shadowBlur = 18; g.shadowColor = NEON.cyan; g.fillStyle = '#ffffff';
    g.font = `900 ${sbMessage.length > 22 ? 44 : 64}px "Arial Black", Impact, sans-serif`;
    g.fillText(sbMessage, W / 2, 300);
    g.shadowBlur = 0;
    built.scoreboard.tex.needsUpdate = true;
  };

  // ---------- flow ----------
  const setPaused = (p: boolean) => {
    if (!canPlay() || paused === p || attract) return;
    paused = p;
    ui.modal('m-pause', p && !renderer.xr.isPresenting);
    if (p) { if (document.pointerLockElement) document.exitPointerLock(); audio.play('click'); }
    refreshPanel();
  };
  const dropHeld = () => { for (const h of [desktopHand, ...xrHands]) if (h.held) { const b = h.held as Ball; h.release(estimator); gallery.returnBall(b); } };
  const resetStations = () => { gallery.resetBalls(); gallery.rebuildCans(); gallery.rebuildBottles(); };
  const startRound = (m?: Mode) => {
    audio.unlock();
    if (m) mode = m;
    round = new Round(mode === 'rush' ? RUSH_ROUND : DEFAULT_ROUND);
    Object.assign(stats, { maxCans: 0, bottleClears: 0, maxMult: 1, stations: new Set<number>() });
    hotIdx = -1;
    tallyTime.clear();
    if (!benchScene) { audio.startMusic(); audio.startAmbience(); }
    ui.closeModals();
    ui.screen('play');
    state = 'playing';
    paused = false;
    round.start();
    tally.flush(Infinity, true);
    resetStations();
    dropHeld();
    goStation(0, false);
    ui.crosshair(!renderer.xr.isPresenting && !isTouch);
    sbMessage = 'GET READY';
    onboarding('start');
    refreshPanel();
  };
  const startTutorial = () => {
    audio.unlock();
    audio.startMusic();
    audio.startAmbience();
    round = new Round(DEFAULT_ROUND);
    ui.closeModals();
    ui.screen('play');
    state = 'tutorial';
    paused = false;
    round.start(); // countdown only advances in tick(), which the tutorial does not call
    Object.assign(tutorial, { step: 'grab' });
    resetStations();
    dropHeld();
    goStation(0, false);
    ui.crosshair(!renderer.xr.isPresenting && !isTouch);
    tutorialPrompt();
    refreshPanel();
  };
  const tutorialPrompt = () => {
    const xr = renderer.xr.isPresenting;
    const text: Record<string, string> = xr
      ? { grab: 'SQUEEZE GRIP NEAR THE TRAY', throw: 'SWING AND LET GO!', hit: 'KNOCK A CAN OFF THE SHELF', move: 'LEFT STICK: TELEPORT TO A PAD', done: 'READY? HERE WE GO!' }
      : { grab: isTouch ? 'Touch the lower screen to pick up a ball' : 'Hold LEFT MOUSE to pick up a ball', throw: isTouch ? 'Swipe UP and lift your finger to throw' : 'Flick the mouse UP and let go to throw', hit: 'Knock a can off the shelf!', move: isTouch ? 'Tap ▶ to visit the next station' : 'Press 2 (or E) to visit the next station', done: "You're ready. Round starts!" };
    ui.prompt(text[tutorial.step]);
    sbMessage = text[tutorial.step].toUpperCase().slice(0, 30);
    audio.play(tutorial.step === 'grab' ? 'click' : 'star', undefined, 1, 1 + ['grab', 'throw', 'hit', 'move', 'done'].indexOf(tutorial.step) * 0.1);
    if (tutorial.done) {
      try { localStorage.setItem(TUTORIAL_KEY, '1'); } catch { /* ignore */ }
      setTimeout(() => { if (state === 'tutorial') startRound(); }, 1600);
    }
  };
  const endRound = () => {
    if (state !== 'playing') return;
    state = 'results';
    paused = false;
    dropHeld();
    tally.flush(Infinity, true);
    if (document.pointerLockElement) document.exitPointerLock();
    looking = false;
    const r = round.result();
    lastEntryId = Date.now();
    const rank = attract ? -1 : recordBest(mode, { id: lastEntryId, initials: lastInitials(), score: r.score, stars: r.stars, accuracy: r.accuracy, bestCombo: r.bestCombo, date: new Date().toISOString().slice(0, 10) });
    ui.initials(rank >= 0 && r.score > 0 && !renderer.xr.isPresenting, lastInitials());
    const rs: RoundStats = { mode, score: r.score, throws: r.throws, accuracy: r.accuracy, maxMultiplier: stats.maxMult, bellHits: r.hits.bell, bullseyes: r.hits.bullseye, maxCansOneThrow: stats.maxCans, bottleClears: stats.bottleClears, stationsScored: [...stats.stations], survived: round.elapsed };
    const got = attract ? [] : newlyUnlocked(rs, achievements);
    got.forEach((a, i) => { achievements.add(a.id); setTimeout(() => { ui.toast(`🏆 ${a.name}: ${a.desc}`, 3); audio.play('hot'); }, 1600 + i * 1800); });
    if (got.length) saveAchievements(achievements);
    ui.newAchievements(got.map((a) => a.name));
    audio.play(rank === 0 && r.score > 0 ? 'best' : 'end');
    ui.prompt('');
    ui.power(null);
    hint.visible = false;
    ui.results(r, rank === 0 && r.score > 0, (i) => audio.play('star', undefined, 1, 1 + i * 0.12));
    sbMessage = rank === 0 && r.score > 0 ? 'NEW BEST!' : `${r.stars} STAR${r.stars === 1 ? '' : 'S'}`;
    ui.titleHint(bestLine());
    if (renderer.xr.isPresenting) { ui.modal('m-res', false); setTimeout(() => { vrStartArmed = true; }, 1500); }
    if (attract && !benchScene) setTimeout(() => startRound(), 5000);
    refreshPanel();
  };
  const toTitle = () => {
    state = 'title';
    paused = false;
    ui.closeModals();
    ui.screen('title');
    ui.titleHint(bestLine());
    sbMessage = 'INSERT COIN';
    if (document.pointerLockElement) document.exitPointerLock();
    refreshPanel();
  };
  const bestLine = () => { const b = loadBest('classic')[0], rr = loadBest('rush')[0]; return b || rr ? `Best: classic ${b ? `${b.initials} ${b.score.toLocaleString()}` : '-'} · rush ${rr ? `${rr.initials} ${rr.score.toLocaleString()}` : '-'}` : 'No best score yet'; };
  let lastEntryId = 0;
  const achievements = loadAchievements();
  const saveInitials = () => { if (!document.getElementById('r-init')!.hidden) { setInitials(mode, lastEntryId, ui.initialsValue()); ui.initials(false); } };
  const tutorialDone = () => { try { return localStorage.getItem(TUTORIAL_KEY) === '1'; } catch { return true; } };

  // Light onboarding during real rounds (the tutorial covers the basics in depth).
  let throwsSession = 0;
  const onboarding = (what: 'start' | 'grabbed' | 'thrown') => {
    if (renderer.xr.isPresenting || attract) return;
    if (what === 'start') ui.prompt(throwsSession < 2 ? (isTouch ? 'Touch the lower screen, swipe up to throw' : 'Hold LEFT MOUSE, flick up, let go') : '');
    if (what === 'grabbed' && throwsSession < 2) ui.prompt(isTouch ? 'Swipe UP and let go' : 'Flick the mouse UP and let go');
    if (what === 'thrown') {
      throwsSession++;
      ui.prompt('');
      if (throwsSession === 4) ui.toast('Press 2 or E for the bottles · 3 for ducks', 3.5);
      if (throwsSession === 9) ui.toast('Ring the far bell for 500!', 3);
    }
  };

  // ---------- menus ----------
  const applySettings = () => {
    audio.setVolumes(settings);
    loco.vignetteOn = settings.vignette;
    loco.snapTurn = settings.snapTurn;
    shake.enabled = settings.shake;
    ui.eng(settings.overlay);
    saveSettings(settings);
  };
  ui.bindSettings(settings, applySettings);
  applySettings();
  const play = () => { audio.play('click'); lockPointer(); if (tutorialDone()) startRound('classic'); else startTutorial(); };
  ui.on('b-play', () => { mode = 'classic'; play(); });
  ui.on('b-rush', () => { audio.play('click'); lockPointer(); startRound('rush'); });
  ui.on('b-ach', () => { audio.unlock(); audio.play('click'); ui.achievements(achievements); ui.modal('m-ach'); });
  ui.on('r-init-save', () => { audio.play('click'); saveInitials(); ui.toast('Saved to the Top 10', 1.5); });
  document.querySelectorAll<HTMLElement>('#m-best .tab').forEach((t) => t.addEventListener('click', (e) => { e.stopPropagation(); const m = t.dataset.mode as Mode; ui.bests(loadBest(m), m, lastEntryId); }));
  ui.on('b-tut', () => { audio.play('click'); lockPointer(); startTutorial(); });
  ui.on('b-how', () => { audio.unlock(); audio.play('click'); ui.modal('m-how'); });
  ui.on('b-set', () => { audio.unlock(); audio.play('click'); ui.modal('m-set'); });
  ui.on('b-best', () => { audio.unlock(); audio.play('click'); ui.bests(loadBest(mode), mode, lastEntryId); ui.modal('m-best'); });
  ui.on('b-cred', () => { audio.unlock(); audio.play('click'); ui.modal('m-cred'); });
  ui.on('b-vr', () => { audio.unlock(); vrButton.click(); });
  ui.on('p-resume', () => { audio.play('click'); ui.modal('m-pause', false); paused = false; lockPointer(); });
  ui.on('p-restart', () => { audio.play('click'); lockPointer(); startRound(); });
  ui.on('p-set', () => { audio.play('click'); ui.modal('m-set'); });
  ui.on('p-quit', () => { audio.play('click'); toTitle(); });
  ui.on('r-again', () => { audio.play('click'); saveInitials(); lockPointer(); startRound(); });
  ui.on('r-menu', () => { audio.play('click'); saveInitials(); toTitle(); });
  ui.on('t-prev', () => { if (canPlay() && !paused) goStation(station - 1); });
  ui.on('t-next', () => { if (canPlay() && !paused) goStation(station + 1); });
  ui.on('t-pause', () => setPaused(!paused));
  const vrBtn = document.getElementById('b-vr') as HTMLButtonElement;
  const noVR = () => { vrBtn.disabled = true; vrBtn.textContent = 'VR not available'; };
  if (navigator.xr) navigator.xr.isSessionSupported('immersive-vr').then((ok) => { if (!ok) noVR(); }).catch(noVR); else noVR();
  addEventListener('keydown', (e) => {
    if (e.code === 'F1' || e.code === 'Backquote') { e.preventDefault(); settings.overlay = !settings.overlay; ui.syncSetting('overlay', settings.overlay); applySettings(); }
    if (e.code === 'KeyM') audio.toggleMute();
    if (canPlay()) {
      if (e.code === 'Escape' || e.code === 'KeyP') { if (paused && e.code === 'KeyP') { ui.modal('m-pause', false); paused = false; lockPointer(); } else setPaused(true); }
      if (!paused) {
        const digit = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
        if (digit >= 0 && digit !== station) goStation(digit);
        if (e.code === 'KeyQ') goStation(station - 1);
        if (e.code === 'KeyE') goStation(station + 1);
      }
    } else if (state === 'results' && (e.code === 'KeyR' || e.code === 'Enter')) { if (document.activeElement?.id === 'r-init-in') { saveInitials(); return; } saveInitials(); lockPointer(); startRound(); }
    else if (state === 'title' && e.code === 'Enter' && !ui.anyModal()) play();
    if (e.code === 'Escape' && ui.anyModal() && !canPlay()) ui.closeModals();
  });
  addEventListener('blur', () => setPaused(true));
  addEventListener('resize', () => {
    if (benchScene) return;
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  // ---------- scripted thrower: title backdrop, ?attract=1 trailer mode and the scene bench ----------
  const botRng: Rng = mulberry32(Number(params.get('seed') ?? 7));
  const botTarget = (s: number, lead: number): THREE.Vector3 => {
    const st = STATIONS[s];
    if (botRng() < 0.12) return new THREE.Vector3(BELL.x, BELL.y, BELL.z);
    if (st.cans) { const c = pyramid(st.cans); const p = c[Math.floor(botRng() * c.length)]; return new THREE.Vector3(p.x, p.y + 0.12, p.z); }
    if (st.bottles) { const c = bottlePositions(st.bottles); const p = c[Math.floor(botRng() * c.length)]; return new THREE.Vector3(p.x, p.y + 0.12, p.z); }
    const r = st.rails![Math.floor(botRng() * st.rails!.length)];
    const p = railPosition(r, galleryClock + lead);
    return new THREE.Vector3(p.x, p.y, p.z);
  };
  /** Throw a tray ball at a target with aim noise, scored like a player throw when a round runs. */
  const botThrow = (s: number, aimSigma: number, fromCamera: boolean, fixed?: THREE.Vector3) => {
    const ball = gallery.trayBall(s);
    if (!ball) return;
    const from = fromCamera ? camera.localToWorld(new THREE.Vector3(0.18, -0.12, -0.45)) : new THREE.Vector3(STATIONS[s].pad.x + 0.15, 1.5, STATIONS[s].pad.z - 0.5);
    const T = 0.38 + botRng() * 0.1; // brisk, flat-ish throws like a confident player
    const to = fixed ?? botTarget(s, T);
    to.x += gaussian(botRng) * aimSigma; to.y += gaussian(botRng) * aimSigma;
    const v = launchVelocity(from, to, to.z < -5 ? 0.95 : T);
    gallery.returnBall(ball);
    ball.pop = 1;
    ball.body.type = CANNON.Body.DYNAMIC;
    ball.body.position.set(from.x, from.y, from.z);
    ball.body.velocity.set(v.x, v.y, v.z);
    ball.body.wakeUp();
    ball.state = 'flight';
    ball.thrownAt = galleryClock;
    const id = round.registerThrow();
    ball.throwId = id;
    if (id) gallery.noteThrow(id, galleryClock);
    if (state === 'playing') audio.play('throw', from, 0.8);
  };
  let botNext = 1.2, botStationT = 0, titleT = 0;

  // ---------- engineering overlay ----------
  const engEl = ui.eng(settings.overlay);
  const spark = document.createElement('canvas');
  spark.width = 226; spark.height = 40;
  const workMs: number[] = [];
  const timing = { physicsMs: 0, renderMs: 0, workMs: 0 };
  let engAcc = 0, engFrames = 0;
  const drawEng = (dtMs: number, work: number) => {
    workMs.push(work);
    if (workMs.length > 120) workMs.shift();
    engAcc += dtMs; engFrames++;
    if (!settings.overlay || engAcc < 250) return;
    const fps = (1000 * engFrames) / engAcc;
    engAcc = 0; engFrames = 0;
    const info = renderer.info.render;
    const over = timing.workMs > 13.9;
    engEl.innerHTML = `<div><b>${fps.toFixed(0)}</b> fps · work <b class="${over ? 'over' : ''}">${timing.workMs.toFixed(2)}</b> ms <span class="dim">/ 13.9 budget</span></div>
      <div class="dim">GPU ${Number.isNaN(gpu.ms) ? 'n/a (timer query off)' : `<b>${gpu.ms.toFixed(2)}</b> ms`} · update + render CPU, not vsync</div>
      <div class="sp"></div>
      <div>physics <b>${timing.physicsMs.toFixed(2)}</b> · render() <b>${timing.renderMs.toFixed(2)}</b> ms</div>
      <div>draw calls <b>${info.calls}</b> · tris <b>${info.triangles.toLocaleString()}</b></div>
      <div>static meshes merged <b>${built.merged.before}</b> → <b>${built.merged.after}</b></div>
      <div>estimator <b class="acc">${estimator.name}</b> <span class="dim">(benchmarked)</span></div>
      <div>last throw <b>${lastThrowInfo.speed.toFixed(1)}</b> m/s · ${lastThrowInfo.samples} samples</div>
      <div>${renderer.xr.isPresenting ? 'XR' : isTouch ? 'touch' : 'desktop'} · ${loco.mode}${loco.mode === 'smooth' && loco.vignetteOn ? ' + vignette' : ''}${loco.snapTurn ? ' · snap' : ''}</div>
      <div class="dim">traces: white = hand samples, orange = estimate, green = flight</div>`;
    engEl.querySelector('.sp')!.appendChild(spark);
    const g = spark.getContext('2d')!;
    g.clearRect(0, 0, spark.width, spark.height);
    const y = (ms: number) => spark.height - (Math.min(ms, 20) / 20) * spark.height;
    g.strokeStyle = '#f85149'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(0, y(13.9)); g.lineTo(spark.width, y(13.9)); g.stroke(); g.setLineDash([]);
    g.strokeStyle = '#58a6ff'; g.beginPath();
    workMs.forEach((ms, i) => { const x = (i / 119) * spark.width; if (i) g.lineTo(x, y(ms)); else g.moveTo(x, y(ms)); });
    g.stroke();
  };

  // ---------- scene bench (?bench=scene): shipped scene, scripted round, per-frame work ----------
  const benchFrames = Number(params.get('frames') ?? 600);
  const bench = { work: [] as number[], calls: [] as number[], tris: [] as number[], render: [] as number[] };

  // ---------- loading finishes: compile shaders, then the title ----------
  ui.progress(0.75, 'compiling shaders');
  await nextFrame();
  goStation(0, false);
  renderer.compile(scene, camera);
  ui.progress(1, 'ready');
  await nextFrame();
  if (attract) { ui.screen('play'); startRound(); round.tick(round.cfg.countdown + 0.01); botNext = 0.5; } else toTitle();

  // ---------- main loop ----------
  let prev = performance.now();
  let frame = 0;
  const fwd = new THREE.Vector3(), upv = new THREE.Vector3(), camPos = new THREE.Vector3();
  renderer.setAnimationLoop((time) => {
    const t0 = performance.now();
    const dtMs = t0 - prev;
    prev = t0;
    const dt = benchScene ? 1 / 72 : Math.min(0.05, dtMs / 1000);
    const t = time / 1000;
    const xr = renderer.xr.isPresenting;
    const live = !paused;

    // Camera: level dolly on the title, first person otherwise; FOV eases between the two.
    if (!xr) {
      const targetFov = state === 'title' || state === 'loading' ? FOV_TITLE : FOV_PLAY;
      if (Math.abs(camera.fov - targetFov) > 0.05) { camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix(); }
      if (state === 'title' || state === 'loading') {
        titleT += dt;
        // Slow, level dolly just behind the centre counter, tilted up a touch: the booth posts and
        // awnings stay out of frame and the logo sits over the dark far wall above the prize shelves.
        rig.position.set(0, 0, 1.45);
        rig.rotation.y = 0;
        camera.position.set(Math.sin(titleT * 0.12) * 0.32, 1.7, Math.sin(titleT * 0.07) * 0.12);
        camera.quaternion.setFromEuler(new THREE.Euler(0.2, Math.sin(titleT * 0.12) * -0.05, 0, 'YXZ'));
      } else {
        camera.position.set(0, 1.6, 0);
        if (attract) {
          // Trailer camera: look at this station's targets with a gentle sway.
          const s = STATIONS[station];
          const tgt = s.cans ? s.cans.shelf : s.bottles ? s.bottles.lower : s.rails![1].center;
          yaw = Math.atan2(-(tgt.x - s.pad.x), -(tgt.z - s.pad.z)) + Math.sin(t * 0.5) * 0.04;
          pitch = Math.atan2(tgt.y + 0.2 - 1.6, Math.abs(tgt.z - s.pad.z)) + Math.sin(t * 0.37) * 0.02;
        }
        const s = shake.update(dt);
        camera.quaternion.setFromEuler(new THREE.Euler(pitch + s.x, yaw + s.y, 0, 'YXZ'));
      }
    }

    if (!canPlay() || paused) pollPad(dt);
    if (live) {
      const events: RoundEvent[] = state === 'playing' ? round.tick(dt) : [];
      for (const e of events) {
        if (e.type === 'countdown') { ui.big(String(e.value)); audio.play('count'); sbMessage = String(e.value); }
        if (e.type === 'go') { ui.big('GO!'); audio.play('dingding'); sbMessage = 'GO!'; setTimeout(() => { if (state === 'playing') sbMessage = ''; }, 900); }
        if (e.type === 'warning') audio.play('tick', undefined, 1, e.secondsLeft <= 3 ? 1.4 : 1);
        if (e.type === 'miss' && e.comboLost >= 2) { audio.play('miss'); ui.toast(`Combo lost (${e.comboLost})`, 1.2); }
        if (e.type === 'end') { ui.big('TIME!', 1.2); sbMessage = 'TIME!'; endRound(); }
      }
      // Rush: the hot station moves every 8 s.
      if (mode === 'rush' && state === 'playing' && round.phase === 'playing') {
        const h = hotStation(round.elapsed, rushSeed);
        if (h !== hotIdx) {
          hotIdx = h;
          audio.play('hot');
          ui.toast(`${STATIONS[h].name.toUpperCase()} is HOT: x2 points`, 1.6);
          hotSign.position.set(STATIONS[h].pad.x, 3.95, 0.66);
        }
        hotSign.visible = true;
        (hotSign.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.4 * Math.sin(t * 8);
        ui.hot(`HOT: ${STATIONS[h].name.toUpperCase()} x2 · hits add time`);
      } else { hotSign.visible = false; ui.hot(''); }
      // Scripted thrower.
      botNext -= dt;
      if (state === 'title' && !xr && botNext <= 0) { botThrow(Math.floor(botRng() * 3), 0.08, false); botNext = 1.0 + botRng() * 0.7; }
      if (attract && state === 'playing' && round.phase === 'playing') {
        botStationT += dt;
        if (botStationT > 8) { botStationT = 0; goStation(station + 1); }
        if (botNext <= 0) {
          // Trailer opener: the first throw goes straight into the heart of the pyramid.
          // ...and the next ones mop up whatever is still standing, so the trailer opens on a CLEAR.
          const c = STATIONS[0].cans!.shelf;
          const standing = gallery.standingCan();
          if (round.throws === 0 && station === 0) botThrow(0, 0, true, new THREE.Vector3(c.x, c.y + 0.3, c.z));
          else if (round.throws < 4 && station === 0 && standing) botThrow(0, 0, true, standing);
          else botThrow(station, 0.09, true);
          botNext = round.throws < 4 && station === 0 ? 0.55 : 0.85 + botRng() * 0.5;
        }
      }
      if (xr) {
        pollXR(dt);
        for (let i = 0; i < 2; i++) {
          grips[i].getWorldPosition(handPoint);
          xrHands[i].track(t, handPoint);
          xrHands[i].carry(handPoint);
        }
      } else if (canPlay()) {
        pollPad(dt);
        desktopHandWorld(handPoint);
        desktopHand.track(t0 / 1000, handPoint);
        desktopHand.carry(handPoint);
      }
      // Hit-stop: a few frames of slow motion on big hits (physics only; particles keep moving).
      const simDt = hitStop > 0 ? dt * 0.15 : dt;
      hitStop = Math.max(0, hitStop - dt);
      const tp = performance.now();
      world.step(1 / 120, simDt, 6);
      timing.physicsMs += 0.1 * (performance.now() - tp - timing.physicsMs);
      galleryClock += simDt;
      gallery.update(simDt);
      tally.flush(galleryClock); // closed tallies: their pop-ups already show the final total
      particles.update(dt);
      popups.update(dt);
      traces.update(dt);
      for (const a of built.animated) a(t, dt);
    }
    loco.update(dt);
    updateHint();
    if (state === 'playing') {
      ui.hud(round.score, round.timeLeft, round.multiplier);
      if (round.phase === 'playing' && !sbMessage.startsWith('GO')) sbMessage = round.timeLeft <= 10 ? 'HURRY!' : mode === 'rush' && hotIdx >= 0 ? `HOT: ${STATIONS[hotIdx].name.toUpperCase()} x2` : round.multiplier > 1 ? `COMBO x${round.multiplier}` : '';
    }
    // Keep busy in-world text out from behind the DOM logo on the title.
    built.scoreboard.group.visible = state !== 'title' || renderer.xr.isPresenting;
    drawScoreboard();

    camera.getWorldPosition(camPos);
    camera.getWorldDirection(fwd);
    upv.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    audio.setListener(camPos, fwd, upv);

    const tr = performance.now();
    gpu.begin();
    renderer.render(scene, camera);
    gpu.end();
    if (benchScene) gl.finish();
    const tEnd = performance.now();
    timing.renderMs += 0.1 * (tEnd - tr - timing.renderMs);
    const work = tEnd - t0;
    timing.workMs += 0.1 * (work - timing.workMs);
    drawEng(dtMs, work);
    if (benchScene && frame >= 60 && bench.work.length < benchFrames) {
      bench.work.push(work); bench.render.push(tEnd - tr);
      bench.calls.push(renderer.info.render.calls); bench.tris.push(renderer.info.render.triangles);
      if (bench.work.length === benchFrames) {
        const pct = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))];
        const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        (window as unknown as { __sceneResult: unknown }).__sceneResult = {
          seed: Number(params.get('seed') ?? 7), frames: benchFrames, width: 1280, height: 720, dpr: 1,
          workMsMean: avg(bench.work), workMsP95: pct(bench.work, 0.95), workMsMax: Math.max(...bench.work),
          renderMsMean: avg(bench.render), drawCallsMean: avg(bench.calls), drawCallsMax: Math.max(...bench.calls),
          trianglesMean: avg(bench.tris), trianglesMax: Math.max(...bench.tris),
          staticMeshesBefore: built.merged.before, staticMeshesAfter: built.merged.after,
          score: round.score, throws: round.throws,
          gpu: dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)),
        };
      }
    }
    frame++;
  });

  (window as unknown as { __game: unknown }).__game = {
    get frame() { return frame; },
    get state() { return { state, paused, looking, held: Boolean(desktopHand.held), phase: round.phase, score: round.score, timeLeft: round.timeLeft, multiplier: round.multiplier, throws: round.throws, cansStanding: gallery.cansStanding, bottlesStanding: gallery.bottlesStanding, station, overlay: settings.overlay, tutorial: tutorial.step }; },
    get info() { return { ...renderer.info.render }; },
    get timing() { return { ...timing, gpuMs: gpu.ms }; },
    get lastRelease() { return lastRelease; },
    estimator: estimator.name,
    startRound,
    startTutorial,
    endRound,
    goStation: (i: number) => goStation(i),
    /** Review hook: show the in-VR panel on desktop (as it appears in the headset). */
    previewPanel(which: 'title' | 'results' = 'title') {
      const prevState = state;
      const xrProp = Object.getOwnPropertyDescriptor(renderer.xr, 'isPresenting');
      Object.defineProperty(renderer.xr, 'isPresenting', { value: true, configurable: true });
      if (which === 'results') state = 'results'; else state = 'title';
      refreshPanel();
      if (xrProp) Object.defineProperty(renderer.xr, 'isPresenting', xrProp); else delete (renderer.xr as unknown as Record<string, unknown>).isPresenting;
      state = prevState;
      panel.mesh.visible = true;
      yaw = 0; pitch = -0.12;
    },
    /** Test hook: point the desktop camera (radians). */
    look(y: number, p: number) { yaw = y; pitch = p; },
    /** Test hook: skip the countdown. */
    skipCountdown() { round.tick(round.cfg.countdown + 0.01); },
    /** Test hook: a scripted, accurate throw at the current station (scores like a player throw). */
    testThrow(center = false) {
      const n = gallery.balls.filter((b) => b.station === station && b.state === 'tray').length;
      if (!n) return false;
      const c = STATIONS[0].cans!.shelf;
      botThrow(station, 0, true, center && station === 0 ? new THREE.Vector3(c.x, c.y + 0.3, c.z) : undefined);
      return true;
    },
  };
}
