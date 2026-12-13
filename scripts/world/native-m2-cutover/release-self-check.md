# Release evidence: formal entry versus preview

Source: StuDev `ca7e73b3af085dca8b068292289b54b7c74bf9d0` (remote
main at inspection). This is a read-only check of the existing release
evidence. It does not change the deployment workflow or release criteria.

## What each check covers

| Existing check | What it verifies | What it does not verify |
| --- | --- | --- |
| Deploy workflow: build, typecheck, campus/platform/site tests | The built snapshot. `test:site` includes the legacy game/map links and shell, preview hiddenness, cache and isolation configuration. | It does not run `scripts/smoke/world-next-production.mjs` or read the public edge after deploy. |
| `deployment-id.mjs` and `/deployment.txt` | The digest of the upload's inputs; used to skip an identical deployment. | Reading the marker alone does not sample route bodies, the served scene manifest or a successfully initialized renderer. |
| Deploy CLI success / late CLI error fallback | CLI exit success ends the step. If the CLI prints success but exits nonzero, the fallback polls only HTTP 200 for `/app-release.json` and the built homepage's first script. | Neither branch reads either world entry or the scene manifest. |
| `world-next-production.mjs` (standalone) | Local built preview: hashes and lengths of context/chunks/models relative to that build's manifest, hidden navigation, three old isolation policies, live backend attribute and W displacement of at least 5 cm on `/world/next/`. | Loopback, no service worker or public edge, no expected release manifest digest argument. Formal `/world/` only gets status and header assertions here, not renderer or walking assertions. |
| `Wait-PublishedApp` in `scripts/release/release.ps1` | Expected Android release version and code, plus public rooms and knowledge availability, before Windows feed publication. | Does not verify either world renderer, the preview manifest, or the formal same-page cutover. |

## Observed counterexample

Anonymous public readback, 2026-12-13 15:43:53 China time. The two
fallback-type responses (app metadata and the script selected from the
**served homepage**) both returned 200. This demonstrates the scope of
the predicates; it does not assert that a workflow took its fallback or
that the served homepage script was the pending build's exact script.

- `/deployment.txt` returned
  `62661ebea4340310e70f74d24dc99ca5bb177745f82207f9805d69d48ddc7975`.
  It was read, not independently compared to a locally rebuilt site.
- `/world/` returned 200 and `data-world-engine`. The legacy
  isolation triple was intact: COOP `same-origin`, COEP
  `require-corp`, DIP `isolate-and-require-corp`.
- `/world/next/` returned 200 and `data-world-next`, with `noindex`
  and none of the old isolation headers. This is an HTML identity check,
  not proof of successful rendering.
- The decoded body of `/world/next/assets/manifest.json` returned 200
  and SHA-256
  `4f5cf3c4783d8acdb3ba1ced738ed12554e3a24693f818e08a798e5e6e9249fb`:
  v0.2.0, six models and 196 chunks, no separate tree tiles. This
  differs from the v0.2.1 candidate's expected manifest
  `cc5a9c09f4135ca2760b22f21086558a44016c75fcc9e1f8f369b24dc75166be`.
  The latter is a **manifest** hash, not the release archive hash.

Both entries were healthy for the observed configuration, but not the
same renderer and not evidence of v0.2.1 on the public edge. This is
not an incident or an assertion about deployment status after the read.

## Handoff

For the v0.2.1 **preview** receipt, save the deployment marker and exact
manifest body digest from the same public readback, keep the old
`/world/` isolation and renderer intact, then check the fixed South
Gate camera plus real movement from a public start and the selected
browser backend. The fixed camera is for comparison, not movement or
independent blind scoring. Save the actual response and readiness
evidence; report a different digest as a different served generation.

For the formal **M2** receipt use the same procedure on the actual
`/world/` destination (record final URL and manifest request, do not
assume the preview URL), verify same-world first-person/overview
transitions and a real input-to-displacement sequence, then use the
existing intent/cache/legacy-request checklist. Keep actual native-shell
and hardware acceptance separate. No release, native-shell change,
live browser walk or performance sign-off was performed here.
