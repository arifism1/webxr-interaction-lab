// Knockdown Alley: game flow (loading → title/attract → round → results), desktop and XR input,
// scoring through the engine-free Round rules, juice, audio and the engineering overlay.

import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { estimatorByName } from '../sim/throwEstimators.ts';
import { launchVelocity, sampleFlight } from '../sim/ballistics.ts';
import { DEFAULT_LOCO } from '../sim/locomotion.ts';
import { Round, type HitKind, type RoundEvent } from '../sim/gallery/rules.ts';
import { STATIONS, BELL, pyramid, railPosition } from '../sim/gallery/stations.ts';
import { DEFAULT_ESTIMATOR } from '../app/lab.ts';
import { Hand, TraceLayer } from '../app/throwing.ts';
import { LocomotionRig } from '../app/locomotionRig.ts';
import { buildWorld, HALL, NEON } from './world.ts';
import { Gallery, type Ball } from './gallery.ts';
import { AudioEngine } from './audio.ts';
import { Particles, Popups, Shake } from './fx.ts';
import { UI } from './ui.ts';
import { loadSettings, saveSettings, loadBest, recordBest, type Settings } from './settings.ts';

type State = 'loading' | 'title' | 'playing' | 'results';

/** Mouse flicks sweep a shorter arc than an arm swing; desktop throws are scaled by this. */
const DESKTOP_GAIN = 1.25;
/** Metres of virtual-hand travel per pixel of mouse motion while holding a ball. */
const HAND_PER_PX = 0.0025;

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export function runGame(): void {
  const ui = new UI();
  ui.screen('loading');
  const settings = loadSettings();
  const audio = new AudioEngine();
  audio.setVolumes(settings);
  void boot(ui, settings, audio);
}

