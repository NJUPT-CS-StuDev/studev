# Independent acceptance: 60 Hz walking runtime

This is the review plan, not a signature. Start with the exact product
candidate from runtime; do not use diagnostic commit `4bec724` as
the candidate. Keep the native cutover at `c8df02d` and do not deploy.

| Track | Frozen inputs | What a pass supports |
| --- | --- | --- |
| Product regression | StuDev baseline `feee75c0dbbfa3f7fece31976a398e59d6fb7fc4` versus candidate; both use official v0.2.1, archive `af077d3cf5f58a68e6a4ba74d8f2812d0719a2144ca8f787c2b058d12de74966`, manifest `cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be`. | Runtime change only, without a scene-package change. |
| Teach 2 causal control | Diagnostic replay against the held `ce2af67` package with its original Teach 2 GLB, the original /04 line, neutral warm-up, matching first-input eye and accumulator phase. | Fixed stepping changes this reproduction; does **not** approve v0.2.2. |

1. Inspect the exact product diff against the baseline. Confirm the same
   asset lock, collision groups/indices, spawn points and preview
   availability. Independently run `npm run typecheck`,
   `npm run test:campus`, and the production build at the exact head.
2. In official v0.2.1, use the same renderer, viewport and inputs on each
   side. Start at the original library spawn and use real S input to
   approximately E39.8; confirm all 36 risers and both sides still show
   against the [live reference](https://github.com/hicancan/njupt-photos/tree/f62f63e5d45ab81c770b2993f9ab99a8a3654c72/review/m1/library-risers-native-v021/live-v021).
   Walk the existing stair ascent/descent in both directions and record
   support and endpoint. Reuse the South Gate no-water crossing from
   [the collision review](collision-contract-followup.md). For overview,
   verify no walk displacement from held movement while in overview,
   and a fresh W moves after returning, with the near-chunk queue ready
   and no errors. Include an early return using the
   [existing preemption test](overview-preempt-followup.md).
3. Use matched, interleaved full-render comparisons, with raw frame
   intervals separate from physics step count, solver duration, and
   discarded/unserved time. Include a slow-frame burst and the first
   movement after returning from overview. Compare the same travel
   distance and input sequence, rather than presenting an unrendered
   replay or only the average FPS. Cloud measurements are not the
   Windows or Android device gates.
4. Keep the held-package causal control separate. The
   [diagnostic receipt](https://github.com/hicancan/njupt-photos/tree/5e4769061633c1f3a8e96c51eb0f707603a249c3/review/m1/teach2-original-glb)
   reproduces the baseline at **28 Hz**, about 14.236 m after the locked
   neutral warm-up. Use that failure as the sensitivity check before
   accepting a 15 m pass at 60 Hz. Do not replace it with 22 Hz, which
   did not fail under this warm-up. Preserve the E1.75 wall control and
   distinguish a deliberate no-wall counterexample from the real GLB.

## High-refresh camera check

Use `fb33b30229519a706f7710d7423d73ea3d89e592` as the negative
control for interpolation and the exact final runtime candidate as the
positive, both on official v0.2.1. Replay the same 120 Hz cadence
(1000/120 ms), first on flat ground at steady speed and then while
moving and turning. Use 144 Hz as a secondary check if available.
Label controlled playback separately from a measurement on a real screen.

- Log per render tick: timestamp, physics step count, remaining accumulator
  time and `alpha = remainingMs / stepMs`, previous/current physics eye,
  rendered eye and yaw. The negative control must expose the alternating
  stationary/jump position during steady movement. The candidate must
  sample the previous-to-current segment on **every** render tick, including
  zero-step ticks. In the steady window check there are no repeating
  zero-displacement/jump pairs; report frame-to-frame distance and the
  zero-motion count. For move-and-turn, also check the recorded yaw and
  that the world view does not lurch as facing changes.
- Compare physics traces by step, not by rendered frame: count, fixed dt,
  solver body positions and collision outcomes must match the no-interpolation
  control for the same inputs. Rendering must not feed back into the
  collider or player position. Exclude real stops, wall-contact frames and
  the initial warm-up from the steady-motion zero-count metric, but keep them
  in the trace.
- At a start/reset and overview-to-walk return verify the camera does not
  interpolate from a stale pose; after a capped slow frame it still stays
  between the last two physics states. Ordinary 60 Hz and stair/solid-wall
  regression checks stay in scope. A one-physics-step rendering delay is
  expected, a new floor drop or through-wall view is not.
- Attach the high-refresh trace beside **four interleaved full-render A/B
  pairs** on the final SHA (A = `feee75c`, B = final candidate). Each
  pair uses the same scene lock, backend, resolution and route; report all
  four paired results. Keep those end-to-end frame timings separate from
  the controlled 120 Hz cadence and from physics-only timings.

Report the exact candidate and package digests, independent commands and
results, paired traces and screenshots, and any untested platform. Do not
sign based on this plan or on the author’s diagnostic results. The
appearance team still needs a later same-package sign-off on Teach 2;
the formal scene-package hold stays in effect.

## Post-deployment readback

Keep the app and scene identities separate: both builds intentionally
serve the same v0.2.1 manifest. Read back StuDev main and verify that the
public HTML at [the library start](https://studev.cn/world/next/?start=library)
actually references the tested build. Download and hash the referenced
entry, rather than probing whether the candidate JS exists on the CDN.

| Runtime | Entry suffix | Entry SHA-256 |
| --- | --- | --- |
| Previous live build `feee75c` | `CLzuTH0S.js` | `4872b3ead4cda383a3d33c46bc9d50526f19bc3ba1bc0cc00c657f52dd0512a5` |
| Reviewed `ba81577` | `CK_joEuZ.js` | `ec4dc280cf78e015cfbb92d129f131b5d797428bb62c7a58ccc391d6d6e1fa68` |

If main advances but HTML still references the previous entry, report
deployment pending or mixed, not an in-world regression. If the
published builder gives the candidate a different entry hash, pin the
deployed artifact first; an unchanged manifest or deployment marker is
not enough. After the runtime is identified, verify in one fresh
browser session that library start is unchanged, real S backs away to
show the full stair, and overview then walk restores horizontal position
and accepts a new movement input. Capture any console or fetch error
with the observed asset generation. Old `/world/` must retain COOP
`same-origin`, COEP `require-corp`, and DIP
`isolate-and-require-corp`; expect none of those three on the preview.
Do not exercise the held teaching package or infer native performance.

On 2026-12-13 21:11 China time, the live HTML still referenced the
previous entry, the manifest had the official v0.2.1 digest above,
and all three old-world isolation headers were present. Main still
read back as `feee75c`; no candidate live walkthrough was run.
