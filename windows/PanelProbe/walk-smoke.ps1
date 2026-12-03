#requires -Version 7.0
param(
    [Parameter(Mandatory)] [string]$Exe,
    [Parameter(Mandatory)] [string]$Campus,
    [Parameter(Mandatory)] [string]$Scenario,
    [Parameter(Mandatory)] [string]$Receipt
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../../scripts/smoke/windows-isolation.ps1')
if (![SmokeDesktop]::IsIsolated()) {
    if ($env:STUDEV_SMOKE_DESKTOP) { throw 'The check requires a separate non-input desktop.' }
    $parameters = @{ Exe = (Resolve-Path -LiteralPath $Exe).Path; Campus = (Resolve-Path -LiteralPath $Campus).Path
        Scenario = (Resolve-Path -LiteralPath $Scenario).Path; Receipt = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Receipt) }
    Invoke-OnSmokeDesktop $PSCommandPath $parameters (Split-Path -Parent $parameters.Receipt)
    return
}

if (Test-Path -LiteralPath $Receipt) { throw 'Use a fresh receipt path.' }
$command = [Diagnostics.ProcessStartInfo]::new($Exe)
foreach ($arg in '--walk', $Campus, $Scenario, $Receipt) { $command.ArgumentList.Add($arg) }
$p = [Diagnostics.Process]::Start($command)
try {
    if (!$p.WaitForExit(44000)) {
        $p.Kill()
        $null = $p.WaitForExit(3000)
        throw 'The owned WinUI walking panel did not finish in 44 seconds.'
    }
    if (!(Test-Path -LiteralPath $Receipt)) { throw "Walking probe didn't write a receipt (exit $($p.ExitCode))." }
    $result = Get-Content -LiteralPath $Receipt -Raw | ConvertFrom-Json
    if ($p.ExitCode -ne 0 -or $result.error) { throw ("The walking panel failed: " + ($result | ConvertTo-Json -Compress)) }
    if ($result.adapter -notlike 'Dx12:*' -or $result.firstFrameMs -le 0 -or !$result.routeEngaged -or !$result.floors -or $result.hardwareController) {
        throw 'The receipt did not demonstrate the expected physical support on DX12 using the injected inputs.'
    }
    $result | ConvertTo-Json -Depth 12 -Compress
} finally { $p.Dispose() }
