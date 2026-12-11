# Startup scheduling: hold the preload candidate

Do **not** promote `d29b42d` as a first-terrain improvement. This diagnostic branch is based on `af8e06d` and makes no product change. The candidate only hints the unmodified hashed Luanti script and WASM module after support checks, the same-origin launch handshake and validation of the live release pointer. It does not initialize the engine or signal readiness earlier. The review branch is `twin-game-startup`.

## What was actually run

- Production assets from world-v1.0.0 and Luanti v1.0.0 (13ce90c), identical on both sides (17 files). Three fresh baseline/candidate pairs per profile, alternating order. Each leg ran a cold join and an immediate same-origin return preserving HTTP cache and OPFS. All 24 runs reached a real joined player and nonempty terrain. The 18.830 s / 11.952 s one-off production observations are **not** the before values for this experiment.
- Chrome 151.0.7922.34, Linux, ANGLE SwiftShader, no CPU throttling. Desktop 1100×700 and Pixel 7 landscape **emulation** on the same cloud machine. Loopback static dist, identity HTTP bodies, added 120 ms Chromium network latency, unlimited throughput. No intercepted requests, simulated joins, alternate world or service worker in the paired trials.
- [Frozen plan](plan.json), [actual observer](../world-startup.mjs), [raw traces](records/), [all paired values and aggregates](result.json). The two resource-level primary metrics are indexed to the end of release.json. A large JS/WASM download starting earlier is not the same endpoint as the engine actually presenting terrain. `firstNative` is the first SDL swap and may still be a loading screen; `worldFrame` requires submitted non-empty map geometry; `playerReady` also requires the native player.
- `records/preflight/` contains a preliminary pair started during final build hooks. The full planned series restarted before scoring. It is excluded in its entirety; there were no omitted legs in the subsequent series. `records/diagnosis.json.gz` is the earlier no-added-RTT exploratory mobile sample. Raw records are losslessly compacted except that the private local build path is replaced by the baseline/candidate label.

## Results

Milliseconds, median of **within-pair** differences, candidate minus baseline (negative = earlier). The medians in different columns need not be from the same pair and must not be added.

| profile | release end → WASM start | release end → WASM end | navigation → WASM end | WASM end → first SDL swap | first SDL swap → terrain | navigation → terrain |
|---|---:|---:|---:|---:|---:|---:|
| desktop cold | −321 | −308 | −366 | +363 | −301 | **+131** |
| phone emulation cold | −316 | −354 | −321 | +64 | +505 | **+110** |
| desktop return | −113 | −68 | −76 | +94 | −488 | −778 |
| phone emulation return | −133 | −152 | −108 | −174 | −105 | −380 |

Cold terrain paired deltas: desktop **+562, +131, −37** ms; touch **−140, +429, +110** ms. Return terrain also changed sign across trials. Neither the cold data nor the mixed return results establish faster usable terrain, real-device gains or production percentiles. Looking at the whole unobserved post-transfer interval (WASM end → terrain), cold paired medians were +328 ms desktop and +557 ms mobile. Within the latter, first SDL swap → player join was +451 ms. This is localization, **not** evidence that compilation, a worker pool, storage, or mesh production caused the delay.

Every scored cold/return leg had exactly **one** full 14,055,550-byte WASM transfer in these ephemeral profiles. On cold, all immutable game assets combined were exactly 21,930,773 bytes per leg. Whole-page identity response bodies were 22,942,502 vs 22,942,744 bytes: +239 bytes in the built runtime JS, +3 bytes in generated island IDs in the host HTML. Return transferred the WASM on both sides despite the immutable header; this cache behavior is specific to the tested contexts, not a production-cache policy. The live CDN separately advertised Brotli for the WASM (4,756,790 bytes in a HEAD response); local identity bytes are not on-device transferred bytes.

## Reproduce or inspect

1. Check out `af8e06d` and `d29b42d` in separate worktrees. Build production `dist` for each per the normal frozen world receipt workflow; verify `world/release.json` and `world/assets` are byte-identical. Use the same package lock and a fully completed build (including the font integration).
2. Install the locked test dependencies in this diagnostics worktree. Set `WORLD_CHROMIUM` to the pinned local Chrome headless-shell. Run from a quiet machine, one game process at a time:
   ```sh
   scripts/smoke/startup/run.sh ../baseline/dist ../candidate/dist ./new-run
   ```
3. No browser needed to reproduce the published summary: `python3 scripts/smoke/startup/summarize.py` from repo root; compare output with `scripts/smoke/startup/result.json`. The summarizer checks complete pairs, the same release, real readiness ordering, and no duplicate full WASM fetch.

## More useful next measurement

The current telemetry cannot separate WASM compile/instantiate, pthread startup, volume open, pack install and native client startup. The build config eagerly provisions 22 pthread workers; that alone does not prove a bottleneck or justify changing thread count. For a future **diagnostic-only** build, record local timestamps at Emscripten WASM instantiate completion and pthread pool ready independently; launcher fs-ready/OPFS mount; each required pack installation completion; invocation of native main; first SDL swap; native join and actual world-frame. Collect them in the test reporter rather than altering the public readiness or data protocol. Compare bounded worker and main-thread traces on an actual target device before recommending a runtime change.

### Active service-worker control (functional only)

An additional candidate-only run registered the genuine production-built site service worker on the local origin, using the real public data origin for installation. The direct, parentless runtime route requested no game assets. After activation, both the top-level page and game iframe were controlled and cross-origin isolated. Both first join and return produced actual terrain and player-ready; the origin saw exactly one full WASM transfer each. Zero of 55 world responses were supplied by the service worker in each visit. This is a control, not a performance baseline. [Result](worker-result.json). Re-run from the diagnostics root against the candidate dist:

```sh
WORLD_OUT=worker-result.json WORLD_DIST=../candidate/dist node scripts/smoke/world-startup-worker.mjs
```

Uses the same `WORLD_CHROMIUM`. If your network requires a proxy for public data, use Chromium's trusted CA store and set `WORLD_PROXY` (the explicit HTTP proxy URL) and `PLAYWRIGHT_DISABLE_FORCED_CHROMIUM_PROXIED_LOOPBACK=1`, leaving 127.0.0.1 direct. An initial attempt sent loopback worker registration through the proxy and was refused; no game results were counted from it.

The unmodified functional scenarios in the candidate's `scripts/smoke/world-web.mjs` also passed: keyboard walk 18.69 nodes, trusted touch walk 19.74 nodes, saved-position reopen error 0, and verified outdoor deep-link immediate placement error 0 nodes (ordinary post-arrival settling −1.5 vertical nodes, 0 horizontal). With an empty cache each device fetched the native glue and WASM once. [Functional receipt](functional-result.json). Production site tests 36/36, selected origin/navigation tests 5/5, worker/protocol tests 16/16, and typecheck passed.
