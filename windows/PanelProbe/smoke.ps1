#requires -Version 7.0
param(
    [Parameter(Mandatory)] [string]$Exe,
    [Parameter(Mandatory)] [string]$PackDirectory,
    [Parameter(Mandatory)] [string]$Camera,
    [Parameter(Mandatory)] [string]$Receipt
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../../scripts/smoke/windows-isolation.ps1')
if (![SmokeDesktop]::IsIsolated()) {
    if ($env:STUDEV_SMOKE_DESKTOP) { throw 'The check requires a separate non-input desktop.' }
    $parameters = @{ Exe = (Resolve-Path -LiteralPath $Exe).Path; PackDirectory = (Resolve-Path -LiteralPath $PackDirectory).Path
        Camera = (Resolve-Path -LiteralPath $Camera).Path; Receipt = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Receipt) }
    Invoke-OnSmokeDesktop $PSCommandPath $parameters (Split-Path -Parent $parameters.Receipt)
    return
}

if (Test-Path -LiteralPath $Receipt) { throw 'Use a fresh receipt path.' }
$command = [Diagnostics.ProcessStartInfo]::new($Exe)
foreach ($arg in $PackDirectory, $Camera, $Receipt) { $command.ArgumentList.Add($arg) }
$p = [Diagnostics.Process]::Start($command)
try {
    if (!$p.WaitForExit(35000)) {
        $p.Kill()
        $null = $p.WaitForExit(3000)
        throw 'The owned WinUI panel did not finish in 35 seconds.'
    }
    if (!(Test-Path -LiteralPath $Receipt)) { throw "WinUI probe did not write a receipt (exit $($p.ExitCode))." }
    $text = Get-Content -LiteralPath $Receipt -Raw
    $result = $text | ConvertFrom-Json
    if ($p.ExitCode -ne 0 -or $result.error) { throw "WinUI panel failed: $text" }
    if ($result.adapter -notlike 'Dx12:*' -or $result.eagerChunks -ne 0 -or $result.loadedChunks -lt 3 -or $result.frames -lt 10) {
        throw "WinUI panel receipt did not demonstrate progressive DX12 presentation: $text"
    }
    $text
} finally { $p.Dispose() }
