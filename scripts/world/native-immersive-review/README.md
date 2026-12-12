# Independent review: full-viewport World Next

| Input | Lock |
|---|---|
| Base | `80b28fa5ad1f369d42a9a380653b9d3f0ed9e263` |
| Candidate | `92f932ae38c4125d73072d24f8083eff309fed30` |
| Official pilot archive SHA-256 | `337051db36390735a0179f51ddf95e031e66a61f9d0b445a8fb56a14b9214dda` |
| Scene manifest SHA-256 | `f6bb4497eb7d6a8f7b9ee1a8d01d252e2e18bca7731158c58a5cdbc5115d02e1` |

The four-file diff is route markup/CSS, one localized instruction label,
the smoke and documentation. The world renderer/controller, release
descriptors, EdgeOne rules and old world implementation do not change. The
root viewport marker is scoped to this document, and this route does not
enable the app ClientRouter. The ordinary return link still targets
`/world/` on both revisions; it did not acquire or lose an embedded query
as part of this diff.

## Reproduce with the production build

Use two isolated clean checkouts, their lockfile packages, the same campus
snapshot and the exact world pilot release named above. Reuse a single
verified campus pull across both checkouts. Build each with
`WORLD_NEXT_ARCHIVE=/path/to/locked/pilot.tar.gz npm run build`. Do not
substitute the newer lighting checkout, or add a QA camera to these assets.
The old-world stage should still use the checked-in `world.release.json`
unchanged.

From the candidate checkout:

```sh
export CHROME_BIN=/path/to/chromium
WORLD_NEXT_BASE_DIST=/path/to/base/dist \
  WORLD_NEXT_EVIDENCE=/tmp/immersive-observed \
  node scripts/smoke/world-next-immersive.mjs
node /path/to/native-review/scripts/world/native-immersive-review/verify-origin.mjs \
  "$PWD" /path/to/base/dist "$PWD/dist" /tmp/immersive-origin.json
WORLD_CHROMIUM="$CHROME_BIN" WORLD_EVIDENCE_DIR=/tmp/immersive-legacy \
  node scripts/smoke/world-app-embed.mjs
```

The independent origin verifier compares all file bytes under the two
scene assets and legacy engine payload trees; checks the legacy wrapper and
module after accounting for the one new shared help string and its bundle
hashes; verifies release receipt, robots,
response headers, sitemap and navigation constraints; then follows the
actual return link and navigates back. It checks the root fill attribute
does not remain on the old page and restores where expected on return.
The runtime author smoke independently exercises canvas bounds, normal
keyboard/touch input, information controls, a camera drag and a walk/map
round trip. Its fixed W1/P4 captures compare one camera/aspect across
both revisions; they are regression views, not independent holdouts.

## Release scope

The owner accepts this layout-only change on the author lane's 32
alternating cold-start samples (paired median −13 ms at matched buffers,
+7 ms at natural buffers). This is not a device FPS sign-off. The M1
hardware and independent visual holdout requirements still apply to M1.
Merge/deploy and production confirmation belong to runtime, not this review.

Both complete static sites were rebuilt with the actual pinned scene
archive and staged old-world release. The bulk public campus snapshot
download hit HTTP 429; the production build required only five specific
files from the same snapshot, which were staged from that version
(`v5-r20261210230631643`, published snapshot SHA-256
`83043efc595f3a4c02ed18a2d710329053e2e9d2a7fdd5fa993efba9c0d1fa6c`).
That is not a complete independent rerun of unrelated campus-data suites;
the author's full local regression receipt is separate.

## Independent result

- [Origin and link receipt](origin.json): 25 pilot scene files and 17 old
  engine files byte-identical; old release receipt unchanged. Both old
  launch routes and the runtime wrapper serve the expected isolation
  headers; direct preview and probe do not. No next-page entry in the
  scanned public navigation or sitemap (46 HTML/XML files per build).
  Actual desktop clicks and mobile taps switched both camera controls,
  followed the old-world link, and restored the preview on browser Back.
  The candidate canvas returned to 1440×900 on desktop and 411×740 in the
  touch viewport, at x=y=0. No layout marker leaked to the old page.
- [Fixed view receipt](fixed-views.json): no RGB channel changed by more
  than 8/255 at 480×270 for W1 or P4. Full-size desktop and touch previews
  were separately observed while walking and turning, and both entered
  overview. No bearing is claimed on an independent blind holdout.
- Candidate typecheck and 136 platform tests passed locally. The
  remaining full campus/map suites require their complete public data
  mirror; a missing local fixture is not treated as a product test pass
  or as a regression. The author lane ran those suites on a complete
  mirror. An auxiliary software run during two builds lost its Chromium
  GPU process; the later independent functional run and full-size captures
  used the finished artifacts and are the scoped evidence above.

**Signed for 92f932a only:** layout, controls, no world-data or engine
change, and old launch/navigation/response-header behavior. Not a
certificate for native hardware, later candidates, or a production
deployment. Runtime owns the authorized fast-forward and live checks.

[Completed control replay](controls.json): desktop, 411×740 touch, and
411×740 touch with the synthetic stale-body-height rule all passed.
Walking displaced the camera 0.260–0.347 m; turn captures changed visibly;
return from overview differed by less than 0.20 mm. The two touch backing
buffers were 616×1110. The stale-height case is a browser emulation,
not a physical WebView or display-cutout test.
