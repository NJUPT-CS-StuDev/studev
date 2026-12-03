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
