# Runtime review of d2e95c2

Scope: built the 46-page static candidate with scene archive SHA-256
`337051db36390735a0179f51ddf95e031e66a61f9d0b445a8fb56a14b9214dda`.
Ran nine game-next unit tests and the accompanying Chromium/SwiftShader
handoff replay against the built dist on loopback.

The courtyard fills both views. At 800×360, the upper-left toolbar stays
clear of the reserved Map area and the stick stays below the scene. At
360×800 the credits wrap to a second row instead of covering the stick.
A held stick moves the walker while a second touch changes travel heading
by about 0.725 rad. Release, simulated host deactivate/activate and
overview switching all leave the stick neutral. One main-frame navigation
per viewport; the embedded legacy-world link is hidden. Checked unchanged
isolation headers for /world/ and their absence on /world/next/.

**Native gating hole:** interrupt just the scene manifest with HTTP 503.
The page displays its unavailable state and never publishes `data-eye`.
Both native probes currently return true based solely on the static canvas
and secure context. Count this as a failure of the host's readiness check,
not as a blank canvas that is ready. The check should wait (bounded) for
the first runtime-rendered state, and separately handle runtime failure.
Do not gate the voxel page on the new signal.

**Lifecycle distinction:** the host deactivation event clears held input.
It does not cancel the event or acknowledge renderer suspension. Current
Android code deliberately discards the unacknowledged page when hidden,
so re-entry may reload; browser no-navigation is not equivalent. Windows
tries controller suspension separately. App Back, cutouts, Android shell
reload behavior, Windows F11 focus, and device frame rates are unverified.

To rerun from a staged build:
```sh
CHROME_BIN=/path/to/chromium node scripts/world/native-cutover/check-runtime-handoff.mjs dist build/native-runtime-handoff
```

This is not a deployment or a staging endpoint. Windows candidate code
accepts an explicit loopback HTTP URL or the first-party HTTPS origin
only; a generic third-party HTTPS preview does not satisfy that policy.
For a host-side Windows functional rehearsal, serve this same build on
`127.0.0.1` and use `STUDEV_WORLD_PREVIEW_URL=http://127.0.0.1:4321/world/next/`.
For shared HTTPS, provision an approved staging route without replacing
the live page or loosening the allowed-origin policy.
