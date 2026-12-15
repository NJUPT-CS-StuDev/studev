# Stage the World game

The runtime never downloads executable code from a floating external URL. A release build has three inputs:

1. The engine's official `luanti-wasm-www-<tag>.tar.gz` and SHA-256 from that release's `SHA256SUMS`. Its packaged source SHA must equal the full Git commit in `world.rev`. A locally built, already packaged `www/` from the **same** commit is accepted via `--www` for a pre-release rehearsal.
2. WORLD-001's `world.pack`, a zstd-compressed Luanti filesystem archive with the pinned Minetest Game foundation and original campus mod in `luanti/games/njupt/`, plus the matching `gameid = njupt` singlenode seed in `luanti/worlds/njupt/`. Published templates must not ship writeable player databases or generated map state: re-installing authored data must not replace the player's save.
3. The corresponding WORLD-001 release `places.json` in `njupt-world-places/1` format. Its WGS84 coordinates are authored references, **not teleport commands**. Verify its embedded pack SHA, grid/axes, size and source revision against the same release and its `world-manifest.json`. Only exact projected cells for explicitly outdoor categories (campus gates, landscape, parking, bus stops) are eligible; scoped addresses, floor labels and explicitly indoor/underground/restricted destinations stay references, even when the ground above is clear. Stage converts WGS84 to EPSG:32650, floors the local x/z exactly as the published grid specifies, and samples the matching packed terrain and semantic overlays. Only a dry, unbuilt solid ground cell with free standing volume becomes [x, ground+2, z]. No nearest-neighbour relocation, roof, guessed doorway, water or out-of-grid fallback. The generated index distinguishes excluded references from unsafe support, absent IDs and out-of-grid points. Its content SHA differs from that of the authored input.


With Python ≥3.11 and the `zstd` CLI:

```sh
npm run world:stage -- \
  --archive "$ENGINE_ARCHIVE" --archive-sha256 "$ENGINE_SHA256" \
  --world "$WORLD_PACK" --world-sha256 "$WORLD_SHA256" \
  --places "$PLACES_JSON" --places-sha256 "$PLACES_SHA256"
npm run build
```

Stage produces `web/public/world/release.json` **last**, after verifying source pin, file hashes, archive paths/types and every deployed file **<25,000,000 bytes**. The stable JSON points into `/world/assets/<engine-source-sha>/` and independently content-addressed world/places/bridge directories. These immutable URLs can be cached for a year; keep old directories available while any previous HTML is cached. Repeating a stage reuses a byte-identical directory; changing an already published immutable location fails. Do not track generated assets in Git. Existing non-game builds do not require the release files. No release pointer means the game reports unavailability, not a fabricated map or an unpinned fallback.

The host and runtime pages under `/world/` need the scoped COOP/COEP rules in `edgeone.json`. Serve the production dist over HTTPS (loopback is supported for tests); a bare static server without the headers does **not** enable shared WebAssembly memory. No plugins/third-party proxies, external URL query parameters or writable game commands are accepted. `storage=volume` uses a single origin-private local save; no memory fallback. Nametags preserve non-ASCII account nicknames; Luanti's internal local network identity is not the display name. Only the localhost E2E observer reports real positions via same-origin messages; no coordinates are sent to a service.

`/world/?at=<place id>` loads the stable place ID from the matching index; Luanti moves the actual player after joining. With no ID the world owns the first spawn and the original save owns later positions. An unknown ID is reported without attempting approximate name matching or moving the player. Account IDs or session credentials are not sent to the engine.

## Production build input

Once both releases exist, commit a reviewed `world.release.json` beside `world.rev`:

```json
{
  "schema": 1,
  "engine": { "url": "<tagged hicancan/luanti-wasm www tarball>", "sha256": "<published sha256>" },
  "world": { "url": "<versioned njupt-map release or data.studev.cn world.pack>", "sha256": "<published sha256>" },
  "places": { "url": "<same WORLD-001 release places.json>", "sha256": "<published sha256>" }
}
```

`npm run build` downloads only those verified public release files before building the site.
On GitHub Actions main, a missing receipt is a build failure, so a game entry without assets cannot be deployed.
Run the explicit local stage command above for an authored source build; never commit a diagnostic receipt.

### Release inputs and attribution

For world-v1.0.0 the published data includes 1,270 WGS84 reference points, not a registry of all modeled buildings. For example, the upstream map separately defines the library building but this places release contains its **south parking lot** rather than its building ID. Never substitute the former local two-point smoke fixture. A missing published place file is a staging blocker; do not present a source-only rehearsal as full published coverage.

Keep the Minetest Game code/media license notices in the pack; modeling credits and source-specific OSM, authored data, Copernicus terrain and font attribution are documented in [the pinned source notices](https://github.com/hicancan/njupt-map/blob/f03c22eebcfe04588c0120b8c3549567212d1837/LICENSES.md). A verified checksum does not replace end-user credits or establish rights for every third-party work.

## Singleplayer creative and damage settings

`world.mt` in the SHA-verified authored pack is the source of both independent settings. Per P14's world@83c8b92, direct Luanti 5.18 `--go` skips the startup menu's copy of these settings. The private static runtime page therefore embeds the validated world digest and its two booleans. At launch only the matching release's values are forwarded with the existing `overrideConf` before `launch`. Mismatch, missing or malformed settings do not start the engine. This adds no release schema fields and no request or mutable preference. Use the ordinary staged build; do not copy a compiled runtime page between seed revisions.

A Creative singleplayer session gets the built-in fly and fast privileges without changing the saved auth record, granting noclip, or switching flight on. MTG supplies the real inventory and Luanti supplies damage/HUD semantics; no screen-layer masking. Returning players keep their normal control choices. Survival packs do **not** acquire these privileges or advertise Creative controls. Check the running global settings, actual native creative inventory, actual HP under damage and native player motion with the next P14 pack before joint release. The previous v1.0.1 pack declares survival and damage enabled and remains so until the release owner upgrades it.

## Reviewing the embedded experience together

The combined change relies on the enhanced embedded launcher. The site refuses
to start it when the engine lacks the published-world storage contract; do not
publish this site change with the old pinned engine. The release owner must
update world.rev and both world.release.json assets (and the matching places
asset) to actual, checksum-verified releases at the same time. This review
branch intentionally does not guess future release URLs or publish assets.

Local combined review used engine source
dfb0b21d11a6fc6f188ba476495ece0f00978352 and the unmodified cloud build of P14
source 83c8b92a7d5e456da46b533cd061f117f7aaf99e. The local world SHA-256 was
e65e880e8f98e7d871cc618c8fe38bf86343c4c2f9004515404a133b4511938c.
Run stage.py with the verified engine archive, world pack and matching places
file. Pass a temporary --rev file containing the tested engine source, then run
node scripts/server/build.mjs and npm run astro -- build with the real campus
snapshot prepared. npm run build is for published pins, not that local staging.

The displayed world is a disposable result of its locked content SHA. A
different SHA or explicit, confirmed reset rebuilds the same selected world
at the authored spawn. The engine retains global preferences, including volume,
not old player inventory, edits, cached terrain, or old world.mt. A repeat visit
on the same SHA without a pending reset keeps its current save. No archive,
edit journal, predecessor list or old-format reader is involved.
