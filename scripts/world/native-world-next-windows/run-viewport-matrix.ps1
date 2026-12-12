# Run only on an authorized, interactive Windows target; no deploy or app changes.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$BaseArchive,
    [Parameter(Mandatory)][string]$HeadArchive,
    [Parameter(Mandatory)][string]$Output,
    [string]$Cases='W1-webgl2,W1-webgpu,P4-webgl2,P4-webgpu',
    [ValidateRange(480,8192)][int]$ClientWidth=1440,
    [ValidateRange(360,8192)][int]$ClientHeight=900,
    [ValidateRange(1,10)][int]$Blocks=1,
    [string]$Sdk=(Join-Path $HOME '.nuget/packages/microsoft.web.webview2/1.0.3719.77')
)
$ErrorActionPreference='Stop'
if (-not [Environment]::UserInteractive -or -not [Environment]::Is64BitProcess -or
    [Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') { throw 'Interactive x64 STA desktop required.' }
if (Test-Path -LiteralPath $Output) { throw 'New output directory required.' }
$BaseArchive=(Resolve-Path -LiteralPath $BaseArchive).Path
$HeadArchive=(Resolve-Path -LiteralPath $HeadArchive).Path
$matrix=Join-Path $PSScriptRoot 'viewport-matrix.py'
$planJson=& python.exe $matrix plan $BaseArchive $HeadArchive $Cases $ClientWidth $ClientHeight $Blocks
if ($LASTEXITCODE -ne 0) { throw 'Viewport matrix preflight failed.' }
$plan=$planJson | Out-String | ConvertFrom-Json
$Output=[IO.Path]::GetFullPath($Output)
New-Item -ItemType Directory -Path $Output | Out-Null
$planJson | Set-Content -LiteralPath (Join-Path $Output 'plan.json') -Encoding UTF8
foreach ($case in $plan.runs) {
    $site=if ($case.layout -eq 'base') { $BaseArchive } else { $HeadArchive }
    $lock=$plan.archive.($case.layout)
    & (Join-Path $PSScriptRoot 'run.ps1') -SiteArchive $site -ArchiveSha256 $lock.sha256 `
        -ManifestSha256 $plan.manifest -WebSha $lock.web -PilotSha $plan.pilot -Cases $Cases `
        -Viewport $case.mode -ClientWidth $ClientWidth -ClientHeight $ClientHeight `
        -Output (Join-Path $Output $case.id) -Sdk $Sdk
}
$report=& python.exe $matrix report $Output
if ($LASTEXITCODE -ne 0) { throw 'Viewport matrix results failed validation; raw receipts retained.' }
$report | Set-Content -LiteralPath (Join-Path $Output 'viewport-report.json') -Encoding UTF8
