# Twenty Xianlin postcards

The fixed review list is the twenty scene identities in views.json. The 16/20
threshold is a minimum, not a denominator adjusted for missing views. Site names
can be resolved after blind review; no labels or staging/source information
should be presented to reviewers alongside the two images.

Run the eligibility check in a cloud workspace using a locally available clone
of the authoritative njupt-map bindings (no reference imagery is needed):

    python3 scripts/world/postcards/preflight.py --author /path/to/njupt-map --ref FULL_COMMIT
    python3 -m unittest discover -s scripts/world/postcards

This first stage reads an immutable Git object from huihui/P14. A framed view,
supported position/orientation and pinned reference faces make a ground slot
eligible for the producer capture tool. The capture tool independently checks
the controls, actual pixels, viewport and camera probe; this script is not a
replacement for it. The current producer ground capture cannot validate an
estimated aerial pose: 鼎山 keeps its own slot rather than being substituted.
Exit zero from preflight does not signify a pass; a preparation job requiring
all inputs can opt into --require-ready. Missing ground poses, missing views,
mismatching controls and filtered-out aerial data must be shown as pending.

## Release orchestration contract

- Record and verify the engine release/archive, world pack, bindings revision,
  aesthetic source revision, and packaged asset hashes. Use the producer's
  calibrated game capture (src.world.review.capture) and reference face pipeline
  against these immutable inputs, not a second camera-fitting or rendering path.
- Use the same pose, lens, raster, public authored assets and light configuration
  for each pair. The palette and atmosphere come from P14, not per-scene tuning.
  Preserve the full non-regression evidence separately from qualitative scoring.
- Give each privately staged composited pair a neutral randomized ID. Copy no
  source filenames, labels, old verdicts, or image metadata into the review
  packet. Run an independent Astra reviewer who did not build the scene; they
  see only the pair, identify the place and explicitly list likeness differences.
  The curator keeps the key and receipt (source/capture hashes, reviewer, outcome)
  separately. An incorrect identity, a reported likeness failure, or missing proof
  is not a pass. Independently verify geometry/walkability/mobile guardrails.
- The private replay artifact contains the photo pairs. Public repository code or
  public deliverables must never include raw private panoramas by default. Public
  and private release evidence destinations must be expressly configured before
  release-run integration. Do not publish a placeholder or fabricate a review.
- First-stage code here does not trigger or publish a release, generate any
  image, or call a reviewer. CI capture, private artifact delivery, and independent
  review dispatch are follow-on release wiring.
