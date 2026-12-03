#requires -Version 7.0
param(
    [Parameter(Mandatory)][string]$RendererPath,
    [string]$Python = 'python',
    [ValidateSet('arm64-v8a','x86_64')][string[]]$Abi
)
$ErrorActionPreference = 'Stop'
$builder = Join-Path $RendererPath 'lab/wgpu/android/host/build.py'
if (-not (Test-Path -LiteralPath $builder)) { throw "No embedded Android renderer at $builder" }
$arguments = @($builder, '--out', (Join-Path $PSScriptRoot 'kernels/twin'))
foreach ($arch in $Abi) { $arguments += @('--abi', $arch) }
if (Get-Command $Python -ErrorAction SilentlyContinue) {
    & $Python @arguments
} elseif ($Python -eq 'python' -and (Get-Command uv -ErrorAction SilentlyContinue)) {
    & uv run --no-project python @arguments
} else {
    throw "Python was not found. Pass -Python with the path to the interpreter."
}
if ($LASTEXITCODE -ne 0) { throw "Campus renderer build failed ($LASTEXITCODE)" }