async function boot(ui: UI, settings: Settings, audio: AudioEngine): Promise<void> {
  const params = new URLSearchParams(location.search);
  ui.progress(0.08, 'starting renderer');
  await nextFrame();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  document.getElementById('app')!.appendChild(renderer.domElement);
  const vrButton = VRButton.createButton(renderer);
  vrButton.style.display = 'none';
  document.body.appendChild(vrButton);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.03, 40);
  camera.position.set(0, 1.6, 0);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.81, 0) });
  // Naive broadphase: with ~40 bodies it is cheap, and SAP missed pairs whose AABBs were stale
  // (bodies placed by setting position while asleep), letting balls pass through cans.
  world.broadphase = new CANNON.NaiveBroadphase();
  world.allowSleep = true;
  world.defaultContactMaterial.restitution = 0.3;
  world.defaultContactMaterial.friction = 0.35;

  ui.progress(0.25, 'lighting the neon');
  await nextFrame();
  const built = buildWorld(scene, renderer, world, true);

  ui.progress(0.5, 'stacking cans');
  await nextFrame();
  const particles = new Particles(scene);
  const popups = new Popups(scene);
  const shake = new Shake();
  const traces = new TraceLayer(scene);
  const round = new Round();
  const estimator = estimatorByName(params.get('estimator') ?? DEFAULT_ESTIMATOR);
  let state: State = 'loading';
  let galleryClock = 0; // advances exactly like the gallery's own clock
  let paused = false;
  let station = 0;
  let vrStartArmed = false;
  const throwHand = new Map<number, number>(); // throwId -> XR hand index (-1 desktop)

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
      const color = kind === 'can' ? NEON.pink : kind === 'bell' ? NEON.yellow : kind === 'bullseye' ? '#ffffff' : NEON.cyan;
      particles.burst(at, color, kind === 'bell' ? 60 : kind === 'bullseye' ? 40 : 18, kind === 'bell' ? 3.5 : 2.4, kind === 'bell' ? 0.03 : 0.02);
      audio.play(kind === 'can' ? 'can' : kind, at, 1);
      const before = round.multiplier;
      const res = round.hit(kind as HitKind, throwId);
      if (res) {
        const label = kind === 'bullseye' ? 'BULLSEYE' : res.multiplier > 1 ? `x${res.multiplier}` : undefined;
        popups.spawn(at.clone().add(new THREE.Vector3(0, 0.2, 0)), `+${res.points}`, kind === 'bell' ? NEON.yellow : kind === 'bullseye' ? '#ffffff' : kind === 'can' ? NEON.pink : NEON.cyan, kind === 'bell' ? 0.8 : 0.42, label);
        if (round.multiplier > before) { audio.play('combo', undefined, 1, 1 + round.multiplier * 0.15); ui.toast(`COMBO x${round.multiplier}`, 1.2); }
      }
      shake.add(kind === 'bell' ? 0.6 : kind === 'can' ? 0.12 : 0.25);
      const h = throwId ? throwHand.get(throwId) : undefined;
      if (h !== undefined && h >= 0) pulse(h, kind === 'bell' ? 1 : 0.6, kind === 'bell' ? 160 : 60);
      if (kind === 'bell') ui.big('DING!', 0.9);
    },
    clear(at) {
      particles.burst(at, NEON.yellow, 90, 4, 0.025);
      particles.burst(at, NEON.pink, 60, 3, 0.02);
      audio.play('clear', at);
      const res = round.hit('clear', null);
      if (res) popups.spawn(at.clone().add(new THREE.Vector3(0, 0.4, 0)), 'CLEAR!', NEON.yellow, 0.7, `+${res.points}`);
      shake.add(0.35);
    },
    impact(kind, at, speed) {
      audio.play(kind === 'can' ? 'can' : 'bounce', at, speed / 4, kind === 'can' ? 0.8 + Math.random() * 0.5 : 1);
    },
  });

  // ---------- locomotion ----------
  const loco = new LocomotionRig(scene, rig, camera);
  loco.mode = 'teleport';
  loco.vignetteOn = settings.vignette;
  loco.snapTurn = settings.snapTurn;
  loco.isValid = (p) => p.x > HALL.minX + 0.4 && p.x < HALL.maxX - 0.4 && p.z > 0.95 && p.z < HALL.maxZ - 0.4;
  const goStation = (i: number, fade = true) => {
    station = (i + STATIONS.length) % STATIONS.length;
    const pad = STATIONS[station].pad;
    if (fade) { loco.teleportTo(new THREE.Vector3(pad.x, 0, pad.z)); audio.play('teleport'); }
    else rig.position.set(pad.x, 0, pad.z);
    if (!renderer.xr.isPresenting) { yaw = 0; pitch = -0.08; rig.rotation.y = 0; }
    desktopHand.clearHistory();
    xrHands.forEach((h) => h.clearHistory());
    ui.station(`${STATIONS[station].name.toUpperCase()} · ${station + 1}/${STATIONS.length} · press ${station === 0 ? '2 / E' : '1 / Q'} to switch`);
  };

  // ---------- desktop look and virtual hand ----------
  let yaw = 0, pitch = -0.08;
  let looking = false;
  let fallbackLook = false;
  const desktopHand = new Hand();
  const handOffset = new THREE.Vector2(); // x: right, y: flick axis (up + forward)
  const handPoint = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const desktopHandWorld = (out: THREE.Vector3) => {
    const a = handOffset.y;
    return camera.localToWorld(out.set(0.17 + handOffset.x, -0.17 + a * 0.6, -0.42 - a * 0.8));
  };
  const canvas = renderer.domElement;
  const lockPointer = () => {
    fallbackLook = false;
    try {
      const r = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') r.catch(() => { fallbackLook = looking = true; });
    } catch { fallbackLook = looking = true; }
  };
  document.addEventListener('pointerlockchange', () => {
    looking = document.pointerLockElement === canvas || fallbackLook;
    if (!looking && state === 'playing' && !paused && !renderer.xr.isPresenting) setPaused(true);
  });
  document.addEventListener('pointerlockerror', () => { fallbackLook = looking = true; });
  addEventListener('mousemove', (e) => {
    if (!looking || renderer.xr.isPresenting || paused) return;
    if (desktopHand.held) {
      handOffset.x = THREE.MathUtils.clamp(handOffset.x + e.movementX * HAND_PER_PX, -0.45, 0.45);
      handOffset.y = THREE.MathUtils.clamp(handOffset.y - e.movementY * HAND_PER_PX, -0.3, 1.3);
    } else {
      yaw -= e.movementX * 0.0022;
      pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0022, -1.3, 1.3);
    }
  });
  canvas.addEventListener('mousedown', (e) => {
    audio.unlock();
    if (state !== 'playing' || paused) return;
    if (!looking) { lockPointer(); return; }
    if (e.button !== 0 || desktopHand.held) return;
    const ball = gallery.trayBall(station);
    if (!ball) { audio.play('miss'); return; }
    handOffset.set(0, 0);
    desktopHand.clearHistory();
    desktopHand.grab(ball, desktopHandWorld(handPoint));
    audio.play('grab');
    onboarding('grabbed');
  });
  addEventListener('mouseup', (e) => {
    if (e.button !== 0 || !desktopHand.held) return;
    // On desktop the release instant is known exactly: add a sample at the event, so the estimator
    // sees the hand where it was let go rather than where it was at the last rendered frame.
    desktopHand.track(performance.now() / 1000, desktopHandWorld(handPoint));
    throwFrom(desktopHand, -1, DESKTOP_GAIN);
    handOffset.set(0, 0);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  const throwFrom = (hand: Hand, handIndex: number, gain: number) => {
    const ball = hand.held as Ball | null;
    const rec = hand.release(estimator, gain);
    if (!rec || !ball) return;
    if (rec.speed < 0.8) { audio.play('bounce', ball.mesh.position, 0.3); return; }
    const id = round.registerThrow();
    ball.throwId = id;
    if (id) { throwHand.set(id, handIndex); gallery.noteThrow(id, galleryClock); }
    audio.play('throw', ball.mesh.position, rec.speed / 9);
    if (handIndex >= 0) pulse(handIndex, 0.35, 40);
    lastThrowInfo = { speed: rec.speed, samples: hand.history.length };
    if (settings.overlay) {
      traces.points(hand.history.slice(-estimator.window - 1), '#ffffff', 5);
      const p0 = ball.mesh.position.clone();
      const v = ball.body.velocity;
      traces.predicted(p0, new THREE.Vector3(v.x, v.y, v.z), '#f0883e', 5, true);
      traces.follow(ball, '#3fb950');
    }
    onboarding('thrown');
  };
  let lastThrowInfo = { speed: 0, samples: 0 };

  // ---------- trajectory hint (desktop) ----------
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
    if (h.length >= estimator.window + 1) {
      const e = estimator.estimate(h);
      v = new THREE.Vector3(e.x, e.y, e.z).multiplyScalar(DESKTOP_GAIN);
    }
    const live = v !== null && v.length() > 1.5;
    if (!live) {
      // Reference arc: where a medium flick straight up would go.
      camera.getWorldDirection(tmp);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
      v = tmp.multiplyScalar(0.8).addScaledVector(up, 0.6).normalize().multiplyScalar(7.5);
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
    (hint.material as THREE.LineDashedMaterial).opacity = live ? 0.95 : 0.35;
    (hint.material as THREE.LineDashedMaterial).color.set(live ? NEON.yellow : NEON.cyan);
    hint.visible = true;
  };

  // ---------- XR controllers ----------
  const xrHands = [new Hand(), new Hand()];
  const sources: (XRInputSource | null)[] = [null, null];
  const grips: THREE.Group[] = [];
  const rays: THREE.Group[] = [];
  const prevButtons = [[false, false], [false, false]];
  const stick = { aiming: false, snapArmed: true };
  const raycaster = new THREE.Raycaster();
  const gloveMat = new THREE.MeshStandardMaterial({ color: '#2de2e6', emissive: '#0b4a4c', roughness: 0.4, metalness: 0.2 });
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
      const hand = xrHands[i];
      if (hand.held || paused) return;
      const gp = grip.getWorldPosition(new THREE.Vector3());
      let ball = gallery.trayBallNear(gp, 0.16);
      if (!ball) {
        // Distance grab: point at a tray ball and it flies to the hand.
        ray.getWorldPosition(tmp);
        const dir = ray.getWorldDirection(new THREE.Vector3()).negate();
        raycaster.set(tmp, dir);
        const hit = raycaster.intersectObjects(gallery.balls.filter((b) => b.state === 'tray').map((b) => b.mesh), false)[0];
        if (hit && hit.distance < 4) ball = gallery.balls.find((b) => b.mesh === hit.object) ?? null;
        if (ball) ball.body.position.set(gp.x, gp.y, gp.z);
      }
      if (!ball) return;
      hand.clearHistory();
      hand.grab(ball, gp);
      audio.play('grab', gp);
      pulse(i, 0.25, 25);
      if (vrStartArmed && state !== 'playing') { vrStartArmed = false; startRound(); }
    };
    ray.addEventListener('selectstart', grab);
    ray.addEventListener('squeezestart', grab);
    ray.addEventListener('selectend', () => throwFrom(xrHands[i], i, 1));
    ray.addEventListener('squeezeend', () => throwFrom(xrHands[i], i, 1));
    rig.add(ray, grip);
    grips.push(grip);
    rays.push(ray);
  }
  renderer.xr.addEventListener('sessionstart', () => {
    ui.closeModals();
    goStation(station, false);
    rig.rotation.y = 0;
    if (state !== 'playing') { vrStartArmed = true; state = 'title'; }
    renderer.xr.getSession()?.addEventListener('visibilitychange', (e) => {
      const vs = (e as unknown as { session: XRSession }).session.visibilityState;
      if (state === 'playing') setPaused(vs !== 'visible');
    });
  });
  renderer.xr.addEventListener('sessionend', () => {
    camera.position.set(0, 1.6, 0);
    camera.quaternion.identity();
    loco.hideArc();
    if (state === 'playing') setPaused(true);
  });
  const pollXR = (dt: number) => {
    for (let i = 0; i < 2; i++) {
      const src = sources[i];
      const gp = src?.gamepad;
      if (!gp) continue;
      const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] ?? 0;
      const ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] ?? 0;
      const b4 = gp.buttons[4]?.pressed ?? false, b5 = gp.buttons[5]?.pressed ?? false;
      if (b4 && !prevButtons[i][0]) { loco.mode = loco.mode === 'teleport' ? 'smooth' : 'teleport'; loco.hideArc(); }
      if (b5 && !prevButtons[i][1] && state === 'playing') setPaused(!paused);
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
            const near = STATIONS.findIndex((s) => Math.hypot(s.pad.x - landing.x, s.pad.z - landing.z) < 0.8);
            if (near >= 0) { landing.set(STATIONS[near].pad.x, 0, STATIONS[near].pad.z); station = near; }
            loco.teleportTo(landing);
            audio.play('teleport');
            xrHands.forEach((h) => h.clearHistory());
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

  // ---------- scoreboard (in-world HUD, also what VR players see) ----------
  let sbKey = '';
  const drawScoreboard = (message: string) => {
    const key = `${round.score}|${Math.ceil(round.timeLeft)}|${round.multiplier}|${message}`;
    if (key === sbKey) return;
    sbKey = key;
    const g = built.scoreboard.canvas.getContext('2d')!;
    const W = 1024, H = 384;
    g.fillStyle = '#0b0614'; g.fillRect(0, 0, W, H);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const col = (x: number, label: string, value: string, color: string) => {
      g.font = '700 30px system-ui, sans-serif'; g.fillStyle = '#b7a6d9'; g.shadowBlur = 0; g.fillText(label, x, 60);
      g.font = '900 104px "Arial Black", Impact, sans-serif'; g.shadowColor = color; g.shadowBlur = 26; g.fillStyle = '#ffffff'; g.fillText(value, x, 150);
    };
    col(190, 'SCORE', round.score.toLocaleString(), NEON.pink);
    col(512, 'TIME', String(Math.ceil(round.timeLeft)), round.timeLeft <= 10 && state === 'playing' ? '#ff5e5b' : NEON.cyan);
    col(834, 'COMBO', `x${round.multiplier}`, NEON.yellow);
    g.shadowBlur = 18; g.shadowColor = NEON.cyan; g.fillStyle = '#ffffff';
    g.font = '900 64px "Arial Black", Impact, sans-serif';
    g.fillText(message, W / 2, 300);
    g.shadowBlur = 0;
    built.scoreboard.tex.needsUpdate = true;
  };
  let sbMessage = 'KNOCKDOWN ALLEY';

  // ---------- flow ----------
  const setPaused = (p: boolean) => {
    if (state !== 'playing' || paused === p) return;
    paused = p;
    ui.modal('m-pause', p);
    if (p) { if (document.pointerLockElement) document.exitPointerLock(); audio.play('click'); }
  };
  const startRound = () => {
    audio.unlock();
    audio.startMusic();
    ui.closeModals();
    ui.screen('play');
    state = 'playing';
    paused = false;
    round.start();
    gallery.resetBalls();
    gallery.rebuildCans();
    for (const h of [desktopHand, ...xrHands]) if (h.held) { const b = h.held as Ball; h.release(estimator); gallery.returnBall(b); }
    goStation(0, false);
    ui.crosshair(!renderer.xr.isPresenting);
    sbMessage = 'GET READY';
    onboardStep = 0;
    onboarding('start');
  };
  const endRound = () => {
    if (state !== 'playing') return;
    state = 'results';
    paused = false;
    for (const h of [desktopHand, ...xrHands]) if (h.held) { const b = h.held as Ball; h.release(estimator); gallery.returnBall(b); }
    if (document.pointerLockElement) document.exitPointerLock();
    looking = false;
    const r = round.result();
    const rank = recordBest({ score: r.score, stars: r.stars, accuracy: r.accuracy, bestCombo: r.bestCombo, date: new Date().toISOString().slice(0, 10) });
    audio.play('end');
    ui.prompt('');
    ui.power(null);
    hint.visible = false;
    ui.results(r, rank === 0 && r.score > 0, (i) => audio.play('star', undefined, 1, 1 + i * 0.12));
    sbMessage = rank === 0 && r.score > 0 ? 'NEW BEST!' : `${r.stars} STAR${r.stars === 1 ? '' : 'S'}`;
    ui.titleHint(bestLine());
    if (renderer.xr.isPresenting) setTimeout(() => { vrStartArmed = true; sbMessage = 'GRAB A BALL: AGAIN!'; }, 2500);
  };
  const toTitle = () => {
    state = 'title';
    paused = false;
    ui.closeModals();
    ui.screen('title');
    ui.titleHint(bestLine());
    sbMessage = 'KNOCKDOWN ALLEY';
    if (document.pointerLockElement) document.exitPointerLock();
  };
  const bestLine = () => { const b = loadBest()[0]; return b ? `Best ${b.score.toLocaleString()} · ${'★'.repeat(b.stars)}${'☆'.repeat(3 - b.stars)}` : 'No best score yet'; };

  // Onboarding prompts: contextual, first round of the session gets the full set.
  let onboardStep = 0;
  let throwsSession = 0;
  const onboarding = (what: 'start' | 'grabbed' | 'thrown') => {
    if (renderer.xr.isPresenting) return;
    if (what === 'start') ui.prompt(throwsSession < 3 ? 'Hold LEFT MOUSE to pick up a ball' : '');
    if (what === 'grabbed' && throwsSession < 3) ui.prompt('Flick the mouse UP and let go to throw');
    if (what === 'thrown') {
      throwsSession++;
      ui.prompt('');
      if (throwsSession === 4) ui.toast('Press 2 or E to try the duck gallery', 3.5);
      if (throwsSession === 8) ui.toast('Ring the far bell for x500!', 3);
    }
    onboardStep++;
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
  ui.on('b-play', () => { audio.play('click'); lockPointer(); startRound(); });
  ui.on('b-how', () => { audio.unlock(); audio.play('click'); ui.modal('m-how'); });
  ui.on('b-set', () => { audio.unlock(); audio.play('click'); ui.modal('m-set'); });
  ui.on('b-best', () => { audio.unlock(); audio.play('click'); ui.bests(loadBest()); ui.modal('m-best'); });
  ui.on('b-vr', () => { audio.unlock(); vrButton.click(); });
  ui.on('p-resume', () => { audio.play('click'); ui.modal('m-pause', false); paused = false; lockPointer(); });
  ui.on('p-restart', () => { audio.play('click'); lockPointer(); startRound(); });
  ui.on('p-set', () => { audio.play('click'); ui.modal('m-set'); });
  ui.on('p-quit', () => { audio.play('click'); toTitle(); });
  ui.on('r-again', () => { audio.play('click'); lockPointer(); startRound(); });
  ui.on('r-menu', () => { audio.play('click'); toTitle(); });
  if (navigator.xr) {
    navigator.xr.isSessionSupported('immersive-vr').then((ok) => { if (!ok) { (document.getElementById('b-vr') as HTMLButtonElement).disabled = true; document.getElementById('b-vr')!.textContent = 'VR not available'; } }).catch(() => {});
  } else {
    (document.getElementById('b-vr') as HTMLButtonElement).disabled = true;
    document.getElementById('b-vr')!.textContent = 'VR not available';
  }
  addEventListener('keydown', (e) => {
    if (e.code === 'F1' || e.code === 'Backquote') { e.preventDefault(); settings.overlay = !settings.overlay; ui.syncSetting('overlay', settings.overlay); applySettings(); }
    if (e.code === 'KeyM') audio.toggleMute();
    if (state === 'playing') {
      if (e.code === 'Escape' || e.code === 'KeyP') { if (paused && e.code === 'KeyP') { ui.modal('m-pause', false); paused = false; lockPointer(); } else setPaused(true); }
      if (!paused && (e.code === 'Digit1' || e.code === 'KeyQ')) goStation(e.code === 'Digit1' ? 0 : station - 1);
      if (!paused && (e.code === 'Digit2' || e.code === 'KeyE')) goStation(e.code === 'Digit2' ? 1 : station + 1);
    } else if (state === 'results' && (e.code === 'KeyR' || e.code === 'Enter')) { lockPointer(); startRound(); }
    else if (state === 'title' && e.code === 'Enter' && !ui.anyModal()) { lockPointer(); startRound(); }
    if (e.code === 'Escape' && ui.anyModal() && state !== 'playing') ui.closeModals();
  });
  addEventListener('blur', () => setPaused(true));
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  // ---------- attract mode: the gallery plays itself behind the title ----------
  let attractT = 0, attractNext = 1.2, attractK = 0;
  const attractThrow = () => {
    const s = attractK % 3 === 2 ? 1 : 0;
    const ball = gallery.trayBall(s);
    if (!ball) return;
    const from = new THREE.Vector3(STATIONS[s].pad.x + 0.15, 1.5, STATIONS[s].pad.z - 0.5);
    let to: THREE.Vector3, T = 0.55;
    if (attractK % 5 === 4) { to = new THREE.Vector3(BELL.x, BELL.y, BELL.z); T = 0.95; }
    else if (s === 1) { const r = STATIONS[1].rails![attractK % 3]; const p = railPosition(r, galleryClock + T); to = new THREE.Vector3(p.x, p.y, p.z); }
    else { const cans = pyramid(STATIONS[0].cans!); const c = cans[Math.floor(Math.random() * cans.length)]; to = new THREE.Vector3(c.x, c.y + 0.12, c.z); }
    const v = launchVelocity(from, to, T);
    gallery.returnBall(ball);
    ball.pop = 1;
    ball.body.type = CANNON.Body.DYNAMIC;
    ball.body.position.set(from.x, from.y, from.z);
    ball.body.velocity.set(v.x, v.y, v.z);
    ball.body.wakeUp();
    ball.state = 'flight';
    ball.throwId = 0;
    ball.thrownAt = galleryClock;
    attractK++;
  };

  // ---------- engineering overlay ----------
  const engEl = ui.eng(settings.overlay);
  const spark = document.createElement('canvas');
  spark.width = 226; spark.height = 40;
  const frameMs: number[] = [];
  const timing = { physicsMs: 0, renderMs: 0 };
  let engAcc = 0, engFrames = 0;
  const drawEng = (dtMs: number) => {
    frameMs.push(dtMs);
    if (frameMs.length > 120) frameMs.shift();
    engAcc += dtMs; engFrames++;
    if (!settings.overlay || engAcc < 250) return;
    const mean = engAcc / engFrames;
    const fps = (1000 * engFrames) / engAcc;
    engAcc = 0; engFrames = 0;
    const info = renderer.info.render;
    engEl.innerHTML = `<div><b>${fps.toFixed(0)}</b> fps · <b class="${mean > 13.9 ? 'over' : ''}">${mean.toFixed(1)}</b> ms <span class="dim">/ 13.9 budget</span></div>
      <div class="sp"></div>
      <div>physics <b>${timing.physicsMs.toFixed(2)}</b> · render() <b>${timing.renderMs.toFixed(2)}</b> ms</div>
      <div>draw calls <b>${info.calls}</b> · tris <b>${info.triangles.toLocaleString()}</b></div>
      <div>estimator <b class="acc">${estimator.name}</b> <span class="dim">(benchmarked)</span></div>
      <div>last throw <b>${lastThrowInfo.speed.toFixed(1)}</b> m/s · ${lastThrowInfo.samples} samples</div>
      <div>${renderer.xr.isPresenting ? 'XR' : 'desktop'} · ${loco.mode}${loco.mode === 'smooth' && loco.vignetteOn ? ' + vignette' : ''}${loco.snapTurn ? ' · snap' : ''}</div>
      <div class="dim">traces: white = hand samples, orange = estimate, green = flight</div>`;
    engEl.querySelector('.sp')!.appendChild(spark);
    const g = spark.getContext('2d')!;
    g.clearRect(0, 0, spark.width, spark.height);
    const y = (ms: number) => spark.height - (Math.min(ms, 33.3) / 33.3) * spark.height;
    g.strokeStyle = '#f85149'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(0, y(13.9)); g.lineTo(spark.width, y(13.9)); g.stroke(); g.setLineDash([]);
    g.strokeStyle = '#58a6ff'; g.beginPath();
    frameMs.forEach((ms, i) => { const x = (i / 119) * spark.width; if (i) g.lineTo(x, y(ms)); else g.moveTo(x, y(ms)); });
    g.stroke();
  };

  // ---------- loading finishes: compile shaders, then the title ----------
  ui.progress(0.75, 'compiling shaders');
  await nextFrame();
  goStation(0, false);
  renderer.compile(scene, camera);
  ui.progress(1, 'ready');
  await nextFrame();
  toTitle();

  // ---------- main loop ----------
  let prev = performance.now();
  let frame = 0;
  const fwd = new THREE.Vector3(), upv = new THREE.Vector3(), camPos = new THREE.Vector3();
  renderer.setAnimationLoop((time) => {
    const now = performance.now();
    const dtMs = now - prev;
    prev = now;
    const dt = Math.min(0.05, dtMs / 1000);
    const t = time / 1000;
    const xr = renderer.xr.isPresenting;
    const live = !paused;

    // Camera: attract orbit on the title, first person otherwise.
    if (!xr) {
      if (state === 'title' || state === 'loading') {
        attractT += dt;
        rig.position.set(0, 0, 2.6);
        rig.rotation.y = 0;
        camera.position.set(Math.sin(attractT * 0.15) * 1.6, 1.75 + Math.sin(attractT * 0.21) * 0.15, 0.3);
        camera.lookAt(rig.localToWorld(new THREE.Vector3(Math.sin(attractT * 0.15) * 0.6, 1.55, -6)));
      } else {
        camera.position.set(0, 1.6, 0);
        const s = shake.update(dt);
        camera.quaternion.setFromEuler(new THREE.Euler(pitch + s.x, yaw + s.y, 0, 'YXZ'));
      }
    }

    if (live) {
      // Round clock and events.
      const events: RoundEvent[] = state === 'playing' ? round.tick(dt) : [];
      for (const e of events) {
        if (e.type === 'countdown') { ui.big(String(e.value)); audio.play('count'); sbMessage = String(e.value); }
        if (e.type === 'go') { ui.big('GO!'); audio.play('go'); sbMessage = 'GO!'; setTimeout(() => { if (state === 'playing') sbMessage = ''; }, 900); }
        if (e.type === 'warning') audio.play('warn', undefined, 1, e.secondsLeft <= 3 ? 1.3 : 1);
        if (e.type === 'miss' && e.comboLost >= 2) { audio.play('miss'); ui.toast(`Combo lost (${e.comboLost})`, 1.2); }
        if (e.type === 'end') { ui.big('TIME!', 1.2); sbMessage = 'TIME!'; endRound(); }
      }
      if (state === 'title' && !xr) {
        attractNext -= dt;
        if (attractNext <= 0) { attractThrow(); attractNext = 1.1 + Math.random() * 0.8; }
      }
      if (xr) {
        pollXR(dt);
        for (let i = 0; i < 2; i++) {
          grips[i].getWorldPosition(handPoint);
          xrHands[i].track(t, handPoint);
          xrHands[i].carry(handPoint);
        }
      } else if (state === 'playing') {
        desktopHandWorld(handPoint);
        desktopHand.track(now / 1000, handPoint);
        desktopHand.carry(handPoint);
      }
      const tp = performance.now();
      world.step(1 / 120, dt, 6);
      timing.physicsMs += 0.1 * (performance.now() - tp - timing.physicsMs);
      galleryClock += dt;
      gallery.update(dt);
      particles.update(dt);
      popups.update(dt);
      traces.update(dt);
      for (const a of built.animated) a(t);
    }
    loco.update(dt);
    updateHint();
    if (state === 'playing') {
      ui.hud(round.score, round.timeLeft, round.multiplier);
      if (round.phase === 'playing' && !sbMessage.startsWith('GO')) sbMessage = round.timeLeft <= 10 ? 'HURRY!' : round.multiplier > 1 ? `COMBO x${round.multiplier}` : '';
    }
    drawScoreboard(sbMessage);

    // Spatial audio follows the head.
    camera.getWorldPosition(camPos);
    camera.getWorldDirection(fwd);
    upv.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    audio.setListener(camPos, fwd, upv);

    const tr = performance.now();
    renderer.render(scene, camera);
    timing.renderMs += 0.1 * (performance.now() - tr - timing.renderMs);
    drawEng(dtMs);
    frame++;
  });

  (window as unknown as { __game: unknown }).__game = {
    get frame() { return frame; },
    get state() { return { state, paused, looking, held: Boolean(desktopHand.held), samples: desktopHand.history.length, phase: round.phase, score: round.score, timeLeft: round.timeLeft, multiplier: round.multiplier, throws: round.throws, cansStanding: gallery.cansStanding, station, overlay: settings.overlay }; },
    get info() { return { ...renderer.info.render }; },
    get timing() { return { ...timing }; },
    estimator: estimator.name,
    get world() { return world; },
    balls() { return gallery.balls.map((b) => ({ s: b.state, t: b.body.type, sl: b.body.sleepState, p: [b.body.position.x, b.body.position.y, b.body.position.z].map((x) => +x.toFixed(2)), v: +b.body.velocity.length().toFixed(2) })); },
    startRound,
    endRound,
    /** Test hook: skip the countdown. */
    skipCountdown() { round.tick(round.cfg.countdown + 0.01); },
    /** Test hook: throw a tray ball at the can pyramid with the analytic velocity. */
    testThrow() {
      const ball = gallery.trayBall(0);
      if (!ball) return false;
      const from = new THREE.Vector3(STATIONS[0].pad.x, 1.5, STATIONS[0].pad.z - 0.5);
      const c = STATIONS[0].cans!.shelf;
      const v = launchVelocity(from, new THREE.Vector3(c.x, c.y + 0.1, c.z), 0.5);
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
      gallery.noteThrow(id, galleryClock);
      return true;
    },
  };
}
