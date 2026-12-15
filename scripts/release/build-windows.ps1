# Build and verify the Windows app of the version in product.json: the kernels from their pinned tags, the parity checks,
# a NativeAOT build used in a desktop of its own, and a Velopack release. Publication is a separate action.
param([Parameter(Mandatory)][string]$OutputDir, [switch]$Conversations)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$output = [IO.Path]::GetFullPath($OutputDir)
New-Item -ItemType Directory -Path $output -Force | Out-Null
$product = Get-Content (Join-Path $repo 'product.json') -Raw | ConvertFrom-Json
$versionName = $product.version
$packageId = $product.windows.packageId
$env:DOTNET_ROOT = 'D:\Dev\dotnet'
$env:Path = "D:\Dev\dotnet;$env:USERPROFILE\.dotnet\tools;$env:Path"
$windows = Join-Path $repo 'windows'
& pwsh -NoProfile -File (Join-Path $windows 'kernels.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Windows kernels failed' }
& dotnet run --project (Join-Path $windows 'Tests') -c Release
if ($LASTEXITCODE -ne 0) { throw 'Windows parity checks failed' }
$publish = Join-Path $output 'windows-publish'
& dotnet publish (Join-Path $windows 'StuDev') -c Release -r win-x64 -p:DebugType=none -p:Version=$versionName -o $publish
if ($LASTEXITCODE -ne 0) { throw 'Windows build failed' }
$velopack = Join-Path $output 'windows-releases'
New-Item -ItemType Directory -Path $velopack -Force | Out-Null
# Each Windows release provides one full package, usable directly by every installed version.
& vpk pack --runtime win-x64 --packId $packageId --packVersion $versionName --packDir $publish --mainExe StuDev.exe --packTitle StuDev --packAuthors 'NJUPT StuDev' --delta None `
    --icon (Join-Path $windows 'StuDev\Assets\StuDev.ico') --shortcuts 'Desktop,StartMenuRoot' --outputDir $velopack
if ($LASTEXITCODE -ne 0) { throw 'Windows packaging failed' }
$portable = Join-Path $velopack "$packageId-win-Portable.zip"
if (-not (Test-Path -LiteralPath $portable)) { throw "Windows portable zip is missing: $portable" }
if (-not (Test-Path -LiteralPath (Join-Path $velopack "$packageId-$versionName-full.nupkg"))) { throw 'Windows full update package is missing' }
$zip = Join-Path $output "studev-$versionName-windows.zip"
Copy-Item -LiteralPath $portable -Destination $zip -Force
$unpacked = Join-Path $output 'windows-portable'
Expand-Archive -LiteralPath $zip -DestinationPath $unpacked
$scope = @(if ($Conversations) { '-Conversations' })
& pwsh -NoProfile -File (Join-Path $repo 'scripts/smoke/windows.ps1') -Exe (Join-Path $unpacked 'current/StuDev.exe') @scope
if ($LASTEXITCODE -ne 0) { throw 'Windows portable smoke test failed' }
