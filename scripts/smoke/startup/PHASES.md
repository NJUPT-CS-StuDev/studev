# Attribution probe (diagnostics only)

Observe original Luanti v1.0.0 (`13ce90c`) in the production StuDev site built from `af8e06d`. No engine or web assets are recompiled, replaced, intercepted, or edited. This test branch is not a deployment candidate. The recorded comparison and HOLD in `README.md` are unchanged.

From this diagnostics worktree with its locked test dependencies:

```sh
WORLD_CHROMIUM=/absolute/path/to/chrome-headless-shell \
WORLD_DIST=../baseline/dist WORLD_PROFILE=desktop WORLD_OUT=desktop-phases.json \
  node scripts/smoke/world-startup-phases.mjs
```

Repeat with `WORLD_PROFILE=mobile` for the Pixel 7 landscape emulation. Use a quiet host with one active game, a fresh Chrome 151 process and no builds. Each invocation produces one cold visit and an immediate return (same context/origin so HTTP cache and OPFS survive). This diagnostic is loopback identity HTTP with **no** added network latency, not the 120 ms scoring series or a real phone. `WORLD_OUT` receives failure details rather than reporting success when a required mark is absent, duplicate, out of order or when the runtime signals failure.

## What the markers mean

The observer is injected only in the Playwright local context. The runner checks the release pointer and hashes of all code whose private conventions it observes; a future engine change intentionally needs revalidation. It records time relative to top-level navigation in one browser-wide time coordinate. The first terrain/player-ready marks are the same actual application states as the uninstrumented smoke, not synthetic proxies for rendering.

- **Imports and link**: the real streaming instantiation call receives its constructed import object; its original promise is observed resolving with the module and linked instance. The download end comes from Resource Timing. Response end → linked instance measures the residual work, **not** total compile CPU: streaming download, decoding, compilation and linking can overlap.
- **pthread pool**: the first module dispatch and all 22 per-worker load acknowledgements. The last required acknowledgement is observed at the browser listener; no threads are disabled or replaced. Native `wasmReady` follows when the launcher finishes binding its exports.
- **Volume**: the launcher asks the storage worker to open both OPFS sync handles, and a read-only asynchronous wait observes the existing shared READY=1 broadcast. Native filesystem-settled is reported separately. Browser notification includes event-loop delivery time; it is not a claim about exact native I/O duration. When available, `native.volumeMounted.detail` is the native volume-mount duration in whole milliseconds as printed by the engine.
- **Packs**: each fetch completion and start of its installation callback, followed by the native success acknowledgement. Callbacks can queue on the same native thread. Per-pack spans **overlap, and are not to be summed**. On returns the existing native marker may skip unpacking; an acknowledgement alone doesn't prove extraction.
- **Native application**: final pack acknowledgement, dispatch of native main and return of that dispatch, first SDL swap, native player join and first submitted terrain. When native logging supplies them, server-world startup, listening and player acceptance marks are timestamps of message receipt, not precise worker-side CPU timestamps.
- **Overhead/limits**: temporary listeners and promise observers can perturb scheduling, including the two browser-side readiness observations. They do not supply asset bytes, snapshot state, synthetic movement, modified settings or public callbacks. These are attribution diagnostics, not a replacement performance gate. A single cold/return observation/profile is insufficient to name a cause or justify a product change.

## Observed smoke (one start per cache state and profile)

The original unchanged release produced four actual player-ready and world-frame events. These are diagnostics rather than a new A/B result. All values below are ms, rounded. Per-run events/resources/intervals are in [desktop](phases/desktop.json) and [mobile emulation](phases/mobile.json).

| profile | response end → linked | 22-worker barrier | volume mount | mounted → all pack ACKs | first SDL swap → server listening | listening → player accepted | accepted → terrain | first SDL swap → terrain |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| desktop cold | 204 | 65 | 90 | 229 | 1945 | 1373 | 526 | 3845 |
| desktop return | 55 | 57 | 45 | 41 | 887 | 1019 | 378 | 2284 |
| mobile cold | 42 | 44 | 63 | 193 | 1667 | 1432 | 593 | 3692 |
| mobile return | 111 | 71 | 40 | 32 | 1370 | 1247 | 570 | 3187 |

The longest measured interval in both cold samples was **after** the first SDL swap. The local server was not yet listening for roughly 1.7–1.9 s after that swap; a further ~1.4 s elapsed before native acceptance. This locates the next useful profiling window; it does not identify a specific expensive function, imply a CDN network wait, or prove changing thread count/pack order would help. Profile native local-server initialization and the loopback client/server handshake on a target device before proposing a product change.

### Source-bounded follow-up, no new benchmark

The release's [build pin](https://github.com/hicancan/luanti-wasm/blob/13ce90c9d49ac0f22db1678813a46c054a7bd7fd/fetch_sources.sh) fixes [the native Luanti fork at 27e23e4](https://github.com/paradust7/luanti/tree/27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0). The public listening notice is **not** a socket-bind timestamp:

- Before that notice, [Game::createServer](https://github.com/paradust7/luanti/blob/27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0/src/client/game.cpp#L745-L811) already creates a loopback UDP socket. [Server::start/init](https://github.com/paradust7/luanti/blob/27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0/src/server.cpp#L461-L632) opens the world, loads Lua builtins/mods, enumerates and hashes [media files](https://github.com/paradust7/luanti/blob/27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0/src/server.cpp#L2664-L2766), initializes the environment and starts a server thread. These are candidates inside a measured interval, not measured individual costs; ordinary loading-screen work may overlap.
- After that notice, [copyServerClientCache](https://github.com/paradust7/luanti/blob/27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0/src/client/game.cpp#L781-L849) still runs. The local client connects and receives definitions/media. [Client::afterContentReceived](https://github.com/paradust7/luanti/blob/27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0/src/client/client.cpp#L1919-L1977) prepares textures, shaders and node visuals before sending ready; [server-side ready handling](https://github.com/paradust7/luanti/blob/27e23e447ba6e0d0c67bd9e63aac19c703d1f3c0/src/network/serverpackethandler.cpp#L346-L374) then calls StageTwoClientInit, which emits the observed join notice. A 1.4 s interval here is not evidence of 1.4 s of network latency.
- If this lane is resumed, a single disposable run with the engine's existing **--info** flag can expose native mod-load duration, media checksum traversal begin/end, completion of copying the local media cache, and client content/visual substeps. Keep the original mode as the measurement control: extra logging changes the workload and should not be scored. This follow-up was **not run**. No worker count, spawn, settings, gameplay, rendering, world data or production source was changed.
