# Stage the World game

The runtime never downloads executable code from a floating external URL. A release build has three inputs:

1. The engine's official `luanti-wasm-www-<tag>.tar.gz` and SHA-256 from that release's `SHA256SUMS`. Its packaged source SHA must equal the full Git commit in `world.rev`. A locally built, already packaged `www/` from the **same** commit is accepted via `--www` for a pre-release rehearsal.
2. WORLD-001's `world.pack`, a zstd-compressed Luanti filesystem archive with the pinned Minetest Game foundation and original campus mod in `luanti/games/njupt/`, plus the matching `gameid = njupt` singlenode seed in `luanti/worlds/njupt/`. Published templates must not ship writeable player databases or generated map state: re-installing authored data must not replace the player's save.
3. The corresponding WORLD-001 `places.json`: `{"places":{"<canonical place ID>":[x,y,z]}}`, UTF-8. Values are *standable arrival positions* in Luanti node space (x east, y up, z north) computed by the **same** data publisher; they are not lat/lng. Use the published checksums for **both** data inputs. Do not infer entrances from labels or release a prototype as production data.

With Python ≥3.11 and the `zstd` CLI:

```sh
npm run world:stage -- \
  --archive "$ENGINE_ARCHIVE" --archive-sha256 "$ENGINE_SHA256" \
  --world "$WORLD_PACK" --world-sha256 "$WORLD_SHA256" \
  --places "$PLACES_JSON" --places-sha256 "$PLACES_SHA256"
npm run build
```

Stage produces `public/world/release.json` **last**, after verifying source pin, file hashes, archive paths/types and every deployed file **<25,000,000 bytes**. The stable JSON points into `/world/assets/<engine-source-sha>/` and independently content-addressed world/places/bridge directories. These immutable URLs can be cached for a year; keep old directories available while any previous HTML is cached. Repeating a stage reuses a byte-identical directory; changing an already published immutable location fails. Do not track generated assets in Git. Existing non-game builds do not require the release files. No release pointer means the game reports unavailability, not a fabricated map or an unpinned fallback.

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
Run the explicit local stage command above for a prototype; never commit a prototype receipt.
