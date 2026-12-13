# Native cutover rehearsal (not a release)

The default debug and signed builds still open the voxel /world/?embed=app.
The rehearsal opens the same /world/next/ page in both existing shells.
The native map and its links remain unchanged. This is not the M2 switch.

| Area | Existing gap | Candidate and remaining check |
| --- | --- | --- |
| Windows navigation | The override and top-level policy admit only the voxel route; all pages are checked for voxel isolation and JSPI. | A debug-only first-party/loopback choice uses an exact selected-document policy and a secure preview DOM check. Existing voxel requirements stay. |
| Android navigation | Debug origin can change but the path is fixed; both provider and page are gated on voxel isolation. | Debug-only next path; separate WebView storage profile, no voxel isolation exception for this page. No new bridge, profile sharing, or release URL change. |
| Back | The public preview's embedded back link goes to the old world; the shell permits only one document. | Hide that link only when embedded. Native Back and Map remain native. Preserve ordinary-browser back link. |
| Fullscreen / orientation | The shell already owns the presenter (Windows) and sensor landscape/immersive bars (Android). The next toolbar starts where the Android floating Map chip starts. | Keep shell ownership. Give Android's toolbar 104 CSS px on the left without shrinking the canvas. Verify both directions, cutouts, and Windows fullscreen with actual WebView focus. |
| Movement | Current public preview has coarse-pointer buttons, not a stick. | Fixed analog stick, radial dead zone, diagonal clamp, pointer capture, cancel/mode/visibility reset. Keyboard and drag-to-look remain. |

## Run both existing shells, with debug-only overrides

- Windows: set STUDEV_WORLD_PREVIEW_URL=https://studev.cn/world/next/ before launching the Debug app from this branch. It adds embed=app. Open World → Game, focus the canvas, walk with W and drag to look, switch Walk/Overview, and enter/exit fullscreen via the button and F11. Test F11 with the WebView focused. Move to Map and another tab, then return; confirm the previous presenter and content restore. Run policy tests with: dotnet run --project windows/Tests -- --world-document.
- Android: from android/, use ./gradlew installDebug -Pstudev.worldPreviewNext=true. The existing origin defaults to https://studev.cn; it sends embed=app&shell=android. Open World → Game, rotate both landscape ways, inspect the crop and toolbar vs the native Map chip. Drag the stick left and up; move the view with another finger. Re-enter after Map and after Android Back; in both cases confirm bars and orientation restore. Run WorldImmersionTest with the same debug flag.
- The live page is the baseline; it does not yet have the candidate stick, embedded back treatment, or toolbar inset. Repeat the shell checklist on a staged candidate HTTPS origin (Android debug origin option) or first-party preview/Windows loopback. Do not count live baseline arrows as candidate joystick evidence.

Browser-only reproduction: build against the pinned scene, serve the
result, then run node check-page.cjs BASE_URL OUTPUT_DIRECTORY
with PLAYWRIGHT_MODULE pointing to an installed Playwright Core and
CHROME_BIN to Chromium if required. SCREENSHOTS=1 saves screenshots.
No native window or device frame-rate acceptance is implied.

## Rehearsal evidence

- Public production HTML and scene manifest returned 200. Cloud Chromium
  used unmodified first-party HTTPS response bodies through a read-only
  relay (its direct network path failed). At 1280×800 and simulated touch
  800×360 the preview rendered with WebGL2, movement changed pose, both
  cameras worked and the embedded back link navigated to /world/. On touch,
  movement required the existing arrow buttons. The relay did not carry
  cross-origin campus data; this is not a check of the rest of StuDev.
- The built candidate rendered at 1280×800, 800×360 and 360×800. Keyboard
  moved in the desktop view; drag from centered dead zone moved in both
  touch orientations and cancel stopped it. The camera round trip, stick
  hiding in overview, embedded link suppression and unembedded back link
  passed. In the Android-marked views the first toolbar button moved to x=104
  at zero safe-area inset; the canvas stayed full size.
