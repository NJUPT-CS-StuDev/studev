# Postcards: a private visual compass, not a launch gate

Do not distribute a panorama, cropped photo or a game/photo comparison, even anonymously.
The publisher supplies only clean game frames, signed camera recipes and photo digests.
The reviewer reconstructs the photographed view locally from their own authorized private clone.
Do not upload reference material to CI, Git or an unrelated room.

1. Recognition, first: the candidate game frame and an unmarked 117-option list. Commit each
   guess (or unknown) before showing any camera, reference, place or A/B pair.
2. Then compare older/newer game pixels anonymously with independent left/right randomization.
   Use the locally reconstructed, hash-checked reference. Answer both questions separately:
   which game view is more like the location, and which looks better? Record what you saw.
3. Each reviewer writes their three strongest concrete criticisms (where + what they saw).
   No predicted defects, mechanism descriptions, previous scores or author answers.

Seek at least two independently verified, distinct Dot identities who did not build the scenes.
Workers under a single Dot count only once. No automatic identification or fabricated model,
response or dispatch. Incomplete coverage/reviewer availability is a backlog, not a launch
veto. Keep the target 16/20 and all undispatched/unanswered views explicit; do not certify
atmosphere, route playback, geometry, devices, or launch quality with recognition numbers.
A serious observed regression has its own triage. Only the release owner decides launch.

The legacy six-ground-view preflight/capture may be used for calibration, not as signed
postcard coverage. Its photo outputs stay private on the generating machine. There is
no photo-packet command. Use the current signed postcard roster for the pilot.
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

## Signed three-view rehearsal

Use clean pinned njupt-map archives for the renderer and bindings. On the reviewer’s
own authorized machine use the pinned private njupt-panorama source's tools/faces.py
for the requested scenes. Run pilot.py with --repo (bindings mirror), --revision
(immutable camera-roster commit), --producer (P14 renderer commit), --source
(the stitched PNG cubes) and --work (private directory outside checkouts). It
regenerates the reviewed JPEGs from the exact PNG pixels, verifies face and control
hashes, and uses the producer's crop unchanged. Add --pack, --pack-sha256,
--www and --chrome for a serial calibration capture. Pin archives and browser
beforehand; the raw capture directory is **never** a handoff folder. Run with
the producer archive and its locked dependencies on PYTHONPATH. Use ordinary
Python (not -O). Captures from the calibration overlay are not authored atmosphere.

For each authorized reviewer use their own private --out directory. packet.py
recognition takes --frames, --repo, --revision, --reviewer, --before and --after
(pack digests). Give the reviewer only the recognition directory: opaque game
PNGs and the unmarked catalog. Return a JSON map
`{"answers":{"opaqueId":{"imageSHA256":"…","choice":"001 or unknown","whatISaw":"…"}}}`
and freeze it before revealing anything else. packet.py comparison takes the same
--frames, --repo, --revision, --reviewer, --out plus --response. Give the
reviewer only its comparison directory. For each new opaque ID, reconstruct the
reference locally with pilot.py --scene and verify its digest against
local-reference.json; don't transmit the photo, the sheet, or any raw pixel
derivatives. Compare the two game PNGs against that local photo and record two
distinct choices (left/right; disclose an indistinguishable result rather than
inventing a preference), visible reasons, and the three most concrete criticisms
of the set. Keep the answer hashes and verified Dot owner, not worker IDs. Compile
the separate recognition/likeness/appeal findings only after responses are frozen.
If absent, disclose the hole and invite a verified reviewer later; no extra launch
ritual. A hero view does not go into any reviewer folder.

### First pilot, immutable inputs

The wide registered South Gate composition is not the separate P14 480×270,
22° VFOV detail view; do not compare one to the other. Here all three pictures
use the signed 960×540, 65° VFOV recipes. This is the calibration presentation
(.47 daylight, zero clouds), not the release atmosphere or personal route replay.

- huihui signed roster f6c6b3a0347145f58817ae6c441de23120764e64; producer
  renderer 2db170f4ef5a0930a1dcc6094e7054a336fb234b. Three signed places,
  seventeen not ready. Private source 85768499bc303656574d180da65413a133bb1f40.
- Locally reproduced all 18 expected face digests. South Gate reference
  b270cd72101d60686154165d3e260a41eb29d34807dba1d23f4aa908f8ef950a;
  Wenyuan 405670a9a1a7df45b44af02a39f0f4ad80d93af4d6161dd6b268874ff0a23483;
  Dingshan 24ce841a1ffb22d5f4ed4e704a35b2196372cef05b5b92ce2c6c66460ebfa049.
  South Gate and Dingshan also match their independently published crop digests;
  Wenyuan is a frozen measured value from the existing signed frustum.
- Previous: app lock 5ba70a876cf729ddd2fae204df9c918d579fb08f,
  world-v1.0.1 4ea484a1322d896782e591d0559fa895a08ada839204aaf174d079c8d72a6a3d.
  Candidate: unmodified **local** P14 world build, 83c8b92a7d5e456da46b533cd061f117f7aaf99e,
  e65e880e8f98e7d871cc618c8fe38bf86343c4c2f9004515404a133b4511938c.
  Its subsequent changes through 2db170f only concern tests, review tools and documents,
  not runtime campus inputs. Not a public world release.
- Both use engine 13ce90c9d49ac0f22db1678813a46c054a7bd7fd, archive
  37208f046a0d5830b6a99738c021737dd82b1cb365a04628985c9581b9b0aeb5
  and browser e11fc9ce65c96313476f7ee9844b6fb6a9220fb048693cfe9eee00acf4170a9f.

### What the first reviewer actually saw

South Gate's paved forecourt reads more clearly than grass across the pool rim,
but the black stone inscription at the end of the pool is still missing: the
small high beam lettering does not replace this foreground focus. At Wenyuan
the new crossing marks help establish perspective, but the stone bollards,
paved sidewalk and built-up opposite side are absent; the near white stripes
have a conspicuous stair-step edge. From Dingshan both frames show forests
where the reference has a middle distance of campus roofs and roads before
the far hills. Investigate the missing depth in the actual camera; this view
alone does not establish whether asset coverage, loading or view distance is responsible.

One independently blinded reviewer from the same Dot as the publisher (no
second Dot yet) chose Dingshan correctly out of 117, confused South Gate
Outside with South Gate Plaza, and answered unknown at Wenyuan. For both the
separate likeness and appeal questions they chose the candidate for South Gate
and Wenyuan, with no visible preference at Dingshan. The genuinely randomized
A/B happened to place the candidate on the right in all three. Keep the draw
and responses; this sample is not a population estimate. Three viewed out of
twenty, one exact identification; seventeen untested. Do not claim 16/20 or
any decision about release, route play, atmosphere, phone FPS or download size.

Six game frames (both packs at all three signed cameras) passed the unchanged
producer's actual projection readback and clean-frame check. Each kept the same
960×540 raster and 65° frustum. Max individual pin error was 0.425 px (rounded
up); that only verifies capture geometry. The reviewer regenerated all three
photo digests from private tiles in fresh storage; no photo or composite was
sent. The two sealed response digests, for curator reproduction only:
recognition 00b1f83a38ac814a8e099a68a8dffd84b81298456ba2eb25aa84d63d9e0417ec,
A/B and critique 5cdd76a524ba0e6c3f5b26d177f57189a5830dbabf7107854b05839cd0d544d2.
Next: use a fresh private assignment at the next verified, independent Dot;
send neither this report nor the filled answers alongside its blind folders.
