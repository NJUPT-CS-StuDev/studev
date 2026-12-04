# Publish campus data v5 on the existing project

Publish both versions together on the existing EdgeOne `studev-data` project at `https://data.studev.cn`. A Makers deployment replaces the entire tree. **Merge this workflow/publisher to main before publishing the upstream `map-v1.0.0` tag.** Tagging first can trigger the old full-tree publisher and would not produce a safe v5 cutover.

## First 5.0 cutover

1. The owner publishes the release of Twinview used by all three clients. Install the **published** tgz with `npm install --save-exact https://github.com/hicancan/twinview/releases/download/v0.1.0/twinview-0.1.0.tgz` and commit its URL and npm integrity in the app lockfile; verify `npm ci` in an empty checkout. Android and Windows must pin the same source revision. A local unpacked renderer is not a release input.
2. Merge the 5.0 app version, reviewed data publisher, native pins and Web gate together before the new map release. The Web deploy waits for the new Android/Windows downloads. The initial CI data pull can see a 404 until step 3.
3. Publish the new upstream map archive, then check “Publish campus data” on main. The v5 archive has a root manifest, author layers in `map/layers/`, Graph/2 and five path-keyed artifact receipts. The published map-v0.9.2 archive lacks this contract. Verify both v5 locators, byte ranges and all pinned 4.5 resources before releasing the app. Re-run any CI preflight that occurred before v5 was public.
4. From the reviewed main commit, use `npm run release -- -DryRun` to run the signed native builds, smoke tests and packaging without uploading or publishing. Only the owner starts the real release. The published-release event unblocks the Web gate; the Windows update feed follows the matching site version and v5 campus entry. A dry run or a local v5 fixture does not establish live delivery.

## Pinned legacy manifest, no stored archive

The only committed 4.5 artifact is [frozen-4.5.manifest.json](./frozen-4.5.manifest.json). Its SHA-256 is `eb50d892caad898440beacb7e04e1fa7dd63676c7a36c41f348ed77db2ff3b2e`. It records 6,274 literal paths totaling 482,580,056 bytes, including the exact 4.5 campus release and pointer. `app-release.json` belongs to the application host: do not capture, upload, or edit it as a data-site file.

Before choosing a cutover window, run `node scripts/data/freeze-45.ts --check-live`. This only reads the current legacy release and pointer and compares both to the pinned, independently verified manifest. A mismatch means the running 4.5 data publisher advanced. Stop: keep the previous audit copy, coordinate a stable window, and obtain owner approval for a new capture and manifest from the **current** live data. Do not loosen the hash check or roll users back to the old snapshot.

Every production run creates a fresh ignored `.data/frozen-4.5-hydrated-*` directory and fetches exactly the pinned paths from the same data origin. This applies both to manual publication and upstream repository dispatch. It checks the manifest digest, checks both live old locators before downloading the remaining files, verifies every raw size/SHA-256 and the known bundled references, and checks both live old locators again before Makers. It refuses redirects, transformed or partial bodies, symlinks, omitted files, edits, and v4/v5 overlap. No saved 4.5 bytes, Actions cache restore, private storage, or fallback deployment is used. The hydrated working copy is temporary; it never enters Git.

The separate offline capture remains available for auditing on the owner's Windows PC:

```powershell
$env:STUDEV_FROZEN_45_DIR = 'D:\Temp\claude-wsl\twin\release-frozen-4.5\.data\frozen-4.5'
node scripts/data/freeze-45.ts --verify-only
```

It is not an input to the production publishing command. Do not replace it, rebuild the approved manifest from a different release, or copy the asset bodies into this repository.

## Run and verify

After merge, the normal GitHub workflow accepts `workflow_dispatch` and existing `upstream-release` repository dispatches on main. Both use the same `campus-data` concurrency group, with running publications never cancelled by a new trigger. A manual GitHub run shares that group. A direct `npm run data:publish` uses the same checks and a local checkout lock; avoid running a direct command while hosted publication is active.

The workflow keeps full `npm run test:data` and `npm run test:campus`. Its TypeScript check uses the ordinary compiler options and a data-producer entry project (`scripts/data/tsconfig.json`) covering the publication scripts and their imported world, format, and PWA contracts. This check and both test suites ran on a clean locked install without the website's renderer package. Normal web and app type checks remain unchanged.

The publisher stages verified v5 data plus exact frozen 4.5 bytes in an isolated full tree, keeps the legacy CORS/cache rules alongside v5, and invokes the existing Makers project once. It checks both v5 entries, the expected map and component manifests, exact first/last pack Range bytes, and the size and SHA-256 of every live 4.5 file, with cache revalidation. Failures produce no verified publication receipt. There is no automatic retry, deployment fallback, or rollback. If Makers may already have deployed, inspect live state before another run.

For local work, `npm run data:publish -- --prepare-only` still creates only the additive v5 directory and makes no production requests. See [LOCAL-V5.md](./LOCAL-V5.md) for verified Windows compatibility using the complete authentic corpus and H3 Graph/2. That fixture does not substitute for the intended authored graph and Twin release for a new upstream tag.
