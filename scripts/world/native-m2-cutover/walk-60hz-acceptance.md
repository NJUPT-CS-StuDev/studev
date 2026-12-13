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

Report the exact candidate and package digests, independent commands and
results, paired traces and screenshots, and any untested platform. Do not
sign based on this plan or on the author’s diagnostic results. The
appearance team still needs a later same-package sign-off on Teach 2;
the formal scene-package hold stays in effect.
