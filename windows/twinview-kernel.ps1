#requires -Version 7.0
param(
    [Parameter(Mandatory)] [string]$RendererCheckout,
    [string]$Destination = (Join-Path $PSScriptRoot 'kernels')
)

$ErrorActionPreference = 'Stop'
$manifest = Join-Path (Resolve-Path -LiteralPath $RendererCheckout) 'windows/Cargo.toml'
if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) { throw 'The Twinview Windows binding source is missing.' }
& 'C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\Tools\Launch-VsDevShell.ps1' -Arch amd64 -HostArch amd64 -SkipAutomaticLocation | Out-Null
$project = cargo metadata --locked --no-deps --format-version 1 --manifest-path $manifest | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !($project.packages.name -contains 'twinview-native')) { throw 'Expected the Twinview native binding crate.' }
cargo build --locked --release --target x86_64-pc-windows-msvc --manifest-path $manifest
if ($LASTEXITCODE -ne 0) { throw 'Twinview native binding build failed.' }
$name = 'twinview_native.dll'
$dll = Join-Path $project.target_directory "x86_64-pc-windows-msvc/release/$name"
$handle = [Runtime.InteropServices.NativeLibrary]::Load($dll)
try {
    foreach ($export in 'twinview_native_abi_version', 'twinview_native_create', 'twinview_native_present', 'twinview_native_destroy', 'twinview_native_map_command', 'twinview_native_map_query', 'twinview_native_set_walk_world', 'twinview_native_capture_bgra') {
        [Runtime.InteropServices.NativeLibrary]::GetExport($handle, $export) | Out-Null
    }
} finally { [Runtime.InteropServices.NativeLibrary]::Free($handle) }
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
Copy-Item -LiteralPath $dll -Destination (Join-Path $Destination $name) -Force
