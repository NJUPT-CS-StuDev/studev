# Teach 2 /04 browser step replay

This is a loopback diagnostic only. It is **not** a package lock or a production
collision policy. Build with `PUBLIC_WORLD_NEXT_CONTACT_AUDIT=1` and use a
loopback origin. The diagnostic is off without both conditions.

- Use the independently rebuilt dbcb007 asset tree (manifest
  `1a167ef7a11480800ec423fbf085594acea3e058ee1a61e6187656b57a306634`).
- Copy `prototype.json` as `shell.json` and `station.json` unmodified from
  njupt-map `906e473:world-three/review/teach2-collision-shell/` into the
  evidence directory. Keep the 452-triangle test shell and all other colliders
  identical in a pair. The shell is never drawn.
- Set `WORLD_STEP_DIST` to the above build; set `WORLD_STEP_ASSETS` to the
  extracted asset tree, `WORLD_STEP_EVIDENCE` to the evidence directory, and
  `CHROME_BIN` to a Chromium headless-shell binary. Run
  `node scripts/smoke/world-next-teach2-steps.mjs`.
- The ordinary render captures real RAF deltas (typically capped at 50 ms
  under SwiftShader). A second capture keeps the actual controller and
  streaming active but suppresses drawing after the first frame; deliberate
  short bursts on the browser main thread give a mixed recorded RAF trace.
  Each pair uses the same capped inputs. The replay ends at the last recorded
  frame, not the next poll of the DOM. To use an earlier saturated render
  trace instead of recapturing, set `WORLD_STEP_REPLAY` to its receipt.
- Position criterion is the original 15 m along-route stop line. The separate
  E1.75 guard presses straight toward the solid wall for the same replay. A
  test-only translated shell establishes whether the wall guard can actually
  detect a missing wall; its visual meshes remain attached.
- Per-frame columns are raw elapsed seconds, capped simulation seconds,
  number of physics steps, and main-thread wall-clock milliseconds spent on
  the physics block **including diagnostic trace calls**. Cost does not
  include the renderer or downloading tiles and does not certify phones.
- Fixed step is 120 Hz with at most six substeps in one frame, the same 50 ms
  elapsed-time cap, and residual accumulation cleared on leaving walk. The
  experiment does not fix the slow-motion caused by that cap in overload.

Neither source data, public route, release lock, collision tolerances, nor
production settings are changed.
