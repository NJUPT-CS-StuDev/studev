# Shared campus rules

Web, Android and Windows replay the same examples from a released campus.
[`generate.ts`](generate.ts) records the TypeScript answers in
[`golden.json`](golden.json). These include class timetables, last lessons,
holidays, rooms, opening hours, recommendations, exam alerts and local edits.

[`navigation.ts`](navigation.ts) also runs the website's installed routing
kernel against the current Xianlin network. Android instrumentation and Windows
replay its journeys, floor transitions, directions and speech through their native
kernels. The traces are local build inputs in `node_modules/.cache/parity`.
Their graph digest must match the data shipped to each client.

After installing dependencies and building the native kernels, run from the root
with an Android emulator or device attached. Review the changes to `golden.json`.

```powershell
npm run data:pull
npm run golden
npm run test:campus
./android/gradlew.bat -p android testDebugUnitTest connectedDebugAndroidTest
dotnet run --project windows/Tests -c Release
```
