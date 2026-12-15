# studev Android

The native client provides campus services: 课表 / 地图 / 搜索 / 我的.
The web client also contains the student-development-center portal. Both read
one campus data contract and use the same generic search and routing kernels.

## Build and release

Use PowerShell 7. Set JDK and SDK only in the build process:

```powershell
$env:JAVA_HOME = 'D:\Dev\java\jdk-21.0.13+9'
$env:ANDROID_HOME = 'D:\Dev\Android\Sdk'
npm ci
npm run digest
pwsh android/kernels.ps1
$twinview = '<path-to-twinview-checkout>'
git -C $twinview checkout --detach ((Get-Content android/twinview.rev -Raw).Trim())
pwsh android/twin-kernel.ps1 -RendererPath $twinview
cd android
.\gradlew.bat assembleDebug testDebugUnitTest lint
```

`product.json` supplies the product version, Android application ID, versionCode, minimum SDK, site origin,
campus time zone and initial map presentation to Gradle, the web and release
scripts. `design/tokens.json` generates Compose colors and launch resources.
Campus data and native binaries are generated and ignored. The Android map uses the published twin scene, not the older tile, font and 3D model assets.
Missing inputs produce build errors. `kernels.ps1` uses the wasm-search and
wayfind and docstream checkouts' Android builds and copies their libraries and
bindings into `android/kernels/`; `-SearchPath` and `-WayfindPath` select other
checkouts. Build Twinview last: the local script checks the clean checkout against
`android/twinview.rev`, and `android/kernels-ci.sh` fetches that same commit and
builds both ABIs. Android also pins the level-aware Wayfind kernel in
`android/wayfind.rev`; Gradle requires both matching build receipts.

The release APK carries a baseline profile: the code StuDev runs when it starts
and opens its tabs, compiled ahead of time on installation. After a change to startup or navigation,
regenerate it with a device or emulator attached:
`.\gradlew.bat :app:generateReleaseBaselineProfile`; the result lands in
`app/src/release/generated/baselineProfiles/` and is committed.
`:baselineprofile:connectedBenchmarkReleaseAndroidTest` measures cold start with
and without it.

Debug supports arm64 and x86_64; release is arm64 only. The normal map uses the
Twinview Vulkan presenter in a retained SurfaceView. All map data must come from
the Android v5 release entry with matching search, `wayfind-graph/2` and
checksummed `njupt-twin/2` data. The map carries only `entities.json`,
`model.json`, `network.json`, `twin/manifest.json` and `twin/twin.pack`.
It never follows an older entry advertised in global update metadata.
When offline, it opens the last validated v5 cache or the app's bundled v5;
the former edition is neither read nor changed.
The original controls supply time, room availability, floors and route data to
the presenter. Its build output stays under `android/kernels/twin`.

For a local build from an unpublished campus snapshot, pass
`-Pstudev.campusManifest=<release.json>` and
`-Pstudev.campusRoot=<directory-containing-the-version>`. This is a build-time
choice, not a debug activity or a fallback data source in the installed app.

