# 60 Hz walking physics

The walking controller and Rapier share a fixed 1/60-second step. A draw
frame admits up to 50 ms, as before, and therefore runs zero to three
substeps. The clock carries only a fraction of one step. Time beyond
50 ms is discarded immediately, not stored or caught up; a long stall
can therefore slow world movement in real time, but cannot build a
physics backlog or cause a giant move on the next frame. Entering or
leaving overview clears the fraction. Frames still draw and stream
normally even if physics runs zero steps. Each substep independently
checks terrain and no-walk boundaries before and after character sliding.

The production candidate does not touch the asset lock or add a query
parameter or a second controller path. Regress it first with the same
published v0.2.1 on the current main and on the candidate, then test the
frozen teaching package separately.

```sh
npm run typecheck
npm run test:campus
WORLD_NEXT_DIST=/path/to/candidate/dist \
WORLD_NEXT_BASE_DIST=/path/to/main/dist \
WORLD_NEXT_EVIDENCE=/path/to/receipts \
CHROME_BIN=/path/to/chrome-headless-shell \
node scripts/smoke/world-next-walk-clock.mjs
```

The browser script refuses a different manifest or ground hash, uses
trusted key input, and checks the documented library spawn against the
published pack, the 36 risers and a down/up stair walk, the basin with
the gate mesh held and then loaded, and switching to overview and back.
The performance section alternates main/candidate order and keeps the
same Chromium, software backend, 640×400 viewport and release assets.
It samples RAF intervals while walking after initial streaming settles,
including rendering and scheduling (not a GPU present timestamp).
Report frame interval P50/P95 and sample variation, not native FPS or
hardware sign-off. Use `WORLD_NEXT_SCOPE=walk` for only functional
checks, `WORLD_NEXT_SCOPE=perf` for the timing sample, and
`WORLD_NEXT_BACKEND=webgpu` for the other software backend.
