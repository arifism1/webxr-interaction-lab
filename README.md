# Knockdown Alley · webxr-interaction-lab

[![ci](https://github.com/arifism1/webxr-interaction-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/arifism1/webxr-interaction-lab/actions/workflows/ci.yml)

**A neon carnival throwing gallery for WebXR headsets that also plays on desktop and phones.** Topple a can pyramid, smash bottles, flip ducks on moving rails and ring the far bonus bell, all in 60 seconds. Under the hood, the throw physics, the locomotion comfort defaults and the render budget each come from a seeded benchmark in this repo.

![Knockdown Alley trailer, captured from the game's self-playing attract mode](media/trailer.gif)

> **Key findings** (from [`results/summary.json`](results/summary.json); 6 seeds, mean [95% bootstrap CI])
> - **Throw estimator:** quad-3: 14.4 [14.2, 14.6] cm median miss, vs 53.0 [52.1, 54.0] cm for a 5-frame velocity average and 16.1 [15.9, 16.4] cm for last-frame (1.5 mm noise, 6 seeds).
> - **Shipped scene:** 103 [103, 103] draw calls, 3.73 [3.64, 3.81] ms work per frame, p95 6.23 [5.73, 6.73] ms against the 13.9 ms budget; static meshes merged 77 [77, 77] → 21 [21, 21].
> - **Locomotion:** teleport 21.4 [21.3, 21.6] s vs smooth 31.5 [31.1, 32.0] s per route; artificial motion 0 s vs 31.5 [31.1, 32.0] s; teleport costs 35.0 [34.7, 35.3] discontinuities.

## Overview

Knockdown Alley is a short, replayable arcade game built VR-first: you grab real physics balls from a tray, throw them with your arm, and the hall reacts with sparks, glass, quacks, bells and a multiplier that climbs as long as you keep hitting. On desktop the same throw is a mouse flick. On a phone it is a swipe.

It started as an interaction lab, and the lab is still inside it:
- the ball's release velocity comes from the **quad-3** estimator, picked by a 500-throw-per-seed benchmark;
- teleport is the default locomotion, with vignette plus snap turning as the smooth option, from a comfort-proxy benchmark;
- static scenery is merged and repeats are instanced, from a render-budget benchmark;
- the shipped scene's own draw calls and frame work are measured against 13.9 ms (72 Hz).

Press **F1** (or **`**) in the game to see the engineering overlay: frame work against the budget, GPU time where the browser exposes it, draw calls, triangles and live throw-estimator traces.

## The game

### Stations
| Station | Goal | Scoring |
|---|---|---|
| **Cans** | Knock the 10-can pyramid off its stand | per can; clearing the whole pyramid pays a bonus and it rebuilds |
| **Bottles** | Smash 9 bottles on a two-tier crate rack | per bottle; a full clear pays a bonus |
| **Ducks** | Hit ducks sliding on three rails at different speeds | per duck, more for a bullseye in the inner ring |
| **Bonus bell** | Ring the bell above the prize wall, reachable from every station | the biggest single hit |

Consecutive scoring throws build a multiplier up to x5. A throw that hits nothing resets it. One pop-up per throw counts up everything that throw knocked over ("+900 · 9 CANS").

### Modes
- **Classic:** 60 seconds, three stations, one bell. One to three stars, plus a prize line on the results card.
- **Rush:** a 30-second clock that every hit extends, up to a cap. One station is **HOT** and pays double, and the hot station moves every 8 seconds on a schedule that changes daily.
- **Tutorial:** runs automatically on the first Play and is replayable from the menu. It covers grab, throw, hit and changing station.
- **Attract** (`?attract=1`): the game plays itself with real physics and the HUD, for trailers and kiosks.

Each mode keeps a local **top 10 with initials**. There are 9 **achievements**, such as Clean Sweep (all 10 cans in one throw), Ding Ding Ding (the bell three times), Glass Act and Rush Hour. Settings, scores and achievements persist in localStorage.

### Controls
| Action | Desktop | Touch | VR (WebXR) |
|---|---|---|---|
| Look | mouse (pointer lock, or free look if refused) | drag | your head |
| Pick up a ball | hold left mouse | touch the lower part of the screen | grip or trigger near the tray, or point at a ball |
| Throw | flick the mouse up and release (dashed arc and power bar show the throw) | swipe up and lift | swing your arm and let go |
| Change station | 1 / 2 / 3 or Q / E | ◀ ▶ buttons | left stick: teleport arc (snaps to the station pads) |
| Turn | mouse | drag | right stick: snap turn (smooth turn is optional) |
| Pause | Esc / P (and automatically on tab blur) | ❚❚ | B / Y |
| Overlay, mute | F1 or \`, M | | |

**Gamepad on desktop:** right stick to look, hold RT to take a ball and charge the power gauge, release to throw along the crosshair. LB / RB change station, Start pauses, A confirms. A pad has no hand motion to estimate, so pad throws use the charged speed rather than the throw estimator.

In VR a panel menu works with the controller ray (classic, rush, tutorial, turn mode, vignette, music), and the scoreboard above the stands is the in-headset HUD. Haptics fire on grab, throw and hit.

### Feel and presentation
- **Juice:** hit-stop on big hits, screen shake (desktop, optional), metallic sparks and dent sounds on cans, glass shards on bottles, duck flips, a swinging bell, confetti on clears, and pop-ups that count up.
- **Look:** a procedural neon carnival hall:
  - striped booths, a prize wall of plush toys, arcade cabinets and posters;
  - light cones with dust motes, a glossy diamond floor with neon spill, and fresnel rim light on cans and bottles.
- **Audio:** fully synthesized with the Web Audio API: HRTF-spatialized hits, a room reverb, a synthwave loop, an arcade-hall ambience bed and round cues.

## Play

- **Play now:** https://gamedev-portfolio-eight.vercel.app/play/webxr-interaction-lab/
- **Study page:** https://gamedev-portfolio-eight.vercel.app/studies/webxr-interaction-lab/

It runs in desktop browsers, on phones and tablets, and on WebXR headsets (or in the Immersive Web Emulator). The v1 engineering lab is still at `?lab`, the render-budget page at `?bench=perf`, and the self-playing trailer mode at `?attract=1`.

## Tech

three.js 0.187.0, cannon-es 0.20.0, Vite 8.4.2, TypeScript 7.0.2, Vitest 5.1.2, Playwright 1.65.2. Only shapes and procedural canvas textures are used; there are no external assets. Node ≥ 22.18 runs the `.ts` benchmarks directly.

```mermaid
flowchart LR
  subgraph sim["src/sim: engine-free, seeded"]
    CP["controllerPath<br/>scripted swing, 72 Hz tracking"] --> TE["ThrowEstimator<br/>last-frame, mean-N, lsq-N, quad-N"]
    TE --> BA["ballistics<br/>miss at the wall plane"]
    LO["locomotion<br/>route comfort proxies"]
  end
  subgraph app["src/app: three.js + cannon-es"]
    XR["WebXR controllers"] --> HA["Hand: pose history"]
    DK["desktop fallback<br/>mouse look, WASD"] --> HA
    HA --> PH["cannon-es bodies<br/>+ trajectory traces"]
    RIG["LocomotionRig<br/>teleport arc, smooth + vignette"]
    PERF["perf page<br/>plain, instanced, merged"]
  end
  subgraph pipe["bench and results"]
    BT["bench/throw.ts"] --> RAW[("results/raw")]
    BL["bench/locomotion.ts"] --> RAW
    BP["bench/perf.mjs<br/>Playwright"] --> RAW
    RAW --> SUM["tools/summarize.mjs"] --> OUT["summary.json, tables.md, SVGs"] --> SITE["portfolio site"]
  end
  TE -- "same estimator code" --> HA
  CP --> BT
  BA --> BT
  LO --> BL
  LO -- "same constants" --> RIG
  PERF --> BP
```

- `src/sim/`: `rng.ts` (mulberry32), `controllerPath.ts`, `throwEstimators.ts`, `ballistics.ts`, `locomotion.ts`. Deterministic per seed; a test pins a sha256 digest of the estimates.
- `src/app/`: `lab.ts` (scene, input, loop), `room.ts`, `throwing.ts` (Hand, traces), `locomotionRig.ts`, `hud.ts`, `perf.ts` (`?bench=perf&mode=plain|instanced|merged&seed=N&frames=300&dynamic=0`).
- `window.__game` exposes `frame`, `state`, `info` and `timing` for tests. The perf page writes `window.__perfResult`.

## Experiments

**1. Throw-velocity estimators** (`bench/throw.ts`, 500 throws per seed)
- **The swing.** The hand moves on a circular arc (radius 0.8 to 1.4 m). Its angular speed ramps up with a smoothstep over 0.2 to 0.3 s, peaks at release and then decays in the follow-through. The release velocity is solved so the throw lands on a random point within 0.4 m of the target centre.
- **The tracking.** Poses are sampled at 72 Hz, with 1 ms (1 sigma) frame-interval jitter, 2% doubled intervals and 1.5 mm Gaussian noise per axis. The true release falls at a random point inside a frame interval and is only seen on the next frame, as with a trigger polled once per XR frame.
- **The estimators** use the last N frame intervals (N ∈ {3, 5, 10}) with real timestamps:
  - `last-frame`: the newest interval only.
  - `mean-N`: the mean of per-frame velocities, as in the common ring-buffer approach.
  - `lsq-N`: the slope of a least-squares line through the last N + 1 positions.
  - `quad-N`: a least-squares quadratic through the same positions, differentiated at the middle of the newest frame interval, which is the expected release instant.
- **The metrics:**
  - velocity error %, speed bias % and direction error;
  - the median miss at the wall plane, using drag-free flight from the true release point;
  - the share of throws landing within 15 cm.
- **The noise sweep** (0.5, 1.5, 3 and 5 mm) reuses the same throws and frame timing.

**2. Locomotion proxies** (`bench/locomotion.ts`, 50 seeded routes of 10 legs per seed; legs are 3 to 8 m with 20 to 150° turns)
- `teleport`: hops of up to 4 m. Each hop takes an aim time of 0.8 s (0.2 s spread) plus a 0.15 s fade, and each 45° snap turn takes 0.25 s.
- `smooth`: walking at 2 m/s with 90°/s thumbstick turning.
- `smooth-vignette`: as smooth, with a vignette driven by speed and turn rate (up to 60% of the view, 0.15 s time constant).
- `smooth-vignette-snap`: as smooth-vignette, but turning by snap only.

**3. Render budget** (`bench/perf.mjs` + `src/app/perf.ts`)
- **The scene:** 500 seeded props of 4 geometry types (box, sphere, cylinder, icosahedron), drawn as plain meshes, instanced or merged.
- **The camera** follows a fixed orbit indexed by frame number, so every mode renders the same views. Each run is 30 warm-up frames plus 300 measured frames at 1280×720 and DPR 1. Either 0 or 50 props move every frame.
- **The browser:** Playwright drives Chromium with vsync and the frame-rate limit turned off. The script probes the `WEBGL_debug_renderer_info` string and would switch to another launch mode if it saw SwiftShader. Mode order rotates per seed.
- **Recorded per run:** draw calls and triangles from `renderer.info`, CPU time in `render()` + `gl.finish()`, a GPU-synced time (adds a 1-pixel `readPixels`), rAF frame time (mean and p95), and the per-frame update time for moving props.

**4. Shipped scene** (`bench/scene.mjs`, the actual game)
- **What runs:** the built game in `?bench=scene` mode, which is attract mode at a fixed 1/72 s timestep, 1280×720 and DPR 1. A scripted player throws at every station with aim noise, using the real physics, particles, pop-ups and HUD. Each seed runs 600 measured frames after a warm-up.
- **Recorded per frame:**
  - draw calls and triangles;
  - frame work: game update + physics + `render()` + `gl.finish()` on the CPU timeline;
  - the static-mesh merge counts (before and after).
- **Budget:** 13.9 ms (72 Hz). Results land in the tables below after the final run.

## Decisions

Each choice is made by a fixed rule on the tuning seeds (1, 2, 3) and then checked on the held-out seeds (101, 102, 103). The evidence lines are copied verbatim from `results/summary.json`.

### 1. Throw-velocity estimator: **quad-3**
- **Options:** last-frame, mean-3/5/10, lsq-3/5/10 and quad-3/5/10.
- **Evidence:** Rule: lowest mean per-seed median miss on tuning seeds at 1.5 mm noise. quad-3 14.2 [14.0, 14.6] cm vs runner-up last-frame 16.1 [15.8, 16.6] cm; paired difference -1.9 [-2.1, -1.7] cm (tuning), -1.6 [-1.9, -1.4] cm (held-out). Held-out: quad-3 14.6 [14.5, 14.7] cm, rank 1 of 10 (held-out agrees). The common 5-frame average misses by 53.2 [52.3, 54.1] cm.
- **Why:** at release the hand is still on a curved, fast path. Any window average estimates the velocity at the middle of its window, which is in the past, so it reports a slower velocity pointing in an older direction. quad-3 fits that curvature and evaluates it at the expected release instant, while still averaging noise over 4 samples. last-frame has no lag but carries the full noise.
- **What a less experienced developer would get wrong:** averaging the last N frames because the throw "feels smoother" in testing. The average hides the noise but lags and undershoots, so throws fall short and drift. The averaging-lag headline: -23.5 [-23.8, -23.3] % speed bias (mean-10); a 10-frame average reports 41.4 [41.2, 41.7] % velocity error vs 3.8 [3.7, 3.9] % for quad-3.

### 2. Sensitivity to tracking noise: **0.5 mm → last-frame, 1.5 mm → quad-3, 3 mm → quad-5, 5 mm → quad-5**
- **Options:** all ten estimators, re-scored at 0.5, 1.5, 3 and 5 mm of tracking noise on the same throws.
- **Evidence:** Best estimator by tuning-seed median miss at 0.5, 1.5, 3, 5 mm noise: 0.5 mm last-frame (11.2 [10.8, 11.5] cm); 1.5 mm quad-3 (14.2 [14.0, 14.6] cm); 3 mm quad-5 (20.9 [19.7, 21.6] cm); 5 mm quad-5 (26.3 [25.1, 27.1] cm). Held-out seeds differ: 0.5 mm quad-3, 1.5 mm quad-3, 3 mm quad-3, 5 mm quad-5.
- **Why:**
  - The held-out seeds disagree at 0.5 mm and at 3 mm. In both places the two candidates' tuning CIs overlap (see the noise table under Results).
  - Only 1.5 mm, the default, and 5 mm have a winner both seed sets agree on.
  - So the game ships quad-3 for typical tracking. At high noise the longer quad-5 window wins on both seed sets.
- **What a less experienced developer would get wrong:** picking the estimator at one noise level, typically their own headset in good lighting, and shipping it. The best window moves with tracking quality, so the sweep should be re-run with the noise measured on the target device.

### 3. Repeated static props: **instanced (merged is practically equivalent: same 5 draw calls, 0.006 ms apart, under 1% of the 13.9 ms budget)**
- **Options:** 500 props from 4 geometry types, drawn as plain meshes, one `InstancedMesh` per geometry, or one merged geometry per geometry type.
- **Evidence:** Rule: lowest render()+finish CPU + update ms on tuning seeds with no moving props. plain 0.435 ms, 206 draw calls; instanced 0.044 ms, 5 draw calls; merged 0.049 ms, 5 draw calls. Paired difference vs merged: -0.006 [-0.006, -0.005] ms. Held-out picks instanced (agrees). All modes are far under the 13.9 ms budget on this desktop GPU; the draw-call count is the part that carries over to a standalone headset.
- **Why:** the paired difference excludes zero, so instancing wins on the rule. But it is a few microseconds on a 13.9 ms budget, so the real result is that both batched modes collapse 206 draw calls into 5.
- **Why plain shows 206 draw calls, not 500 (checked in the code):**
  - Plain meshes keep three.js's default `frustumCulled = true`, and `WebGLRenderer.projectObject` skips any mesh whose bounding sphere is outside the view.
  - An `InstancedMesh`, or a merged geometry, is culled as one bounding sphere that spans every prop. Both therefore draw all 63502 triangles every frame and still win.
- **What a less experienced developer would get wrong:** judging GPU cost on a desktop GPU, where every mode fits easily, and concluding draw calls don't matter. On a standalone headset the per-draw CPU cost runs out first, so count draw calls.

### 4. Repeated dynamic props: **instanced (merged is practically equivalent: same 5 draw calls, 0.052 ms apart, under 1% of the 13.9 ms budget)**
- **Options:** the same three modes with 50 props moving every frame.
- **Evidence:** Rule: lowest render()+finish CPU + per-frame update ms on tuning seeds with 50 props moving. plain 0.374 ms (update 0.002 ms); instanced 0.062 ms (update 0.012 ms); merged 0.114 ms (update 0.031 ms). Paired difference vs merged: -0.052 [-0.076, -0.033] ms. Held-out picks instanced (agrees).
- **Why:** instancing moves a prop by rewriting one 4×4 matrix. A merged mesh must rewrite that prop's vertices and re-upload the whole position buffer. At 50 movers this is still small, but merged already has more than double the per-frame update cost, and that cost grows with the number of moving props and vertices.
- **What a less experienced developer would get wrong:** merging dynamic props because "fewer draw calls is always better", then paying vertex rewrites and buffer uploads every frame and losing per-prop identity for picking and physics.

### 5. Default locomotion: **teleport**
- **Options:** teleport, smooth, smooth + vignette, and smooth + vignette + snap turning.
- **Evidence:** Rule: least artificial motion among modes whose route time is within 25% of the fastest (tuning seeds). teleport 21.4 s route, 0.0 s motion; smooth 31.5 s route, 31.5 s motion; smooth-vignette 31.5 s route, 31.5 s motion; smooth-vignette-snap 32.9 s route, 28.8 s motion. Held-out picks teleport (agrees).
- **Why:** over these routes teleport is both the fastest and free of artificial continuous motion. Its cost is discontinuities (hops and snap turns), which a short fade covers.
- **What a less experienced developer would get wrong:** defaulting to smooth locomotion with no vignette and no snap turn because it feels natural to someone already used to VR. That exposes every player to full-view artificial motion and continuous artificial turning.

### 6. Smooth-locomotion option: **smooth + vignette + snap turn** (`smooth-vignette-snap`)
- **Options:** the three smooth variants.
- **Evidence:** Rule: lowest peak artificial turn rate, then least visible-flow seconds, among smooth variants (tuning seeds). smooth 31.5 s visible flow, peak turn 90°/s; smooth-vignette 12.8 s visible flow, peak turn 90°/s; smooth-vignette-snap 13.7 s visible flow, peak turn 0°/s. Held-out picks smooth-vignette-snap (agrees).
- **Why:**
  - The vignette cuts visible flow sharply.
  - Snap turning removes continuous artificial rotation entirely, at the cost of slightly more visible flow and some discontinuities.
  - The rule ranks rotation first because artificial rotation is commonly treated as the stronger discomfort cue. That ordering is a design assumption, not something measured here.
- **What a less experienced developer would get wrong:** treating "add a vignette" as the whole comfort fix while keeping smooth turning. The vignette does not change the peak artificial turn rate.

### 7. Shipped scene budget: **ships within the 13.9 ms budget (unique static scenery merged per material, repeated props instanced)**
- **Options:** the shipped game scene as built: three stations, the prize wall, the arcade cabinets, particles, pop-ups and HUD, during a scripted round.
- **Evidence:** Rule: the upper 95% CI of per-seed p95 frame work must stay under 13.9 ms on the tuning seeds. Tuning p95 6.07 [6.00, 6.20] ms, held-out p95 6.40 [5.20, 7.20] ms (held-out agrees); 103 [103, 103] draw calls per frame with 77 [77, 77] static meshes merged into 21 [21, 21]. Measured on a desktop GPU, so the draw-call count is the part that transfers to a standalone headset.
- **Why this does not contradict decisions 3 and 4:** the scene uses both techniques, each where it applies.
  - **Merged:** counters, panels, side walls, shelves, crates, trims and posts are unique meshes, each with its own size and position. With nothing repeated there is nothing to instance, so they are merged per material.
  - **Instanced:** repeated, often moving things use one `InstancedMesh` each: cans, bottles, balls, plush toys and their eyes, string lights and particles. That matches decisions 3 and 4.
- **What a less experienced developer would get wrong:** reading the 500-prop benchmark as "instancing beats merging" and trying to instance one-off scenery (which saves nothing), or merging the cans and bottles (which breaks per-object physics and pays per-frame vertex uploads).

## Results

All values are mean [95% bootstrap CI] over seeds, generated by `tools/summarize.mjs` from `results/raw/*.json` (also in [`results/tables.md`](results/tables.md)).



### Throw estimators at 1.5 mm tracking noise (500 throws per seed)

Velocity error, bias, direction error and hit share use all six seeds; the miss columns split tuning and held-out seeds.

| Estimator | Median miss cm (tuning) | Median miss cm (held-out) | Velocity error % | Speed bias % | Direction error ° | Within 15 cm |
|---|---|---|---|---|---|---|
| last-frame | 16.1 [15.8, 16.6] | 16.2 [15.9, 16.6] | 4.2 [4.2, 4.3] | -0.3 [-0.4, -0.3] | 2.14 [2.11, 2.16] | 46 [45, 47] % |
| mean-3 | 32.8 [32.5, 33.3] | 32.8 [31.0, 33.9] | 11.3 [11.1, 11.4] | -2.3 [-2.3, -2.2] | 6.38 [6.29, 6.48] | 10 [9, 11] % |
| mean-5 | 53.2 [52.3, 54.1] | 52.8 [51.6, 54.8] | 21.4 [21.2, 21.7] | -6.6 [-6.7, -6.5] | 12.07 [11.95, 12.22] | 5 [4, 5] % |
| mean-10 | 98.6 [95.4, 103.3] | 102.9 [100.5, 105.2] | 41.4 [41.2, 41.7] | -23.5 [-23.8, -23.3] | 22.27 [22.08, 22.47] | 1 [1, 2] % |
| lsq-3 | 33.2 [32.5, 33.9] | 33.2 [31.6, 34.2] | 11.2 [11.0, 11.4] | -2.1 [-2.2, -2.1] | 6.36 [6.25, 6.48] | 10 [9, 11] % |
| lsq-5 | 56.1 [55.7, 56.7] | 55.2 [54.1, 56.7] | 21.4 [21.2, 21.7] | -6.1 [-6.2, -6.0] | 12.17 [12.04, 12.32] | 4 [3, 5] % |
| lsq-10 | 103.4 [102.1, 105.3] | 104.3 [101.5, 106.0] | 42.5 [42.2, 42.8] | -21.7 [-21.9, -21.5] | 23.66 [23.46, 23.86] | 1 [1, 1] % |
| quad-3 | 14.2 [14.0, 14.6] | 14.6 [14.5, 14.7] | 3.8 [3.7, 3.9] | 0.3 [0.3, 0.3] | 1.97 [1.94, 2.00] | 52 [52, 53] % |
| quad-5 | 18.3 [17.7, 19.4] | 18.3 [17.6, 18.8] | 4.8 [4.7, 4.8] | 2.7 [2.7, 2.7] | 2.02 [1.99, 2.06] | 41 [39, 42] % |
| quad-10 | 83.5 [82.7, 84.5] | 83.8 [81.7, 85.5] | 17.1 [16.9, 17.3] | 9.7 [9.7, 9.7] | 7.49 [7.35, 7.63] | 0 [0, 0] % |

![Median miss distance at the wall by estimator](results/throw-miss-by-estimator.svg)

![Velocity error % vs window N](results/throw-velocity-error-vs-window.svg)

### Median miss (cm) vs tracking noise, tuning seeds

| Noise mm | last-frame | mean-3 | mean-5 | lsq-3 | quad-3 | quad-5 | Best (tuning) | Best (held-out) |
|---|---|---|---|---|---|---|---|---|
| 0.5 | 11.2 [10.8, 11.5] | 32.0 [31.5, 32.4] | 53.2 [52.7, 53.5] | 32.6 [32.1, 33.2] | 11.5 [11.4, 11.5] | 17.7 [17.1, 18.8] | last-frame | quad-3 |
| 1.5 | 16.1 [15.8, 16.6] | 32.8 [32.5, 33.3] | 53.2 [52.3, 54.1] | 33.2 [32.5, 33.9] | 14.2 [14.0, 14.6] | 18.3 [17.7, 19.4] | quad-3 | quad-3 |
| 3 | 25.6 [24.9, 26.3] | 34.1 [33.7, 34.4] | 53.1 [52.3, 54.0] | 34.4 [33.9, 34.6] | 20.9 [19.7, 21.8] | 20.9 [19.7, 21.6] | quad-5 | quad-3 |
| 5 | 39.1 [37.2, 40.3] | 37.1 [36.2, 38.3] | 53.6 [52.7, 54.5] | 36.7 [36.2, 37.2] | 30.7 [29.1, 31.5] | 26.3 [25.1, 27.1] | quad-5 | quad-5 |

![Miss distance vs tracking noise](results/throw-noise-sweep.svg)

### Render budget: 500 props, ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)

Chromium launch: headless-shell (headless), flags --disable-gpu-vsync --disable-frame-rate-limit --ignore-gpu-blocklist --enable-gpu. Draw calls and triangles are the maximum per frame along the camera path; "GPU-synced" adds a 1-pixel readback that waits for the GPU.

| Mode | Moving props | Draw calls | Triangles | render()+finish ms | GPU-synced ms | rAF frame ms | rAF p95 ms | Update ms |
|---|---|---|---|---|---|---|---|---|
| plain | 0 | 206 [202, 210] | 26928 [25986, 28230] | 0.441 [0.373, 0.514] | 1.64 [1.48, 1.82] | 1.73 [1.55, 1.93] | 2.35 [1.90, 2.92] | 0.000 [0.000, 0.000] |
| instanced | 0 | 5 [5, 5] | 63502 [63502, 63502] | 0.043 [0.039, 0.046] | 1.10 [1.05, 1.16] | 1.15 [1.10, 1.22] | 1.40 [1.27, 1.58] | 0.001 [0.000, 0.001] |
| merged | 0 | 5 [5, 5] | 63502 [63502, 63502] | 0.051 [0.042, 0.063] | 1.15 [1.08, 1.25] | 1.23 [1.13, 1.36] | 1.48 [1.32, 1.73] | 0.000 [0.000, 0.000] |
| plain | 50 | 206 [202, 210] | 26916 [25956, 28220] | 0.413 [0.357, 0.475] | 1.55 [1.42, 1.69] | 1.63 [1.49, 1.80] | 2.02 [1.75, 2.30] | 0.002 [0.002, 0.003] |
| instanced | 50 | 5 [5, 5] | 63502 [63502, 63502] | 0.049 [0.046, 0.053] | 1.12 [1.08, 1.15] | 1.19 [1.15, 1.23] | 1.40 [1.32, 1.53] | 0.011 [0.009, 0.013] |
| merged | 50 | 5 [5, 5] | 63502 [63502, 63502] | 0.078 [0.066, 0.090] | 1.28 [1.20, 1.36] | 1.40 [1.30, 1.51] | 2.03 [1.62, 2.62] | 0.029 [0.024, 0.032] |

![Frame cost by render mode vs 13.9 ms budget](results/render-frame-ms-vs-budget.svg)

![CPU cost of render() + finish by mode](results/render-cpu-by-mode.svg)

### Locomotion comfort proxies (50 routes of 10 legs per seed)

Proxies only, no user study. "View covered" is the vignette (smooth modes) or the teleport fade; "visible-flow" weights artificial-motion seconds by the uncovered share of the view.

| Mode | Route time s | Artificial motion s | Peak artificial turn °/s | Discontinuities | Mean view covered % | Visible-flow s |
|---|---|---|---|---|---|---|
| teleport | 21.4 [21.3, 21.6] | 0.0 [0.0, 0.0] | 0 [0, 0] | 35.0 [34.7, 35.3] | 13 [13, 13] | 0.0 [0.0, 0.0] |
| smooth | 31.5 [31.1, 32.0] | 31.5 [31.1, 32.0] | 90 [90, 90] | 0.0 [0.0, 0.0] | 0 [0, 0] | 31.5 [31.1, 32.0] |
| smooth-vignette | 31.5 [31.1, 32.0] | 31.5 [31.1, 32.0] | 90 [90, 90] | 0.0 [0.0, 0.0] | 59 [59, 59] | 12.8 [12.7, 13.0] |
| smooth-vignette-snap | 32.9 [32.5, 33.3] | 28.8 [28.3, 29.2] | 0 [0, 0] | 16.5 [16.3, 16.7] | 48 [48, 48] | 13.7 [13.6, 13.9] |

![Locomotion proxies by mode](results/locomotion-proxies.svg)

### Shipped scene (Knockdown Alley, scripted round, 600 frames per seed), ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)

Work = game update + physics + render() + gl.finish() on the CPU timeline, at 1280x720 and DPR 1, headless Chromium with vsync off. Budget 13.9 ms (72 Hz).

| Metric | Mean [95% CI] over seeds |
|---|---|
| Draw calls per frame (mean) | 102.8 [102.7, 102.9] |
| Draw calls per frame (max) | 111 [110, 111] |
| Triangles per frame (mean) | 95615 [95614, 95615] |
| Work ms per frame (mean) | 3.73 [3.64, 3.81] |
| Work ms per frame (p95) | 6.23 [5.73, 6.73] |
| Work ms per frame (max) | 61.82 [54.67, 70.37] |
| render() + finish ms (mean) | 1.75 [1.67, 1.84] |
| Static meshes before merge | 77 [77, 77] |
| Static meshes after merge | 21 [21, 21] |

![Shipped scene frame work vs 13.9 ms budget](results/scene-work-vs-budget.svg)

## Reproduce

```bash
npm ci
npx playwright install chromium          # once, for smoke and perf
npm run typecheck && npm test            # tsc + vitest (sim, estimators, ballistics, locomotion, determinism)
npm run build && npm run smoke           # Playwright: lab loads, frames advance, scripted + mouse throws, perf page

npm run bench:quick                      # 1-seed smoke run of the Node benches (writes *-quick.json)
npm run bench:throw                      # node bench/throw.ts --seeds 1,2,3,101,102,103 --throws 500 --out results/raw
npm run bench:loco                       # node bench/locomotion.ts --seeds 1,2,3,101,102,103 --out results/raw
npm run build && npm run bench:perf      # node bench/perf.mjs --seeds 1,2,3,101,102,103 --frames 300 --out results/raw
npm run build && npm run bench:scene     # node bench/scene.mjs: the shipped game scene, scripted round, 600 frames per seed
npm run summarize                        # results/summary.json, results/tables.md, results/*.svg

npm run dev                              # play locally; ?attract=1 self-playing round; ?lab for the v1 lab (?estimator=mean-5, ?loco=smooth, ?vignette=0, ?turn=smooth)
```

`bench/perf.mjs` starts `vite preview` on port 4174 itself. Raw JSON records the CPU model, load average, git SHA, Node version and the Chromium renderer string.

## Credits

- **Game design, code, art and audio:** original to this project. Every model and texture is procedural (three.js geometry and canvas drawing), and every sound effect and the music are synthesized live with the Web Audio API. No third-party art, fonts, samples or asset packs are used.
- **Libraries:** [three.js](https://threejs.org/) (MIT), [cannon-es](https://github.com/pmndrs/cannon-es) (MIT) and [Vite](https://vitejs.dev/) (MIT). Tests use Vitest (MIT) and Playwright (Apache-2.0).
- **Fonts:** system font stacks only.

## Limitations

- **No XR hardware testing.** Neither the game nor the lab has been tested on a headset or in the Immersive Web Emulator. The XR path uses standard WebXR APIs only (controllers, `xr-standard` gamepad mapping, `local-floor`, haptic actuators when present). It never runs when WebXR is unavailable, but it is unverified on hardware. Embedding the page in an iframe requires `allow="xr-spatial-tracking"`.
- **Comfort proxies only.** Comfort is measured by proxies, with no user study. The smooth-option rule ranks artificial rotation first by assumption.
- **Desktop GPU.** All timings come from a desktop Apple M2 (ANGLE Metal) in Chromium. They are not standalone-headset numbers. Draw calls and the batching strategy are what transfer.
- **Benchmark setup:**
  - Headless Chromium needed `--disable-gpu-vsync --disable-frame-rate-limit` for both browser benchmarks; without them it paces the game's frames far below the display rate.
  - The shipped-scene max frame is much higher than its p95 (see the table): occasional spikes, such as the first-use texture uploads for pop-ups.
  - The load average at the start of each run is in `meta.loadavg` in the raw JSON.
- **Throw model:** a scripted arc, not recorded human throws. Tracking noise is independent Gaussian noise per sample; real runtime noise is correlated and includes pose-prediction error.
- **Gamepad throws bypass the estimator.** A pad has no hand motion, so it throws along the crosshair with a charged speed.
- **Desktop and touch throws:** a mouse flick or swipe drives a virtual hand that feeds the same quad-3 estimator. They get a fixed gain, and the horizontal heading is pulled toward the crosshair (aim assist). VR throws use the raw estimate with no assist.
- **Three seeds per split.** Bootstrap CIs over three per-seed values are coarse. Within-seed sample sizes are larger (500 throws, 50 routes, 300 or 600 frames).

Built with Claude Code assistance.
