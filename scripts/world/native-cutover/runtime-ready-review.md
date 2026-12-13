# Independent runtime check of 2ac8fb0

Use the same browser dist as d2e95c2: source, assets, build inputs and
EdgeOne config are unchanged across that commit pair. The original build
contained 46 pages with scene manifest SHA-256
`f6bb4497eb7d6a8f7b9ee1a8d01d252e2e18bca7731158c58a5cdbc5115d02e1`.

```sh
CHROME_BIN=/path/to/chromium node scripts/world/native-cutover/review-ready.mjs /path/to/dist /path/to/output
```

Both shipped probe texts match. The local page returns 200 but reports
loading with the manifest stalled; manifest 503 reports failed, not ready.
Browser reload with the fixture restored enables actual W movement; absent
or malformed pose and failure with a stale pose are rejected. In the
embedded browser the legacy back link stays hidden; the regular browser
retains it. Use actual devices for host Back, native Retry, timer expiry,
focus, and return from Map. Local HTTP headers match the legacy and
embedded rules, not a deployment validation.

The native diff bounds readiness and guards stale readiness polls. One
Android lifecycle gap still needs a device repro or a guard: onPageStarted
and the main-frame onReceivedError/onReceivedHttpError callbacks do not
check that their WebView is still the current one before writing shared
page state. A callback delivered after replacement could clobber the new
view despite the polling guard. The browser run cannot show whether
Android delivers that sequence. Exercise pending navigation → leave →
re-enter → late old-document failure. Windows navigation completion and
failure take separate current-view checks. No native releases or FPS
sign-off here.
