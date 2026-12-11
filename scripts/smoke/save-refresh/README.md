# Published-world refresh smoke

Loopback-only destructive tests on a newly created Chromium context. Never mount a real player's storage. Needs Node, project dev dependencies, Chromium (JSPI / pthreads), Python 3 and zstd.

Provide a verified stock v1.0.0 runtime **directory** (including packs), the exact official world-v1.0.0 and world-v1.0.1 world.pack files, and a built candidate runtime. From the repository root:

    python scripts/smoke/save-refresh/stage.py /tmp/world-refresh-dist /path/stock-runtime /path/v1.0.0/world.pack /path/v1.0.1/world.pack
    cp /path/candidate/{luanti.js,luanti.wasm,launcher.js} /tmp/world-refresh-dist/world/candidate/
    touch /tmp/world-refresh-dist/candidate-ready
    WORLD_DIST=/tmp/world-refresh-dist EDGE_CONFIG=$PWD/edgeone.json WORLD_CHROMIUM=/path/chromium SAVE_EVIDENCE=/tmp/world-refresh-evidence node scripts/smoke/save-refresh/matrix.mjs
    python scripts/smoke/save-refresh/inspect.py /tmp/world-refresh-evidence/*.vol

The seed worldmod writes identifiable, synthetic player state. Stock v1.0.0 is genuinely entered and walked with keyboard input. The interrupted candidate has a test-only scheduler dependency which holds native main after pack installation, never fakes a frame or save. The old profile is reopened on the same origin after closing this process. A successful v1.0.1 rebuild must instead activate fresh authored terrain/spawn, forget old player state, and retain user preferences. An unchanged digest is exercised before a confirmed manual reset and after it. A separate test-only world and browser storage must survive. Native volume, movement, and inventory testing via the product pause UI is separate.

Matched screenshot camera is explicitly a diagnostic pose after sampling the real player, not their saved coordinates. Both captures face north at the Administration Building's south façade from (-139,-17.5,-869), in the same 880×520 viewport, fixed 0.55 game time (13:12) and pitch. The old air cells (-139,-16,-861) and (-138,-16,-861) should become an authored window and wall. Inspect both PNGs; database hashes alone do not prove the result is visible.

Set a fifth argument on stage.py to test an independently verified SHA for a different candidate pack, such as the integration capsule. For a shorter follow-up, set SYNTHETIC_ORIGINAL to the synthetic original.vol exported by this very test: the harness copies it to a new, empty loopback context, never modifies its source, reopens old native game, then opens the actual candidate. This is fixture setup, not a player-data importer.

All .vol snapshots and images are disposable, private, and stay **outside git**. The SQLite reader is test-only, read-only, checks the pinned volume schema and operates solely on these generated fixtures. No game runtime reads raw saved-player databases or creates a backup.

On a transferred synthetic snapshot the stock installer may re-extract world.mt because the temporary HTTP origin changed. The short mode plants its artificial marker **after** that install and keeps the assertion that the old running fixture must actually expose it. It does not use an absence as proof of erasure. CHECK_MANUAL=1 adds a final current-world seeded stack and confirmed reset. Keep the original failed precondition separate from any subsequent run.
