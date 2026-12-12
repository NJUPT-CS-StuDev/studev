param([string]$Base = '3f9babee07aec774c01a3647af9502132905a8fb')
# Run on Linux with pwsh, git and cc. Only a child test process sees the fake user32 library.
$ErrorActionPreference = 'Stop'
if (!$IsLinux) { throw 'This mock is Linux-only; use resize-smoke.ps1 on Windows.' }
$repo = Resolve-Path (Join-Path $PSScriptRoot '../..')
if (!$env:STUDEV_TEST_USER32) {
    $temp = Join-Path ([IO.Path]::GetTempPath()) ("studev-resize-" + [guid]::NewGuid())
    New-Item -ItemType Directory $temp | Out-Null
    try {
        & cc -shared -fPIC (Join-Path $PSScriptRoot 'resize-interop.c') -o (Join-Path $temp 'libuser32.dll.so')
        if ($LASTEXITCODE -ne 0) { throw 'Cannot compile the isolated user32 fixture.' }
        $env:STUDEV_TEST_USER32 = $temp
        $saved = $env:LD_LIBRARY_PATH
        $env:LD_LIBRARY_PATH = "$temp"
        & (Get-Process -Id $PID).Path -NoProfile -File $PSCommandPath -Base $Base
        if ($LASTEXITCODE -ne 0) { throw "Resize interop replay failed ($LASTEXITCODE)." }
    } finally {
        Remove-Item env:STUDEV_TEST_USER32 -ErrorAction SilentlyContinue
        $env:LD_LIBRARY_PATH = $saved
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
    return
}
$old = (& git -C $repo show "${Base}:scripts/smoke/windows.ps1") -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Cannot read the frozen pre-fix smoke source.' }
$shim = [regex]::Match($old, '(?s)public static class Owned \{.*?
\}(?=\s*
"@)').Value
if (!$shim) { throw 'The old Owned class was not found.' }
Add-Type -TypeDefinition ("using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;" +
    ($shim -replace 'public static class Owned', 'public static class LegacyOwned'))
Add-Type -Path (Join-Path $repo 'scripts/smoke/windows-owned.cs')
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Fixture {
  [DllImport("user32.dll")] public static extern void Init(int mode);
  [DllImport("user32.dll")] public static extern int Context();
  [DllImport("user32.dll")] public static extern int Requests();
  [DllImport("user32.dll")] public static extern int Flags();
}
"@
foreach ($i in 1,7) {
  [Fixture]::Init($i)
  try { [LegacyOwned]::ResizeForTest([IntPtr]1, 600, 880); throw 'legacy false positive' }
  catch [InvalidOperationException] { if ($_.Exception.Message -notmatch 'the owned test window did not reach') { throw }; "legacy $i : $($_.Exception.Message)" }
}
foreach ($i in 1,2,3,4,5,6,7) {
  [Fixture]::Init($i)
  try {
    $msg=[Owned]::ResizeForTest([IntPtr]1, 42, 600, 880)
    $r=[Owned]::CaptureBounds([IntPtr]1,42)
    if($i -in @(4,5,6)){throw 'false pass'}
    if($i -in @(2,3) -and [Fixture]::Requests() -lt 2){throw 'did not correct wrong size'}
    $dpi = if($i -eq 3){144}else{120}
    if(($r.Right-$r.Left) -ne 600*$dpi/96 -or ($r.Bottom-$r.Top) -ne 880*$dpi/96){throw 'capture size fail'}
    if([Fixture]::Flags() -ne 0x4416){throw 'wrong flags'}
    "new $i : $msg"
  } catch {
    $expected=@{4='lost the owned';5='cannot resize the owned';6='requested 750x1100px, observed 749x1100px'}
    if(!$expected[$i] -or $_.Exception.Message -notmatch $expected[$i]){throw}
    if($i -eq 4 -and [Fixture]::Requests() -ne 0){throw 'touched another window'}
    "new $i : rejected as expected: $($_.Exception.Message)"
  }
  if([Fixture]::Context() -ne -2){throw 'DPI not restored'}
}