- 13 .NET URI checks, six Android/JVM JUnit tests and nine game-next tests.
  Neither platform's actual shell was run in this Linux cloud environment.
  Native fullscreen, F11 focus, Android orientation/cutout, system Back,
  and Android WebView touch are pending in-app checks. No frame rates
  measured or inferred.

### Scene startup and Retry

The shell does not treat secure HTML or a static canvas as playable. For
the Debug preview, both shells wait for a supported first pose reported
after the render callback and a dismissed page loading status. A page
failure or 30-second startup deadline leaves input disabled and offers
the shell's existing Retry. Superseded navigation or a discarded WebView
must not change the new entry's state. The voxel capability check stays
unchanged. This is a functional ready signal, not actual display
presentation or a performance measurement.

From this branch, serve the existing preview build locally and run
`node check-ready.cjs http://127.0.0.1:<port>` with the same
`PLAYWRIGHT_MODULE` and `CHROME_BIN` settings as above. The script extracts
both shipped probes and compares them, holds the manifest after main HTML
returns 200, returns 503, then restores assets and actually walks after a
fresh reload. Invalid poses and stale pose on explicit failure are also
checked. This runs in Chromium only; it does not exercise either native
timer or Retry button.

At in-app verification, use an authorized fixture that can withhold or
fail the manifest without taking down HTML. Observe the native loading
state, confirm movement cannot start, confirm explicit failure and the
timeout separately, then switch the fixture healthy and use the native
Retry. Leave the tab halfway through a second startup and re-enter;
a late failure must not hide the new playable scene. Do not inject faults
into production.

### One local fixture for Windows and Android

A shared hosted HTTPS preview is not required for a **local debug**
rehearsal. Use the same frozen dist on Windows (or the machine running the
Android emulator / connected ADB), with a verified HTML and manifest
lock. In PowerShell:

```powershell
$dist = 'C:\studev-preview\dist'
$mode = Join-Path $PWD 'world-recovery-mode.txt'
Set-Content -LiteralPath $mode -Value ok -Encoding ascii
$html = '<approved SHA-256 of world/next/index.html>'
$manifest = '<approved SHA-256 of world/next/assets/manifest.json>'
node .\scripts\world\native-cutover\recovery-origin.cjs $dist $mode $html $manifest 38960
```

The server binds to 127.0.0.1 only. It serves the exact built HTML, static
resources and manifest, sends no-store, and has no web control endpoint.
Run Windows with STUDEV_WORLD_PREVIEW_URL=http://127.0.0.1:38960/world/next/.
For an authorized Android emulator or development device, connect it to
the same machine and follow the [Android WebView localhost
guide](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server):
check existing mappings using adb -s SERIAL reverse --list, add only
adb -s SERIAL reverse tcp:38960 tcp:38960, then install the debug build
with -Pstudev.worldPreviewNext=true
-Pstudev.worldPreviewOrigin=http://localhost:38960. Remove only that mapping
afterward (adb -s SERIAL reverse --remove tcp:38960). Do not use an
emulator's raw host-IP alias or expose the server on your LAN. Both shells
still require a secure context; the local route and cleartext exception
are debug-only. No signature, profile sharing or production origin
change is needed.

Keep the server open and change the mode file from a second terminal:

- fail: the next manifest request returns 503; the same HTML still
  returns 200. Confirm the shell gives Retry, not input.
- hold: the next manifest request remains pending past the shell's
  30-second deadline. Confirm loading first and Retry at the deadline.
  A held request remains isolated from the next navigation.
- ok: use the shell's Retry, then confirm actual movement. Also leave
  and re-enter during a separate held load; after setting ok, a late
  response from the old WebView must not hide the fresh scene.

Run node --test scripts/world/native-cutover/recovery-origin.test.cjs for
the origin's isolation and recovery behavior. To drive the actual web
page through the fault sequence instead of Playwright request injection,
run check-ready.cjs against this origin with WORLD_RECOVERY_MODE_FILE
set to this fixture file. That verifies both shipped scripts in
Chromium, not the native Back, fullscreen, Retry or orientation behavior.
