# Results tables

Generated 2026-12-10T09:25:57.777Z by tools/summarize.mjs. Values are mean [95% bootstrap CI] over seeds.

## Throw estimators at 1.5 mm tracking noise (500 throws per seed)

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

## Median miss (cm) vs tracking noise, tuning seeds

| Noise mm | last-frame | mean-3 | mean-5 | lsq-3 | quad-3 | quad-5 | Best (tuning) | Best (held-out) |
|---|---|---|---|---|---|---|---|---|
| 0.5 | 11.2 [10.8, 11.5] | 32.0 [31.5, 32.4] | 53.2 [52.7, 53.5] | 32.6 [32.1, 33.2] | 11.5 [11.4, 11.5] | 17.7 [17.1, 18.8] | last-frame | quad-3 |
| 1.5 | 16.1 [15.8, 16.6] | 32.8 [32.5, 33.3] | 53.2 [52.3, 54.1] | 33.2 [32.5, 33.9] | 14.2 [14.0, 14.6] | 18.3 [17.7, 19.4] | quad-3 | quad-3 |
| 3 | 25.6 [24.9, 26.3] | 34.1 [33.7, 34.4] | 53.1 [52.3, 54.0] | 34.4 [33.9, 34.6] | 20.9 [19.7, 21.8] | 20.9 [19.7, 21.6] | quad-5 | quad-3 |
| 5 | 39.1 [37.2, 40.3] | 37.1 [36.2, 38.3] | 53.6 [52.7, 54.5] | 36.7 [36.2, 37.2] | 30.7 [29.1, 31.5] | 26.3 [25.1, 27.1] | quad-5 | quad-5 |

## Render budget: 500 props, ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)

Chromium launch: headless-shell (headless), flags --disable-gpu-vsync --disable-frame-rate-limit --ignore-gpu-blocklist --enable-gpu. Draw calls and triangles are the maximum per frame along the camera path; "GPU-synced" adds a 1-pixel readback that waits for the GPU.

| Mode | Moving props | Draw calls | Triangles | render()+finish ms | GPU-synced ms | rAF frame ms | rAF p95 ms | Update ms |
|---|---|---|---|---|---|---|---|---|
| plain | 0 | 206 [202, 210] | 26928 [25986, 28230] | 0.441 [0.373, 0.514] | 1.64 [1.48, 1.82] | 1.73 [1.55, 1.93] | 2.35 [1.90, 2.92] | 0.000 [0.000, 0.000] |
| instanced | 0 | 5 [5, 5] | 63502 [63502, 63502] | 0.043 [0.039, 0.046] | 1.10 [1.05, 1.16] | 1.15 [1.10, 1.22] | 1.40 [1.27, 1.58] | 0.001 [0.000, 0.001] |
| merged | 0 | 5 [5, 5] | 63502 [63502, 63502] | 0.051 [0.042, 0.063] | 1.15 [1.08, 1.25] | 1.23 [1.13, 1.36] | 1.48 [1.32, 1.73] | 0.000 [0.000, 0.000] |
| plain | 50 | 206 [202, 210] | 26916 [25956, 28220] | 0.413 [0.357, 0.475] | 1.55 [1.42, 1.69] | 1.63 [1.49, 1.80] | 2.02 [1.75, 2.30] | 0.002 [0.002, 0.003] |
| instanced | 50 | 5 [5, 5] | 63502 [63502, 63502] | 0.049 [0.046, 0.053] | 1.12 [1.08, 1.15] | 1.19 [1.15, 1.23] | 1.40 [1.32, 1.53] | 0.011 [0.009, 0.013] |
| merged | 50 | 5 [5, 5] | 63502 [63502, 63502] | 0.078 [0.066, 0.090] | 1.28 [1.20, 1.36] | 1.40 [1.30, 1.51] | 2.03 [1.62, 2.62] | 0.029 [0.024, 0.032] |

## Locomotion comfort proxies (50 routes of 10 legs per seed)

Proxies only, no user study. "View covered" is the vignette (smooth modes) or the teleport fade; "visible-flow" weights artificial-motion seconds by the uncovered share of the view.

| Mode | Route time s | Artificial motion s | Peak artificial turn °/s | Discontinuities | Mean view covered % | Visible-flow s |
|---|---|---|---|---|---|---|
| teleport | 21.4 [21.3, 21.6] | 0.0 [0.0, 0.0] | 0 [0, 0] | 35.0 [34.7, 35.3] | 13 [13, 13] | 0.0 [0.0, 0.0] |
| smooth | 31.5 [31.1, 32.0] | 31.5 [31.1, 32.0] | 90 [90, 90] | 0.0 [0.0, 0.0] | 0 [0, 0] | 31.5 [31.1, 32.0] |
| smooth-vignette | 31.5 [31.1, 32.0] | 31.5 [31.1, 32.0] | 90 [90, 90] | 0.0 [0.0, 0.0] | 59 [59, 59] | 12.8 [12.7, 13.0] |
| smooth-vignette-snap | 32.9 [32.5, 33.3] | 28.8 [28.3, 29.2] | 0 [0, 0] | 16.5 [16.3, 16.7] | 48 [48, 48] | 13.7 [13.6, 13.9] |

## Shipped scene (Knockdown Alley, scripted round, 600 frames per seed), ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)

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
