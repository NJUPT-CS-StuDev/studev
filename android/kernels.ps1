#requires -Version 7.0
[CmdletBinding()]
param(
    [string]$SearchPath = 'D:\code\github\hicancan\wasm-search',
    [string]$WayfindPath = 'D:\code\github\hicancan\wayfind',
    [string]$DocstreamPath = 'D:\code\github\hicancan\docstream',
    [string]$TwinviewPath = 'D:\code\github\hicancan\twinview'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../scripts/release/kernel-source.ps1')
$destination = Join-Path $PSScriptRoot 'kernels'
$dependencies = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Raw | ConvertFrom-Json).dependencies
$kernels = @(
    @{ Path = $SearchPath; Name = 'wasm-search'; Package = 'wasm-search-native'; Library = 'wasm_search_native' },
    @{ Path = $WayfindPath; Name = 'wayfind'; Package = 'wayfind-native'; Library = 'wayfind_native' },
    @{ Path = $DocstreamPath; Name = 'docstream'; Package = 'docstream-native'; Library = 'docstream_native' }
)
# Built afresh: nothing from an earlier kernel stays to be packaged.
if (Test-Path -LiteralPath $destination) {
    $old = Get-Item -LiteralPath $destination -Force
    if ($old.LinkType -or $old.FullName -ne [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'kernels'))) {
        throw "Unexpected generated kernel directory: $destination"
    }
    Remove-Item -LiteralPath $old.FullName -Recurse -Force
}
foreach ($kernel in $kernels) {
    $release = [regex]::Match($dependencies.($kernel.Name), '/releases/download/(v[^/]+)/')
    if (-not $release.Success) { throw "Kernel must use an immutable release: $($kernel.Name)" }
    $path = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($kernel.Path)
    $required = $release.Groups[1].Value
    if ($kernel.Name -eq 'wayfind') {
        $required = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'wayfind.rev') -Raw).Trim()
        if ($required -cnotmatch '^[0-9a-f]{40}$') { throw 'Wayfind must use a full commit ID.' }
        git -C $path cat-file -e "$required^{commit}" 2>$null
        if ($LASTEXITCODE -ne 0) {
            git -C $path fetch --no-tags https://github.com/hicancan/wayfind.git $required
            if ($LASTEXITCODE -ne 0) { throw "Could not fetch the pinned Android Wayfind $required." }
        }
    }
    $repo = Get-KernelSource $path $required
    $script = Join-Path $repo 'native/build.ps1'
    if (-not (Test-Path -LiteralPath $script)) { throw "Native kernel checkout missing: $script" }
    & $script
    if ($LASTEXITCODE -ne 0) { throw "Kernel build failed: $repo ($LASTEXITCODE)" }

    # The repositories also support JVM consumers. Generate Android bindings with
    # the JNA cleaner at our API 26 floor, without modifying either checkout.
    New-Item -ItemType Directory -Force $destination | Out-Null
    $config = Join-Path $destination "$($kernel.Library).toml"
    $baseConfig = (Get-Content -LiteralPath (Join-Path $repo 'native/uniffi.toml') -Raw).Replace('[bindings.kotlin]', '[defaults.bindings.kotlin]')
    Set-Content -LiteralPath $config -Value ($baseConfig + "`nandroid = true`nandroid_cleaner = false`ndisable_java_cleaner = true`n")
    Push-Location $repo
    try {
        & cargo run --locked --release --package $kernel.Package --features bindgen --bin uniffi-bindgen -- generate `
            (Join-Path $repo "native/build/jniLibs/arm64-v8a/lib$($kernel.Library).so") `
            --language kotlin --config $config --out-dir (Join-Path $destination 'kotlin') --no-format
        if ($LASTEXITCODE -ne 0) { throw "Android Kotlin binding generation failed: $repo" }
    } finally { Pop-Location }
    foreach ($abi in @('arm64-v8a', 'x86_64')) {
        $target = Join-Path $destination "jniLibs/$abi"
        New-Item -ItemType Directory -Force $target | Out-Null
        Copy-Item -LiteralPath (Join-Path $repo "native/build/jniLibs/$abi/lib$($kernel.Library).so") -Destination $target -Force
    }
}
$wayfindPin = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'wayfind.rev') -Raw).Trim()
Set-Content -LiteralPath (Join-Path $destination 'WAYFIND_REVISION') -Value $wayfindPin -Encoding ascii
Push-Location "$PSScriptRoot/../core"
try {
    & cargo build --locked --release
    if ($LASTEXITCODE -ne 0) { throw 'Building the host library failed' }
    & cargo ndk -t arm64-v8a -t x86_64 -P 26 -o "$destination/jniLibs" build --locked --release
    if ($LASTEXITCODE -ne 0) { throw 'Building the StuDev core failed' }
} finally { Pop-Location }
$pin = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'twinview.rev') -Raw).Trim()
if ($pin -cnotmatch '^[0-9a-f]{40}$') { throw 'Twinview must use a full commit ID.' }
$renderer = Get-KernelSource $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($TwinviewPath) $pin
& (Join-Path $PSScriptRoot 'twin-kernel.ps1') -RendererPath $renderer
Write-Host "The native kernels and their Kotlin bindings are ready in $destination"
