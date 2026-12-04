# Publish campus data v5 on the existing project

Both clients use the existing EdgeOne `studev-data` project at `https://data.studev.cn`. Every deploy replaces its entire tree. **Merge this publisher to main before the owner publishes the new map.** The released 4.5 workflow cannot consume the new graph and scene. Do not run an older queued/replayed data workflow after this cutover.

## Automatic 4.5 cutover in data.yml

1. Resolve the current published input versions once. The first run needs the published `map-v1.0.0` and both v5 locators absent. This is the usual `upstream-release` dispatch from the map pipeline; a manual workflow run uses the same path and lock. A missing locator alongside a present one is a failure, never a cue to replace it.
2. In that same job, build the normal 4.5 update using the released producer at `6ee28c7`, the last 4.5-compatible map `map-v0.9.2`, and the same latest facts and knowledge pinned for v5. The legacy worktree and its generated archive are isolated. Before a 4.5-only upload, verify that v5 is still absent. After the upload, wait (at most three minutes) until **both live 4.5 locators are byte-identical** to the two emitted by this run, including their size and SHA-256. Two identically stale CDN locators cannot pass.
3. Read the resulting public 4.5 tree twice independently. Each read uses the exact release inventory, verifies both locators before and after, requests identity bodies with cache revalidation, and records every literal path, byte count and SHA-256. The second scan re-downloads the bytes, not the local files. Any disagreement discards the attempt. Transient read errors and moving locators may retry the whole pair, at most three attempts; an unsafe path or invalid contract stops immediately. The two agreeing scans keep just one immutable local copy.
4. Archive the run's complete public `manifest.json`, `campus-release.json` and `campus-pointer.json` as the `legacy-45-RUN-ATTEMPT` Actions artifact. Never archive access tokens or file bodies beyond these public metadata files. The manifest digest handed to the final stage is computed by this run; there is no committed approval hash or cache restore.
5. Build and test v5. Assemble its five path-keyed map resources plus the rest of its inventory alongside the exact 4.5 tree; recheck each local byte count and hash, reject aliases and overlap, and check the two legacy locators again immediately before the combined deployment. After a single upload, prove the published v5 locators and Range responses and verify every preserved 4.5 file against the captured SHA-256. Failures stop; there is no automatic repeat upload, fallback deployment or rollback.

Later data runs detect the two valid, coherent v5 locators and skip the 4.5-only upload. They still read and verify the current legacy tree twice before replacing the full site with both generations.

## Writer fence and remaining provider race

All hosted writes run on main in one `campus-data` concurrency group with cancellation disabled. The normal production script rejects direct runs and review branches, and both uploads recheck that the checked-out revision is still main. Only the upload steps receive the EdgeOne publishing token. Do not run a separate writer to this EdgeOne project, or manually rerun an older legacy workflow. A later workflow queued in the same group cannot write between these steps.

The Makers promotion command does not take a conditional current-revision value here. A console operation or publisher outside the workflow could still change the live site between the last read and promotion. If the final preflight detects drift, stop and rerun the serialized workflow from current main; do not use a previously captured archive. If an upload was attempted but success could not be proved, inspect live state before any further action.

The historical December 2 audit remains in Git at `534c429:scripts/data/frozen-4.5.manifest.json`. Its SHA-256 is `eb50d892caad898440beacb7e04e1fa7dd63676c7a36c41f348ed77db2ff3b2e`. It contains 6,274 records and is only evidence of that earlier inspection, **not** a publication input or approval. To inspect an existing local audit capture, point `STUDEV_FROZEN_45_DIR` to its folder and run `node scripts/data/freeze-45.ts --verify-only` or `--check-live`.

## Three-client release order

1. The owner publishes the Twinview revision used by all clients. Install the official tarball with `npm install --save-exact https://github.com/hicancan/twinview/releases/download/v0.1.0/twinview-0.1.0.tgz`, commit its URL and npm integrity, and verify `npm ci` in an empty checkout. Android and Windows pin that same source revision. A local unpacked renderer is an exercise input only.
2. Merge the 5.0 application version, reviewed data publisher, native pins and web gate. The map publisher must emit a root manifest, `map/layers/`, Graph/2 and five path-keyed receipts. Then the owner publishes the map and checks the serialized data job's receipt.
3. From reviewed main, `npm run release -- -DryRun` stages the signed native builds and smoke tests with no publication. The owner starts the actual release after the production verification. When public Android and Windows packages are downloadable, the web gate opens; the Windows update feed waits for the matching site version and v5 data contract.

The workflow runs the data producer TypeScript check, `npm run test:data` and `npm run test:campus`. Locally, `npm run data:publish -- --prepare-only` still prepares just v5 with no production requests. A local fixture or an offline dry run does not establish live delivery.
