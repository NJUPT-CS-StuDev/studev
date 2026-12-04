# Verify the deployed map before release

After `npm run build`, `npm run test:site` opens the actual static `dist/map/` page. A successful HTML response alone cannot pass. A missing browser, package, map snapshot, or backend required by the selected profile fails the run; the gate never substitutes unbundled application code.

1. Install dependencies with `npm ci`. The build and gate need the **same** Twinview 0.1.0 package with both WebGPU-only and dual variants. While the dependency is not yet pinned in npm's lock, use a verified release-candidate tarball for a local rehearsal and record its source and SHA-256 separately. A staged tarball is not proof that the release can be installed by CI.
2. Install the published v5 data with `npm run data:pull`, or replay a complete prepared snapshot with `node scripts/data/local-v5.mjs <additive-directory>`. The gate uses the installed receipt and `public/`; `STUDEV_MAP_SMOKE_DATA_DIR` optionally selects a complete prepared additive directory with matching receipt and pointer. Tests verify the graph, scene references and inventoried resource byte total.
3. On clean Linux install the locked Chromium with `npx --no-install playwright-core install --with-deps chromium`. For local testing `STUDEV_MAP_SMOKE_BROWSER` can select an installed Chromium/Edge executable. Build and run the ordinary site tests.

| Profile | Required HTTP artifacts | Required rendered paths |
| --- | --- | --- |
| `software` (default on Linux CI) | Both production JS/WASM pairs; binaries must match the installed package | No WebGPU capability: a real WebGL2 canvas via SwiftShader |
| `hardware` (default elsewhere) | The same pairs | Normal WebGPU; WebGPU advertised but no adapter (falls back to WebGL2); WebGPU absent (WebGL2 only) |

Choose explicitly with `STUDEV_MAP_SMOKE_PROFILE=hardware` or `software`. The software result certifies delivery of both variants, not a WebGPU frame. Each case starts with an isolated cache and blocked service workers. Only the data origin is replayed from the verified local snapshot; no internet endpoint or dev server supplies a missing file. Exact eager range/body, real backend context, requested renderer hashes, the actual adapter/driver, and pixel detail distributed across the unlabelled map canvas must all agree. The selected production detail Worker must receive the compiled module, return prepared geometry, and receive an acknowledgement from the runtime after installation. A working coarse-only view with a broken Worker fails. Byte-identical Worker-build WASM aliases in the static directory are reported separately: the running Worker must reuse the compiled module, not download the alias. CSS-only gradients, blank canvas, HTML instead of WASM, and nonexistent renderer files are negative controls. The gate exercises opening-map rendering, not route correctness or performance.

Set `STUDEV_MAP_SMOKE_ARTIFACT_DIR` to preserve passing canvas PNGs as local/CI evidence. The stdout receipt includes the PNG digest for each case; no screenshots are written by default.
