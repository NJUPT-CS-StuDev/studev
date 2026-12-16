# Shared campus rules

Web, Android and Windows replay the same examples from a released campus.
[`generate.ts`](generate.ts) calls the Web bindings, including the Rust queries, and records the results in
[`golden.json`](golden.json). These include class timetables, last lessons,
holidays, rooms, opening hours, recommendations, exam alerts and local edits.

[`navigation.ts`](navigation.ts) also runs the website's installed routing
kernel against the current Xianlin network. Android instrumentation and Windows
replay its journeys, floor transitions, directions and speech through their native
kernels. The traces are local build inputs in `node_modules/.cache/parity`.
Their graph digest must match the data shipped to each client.

The generator reads the same packaged academic year as the application. Android
and Windows use the installed data pointer to locate the teaching files. An edit
to a notice can change the published directory without changing any expected
schedule, route or search result. A change to an expected answer still needs
an independent comparison with the previous result.

After installing dependencies and building the native kernels, run from the root
with an Android emulator or device attached. Compare `golden.json` against the last verified release. A regenerated value alone cannot prove its own correctness.

```powershell
npm run core
npm run data:pull
npm run golden
npm run test:campus
./android/gradlew.bat -p android testDebugUnitTest connectedDebugAndroidTest
dotnet run --project windows/Tests -c Release
```
