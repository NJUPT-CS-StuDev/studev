# South Gate overview early-return follow-up

Candidate `b779eff09419d3a46cb4ce38c4149832546ca118` versus `911b245`.
Same v0.2.1 manifest, SHA-256
`cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be`.
This replays the original South Gate scheduler counterexample, not the
runtime author's Meiyuan route.

Using the same eye, orientation and three walk / two overview ticks,
hold the two overview-only responses for `terrain/-1_0.json` and
`terrain/-2_0.json`. On the first walking tick, `911b245` starts no
requests; `b779eff` aborts both and immediately starts `bookshop.glb`
and `library-sw.glb`. Pending stays within two. Forcing the two
canceled responses to resolve afterward does not attach either mesh,
create a failure, or mark the stream terminal. Re-entered overview
then reached 239 unique attachments including 38 tree tiles, zero
pending/failed, no atlas request; the next return retained them.
These are scheduler results, not a browser frame or hardware timing.

```sh
node scripts/world/native-m2-cutover/replay-overview-preempt-fix.mjs /path/to/v0.2.1-manifest.json
```

Requires Node 24 and locally available source blobs for both revisions.
In separate cloud Chromium 149 / software WebGL2, P17's existing
`world-next-overview-preempt.mjs` also passed with the official asset
pack and the exact candidate runtime bundled into a minimal local page
shell. At Meiyuan both real held requests were aborted; before letting
them finish, the browser requested `blocks/4_8.json` and
`blocks/3_7.json`. Real W input then moved 0.1303 m, with no reported
runtime errors. The local fixture is not a full Astro production build,
the public deployment, or a native WebView.

The existing candidate suite independently passed 34/34 in eight
files; both browser smoke scripts also passed syntax checks. The
frozen native-shell ref remained `c8df02d`. No deployment or
physical-device performance certification is implied.

The separate South Gate WebGL2 full-overview exercise on that same
minimal local shell is incomplete. At 800×550 the software run hit the
coarse-response deadline. At 480×330 W moved 0.3917 m and the page
entered geometry overview; all coarse asset responses completed, but
the subsequent 30-second wait for a drained, nonterminal stream timed
out. Full browser fill, a new walking frame after a **fully filled**
overview, and return input at that start were not verified in this
run. No physical timing inference or failure attribution is made.
