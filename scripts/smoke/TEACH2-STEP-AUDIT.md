# Teach 2 /04: original GLB browser step replay

This is a loopback diagnostic, not a package lock or a production collision
policy. Build with `PUBLIC_WORLD_NEXT_CONTACT_AUDIT=1` and use a loopback
origin. Nothing in the diagnostic is enabled without both conditions.

- Use the independently rebuilt ce2af67 asset tree (manifest
  `7b53e0791d0c0e489fc6b71e1b5d07f5bab463894e5acc0f8331f33ade21e84c`).
  The exact `teach2-south.glb` is SHA-256 `66ad0f6a…`. Its loaded GLB
  drives both visuals and collision without a substitution in all scored cases.
- Copy `prototype.json` as `shell.json` and `station.json` unmodified from
  njupt-map `906e473:world-three/review/teach2-collision-shell/` into the
  evidence directory. The shell geometry is only needed for the removed-wall
  negative control, transformed outside the map without touching the visual GLB.
- Set `WORLD_STEP_DIST` to the build, `WORLD_STEP_ASSETS` to that exact
  asset tree, `WORLD_STEP_EVIDENCE` to the evidence directory, and
  `CHROME_BIN` to a Chromium headless-shell binary.
  `WORLD_STEP_REPLAY` points to the combined `rows` array from the prior
  `mixed-live.json` and `swiftshader-live.json` receipts. Run
  `node scripts/smoke/world-next-teach2-steps.mjs`.
- Each browser context in the matrix runs the production controller and scene
  streaming, but skips rendering after the first frame to isolate the
  controller. It freezes the character after the same 30 neutral 120 Hz
  steps, including its position, velocity and final integration dt; moving
  replays start only with the scripted W press. The original 15 m stop line
  and the E1.75 wall guard stay fixed. Synthetic rates are 22/28/31 Hz;
  the other two profiles replay measured raw timing with the common 50 ms cap.
- Frame columns: observed replay RAF (seconds), capped injected simulation
  seconds, executed physics steps, time in the physics block (ms, including
  diagnostic traces), first controller dt (seconds), carried residual (seconds).
  The physics profiles are the existing variable-step order, variable with dt
  assigned before the controller, fixed 60 Hz and fixed 120 Hz. Fixed budgets
  are respectively 3 and 6 steps per capped frame, not per rendering interval.
  This experiment does not recover real elapsed time removed by the 50 ms cap.
- Cost excludes the rendered scene and downloads. A successful loopback pair
  cannot certify phones or prove a fix in the absence of a failing baseline.
