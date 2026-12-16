# Local production game smoke

Run from repo root, using a production Astro dist with the reviewed, SHA-pinned engine, game and real place index already staged. Do not route/intercept assets, use the development server, or insert a fixture in place of missing production data. A prototype run is a diagnostic only.

```sh
WORLD_CHROMIUM=/absolute/path/to/chrome-headless-shell \
WORLD_DIST=dist WORLD_EDGE_CONFIG=dist/edgeone.json \
WORLD_EVIDENCE_KIND=source-build WORLD_PLACES=/path/to/checked/places.json \
WORLD_PROBE_TARGET='仙林/东门' WORLD_EVIDENCE_DIR=/tmp/world-smoke \
node scripts/smoke/world-web.mjs
```

Choose a `WORLD_PROBE_TARGET` sufficiently far from spawn that its expected X/Z differs from the default. `WORLD_PLACES` is an **independently checked** reference JSON with a `places` dictionary: identifiers map to [x,y,z] Luanti nodes, not geographic coordinates. Use `WORLD_EVIDENCE_KIND=source-build` for a local build of the actual upstream source, not an official published artifact. Set `WORLD_EVIDENCE_KIND=release` only when using the actual release inputs. Browser must support WebAssembly JSPI + software WebGL2. The runner owns/discards only a fresh browser profile and its temporary local origin.

**Evidence**: `report.json`, desktop and emulated mobile join, walking, and arrival screenshots plus both restore positions. SDL first swap, actual Lua player join, and presentation of a frame that drew nonempty terrain geometry are three different clocks; neither hydration, HTTP success, canvas creation nor launcher menu is a pass. Input evidence is a trusted W key or touch drag held for five seconds and a real Lua horizontal displacement of at least one node (not gravity). On both viewports, reload must restore the walked position with no deep link; the deep link must then place the player within 0.25 node of the independent anchor. Volume state is read, never written by the harness. Mobile emulation validates touch, local storage and launch behaviour on a desktop browser. Physical phone GPU performance is outside this test.

**Bytes**: the test origin sends identity bodies, including all worker requests. Separate cumulative counts include local HTTP bodies whose transfers completed by each navigation-relative mark; not TLS/HTTP framing, headers, CDN compression, disk usage or decoded WASM memory. External request paths and encoded response-body sizes observed by Chromium are reported separately. In-flight responses are not counted at a completed-transfer mark; inspect the individual rows before quoting a total. Timing is a single cold local launch per device; it is not an EdgeOne or real-device benchmark. The origin applies actual Asset/COOP/COEP header rules from the provided EdgeOne configuration and fails missing files with 404. It does not inject headers to make the smoke pass. Hash/version supplied at staging must accompany any published result. `node --test scripts/smoke/world-origin.test.mjs` tests only this local origin, never the engine.
