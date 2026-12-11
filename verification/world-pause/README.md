# Embedded World pause checks

Source-build functional receipts on a loopback origin, Chromium 151.0.7922.34 / SwiftShader and Playwright device emulation. No real phone, hardware frame-rate comparison, deployment or save migration claim.

The `standalone` scenario opens the real Luanti client at the published `仙林/图书馆南侧停车场` arrival rather than at the gate. No injected positions, chat commands, fake reset handlers or force clicks are used. Host `studev:world-state` is the existing local diagnostic observer. Coordinate values below are top-level CSS pixels. The handset content area excludes the existing bottom navigation.

- Legacy pack `world-v1.0.1`: `4ea484a1322d896782e591d0559fa895a08ada839204aaf174d079c8d72a6a3d`. This is **not** the later combined P14 pack. All staged asset fingerprints are recorded in `standalone/landscape.json`.
- Pixel 7 landscape 863×360: canvas (0,0) 863×310. Trigger (751,56) 44×44; center hits the outer iframe then the pause button. The rejected earlier (813,6) position hit the site's account SVG. A real tap shows five native Chinese buttons (see `landscape-settled.png`). In the five rows at x431 the center y values are approximately 79,123,167,211,255.
- `landscape-settings.png`: native Chinese settings opened. Returning brought back the pause menu. `landscape-volume.png` / `landscape-volume-adjust.png`: the actual slider changed 80% to 24%. Native movement log, not an inferred screenshot position, confirms parking [91,-13,-252] → gate [49,-15,-811] → settled [49,-16.5,-811].
- These landscape captures are from engine `19f5731a7d36115fa9812d6ecee2000b3070c59f`. The title was visually interrupted by the proximity HUD; subsequent source `46648785a0ba698004c0a1ef1a919a2a6c3902b7` changes only the panel background to address it.
- Pixel 7 portrait (412×839 profile content; measured canvas 412×789) on final `4664878`: trigger (300,56) 44×44, outer iframe then button. The real tap opens five separate native controls with a solid panel (see `standalone/portrait-menu.png`, row centers y = 292, 352, 410, 470, 528 at x206). No proximity label obscures the new card.
- Desktop 1100×700, canvas at (0,57), 1090×643; pressing real Escape shows the five native buttons at x544, y275/335/393/452/511. No duplicate touch trigger. This fresh context refused the remote parking arrival as unloaded and retained the ordinary gate spawn; it is not counted as a successful deep-link test. See `standalone/desktop-escape.png` and `desktop.json`.
- At `4664878`, the unsupported reset safely showed only a return control, but its Chinese explanation visibly clipped (see `standalone/portrait-clipped-warning.png`). This is a readability failure, not a successful reset. Explicit line breaks fix the cause in source `c4ca996`; the integrated test must use the real storage capability.
- Some local origin runs reported unavailable external proxy/service connections, but they did not prevent the local server from joining. These checks do not test external services. A first compositor capture can be stale even after a native event; use a settled second capture and the engine position events when applicable.

## Rerun

Stage the exact release using `scripts/world/stage.py`, build the production site, then with the site's Playwright dependencies installed:

```sh
WORLD_CHROMIUM=/path/to/chrome WORLD_DIST=/path/to/dist \
  WORLD_EVIDENCE_DIR=/path/to/evidence node scripts/smoke/world-pause-manual.mjs
```

In the runner, use `start landscape`, `pause menu`, `shot settled`, then tap with `click X Y NAME`. `events` records native telemetry; `start portrait` and `start desktop` use fresh contexts. On desktop `pause` presses real Escape. Type `end` to close the isolated context and local server. Derive the native action coordinates from the actual rendered menu for the selected profile; do not reuse landscape values on another viewport.

## Final combined confirmation and cancel

The integrated scenario used the real published-world capability. Host source 02df2f5a26febdf46046b298798e559326128479, engine dfb0b21d11a6fc6f188ba476495ece0f00978352 containing menu c4ca99623662d90cd6393629f9bf281d829e19b5, P14 pack e65e880e8f98e7d871cc618c8fe38bf86343c4c2f9004515404a133b4511938c. The locally served launcher, JS and WASM checksums in integrated/receipt.json matched the finalized binaries. Pixel 7 portrait 412×839, canvas 412×789. Real touch opened the supported second-step screen: integrated/portrait-confirm-settled.png shows all five lines, including “仅保留设置。” and “网站账号和其他世界不变。”, plus both actions. Tapping 取消 (206,470) returned to the five-button pause menu without navigation or page error (integrated/portrait-after-cancel-settled.png). This specific pass deliberately **did not** press the irreversible confirmation. It does not establish an actual reset, migration, unchanged-SHA persistence, device hardware or any subsequent host CSS revision.

To replay this non-destructive check on the staged candidate: set WORLD_CHROMIUM, WORLD_DIST, WORLD_ENGINE (full exact SHA), and optionally WORLD_EVIDENCE_DIR; run node scripts/smoke/world-pause-confirm.mjs. The runner refuses absent real storage support, verifies the exact engine, records served binary hashes and never invokes a reset callback or presses its confirmation control.