From a clean commit run `npm run release -- prepare` on the Windows build host.
This signs the APK and tests the same file on the designated emulator. Once
that commit has passed main CI, `npm run release -- publish` distributes the
tested artifacts. The Windows feed and historical cleanup are separate
[release steps](../6.0.0.md#正式交付的先后约束). Signing keys and credentials
stay in external private storage. A direct `assembleRelease` without signing
properties creates a debug-signed build, not an update. Increase versionCode for
each release and retain the signing certificate. From 6.0.0 the application ID
and Kotlin namespace are both `cn.studev`. App updates are independent of campus
data. Only a higher build for this installation ID in `/app-release.json`
requires an update. The last confirmed requirement survives a network outage.
The installation action opens `/download/` in the browser.

## Data and feature ownership

The main, test and device-test source trees follow `kotlin/cn/studev/`. The app ID and Kotlin namespace are `cn.studev`. `world` is what every entry
shares: the person's line along time (`CampusLine`), names, rooms and the campus
clock. `timetable`, `map`, `search` and `me` are the entries. `navigation`,
`device` (calendar, reminders, background refresh), `widget` and `location` are what
only a phone has. `account` is the club platform's client, `data` reads releases,
`app` is the shell and its styling.

The APK carries the campus map, teaching, labs, exams and change history for every class.
Each record appears once. The packaging task writes byte ranges in release order next to
the shared JSON arrays. A class lookup decodes just those rows and the corresponding
teaching groups. An online release supplies the same records as class files.
Room days, online class files and further search shards load on demand into
`files/campus-v5/`. Its active release and files are separate from the former
`files/campus/`, which remains untouched for rollback. Each reader owns one
immutable release; it never mixes shards from another release. Writes validate paths and JSON and replace
files atomically. Startup uses local data first. Release discovery reads the
site's embedded contract; activation checks indexes and the selected class
before replacing the saved release. A constrained worker checks for updates.
The bundled map, style and route graph remain available offline.

All campus dates and opening hours use the product time zone. The saved class
is shared by timetable, exams, calendar, reminders, home and widgets. Every
published room links to its packaged map target. Search ranking and route
answers come from the kernels; clients do not manufacture or rank answers.
Provider maps are comparison layers; the base map is the released campus space.

Deep links use the current public web URLs under `/map/` and `/search/`.
`/map/?nav=` opens the route to a place and is used by reminders and widgets. Class, week, search query,
building, date, period and campus parameters select their corresponding screens.
Sharing and cold/warm launches use the same URLs. Back dismisses overlays and
map selections before returning to the root tab.

`device` writes only studev's own local calendars. Stable event IDs let a resync
update events in place and remove obsolete rows; switching one off removes only
that calendar. Reminders keep a rolling seven-day schedule with AlarmManager where
allowed and WorkManager otherwise. Calendar, reminders and widgets all read
`CampusLine`, the same line the timetable draws. Permissions are requested at the
point of use. No server push or Google services are required.

Widgets show the rest of today, or tomorrow once today is done. Boundary work and
periodic maintenance refresh them without background GPS.

Navigation uses one process session and shared GPS/network source. The planner
supports walking/cycling, endpoint search, swapping and stair avoidance. Route
alternatives, maneuvers, matching, rerouting and arrival come from wayfind.
Live navigation uses a foreground service, notification, wake lock and Chinese
TTS. Exit stops the session; a killed process does not restart a stale trip.

## Accounts

The account surface supports student registration, login, profile editing,
password changes, TOTP enrollment/recovery and a shared web/Android device list.
Both clients call the same identity endpoints; see server/README.md.
Only credentials differ: HttpOnly cookies on web, Keystore-encrypted bearer
credentials on Android. Registration creates role user; roles admin/owner
control staff visibility and management on the server.

For local account work, run `node android/tooling/platform-fixture.mjs`, build debug
with `'-Pstudev.platformHost=http://127.0.0.1:4319'` and reverse port 4319. The
fixture serves the real platform handler over memory and never touches production.

## Device verification

Always use `adb -s`, and prefer a connected phone. Change only studev on the
owner's phone; never fake its GPS or alter device-wide settings. Unit tests in
`app/src/test` run against the real digested package.

Debug-only navigation simulation drives the actual Navigator and map layer; it
never registers a mock GPS provider. Export a route from the planner and replay
it through the emulator with `pwsh android/tooling/replay.ps1 -Device emulator-5554`.
The script rejects phone serials. Simulation is not evidence of real GPS accuracy.

For local data tests, run `node android/tooling/data-fixture.mjs`. It serves the
real digested shards and exposes the selected release through a campus page and
constants module, exactly as production discovery does. Build debug with
`'-Pstudev.dataHost=http://127.0.0.1:18764'` and use
`adb -s <serial> reverse tcp:18764 tcp:18764`. Only debug permits HTTP.
Remove reverse forwarding after testing.
`-Pstudev.bundleAllData=true` measures the full-data APK size; normal builds use
the minimal bundle. No production release or data is changed by these fixtures.

## Verify the embedded map

Install a normal debug APK on a dedicated emulator or device. Open 地图
from the app's own tabs and check rendered geometry before exercising the
existing controls:

```powershell
adb -s <emulator-serial> install -r app/build/outputs/apk/debug/app-debug.apk
adb -s <emulator-serial> shell am start -n cn.studev.debug/cn.studev.MainActivity
adb -s <emulator-serial> logcat -d -s CampusMap
```

The debug log's `First native frame` reports presentation submission, not
display scan-out. Capture the live map to verify a visible frame, then test
drag, pinch/rotate, two-finger pitch, a building tap, a floor and a room,
a route, and the time control. No smoke activity or camera fixture is
bundled in either build variant.
