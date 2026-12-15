# Each stage uses the same clean commit. A tested package is never rebuilt for distribution.
# The update feed opens only after the site is ready. Cleanup follows an actual upgrade.
#requires -Version 7.4
param(
    [Parameter(Mandatory, Position = 0)][ValidateSet('prepare','publish','feed','clean')][string]$Stage,
    [string]$NotesFile,
    [string[]]$GradleArgs = @(),
    [switch]$Conversations
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location -LiteralPath $root
$product = Get-Content product.json -Raw | ConvertFrom-Json
$version = $product.version
$tag = "v$version"
$repository = $product.repository
$revision = (git rev-parse HEAD).Trim()
$build = "D:\Temp\codex\studev-release\$revision"
$packages = Join-Path $build 'windows-releases'
$apk = Join-Path $build "studev-$version.apk"
$zip = Join-Path $build "studev-$version-windows.zip"
$full = Join-Path $packages "$($product.windows.packageId)-$version-full.nupkg"
$feed = Join-Path $packages 'releases.win.json'
$native = @($apk, $zip, $full, $feed)
$receipt = Join-Path $build 'native.sha256'
$checksums = Join-Path $build 'SHA256SUMS'

function Assert-Source {
    if ((git rev-parse HEAD) -cne $revision -or (git status --porcelain)) {
        throw 'The release needs a clean, unchanged checkout. Review any regenerated parity vectors.'
    }
}
function Assert-Main {
    Assert-Source
    if ((git branch --show-current) -cne 'main' -or
        (gh api "repos/$repository/commits/main" -q .sha) -cne $revision) {
        throw 'Local main and published main must point to the tested commit.'
    }
}
function Get-Checksums([string[]]$Files) {
    foreach ($path in $Files) {
        $sha = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
        "$sha  $([IO.Path]::GetFileName($path))"
    }
}
function Assert-Packages([string[]]$Files, [string]$Record) {
    if (Compare-Object -CaseSensitive (Get-Content -LiteralPath $Record) (Get-Checksums $Files)) {
        throw "Release files no longer match $Record."
    }
}
function Read-Release {
    gh release view $tag --repo $repository --json isDraft,isPrerelease,targetCommitish,url,assets | ConvertFrom-Json
}
function Assert-Assets($Release) {
    $files = $assets + $checksums
    if ($Release.assets.Count -ne $files.Count) { throw 'Unexpected release asset count.' }
    foreach ($path in $files) {
        $asset = $Release.assets | Where-Object name -CEQ ([IO.Path]::GetFileName($path))
        $sha = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
        if ($asset.state -cne 'uploaded' -or $asset.digest -ine "sha256:$sha") { throw "Check GitHub asset $path" }
    }
}
function Invoke-Store([string]$Script, [string[]]$Arguments) {
    Import-Module D:\personal-config\secrets\secrets.psm1
    $start = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
    $start.UseShellExecute = $false
    $start.WorkingDirectory = $root
    $start.Environment['R2_DOWNLOAD_ENDPOINT'] = "https://$(Get-Secret local.cloudflare.account_id).r2.cloudflarestorage.com"
    $start.Environment['R2_DOWNLOAD_BUCKET'] = 'studev-download'
    $start.Environment['R2_DOWNLOAD_ACCESS_KEY'] = Get-Secret local.cloudflare.r2_access_key
    $start.Environment['R2_DOWNLOAD_SECRET_KEY'] = Get-Secret local.cloudflare.r2_secret_key
    $start.ArgumentList.Add((Join-Path $PSScriptRoot $Script))
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    $task = [Diagnostics.Process]::Start($start)
    $task.WaitForExit()
    if ($task.ExitCode) { throw "Download store operation failed: $Script" }
}

Assert-Source
if ($Stage -eq 'prepare') {
    if (Test-Path -LiteralPath $build) { throw "Preserve the existing candidate first: $build" }
    npm run core
    npm run data:pull
    npm run golden
    Assert-Source
    $env:JAVA_HOME = 'D:\Dev\java\jdk-21.0.13+9'
    $env:ANDROID_HOME = 'D:\Dev\Android\Sdk'
    & pwsh -NoProfile -File (Join-Path $root 'android/kernels.ps1')
    New-Item -ItemType Directory -Path $build | Out-Null
    $log = Join-Path $build 'windows-build.log'
    $options = @('-NoProfile', '-File', (Join-Path $PSScriptRoot 'build-windows.ps1'), '-OutputDir', $build)
    if ($Conversations) { $options += '-Conversations' }
    $windows = Start-Process pwsh -ArgumentList $options -PassThru -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError "$log.err"
    try {
        & (Join-Path $PSScriptRoot 'build-android.ps1') -OutputDir $build -GradleArgs $GradleArgs
        $bundled = Get-Content -LiteralPath (Join-Path $build 'android-build.json') -Raw | ConvertFrom-Json
        $snapshot = Get-Content -LiteralPath '.data/campus-release.json' -Raw | ConvertFrom-Json
        if (!$snapshot.version -or $bundled.campus -cne $snapshot.version) { throw 'The signed APK does not contain the tested campus snapshot.' }
        $scope = @(if ($Conversations) { '--conversations' })
        node scripts/smoke/android.mjs $apk @scope
    } finally {
        $windows.WaitForExit()
        Get-Content -LiteralPath $log -Tail 12
        if ($windows.ExitCode) { Get-Content -LiteralPath "$log.err" -Tail 12; throw "Windows package failed. See $log." }
    }
    Assert-Source
    Get-Checksums $native | Set-Content -LiteralPath $receipt -Encoding ascii
    Write-Output "Verified local candidate at $build"
    return
}

Assert-Main
Assert-Packages $native $receipt
$cli = Join-Path $build 'cli'
if ($Stage -eq 'publish') {
    $ci = gh run list --repo $repository --workflow ci.yml --branch main --commit $revision --event push --limit 1 --json databaseId,conclusion,headSha | ConvertFrom-Json
    if ($ci.headSha -cne $revision -or $ci.conclusion -cne 'success') { throw "No successful main CI for $revision." }
    if (!(Test-Path -LiteralPath $checksums)) {
        gh run download $ci.databaseId --repo $repository --pattern 'studev-cli-*' --dir $cli
    }
}
$assets = $native + @($product.cli.archives.PSObject.Properties.Name | ForEach-Object {
    $file = "studev-$version-cli-$_"
    $found = @(Get-ChildItem -LiteralPath $cli -Recurse -File -Filter $file)
    if ($found.Count -ne 1) { throw "Expected one CI archive $file." }
    $found[0].FullName
})
if ($Stage -eq 'publish') {
    if (!(Test-Path -LiteralPath $checksums)) { Get-Checksums $assets | Set-Content -LiteralPath $checksums -Encoding ascii }
    Assert-Packages $assets $checksums
    $exists = gh release list --repo $repository --limit 100 --json tagName,isDraft | ConvertFrom-Json | Where-Object tagName -CEQ $tag
    if (!$exists) {
        if (git ls-remote origin "refs/tags/$tag") { throw "Tag $tag already exists." }
        $notes = if ($NotesFile) { @('--notes-file', $NotesFile) } else { @('--notes', "StuDev $version") }
        gh release create $tag --repo $repository --draft --target $revision --title "StuDev $version" @notes
    }
    $draft = Read-Release
    if (!$draft.isDraft -or $draft.targetCommitish -cne $revision) { throw 'Only a draft for this exact commit can be published.' }
    $pending = @($assets + $checksums | Where-Object { [IO.Path]::GetFileName($_) -cnotin $draft.assets.name })
    if ($pending.Count) { gh release upload $tag --repo $repository @pending }
    Assert-Assets (Read-Release)
    Assert-Main
    Invoke-Store 'put.mjs' @($apk, "studev-$version.apk", $zip, "windows/studev-$version-windows.zip", $full, "windows/$([IO.Path]::GetFileName($full))")
    Assert-Main
    # Publication triggers Deploy. A retry after this point only runs feed or clean.
    gh release edit $tag --repo $repository --draft=false --latest
    Write-Output "Published $tag. Verify Deploy before opening the Windows feed."
    return
}

Assert-Packages $assets $checksums
$published = Read-Release
if ($published.isDraft -or $published.isPrerelease -or (gh api "repos/$repository/commits/$tag" -q .sha) -cne $revision) {
    throw 'The public tag is not the tested release.'
}
Assert-Assets $published
$deployed = gh run list --repo $repository --workflow deploy.yml --commit $revision --json event,conclusion,databaseId |
    ConvertFrom-Json | Where-Object { $_.event -in 'release','workflow_dispatch' -and $_.conclusion -eq 'success' } | Select-Object -First 1
if (!$deployed) { throw 'A successful deployment of this release is required.' }
$headers = @{ 'Cache-Control' = 'no-cache' }
$live = Invoke-RestMethod "$($product.origin)/app-release.json" -Headers $headers -TimeoutSec 30
$entry = "$($product.campusOrigin)/campus-release-v5.json"
if ($live.android.applicationId -cne $product.android.applicationId -or $live.android.versionName -cne $version -or $live.android.versionCode -ne $product.android.versionCode -or $live.campus_entry -cne $entry) {
    throw 'Wait for the site to serve the correct application and public campus entry.'
}
$campus = Invoke-RestMethod $entry -Headers $headers -TimeoutSec 30
if ($campus.version -notlike 'v5-*' -or $campus.formats.wayfind -cne 'wayfind-graph/2' -or
    $campus.formats.twin -cne 'njupt-twin/2' -or $campus.formats.search -cne 'wasm-search-bundle-v6') { throw 'Campus data formats are not ready.' }
foreach ($path in "$($campus.base)/rooms/index.json", "$($campus.knowledge_base)/knowledge.json") {
    $url = [Uri]::new([Uri]$entry, $path)
    if (!(Invoke-RestMethod $url -TimeoutSec 40)) { throw "Cannot read $url" }
}
Assert-Main
if ($Stage -eq 'feed') {
    Invoke-Store 'put.mjs' @($feed, 'windows/releases.win.json')
    Write-Output 'Test a real Windows upgrade before cleaning historical downloads.'
} else {
    Invoke-Store 'prune.mjs' @('--apply')
}
