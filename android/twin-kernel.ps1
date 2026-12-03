#requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$RendererPath,
    [string]$Python = 'python',
    [ValidateSet('arm64-v8a','x86_64')][string[]]$Abi
)
$ErrorActionPreference = 'Stop'
$pin = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'twinview.rev') -Raw).Trim()
if ($pin -cnotmatch '^[0-9a-f]{40}$') { throw 'Twinview must use a full commit ID.' }
$actual = & git -C $RendererPath rev-parse --verify HEAD
if ($LASTEXITCODE -ne 0 -or $actual -cne $pin) { throw "Twinview checkout must be at $pin." }
& git -C $RendererPath diff --quiet HEAD --
if ($LASTEXITCODE -ne 0) { throw 'Build the Android host from a clean Twinview checkout.' }

$builder = Join-Path $RendererPath 'android/host/build.py'
if (-not (Test-Path -LiteralPath $builder)) { throw "No embedded Android renderer at $builder" }
$destination = Join-Path $PSScriptRoot 'kernels/twin'
$receipt = Join-Path $destination 'REVISION'
Remove-Item -LiteralPath $receipt -Force -ErrorAction SilentlyContinue
$arguments = @($builder, '--out', $destination)
foreach ($arch in $Abi) { $arguments += @('--abi', $arch) }
if (Get-Command $Python -ErrorAction SilentlyContinue) {
    & $Python @arguments
} elseif ($Python -eq 'python' -and (Get-Command uv -ErrorAction SilentlyContinue)) {
    & uv run --no-project python @arguments
} else {
    throw "Python was not found. Pass -Python with the path to the interpreter."
}
if ($LASTEXITCODE -ne 0) { throw "Campus renderer build failed ($LASTEXITCODE)" }
# A partial cross-build is useful for development, but cannot satisfy the APK build.
if (!$Abi -or (@($Abi | Sort-Object -Unique).Count -eq 2)) {
    Set-Content -LiteralPath $receipt -Value $pin -Encoding ascii
}
