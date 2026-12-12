# Independent review: campus solar clock and neutral light

Fixed product diff: `92f932ae38c4125d73072d24f8083eff309fed30` →
`8ab52b4b9a56b58b593c442c4ae5962a2d085ad4`. Runtime commits
`b617776` and `1227132`; final commit adds the replay and documentation.
Scope: code and browser functional review passed; deployment is **not**
signed here. No package promotion, production merge or night-art signoff.

- The live wall-clock sample uses the fixed campus coordinates and UTC
  solar arithmetic; the positive/negative vectors influence the
  existing sun and cascades. Photo shadow estimates are a separate
  capture-only input, not a live timestamp or a measured reference sun.
  White balance keeps each light's linear luminance and leaves scene
  data, material colors, exposure and tone mapping alone.
- Rebuilt the exact candidate as a normal 46-page production build
  with the same official pilot SHA-256
  `337051db36390735a0179f51ddf95e031e66a61f9d0b445a8fb56a14b9214dda`
  and the published campus inputs reused from the baseline review.
  Type check and the 9 game-next unit tests passed. All 25 scene
  payloads and 17 legacy engine payloads match the baseline byte for
  byte; old world release descriptor and isolation rules match.
  The old launcher HTML differs only in two build-local Astro island
  UIDs; the runtime wrapper HTML matches. See [local HTTP receipt](origin.json).
- [Fixed replay](fixed-replay.json): same local afternoon at W1/P4 on
  SwiftShader WebGL2 and WebGPU. The yellow cast lifts off the ground
  and facades, leaving steps, columns and shadow silhouettes legible.
  At W1 the warm-to-midnight cut changes ~83.8% of pixels by >8/255 in
  either backend; return to the same afternoon differs by <0.08% on
  either, and W moves the player. The darkness is on the geometry;
  the bright daytime sky remains visible at midnight. No night-sky or
  artificial-lighting quality claim.
- [Independent cold-start replay](cold-clock.json): load at Shanghai
  midnight first, advance to the afternoon and compare to a fresh
  afternoon page in the Los Angeles browser timezone, under the same
  absolute instant. Day-after-night differs from fresh day by 0.072%
  WebGL2 and 0% WebGPU (>8/255), with no page errors. This checks the
  cold-night shadow initialization branch, not only the warm round trip.

W1/P4 and the author's south-gate r8 pose are fixed regressions, not
independent holdouts. SwiftShader pixels and key-driven motion are not
native frame cadence, cold-start performance non-regression, or CDN
transfer evidence. The earlier owner exception covered the already
deployed layout only. Do not use this functional review as the
remaining performance / independent visual release evidence.

## Re-run

Build the exact two isolated checkouts with the same pilot archive and
published campus inputs per [the prior production review](../native-immersive-review/README.md).
In the candidate checkout, copy the two independent entry scripts into
`scripts/smoke/` (to use the locked origin harness and dependencies).
Set `WORLD_NEXT_BASE_DIST` to the baseline output and `CHROME_BIN` to a
Chromium executable with both software backends:

```sh
node scripts/smoke/origin.mjs "$WORLD_NEXT_BASE_DIST"
WORLD_NEXT_EVIDENCE=/tmp/solar-fixed node scripts/smoke/world-next-solar.mjs
SOLAR_COLD_OUTPUT=/tmp/solar-cold node scripts/smoke/cold-clock.mjs
```
