# Public-only preview entry: loopback acceptance fixture

This complements the [M1 intent baseline](INTENT-BASELINE.md) and
[native's 5c1d113 index](https://github.com/NJUPT-CS-StuDev/studev/blob/5c1d113/scripts/world/native-m2-cutover/acceptance-index.md).
The synthetic event description and coordinates exist only in the test
driver. A test-only projection passes the known public South Gate ID and
its already supported named start to the actual v0.1.2 preview. It does
not add a production projection, a native bridge or a business receiver.

On the `91e17b7` build, the named start drew the gate; switching both
cameras and pressing W walked 0.433 m. Chromium recorded 41 requests
(including one intercepted site-level external request), one document,
and no marker in URL, request headers (including Referer), bodies,
console, visible text, Web Storage or cookies. No runtime exceptions.
The scan has in-process marker controls but never sends private data.
Database/cache **names** were scanned, not entries. This cannot sign
behavior of a future native sender or real private events. Without the
test mapping from public ID to named start, the generic preview still
does not consume the public place ID for a business destination.

Rebuild the pinned static site and then run on a loopback origin:

```sh
CHROME_BIN=/path/to/chrome WORLD_NEXT_EVIDENCE=/path/to/result \
  node scripts/smoke/world-next-public-entry.mjs
```

Keep true private data local to its owner. Repeat the checks through
the actual sender and receiver when the M2 candidate exists.
