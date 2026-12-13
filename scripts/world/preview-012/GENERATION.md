# Preview generation / refresh diagnostic

The running world keeps the manifest it opened with. A late asset must
still match its SHA-256. With the same URL reused across deployments, a
different response must not attach to the old world or retry repeatedly:
the old scene stays visible and offers an explicit reload. No automatic
reload or client-side repinning. A transient request still retries; exhausted
network/missing-file requests show the same neutral recovery prompt.

Run with the pinned stage from README.md and a local production build:

```sh
CHROME_BIN=/path/to/chrome WORLD_NEXT_EVIDENCE=/path/to/evidence \
  node scripts/smoke/world-next-generation.mjs
```

Repeat with `WORLD_NEXT_PHONE=1` for the 411×740 touch viewport. This
extends the native `84171e8` diagnostic: an existing A tab encounters a
changed B block at the same URL, a freshly opened B tab reads it, and
an explicit reload of the A tab also reads B. The server fixture uses an
unrelated one-byte whitespace change and records all manifest and target
requests. A removed block and a retryable 503 are separate fixtures:
don't mistake them for a proven publication or a checksum mismatch.

No CDN changes, retention policy or public data removal. The production
scene lock is unchanged, and the South Gate physics proof remains scoped
to candidate 41409e1 and exact v0.1.2 input. This does not sign off a
different archive or production performance.

## Local observations

- Same-URL bytes replaced: exactly one foreign response on the old tab,
  rejected; the four already verified chunks and camera controls stayed
  usable. Both a fresh tab and the refresh button opened B cleanly and
  loaded the missing fifth chunk. The 411×740 touch viewport also showed
  the notice without overlapping the directional buttons.
- Missing file: three 404 responses, then the notice. Temporary 503:
  one retry, success, no notice. No browser exceptions.
- Astro build, TypeScript and eleven game-next unit tests passed. The
  existing world release pointer stayed byte-identical; all three legacy
  isolation headers remained on /world/ and /world/runtime/, none on the
  preview page. Public v5 paths/build rules were not modified; the local
  test blocked off-origin v5 traffic, so it does not certify those data
  responses or native clients.
