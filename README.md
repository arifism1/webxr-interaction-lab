# webxr-interaction-lab

[![ci](https://github.com/arifism1/webxr-interaction-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/arifism1/webxr-interaction-lab/actions/workflows/ci.yml)

A WebXR grab/throw and locomotion lab in three.js and cannon-es, with seeded benchmarks behind each interaction choice: which throw-velocity estimator to use, how to render 500 props within a 72 Hz budget, and which locomotion mode to make the default.

![The lab after a scripted benchmark throw: tracked hand samples (white), true release flight (green, dashed), quad-3 estimate (orange), HUD with frame time, draw calls and score](docs/screenshot.png)

> **Key findings** (from [`results/summary.json`](results/summary.json); 6 seeds, mean [95% bootstrap CI])
> - **Throw estimator:** quad-3: 14.4 [14.2, 14.6] cm median miss vs 53.0 [52.1, 54.0] cm for a 5-frame velocity average and 16.1 [15.9, 16.4] cm for last-frame (1.5 mm noise, 6 seeds).
> - **Render budget:** draw calls for 500 props are plain 206 / instanced 5 / merged 5. render()+finish CPU time is plain 0.397 [0.333, 0.460] ms, instanced 0.078 [0.050, 0.111] ms and merged 0.061 [0.039, 0.085] ms on ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version).
> - **Locomotion:** teleport 21.4 [21.3, 21.6] s vs smooth 31.5 [31.1, 32.0] s per route; artificial motion 0 s vs 31.5 [31.1, 32.0] s; teleport costs 35.0 [34.7, 35.3] discontinuities.

## Overview

Throwing and moving are the two interactions that make or break a VR prototype, and both are usually tuned by feel. This repo turns them into seeded experiments.

- **Throw velocity.** A scripted overhand swing is tracked the way an XR runtime would track it. Ten estimators turn the tracked poses into a release velocity, and each is scored against the analytic ground truth and by where the ball lands on the target wall.
- **Locomotion.** Teleport and three smooth-locomotion variants run over the same seeded waypoint routes. Each is scored with comfort proxies: route time, seconds of artificial motion, peak artificial turn rate, discontinuities and vignette coverage.
- **Render budget.** 500 props are drawn as plain meshes, as one `InstancedMesh` per geometry, or as one merged geometry per geometry type, in Chromium on the built page.

Choices are made by a fixed rule on the tuning seeds (1, 2, 3) and checked on held-out seeds (101, 102, 103). The demo uses the chosen defaults: the quad-3 estimator, teleport locomotion, and smooth locomotion with vignette and snap turning as the option.

## Play

**https://gamedev-portfolio-eight.vercel.app/play/webxr-interaction-lab/index.html**

| Input | Desktop | VR (headset or Immersive Web Emulator) |
|---|---|---|
| Look | mouse (pointer lock, or free look if the lock is refused) | head |
| Grab and throw | hold left mouse on a prop, flick, release | trigger or grip, near grab or by ray |
| Teleport (default) | hold right mouse to aim the arc, release to jump | left stick forward to aim, release to jump |
| Smooth locomotion | T to switch, then WASD | A/X to switch, then left stick |
| Turn | mouse | right stick: snap turn (G toggles smooth turning) |
| Vignette | V | V |
| Throw estimator | E cycles all 10 | B/Y |
| Scripted benchmark throw | F: true flight in green, estimate in orange | |
| Reset | R | |

The HUD shows fps, frame time with a sparkline against the 13.9 ms budget, physics and render() ms, draw calls and triangles from `renderer.info`, the active estimator, the last throw and the score.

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

## Decisions

### 1. Throw-velocity estimator: **quad-3**
- **Options:** last-frame, mean-3/5/10, lsq-3/5/10 and quad-3/5/10.
- **Evidence (rule and numbers from the summary):** Rule: lowest mean per-seed median miss on tuning seeds at 1.5 mm noise. quad-3 14.2 [14.0, 14.6] cm vs runner-up last-frame 16.1 [15.8, 16.6] cm; paired difference -1.9 [-2.1, -1.7] cm (tuning), -1.6 [-1.9, -1.4] cm (held-out). Held-out: quad-3 14.6 [14.5, 14.7] cm, rank 1 of 10 (held-out agrees). The common 5-frame average misses by 53.2 [52.3, 54.1] cm.
- **Why:** at release the hand is still on a curved, fast path. Any window average estimates the velocity at the middle of its window, which is in the past. So it reports a slower velocity, pointing in an older direction. quad-3 fits that curvature and evaluates it at the expected release instant, while still averaging noise over 4 samples. last-frame has no lag but carries the full noise.
- **What a less experienced developer would get wrong:** averaging the last N frames because the throw "feels smoother" in testing. The average hides the noise but lags and undershoots, so throws fall short and drift in direction. mean-10 has a speed bias of -23.5 [-23.8, -23.3] % and a velocity error of 41.4 [41.2, 41.7] %, against 3.8 [3.7, 3.9] % for quad-3. Even mean-5 has a speed bias of -6.6 [-6.7, -6.5] %.

### 2. Sensitivity to tracking noise: **0.5 mm → last-frame, 1.5 mm → quad-3, 3 mm → quad-5, 5 mm → quad-5**
- **Evidence:** Best estimator by tuning-seed median miss at 0.5, 1.5, 3, 5 mm noise: 0.5 mm last-frame (11.2 [10.8, 11.5] cm); 1.5 mm quad-3 (14.2 [14.0, 14.6] cm); 3 mm quad-5 (20.9 [19.7, 21.6] cm); 5 mm quad-5 (26.3 [25.1, 27.1] cm). Held-out seeds differ: 0.5 mm quad-3, 1.5 mm quad-3, 3 mm quad-3, 5 mm quad-5.
- **Where the held-out seeds disagree:** they pick a different winner at 0.5 mm and at 3 mm. In both places the two candidates' tuning CIs overlap: last-frame 11.2 [10.8, 11.5] vs quad-3 11.5 [11.4, 11.5] cm at 0.5 mm, and quad-3 20.9 [19.7, 21.8] vs quad-5 20.9 [19.7, 21.6] cm at 3 mm. Only 1.5 mm and 5 mm have a winner that both seed sets agree on.
- **Choice for the demo:** quad-3 stays the default. The estimator is switchable at runtime (E or B/Y). With noisier tracking, around 5 mm, the wider quad-5 window wins on both seed sets.
- **What a less experienced developer would get wrong:** picking the estimator at one noise level, typically their own headset in good lighting, and shipping it. The best window moves with tracking quality. The sweep should be re-run with the noise measured on the target device.

### 3. Static decor rendering: **merged** (held-out picks instanced)
- **Evidence:** Rule: lowest render()+finish CPU + update ms on tuning seeds with no moving props. plain 0.325 ms, 206 draw calls; instanced 0.076 ms, 5 draw calls; merged 0.037 ms, 5 draw calls. Paired difference vs instanced: -0.039 [-0.103, -0.001] ms. Held-out picks instanced. All modes are far under the 13.9 ms budget on this desktop GPU; the draw-call count is the part that carries over to a standalone headset.
- **Reading it honestly:** the merged vs instanced gap is at the edge of the CI, and the held-out seeds prefer instanced, so the evidence does not separate them. What does separate the modes is draw calls: 5 for both batched modes against 206 for plain. Merged is kept for static decor because it is the rule's pick and needs no per-instance data.
- **Why plain shows 206 draw calls, not 500 (checked in the code):**
  - Plain meshes keep three.js's default `frustumCulled = true`. `WebGLRenderer.projectObject` skips any object whose bounding sphere is outside the camera frustum, so only the props in view are drawn. The figure is the maximum per frame along the camera path, and includes one call for the floor.
  - An `InstancedMesh` is culled as one bounding sphere around all its instances, and a merged geometry's bounding sphere spans every prop. Both therefore draw everything each frame: 5 calls (4 geometry types plus the floor) and 63502 triangles, against 26928 [25986, 28230] for plain. Batching wins here despite drawing more triangles.
- **What a less experienced developer would get wrong:** reading GPU cost off a desktop GPU, where every mode fits easily (GPU-synced 1.89 [1.70, 2.10] ms for plain), and concluding draw calls don't matter. On a standalone headset the CPU cost of each draw call is what runs out first. Count draw calls; don't trust milliseconds measured on an M2.

### 4. Dynamic props (50 moving per frame): **merged or instanced (tied within 95% CI)**
- **Evidence:** Rule: lowest render()+finish CPU + per-frame update ms on tuning seeds with 50 props moving. plain 0.379 ms (update 0.003 ms); instanced 0.088 ms (update 0.014 ms); merged 0.068 ms (update 0.020 ms). Paired difference vs instanced: -0.020 [-0.062, 0.008] ms. Held-out picks merged (agrees).
- **Reading it honestly:** at this scale the M2 shows no penalty for moving props in a merged mesh. The cost appears in the per-frame update time (all six seeds): merged 0.022 [0.019, 0.026] ms vs instanced 0.014 [0.010, 0.017] ms. The reason is in the code: each move rewrites that prop's vertices in the shared buffer and re-uploads the whole position attribute, while an instanced move writes one 4×4 matrix.
- **Choice for the demo:** the 10 grabbable props stay individual meshes, because each needs its own physics body and raycast target.
- **What a less experienced developer would get wrong:** merging dynamic props because "fewer draw calls is always better". Every moved prop then means rewriting vertices and re-uploading a shared buffer, and the props lose their individual identity for picking and physics. This bench at 50 props does not show the cost in milliseconds, so the decision rests on how the cost scales and on code complexity, not on this run.

### 5. Default locomotion: **teleport**
- **Evidence:** Rule: least artificial motion among modes whose route time is within 25% of the fastest (tuning seeds). teleport 21.4 s route, 0.0 s motion; smooth 31.5 s route, 31.5 s motion; smooth-vignette 31.5 s route, 31.5 s motion; smooth-vignette-snap 32.9 s route, 28.8 s motion. Held-out picks teleport (agrees).
- **Why:** teleport is both the fastest over these routes and free of artificial continuous motion. Its cost is 35.0 [34.7, 35.3] discontinuities per route (hops plus snap turns), and those are handled with a short fade.
- **What a less experienced developer would get wrong:** defaulting to smooth locomotion with no vignette and no snap turn because it feels natural to the developer, who is already used to VR. That exposes every player to 31.5 [31.1, 32.0] s of full-view artificial motion per route, with artificial turns at 90 °/s.

### 6. Smooth-locomotion option: **smooth + vignette + snap turn**
- **Evidence:** Rule: lowest peak artificial turn rate, then least visible-flow seconds, among smooth variants (tuning seeds). smooth 31.5 s visible flow, peak turn 90°/s; smooth-vignette 12.8 s visible flow, peak turn 90°/s; smooth-vignette-snap 13.7 s visible flow, peak turn 0°/s. Held-out picks smooth-vignette-snap (agrees).
- **Why:** the vignette cuts visible flow from 31.5 [31.1, 32.0] s to 12.8 [12.7, 13.0] s. Snap turning removes continuous artificial rotation entirely, at the cost of slightly more visible flow (13.7 [13.6, 13.9] s) and 16.5 [16.3, 16.7] discontinuities. The rule ranks rotation first because artificial rotation is commonly treated as the stronger discomfort cue. That ordering is a design assumption, not something this repo measures.
- **What a less experienced developer would get wrong:** treating "add a vignette" as the whole comfort fix while keeping 90 °/s smooth turning. The vignette does not change the peak artificial turn rate.

## Results

All values are mean [95% bootstrap CI] over seeds, generated by `tools/summarize.mjs` from `results/raw/*.json` (full tables also in [`results/tables.md`](results/tables.md)).

![Median miss by estimator](results/throw-miss-by-estimator.svg)

![Velocity error vs window N](results/throw-velocity-error-vs-window.svg)

![Miss vs tracking noise](results/throw-noise-sweep.svg)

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

### Median miss (cm) vs tracking noise, tuning seeds

| Noise mm | last-frame | mean-3 | mean-5 | lsq-3 | quad-3 | quad-5 | Best (tuning) | Best (held-out) |
|---|---|---|---|---|---|---|---|---|
| 0.5 | 11.2 [10.8, 11.5] | 32.0 [31.5, 32.4] | 53.2 [52.7, 53.5] | 32.6 [32.1, 33.2] | 11.5 [11.4, 11.5] | 17.7 [17.1, 18.8] | last-frame | quad-3 |
| 1.5 | 16.1 [15.8, 16.6] | 32.8 [32.5, 33.3] | 53.2 [52.3, 54.1] | 33.2 [32.5, 33.9] | 14.2 [14.0, 14.6] | 18.3 [17.7, 19.4] | quad-3 | quad-3 |
| 3 | 25.6 [24.9, 26.3] | 34.1 [33.7, 34.4] | 53.1 [52.3, 54.0] | 34.4 [33.9, 34.6] | 20.9 [19.7, 21.8] | 20.9 [19.7, 21.6] | quad-5 | quad-3 |
| 5 | 39.1 [37.2, 40.3] | 37.1 [36.2, 38.3] | 53.6 [52.7, 54.5] | 36.7 [36.2, 37.2] | 30.7 [29.1, 31.5] | 26.3 [25.1, 27.1] | quad-5 | quad-5 |

### Render budget: 500 props, ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)

Chromium launch: headless-shell (headless), flags --disable-gpu-vsync --disable-frame-rate-limit --ignore-gpu-blocklist --enable-gpu. Draw calls and triangles are the maximum per frame along the camera path; "GPU-synced" adds a 1-pixel readback that waits for the GPU.

| Mode | Moving props | Draw calls | Triangles | render()+finish ms | GPU-synced ms | rAF frame ms | rAF p95 ms | Update ms |
|---|---|---|---|---|---|---|---|---|
| plain | 0 | 206 [202, 210] | 26928 [25986, 28230] | 0.397 [0.333, 0.460] | 1.89 [1.70, 2.10] | 1.97 [1.77, 2.20] | 4.37 [3.48, 5.30] | 0.000 [0.000, 0.000] |
| instanced | 0 | 5 [5, 5] | 63502 [63502, 63502] | 0.078 [0.050, 0.111] | 1.43 [1.23, 1.62] | 1.55 [1.31, 1.78] | 2.42 [1.72, 3.17] | 0.000 [0.000, 0.001] |
| merged | 0 | 5 [5, 5] | 63502 [63502, 63502] | 0.061 [0.039, 0.085] | 1.51 [1.24, 1.81] | 1.60 [1.32, 1.93] | 2.87 [1.80, 4.22] | 0.001 [0.000, 0.001] |
| plain | 50 | 206 [202, 210] | 26916 [25956, 28220] | 0.446 [0.369, 0.519] | 1.91 [1.68, 2.09] | 2.02 [1.76, 2.22] | 3.38 [2.67, 4.12] | 0.004 [0.002, 0.007] |
| instanced | 50 | 5 [5, 5] | 63502 [63502, 63502] | 0.079 [0.054, 0.105] | 1.31 [1.13, 1.47] | 1.43 [1.22, 1.64] | 1.97 [1.52, 2.40] | 0.014 [0.010, 0.017] |
| merged | 50 | 5 [5, 5] | 63502 [63502, 63502] | 0.059 [0.047, 0.074] | 1.26 [1.09, 1.45] | 1.35 [1.16, 1.57] | 2.03 [1.50, 2.62] | 0.022 [0.019, 0.026] |

![Frame cost vs 13.9 ms budget](results/render-frame-ms-vs-budget.svg)

![render() + finish CPU time by mode](results/render-cpu-by-mode.svg)

### Locomotion comfort proxies (50 routes of 10 legs per seed)

Proxies only, no user study. "View covered" is the vignette (smooth modes) or the teleport fade; "visible-flow" weights artificial-motion seconds by the uncovered share of the view.

| Mode | Route time s | Artificial motion s | Peak artificial turn °/s | Discontinuities | Mean view covered % | Visible-flow s |
|---|---|---|---|---|---|---|
| teleport | 21.4 [21.3, 21.6] | 0.0 [0.0, 0.0] | 0 [0, 0] | 35.0 [34.7, 35.3] | 13 [13, 13] | 0.0 [0.0, 0.0] |
| smooth | 31.5 [31.1, 32.0] | 31.5 [31.1, 32.0] | 90 [90, 90] | 0.0 [0.0, 0.0] | 0 [0, 0] | 31.5 [31.1, 32.0] |
| smooth-vignette | 31.5 [31.1, 32.0] | 31.5 [31.1, 32.0] | 90 [90, 90] | 0.0 [0.0, 0.0] | 59 [59, 59] | 12.8 [12.7, 13.0] |
| smooth-vignette-snap | 32.9 [32.5, 33.3] | 28.8 [28.3, 29.2] | 0 [0, 0] | 16.5 [16.3, 16.7] | 48 [48, 48] | 13.7 [13.6, 13.9] |

![Locomotion proxies by mode](results/locomotion-proxies.svg)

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
npm run summarize                        # results/summary.json, results/tables.md, results/*.svg

npm run dev                              # play locally; ?estimator=mean-5, ?loco=smooth, ?vignette=0, ?turn=smooth
```

`bench/perf.mjs` starts `vite preview` on port 4174 itself. Raw JSON records the CPU model, load average, git SHA, Node version and the Chromium renderer string.

## Limitations

- **No XR hardware testing.** Nothing was tested on a headset or in the Immersive Web Emulator during this sprint. The XR path uses standard WebXR APIs only (controllers, `xr-standard` gamepad mapping, `local-floor`), but it has not been verified on hardware. Embedding the page in an iframe requires `allow="xr-spatial-tracking"`.
- **Scripted throws, not human ones.** The swing is a scripted arc, not recorded throws. Tracking noise is modelled as independent Gaussian noise per sample; real runtime noise is correlated and includes pose-prediction error. The estimator ranking depends on how sharply the hand path curves at release and on the noise level, as the sweep shows.
- **Comfort proxies only.** There is no user study. The smooth-option rule ranks artificial rotation first by assumption.
- **Desktop GPU in headless Chromium.** The perf numbers come from a desktop M2 (ANGLE Metal) in headless Chromium with vsync off. They are not standalone-headset numbers, and every mode is far below 13.9 ms. Draw calls are the signal that transfers.
- **Machine load during the perf run.** Other benchmark jobs and builds were active. The 1/5/15-minute load averages at the start were `[3.203125, 3.81884765625, 3.83447265625]` (`meta.loadavg` in `results/raw/perf.json`).
- **Three seeds per split.** Bootstrap CIs over three per-seed values are coarse. Within-seed sample sizes are larger (500 throws, 50 routes, 300 frames).
- **Desktop fallback differences:**
  - Throws get a fixed 1.6× gain because a mouse flick sweeps a shorter arc than an arm.
  - Headless Chromium refuses pointer lock, so the lab falls back to free mouse look.
  - The lab's own frame rate in headless Chromium is limited by compositing; the HUD figures in the screenshot come from headed Chromium.
- **Nothing was cut** from the planned scope.

Built with Claude Code assistance.
