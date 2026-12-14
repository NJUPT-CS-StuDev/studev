#requires -Version 7.0
# Build the pinned shared kernels and the Twinview panel bridge into kernels/.
[CmdletBinding()]
param(
    [string]$SearchPath = 'D:\code\github\hicancan\wasm-search',
    [string]$WayfindPath = 'D:\code\github\hicancan\wayfind',
    [string]$DocstreamPath = 'D:\code\github\hicancan\docstream',
    [string]$TwinviewPath = 'D:\code\github\hicancan\twinview',
    [string]$TwinviewCheckout
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../scripts/release/kernel-source.ps1')
$destination = Join-Path $PSScriptRoot 'kernels'
$dependencies = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json).dependencies
$wayfindRevision = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'wayfind.rev') -Raw).Trim()
if ($wayfindRevision -notmatch '^[a-f0-9]{40}$') { throw 'Windows must pin an immutable graph/2 Wayfind revision.' }
$kernels = @(
    @{ Path = $SearchPath; Name = 'wasm-search'; Package = 'wasm-search-native'; Library = 'wasm_search_native'; Namespace = 'StuDev.Kernels.Search' },
    @{ Path = $WayfindPath; Name = 'wayfind'; Package = 'wayfind-native'; Library = 'wayfind_native'; Namespace = 'StuDev.Kernels.Wayfind'; Revision = $wayfindRevision },
    @{ Path = $DocstreamPath; Name = 'docstream'; Package = 'docstream-native'; Library = 'docstream_native'; Namespace = 'StuDev.Kernels.Docstream' }
)
& 'C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\Tools\Launch-VsDevShell.ps1' -Arch amd64 -HostArch amd64 -SkipAutomaticLocation | Out-Null
# Built afresh: nothing from an earlier kernel stays to be packaged.
Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force (Join-Path $destination 'bindings') | Out-Null
foreach ($kernel in $kernels) {
    $ref = $kernel.Revision
    if (!$ref) {
        $release = [regex]::Match($dependencies.($kernel.Name), '/releases/download/(v[^/]+)/')
        if (-not $release.Success) { throw "Kernel must use an immutable release: $($kernel.Name)" }
        $ref = $release.Groups[1].Value
    }
    $repo = Get-KernelSource $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($kernel.Path) $ref
    Push-Location $repo
    try {
        & cargo build --locked --release --package $kernel.Package --target x86_64-pc-windows-msvc
        if ($LASTEXITCODE -ne 0) { throw "Windows kernel build failed: $repo" }
        $dll = Join-Path $repo "target\x86_64-pc-windows-msvc\release\$($kernel.Library).dll"
        $config = Join-Path $destination "$($kernel.Library).toml"
        Set-Content -LiteralPath $config -Value "[bindings.csharp]`nnamespace = `"$($kernel.Namespace)`"`ncdylib_name = `"$($kernel.Library)`"`n"
        & uniffi-bindgen-cs --library $dll --config $config --out-dir (Join-Path $destination 'bindings') --no-format
        if ($LASTEXITCODE -ne 0) { throw "C# binding generation failed: $repo" }
        Copy-Item -LiteralPath $dll -Destination $destination -Force
    } finally { Pop-Location }
}
if (!$TwinviewCheckout) {
    $refPath = Join-Path $PSScriptRoot 'twinview.rev'
    $locked = (Get-Content -LiteralPath $refPath -Raw).Trim()
    if ($locked -notmatch '^[a-f0-9]{40}$') { throw 'Windows must use an immutable Twinview revision.' }
    $TwinviewCheckout = Get-KernelSource $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($TwinviewPath) $locked
}
& (Join-Path $PSScriptRoot 'twinview-kernel.ps1') -RendererCheckout $TwinviewCheckout -Destination $destination
$schedule = Join-Path $PSScriptRoot '../schedule'
& cargo build --manifest-path "$schedule/Cargo.toml" --release --locked --target x86_64-pc-windows-msvc --target-dir "$schedule/target"
if ($LASTEXITCODE -ne 0) { throw 'Building the personal schedule reader failed' }
Copy-Item -LiteralPath "$schedule/target/x86_64-pc-windows-msvc/release/studev_schedule.dll" -Destination $destination -Force
Write-Host "The Windows kernels and their C# bindings are ready in $destination"
