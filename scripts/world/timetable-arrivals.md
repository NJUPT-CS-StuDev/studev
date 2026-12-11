# Academic timetable arrivals

The event detail sheet keeps its existing map preview and route actions. A separate game action may appear only if the event carries an exact academic room ID and the active game's verified arrival index approves that same ID. The visible location can be free text: it is never normalized into an ID. A rejection or missing index leaves map behavior alone. The home timetable does not prefetch the engine or world. Scheduled runs and personal tasks are outside this increment.

To measure the **bundled public campus snapshot**, after synchronizing campus data and staging pinned world assets, run:

```sh
node scripts/world/timetable-coverage.mjs
```

The audit counts source rows, not individual students, class groups or repeated calendar occurrences. On campus snapshot `v5-r20261210230631643`, term `2026-2027-1`, with `world-v1.0.0` and staged arrival index `f1753204`:

| Academic source | Rows | With room ID | Distinct IDs | Exact approved rows |
| --- | ---: | ---: | ---: | ---: |
| Teaching meetings | 4,265 | 3,920 | 215 | 0 |
| Lab sittings | 2,110 | 5 | 2 | 0 |
| Exam sittings | 530 | 530 | 97 | 0 |

The three sets contain 218 distinct IDs in total. None match the 60 approved game arrivals. **This is dormant wiring, not classroom teleport coverage.**

The prerequisite for a real positive is a reviewed binding from a published academic ID to the exact room-side destination in the matching world release: the correct floor, a supported landing cell and clear standing space. Where the timetable lacks a stable ID, the academic data producer must first supply one. Current world staging handles outdoor categories only: adding an indoor WGS84 label is insufficient. The map and world owners must agree on an authored binding and its validation before staging any indoor arrival. Do not broaden the outdoor allowlist, derive a room from free text or substitute a building, gate or parking lot. Confirm the first positive with a real public event, its exact link and an observed in-game arrival before calling the feature available.
