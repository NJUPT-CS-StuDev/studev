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

## Offline private runner

`batch.py` stages immutable official assets, the producer camera bindings and
producer capture/gate Python from exact Git object IDs, not a dirty working
copy. Use a trusted local njupt-map mirror with the official world tag (or its
read-only fetched `refs/remotes/postcard-source/<world-tag>`), and a trusted
StuDev release-lock commit. Appearance commit means the source commit of the
world pack's published tag; the immutable pack SHA in the release lock is
checked separately. A current branch name is not an acceptable input.
Dependencies: the producer Python environment (NumPy, SciPy, Pillow and
zstandard; Playwright for capture), zstd, Git, the locally available
hash-pinned official engine and world archives, and the private reference
provider. The browser binary is recorded by SHA; do not swap its adjacent
libraries/configuration or the hosted runner image when comparing runs.

    python scripts/world/postcards/batch.py \
      --app /trusted/studev --app-commit FULL_RELEASE_LOCK_COMMIT \
      --author /trusted/njupt-map --binding-commit FULL_BINDING_COMMIT \
      --appearance-commit FULL_TAGGED_WORLD_SOURCE_COMMIT \
      --engine /input/official-engine.tar.gz --pack /input/world.pack \
      --chrome /input/chrome-headless-shell --chrome-sha256 TRUSTED_BROWSER_SHA \
      --sources /private/full-faces \
      --work /private/staging

Default: **verify, do not render**. The output must be an owner-only directory
outside a checkout. It contains a private fixed-denominator status receipt for
all twenty, including specific input/eligibility reasons; omit `--sources` to
explicitly record the unavailable inputs. `--capture` runs only qualified
slots using the original producer capture. Concurrent runs in the same output
namespace are not supported. A verified frame is installed atomically only
after producer `gate.load_frame` verifies three calibration marks, dimensions
and image hashes; its camera must equal the producer recipe and the controls,
six reference faces, ephemeral overlay, world and engine must match. Resume
re-verifies all of these and the immutable job ID. A hash mismatch is a hold,
not permission to import an older frame. Re-run with a new private directory to
quarantine an invalid capture. The existing producer six-view annotated
baseline/candidate gate remains separate; its six views are not the twenty,
and this tool never assigns its numeric scores.

**Atmosphere:** e2b1812's producer probe fixes time at .47 and turns off clouds.
That can establish matched projection and a diagnostic image, not acceptance of
P14's final light, cloud, sky or atmosphere. The run, packet key and bound
review receipts explicitly keep release appearance pending. An unrecognized
probe revision fails closed on atmosphere as well. Release scoring needs P14's
approved runtime capture preserving authored conditions, with any time fixture
frozen before viewing; do not add a per-view switch or locally adjust materials.

### Private blind review, then firsthand playback

After a capture use `--packet --reviewer TRUSTED_ID` to prepare a complete set;
`--partial-packet --reviewer TRUSTED_ID` can prepare newly available evidence
locally before all twenty, but is never a complete release set. Nothing is
sent, uploaded or scored. The only eligible private review payload is
`reviewer.zip`: randomized anonymous IDs, shuffled ordering and pair sides,
metadata-free original-resolution pixels and a neutral SHA list. The
`curator-only.json`, capture files, controls, labels, source filenames,
registered features and seed answers must not accompany it. Intrinsic signs
in a photograph or rendered scene are visual evidence, not overlays to erase.

An independent Astra reviewer who did not author the scene must actually open
the paired pixels first, then give a free identification (or “unknown”), a
firsthand observation, concrete visible differences and a likeness verdict.
The packet contains no examples or expected differences. The private
response envelope is `{reviewer, packetSHA256, answers:[{id, imageSHA256,
identifiedPlace, firsthandObservation, differences:[...], likeness}]}`;
`likeness` is recognizable, unrecognizable or uncertain. The trusted dispatch
operator separately supplies the actual authenticated reviewer ID, observed
runtime model, independent assignment and record of the image hashes opened
(`reviewer,packetSHA256,model,independent,visionRunRef,openedPairSHA256`).
These fields bind evidence; typed JSON is not proof of identity or of having
looked. Do not fabricate a runtime label, observations, or tool receipts.

    python scripts/world/postcards/blind.py --review /private/assignment/review \
      --response /private/answers.json --verified-reviewer TRUSTED_ID \
      --runner-receipt /private/attested-session.json

Binding does not auto-grade identities, average a missing view away, or infer a
pass from 16 answered forms. A separate curator must assess free identification
against the fixed key **after** the responses are frozen. Retain wrong,
uncertain and unreviewed slots. The target stays 16/20. A genuine visual or
walkability regression is a separate hold, regardless of the count.

For the same release obtain an actual, independently observed, recorded route
with walk, run, fly and turn, with near and far observations. The private note
form contains `job, reviewer, worldSHA256, engineArchiveSHA256, recordingSHA256,
routeSHA256` and an `observations` object with the six keys `walk, run, fly,
turn, near, far`. Each contains free text `whatITried`, `whatISaw` plus
`timeMs` in the recording. Do not prepopulate descriptions. Bind after play:

    python scripts/world/postcards/playback.py --run /private/staging/JOB \
      --notes /private/route-notes.json --recording /private/recording.webm \
      --route /private/frozen-route.json --verified-reviewer TRUSTED_ID

This checks artifact identity and required notes, not actual control input,
media validity or aesthetic quality. A trusted independent viewer still checks
the recording and runtime against the frozen route, and reports failed or
untested actions explicitly. Without it the status is
`pending-real-walk-run-fly-turn-near-far`. No capture-only or CI path passes
this gate.

**Proposed trigger, not installed:** on a new official world/release-lock SHA
or updated P14/huihui bindings, a trusted private on-demand job verifies these
pins and runs preflight; an approved private runner captures only eligible
slots. Independent visual dispatch and artifact retention need explicit
owner-approved destinations/access and a verified Astra runner, with a separate
playback lane. No third-party service, CI workflow, official release, reference
upload, or reviewer is created by these scripts.


### Optional favorite image per completed area

Keep the selected **名场面** in a separate game-only gallery, with area, actual
location, frozen world/engine/style revisions, chosen camera, screenshot digest
and a short firsthand reason for the choice. A compelling composition is
welcome; it need not imitate the registered postcard camera and must not be
presented as a matched pair. Use only approved authored assets and runtime
conditions, not private panoramic pixels or a guessed scene. Mark the hero
pending when the area or evidence is incomplete. Never include a gallery/hero
in the blind review packet by default, count it toward 16/20, or use it to
replace or hide an unsuccessful fixed view.
