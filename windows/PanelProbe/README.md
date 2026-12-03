# Twinview Windows presentation check

This probe runs the same NativeAOT-compatible managed binding as StuDev
on a separate non-input desktop. It does not alter the app layout or
select the renderer in the shipping application.

```powershell
pwsh windows/twinview-kernel.ps1 -RendererCheckout <twinview-source-checkout>
$dll = (Resolve-Path windows/kernels/twinview_native.dll).Path
dotnet build windows/PanelProbe/StuDev.PanelProbe.csproj -c Release -p:Platform=x64 "-p:TwinviewNativeDll=$dll"
# Pass the built probe executable, a verified v2 pack directory, and a camera fixture.
pwsh windows/PanelProbe/smoke.ps1 -Exe <StuDev.PanelProbe.exe> -PackDirectory <pack> -Camera <camera.json> -Receipt <check.json>
```

The receipt records a submitted zero-detail first frame, progressive detail,
a subsequent resize, successful time update, and a canonical building hit.
It is not a test of the full application, human-visible frame latency,
production routing or indoor overlays, or installer size.

For an opt-in walking check, give the same executable the directory containing
the canonical entities, model, network and `twin/` assets. The scenario JSON
contains `initialPosition` as WGS84 longitude/latitude, `route` with the
actual Wayfind `path`, `building` and `destination`, and `committedFloors`
with the expected support ending at its last floor. The frozen route must
start outdoors on dry support. An optional `inputPosition` gives a separate
dry starting point for the movement checks.

```powershell
pwsh windows/PanelProbe/walk-smoke.ps1 -Exe <StuDev.PanelProbe.exe> -Campus <campus> -Scenario <scenario.json> -Receipt <walking.json>
```

This verifies continuous eye height and reversal, injected normalized W and
controller-axis samples, and a recorded canonical floor transition on DX12.
It does not exercise a physical controller, prove room arrival, or replace
the full StuDev UI smoke.
