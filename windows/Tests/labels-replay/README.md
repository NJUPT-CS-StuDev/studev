# Device-free native map label replay

From the repository root, run with .NET 10:

```sh
dotnet run --project windows/Tests/labels-replay -- --legacy  # expected exit 1: 教3 missing
dotnet run --project windows/Tests/labels-replay             # expected exit 0
```

The outer window is 600 × 880 at the Windows initial pose (zoom 16.05,
bearing −24°, pitch 52°). The fixture retains a 600 × 480 compact map-stage
sample and a separate 600 × 880 projection. The compact height is a test
input, not a measurement from the failed Windows window.

The camera geometry comes from the released Twinview pack
`621b274531a17fc099642a6f2ab25091a32cd9bbda49fa955d20278ed7150e01`,
projected in Chromium with the same camera library revision as the native
app. The 14:00 China Standard Time counts are 33/61/53/34 for 教1/2/3/4, taken
from period 6 of the public campus release `v5-r20261210230631643` (room-day
SHA-256 `405f5a4073408b83a21c142895a4161c17e7804a24a5a4d2afc0ba54452f7198`).
Only aggregates and projected points are committed.

The readback vector is **injected**, not captured from the failed Windows
machine. It replays the documented visible set (only 教2) as a late depth
sample. The legacy replay applies that depth filter and the old single
reserved rectangle; the new path calls the app's production placement helper.
Both assert that 教3 survives. The new path also checks that all four pins keep
the same positions when counts are unloaded, restored, or change digit count
and when the readback changes. A separate collision case checks that ordinary
labels and close/indoor occlusion have not been relaxed.

This is not a Windows UIA/WebView2 or Android emulator result. The release smoke
must still invoke the rendered 教3 label itself, never a substitute.

## Wrong-building guard

```sh
dotnet run --project windows/Tests/labels-replay -- --old-slots  # expected exit 1
dotnet run --project windows/Tests/labels-replay                 # expected exit 0
```

The 70° fixture keeps the same camera center, bearing, zoom, and counts.
It records the frontmost building at the centre, corners, and four edges of
each possible card. These are same-frame CPU picks from the pinned renderer
and public pack, not invented depth flags. Sizes are representative 57 × 25
and 66 × 30 DIP cards, not a claim of exact Windows font measurement. The
free-slot-only policy at 70° swaps 教3 and 教4. The ownership policy keeps
all four teaching names at 52° with the 57 × 25 card, and still keeps 教3
at 52° with the 66 × 30 card. At 70°, only 教1 has a safe slot in the
captured view. There is no special case for any building.

A shifted card requires this building at every probe. A centered card may
overhang empty ground but cannot cover a different visible building at a
probe. The runtime uses the native numeric entity picker in the same frame,
not asynchronous depth. It makes at most 64 probes per frame and prefers
omitting a card to using any unverified slot. The windowed performance and
UIA smoke still need Windows verification.
