# One release of StuDev: the Android APK and the Windows app, both of the version in product.json, put on the download
# store and on a GitHub release. Pushing main deploys the site that links to them.
param(
    [string]$Notes = '',
    [string[]]$GradleArgs = @(),
    [switch]$Conversations,
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'

function Wait-PublishedApp([string]$Origin, [string]$CampusOrigin, [string]$Version, [int]$VersionCode) {
    $deadline = [DateTime]::UtcNow.AddMinutes(15)
    $originUrl = $Origin.TrimEnd('/')
    $http = [System.Net.Http.HttpClient]::new()
    $http.Timeout = [TimeSpan]::FromSeconds(15)
    $http.DefaultRequestHeaders.CacheControl = [System.Net.Http.Headers.CacheControlHeaderValue]::Parse('no-cache')
    function Read-Status([string]$Url) {
        $remaining = ($deadline - [DateTime]::UtcNow).TotalSeconds
        if ($remaining -le 0) { return @{ Status = 'timeout'; Content = '' } }
        $cancellation = [System.Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds([Math]::Min(15, $remaining)))
        $response = $null
        try {
            # ResponseContentRead completes after the whole body, so the same
            # cancellation bounds slow bodies as well as connection setup.
            $response = $http.GetAsync($Url, $cancellation.Token).GetAwaiter().GetResult()
            return @{ Status = [int]$response.StatusCode; Content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() }
        } catch {
            return @{ Status = 'unreachable'; Content = '' }
        } finally {
            if ($response) { $response.Dispose() }
            $cancellation.Dispose()
        }
    }
    try {
        do {
            $manifest = Read-Status "$originUrl/app-release.json"
            $publishedVersion = '-'
            $runtime = $null
            if ($manifest.Status -eq 200) {
                try { $runtime = $manifest.Content | ConvertFrom-Json; $publishedVersion = [string]$runtime.android.versionName } catch { $publishedVersion = 'invalid' }
            }
            $roomsStatus = $knowledgeStatus = 'waiting'
            if ($publishedVersion -ceq $Version -and [int]$runtime.android.versionCode -eq $VersionCode) {
                try {
                    # campus_entry stays on the 4.5 channel for installed 4.x clients;
                    # every 5.x client derives its own entry from the campus origin.
                    $legacy = [Uri]::new([Uri]$CampusOrigin, '/campus-release.json')
                    if (([Uri]$runtime.campus_entry).AbsoluteUri -cne $legacy.AbsoluteUri) { throw 'the public application moved the 4.x data entry' }
                    $entry = [Uri]::new([Uri]$CampusOrigin, '/campus-release-v5.json')
                    $snapshot = Read-Status $entry.AbsoluteUri
                    if ($snapshot.Status -eq 200) {
                        $current = $snapshot.Content | ConvertFrom-Json
                        if ($current.version -notlike 'v5-*' -or $current.formats.wayfind -cne 'wayfind-graph/2' -or $current.formats.twin -cne 'njupt-twin/2') { throw 'the public v5 data contract is not ready' }
                        $roomsUrl = [Uri]::new($entry, "$($current.base.TrimEnd('/'))/rooms/index.json")
                        $roomsStatus = (Read-Status $roomsUrl.AbsoluteUri).Status
                        $knowledgeUrl = [Uri]::new($entry, "$($current.knowledge_base.TrimEnd('/'))/knowledge.json")
                        $knowledgeStatus = (Read-Status $knowledgeUrl.AbsoluteUri).Status
                    }
                } catch { $roomsStatus = 'unavailable' }
            }
            Write-Output "site version=$publishedVersion manifest=$($manifest.Status) rooms=$roomsStatus knowledge=$knowledgeStatus"
            if ($publishedVersion -ceq $Version -and [int]$runtime.android.versionCode -eq $VersionCode -and $roomsStatus -eq 200 -and $knowledgeStatus -eq 200) { return }
            $remaining = ($deadline - [DateTime]::UtcNow).TotalSeconds
            if ($remaining -gt 0) { Start-Sleep -Seconds ([Math]::Min(15, $remaining)) }
        } while ([DateTime]::UtcNow -lt $deadline)
        throw "The site did not serve app $Version and a readable campus entry within 15 minutes; the Windows update feed was not published."
    } finally { $http.Dispose() }
}

$env:JAVA_HOME = 'D:\Dev\java\jdk-21.0.13+9'
$env:ANDROID_HOME = 'D:\Dev\Android\Sdk'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$product = Get-Content (Join-Path $repo 'product.json') -Raw | ConvertFrom-Json
$versionName = $product.android.versionName
$versionCode = [int]$product.android.versionCode
if (-not $versionName) { throw 'release version metadata is missing' }
$tag = "v$versionName"
$repoName = $product.repository
$existingRelease = & gh release view $tag --repo $repoName --json isDraft 2>&1
$hasDraft = $LASTEXITCODE -eq 0
if ($hasDraft -and -not ($existingRelease | ConvertFrom-Json).isDraft) { throw "$tag is already published; increment the Android version before releasing" }
if (!$hasDraft -and ($existingRelease | Out-String) -notmatch 'release not found') { throw "Could not check whether $tag is already published" }
Push-Location $repo
try { & npm run data:pull; if ($LASTEXITCODE -ne 0) { throw 'reading the published campus snapshot failed' } } finally { Pop-Location }
$android = Join-Path $repo 'android'
$gradle = Join-Path $android 'gradlew.bat'
$privateModule = 'D:\personal-config\secrets\secrets.psm1'
Import-Module $privateModule
$tempBase = 'D:\Temp\codex\studev-release'
$tempRoot = Join-Path $tempBase ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
& (Join-Path $PSScriptRoot 'build-android.ps1') -OutputDir $tempRoot -GradleArgs $GradleArgs
if ($LASTEXITCODE -ne 0) { throw 'signed Android build failed' }
$apk = Join-Path $android 'app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $apk)) { throw 'release APK is missing' }
$aapt = Join-Path $env:ANDROID_HOME 'build-tools/36.1.0/aapt.exe'
if (-not (Test-Path -LiteralPath $aapt)) { throw "aapt is missing: $aapt" }
$badging = (& $aapt dump badging $apk 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { throw 'Could not read release APK metadata' }
$package = [regex]::Match($badging, "package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'")
$sdk = [regex]::Match($badging, "(?m)^sdkVersion:'(\d+)'")
if (-not $package.Success -or $package.Groups[1].Value -ne 'top.hicancan.studev' -or
    [int]$package.Groups[2].Value -ne $versionCode -or $package.Groups[3].Value -ne $versionName -or
    -not $sdk.Success -or [int]$sdk.Groups[1].Value -ne [int]$product.android.minSdk) {
    throw "Release APK metadata disagrees with product.json; refusing to package or publish: $($package.Value), $($sdk.Value)"
}
$apksigner = Join-Path $env:ANDROID_HOME 'build-tools\36.1.0\apksigner.bat'
if (-not (Test-Path $apksigner)) { throw "apksigner is missing: $apksigner" }
$certificateOutput = (& $apksigner verify --print-certs $apk 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed' }
$sha1Match = [regex]::Match($certificateOutput, '(?im)SHA-1 digest:\s*([0-9A-F:]+)')
if (-not $sha1Match.Success) { throw 'APK signature SHA-1 was not reported' }
$sha1 = ($sha1Match.Groups[1].Value -replace '[^0-9A-Fa-f]', '').ToUpperInvariant()
if ($sha1.Length -eq 40) { $sha1 = ($sha1 -split '(?<=\G..)(?=.)') -join ':' }
if (-not $sha1.StartsWith('C1:02:6E:54')) { throw "unexpected release certificate SHA-1 prefix: $sha1" }
# The APK as it ships, used on an emulator before anything is uploaded: it must open, search, route and not crash.
$androidScope = @(if ($Conversations) { '--conversations' })
& node (Join-Path $repo 'scripts/smoke/android.mjs') $apk @androidScope
if ($LASTEXITCODE -ne 0) { throw 'Android smoke test failed' }

$fullApk = Join-Path $tempRoot "studev-$versionName.apk"
Copy-Item $apk $fullApk

# The Windows app: the kernels from their pinned tags, the parity checks, a NativeAOT build, and a Velopack release whose
# portable zip, packages and feed go to windows/ on Cloudflare R2 (public at dl.hicancan.top, no egress fee).
$env:DOTNET_ROOT = 'D:\Dev\dotnet'
$env:Path = "D:\Dev\dotnet;$env:USERPROFILE\.dotnet\tools;$env:Path"
$windows = Join-Path $repo 'windows'
& pwsh -NoProfile -File (Join-Path $windows 'kernels.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Windows kernels failed' }
& dotnet run --project (Join-Path $windows 'Tests') -c Release
if ($LASTEXITCODE -ne 0) { throw 'Windows parity checks failed' }
$publish = Join-Path $tempRoot 'windows-publish'
& dotnet publish (Join-Path $windows 'StuDev') -c Release -r win-x64 -p:DebugType=none -p:Version=$versionName -o $publish
if ($LASTEXITCODE -ne 0) { throw 'Windows build failed' }
# The Windows app as it ships, used in a home of its own before it is packaged: the same, and a desktop widget opened.
$windowsScope = @(if ($Conversations) { '-Conversations' })
& pwsh -NoProfile -File (Join-Path $repo 'scripts/smoke/windows.ps1') -Exe (Join-Path $publish 'StuDev.exe') @windowsScope
if ($LASTEXITCODE -ne 0) { throw 'Windows smoke test failed' }
$velopack = Join-Path $tempRoot 'windows-releases'
New-Item -ItemType Directory -Path $velopack -Force | Out-Null
$feed = "$($product.downloadOrigin)/windows"
# Each Windows release provides one full package, usable directly by every installed version.
& vpk pack --runtime win-x64 --packId top.hicancan.studev --packVersion $versionName --packDir $publish --mainExe StuDev.exe --packTitle StuDev --packAuthors 'NJUPT StuDev' --delta None `
    --icon (Join-Path $windows 'StuDev\Assets\StuDev.ico') --shortcuts 'Desktop,StartMenuRoot' --outputDir $velopack
if ($LASTEXITCODE -ne 0) { throw 'Windows packaging failed' }
$portable = Join-Path $velopack 'top.hicancan.studev-win-Portable.zip'
if (-not (Test-Path -LiteralPath $portable)) { throw "Windows portable zip is missing: $portable" }
# Both native builds passed. Verify public downloads before GitHub publication
# lets the site advertise the release. The updater feed still waits for the site.
$fullPortable = Join-Path $tempRoot "studev-$versionName-windows.zip"
Copy-Item $portable $fullPortable
$fullUpdate = Join-Path $velopack "top.hicancan.studev-$versionName-full.nupkg"
if (-not (Test-Path -LiteralPath $fullUpdate)) { throw 'Windows full update package is missing' }
# Dry runs execute the same signed builds, smoke tests and packaging, stopping
# before distribution credentials, R2 writes, GitHub changes or update-feed publication.
if ($DryRun) {
    Write-Output "Dry run complete for ${versionName}: verified APK, portable ZIP and full update package in $tempRoot. Nothing was uploaded or published."
    return
}
$env:R2_DOWNLOAD_ENDPOINT = "https://$(Get-Secret local.cloudflare.account_id).r2.cloudflarestorage.com"
$env:R2_DOWNLOAD_BUCKET = 'studev-download'
$env:R2_DOWNLOAD_ACCESS_KEY = Get-Secret local.cloudflare.r2_access_key
$env:R2_DOWNLOAD_SECRET_KEY = Get-Secret local.cloudflare.r2_secret_key
$uploads = @($fullApk, "studev-$versionName.apk", $fullPortable, "windows/studev-$versionName-windows.zip",
    $fullUpdate, "windows/$([IO.Path]::GetFileName($fullUpdate))")
& node (Join-Path $repo 'scripts/release/put.mjs') @uploads
if ($LASTEXITCODE -ne 0) { throw 'Release upload or public download verification failed' }
$releaseNotes = if ($Notes) { $Notes } else { "studev $versionName" }
$assetPaths = @($fullApk, $fullPortable)
$releaseCommit = (& git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the release commit' }
if (!$hasDraft) {
    $notesPath = Join-Path $tempRoot 'release-notes.md'
    Set-Content -Path $notesPath -Value $releaseNotes -NoNewline
    & gh release create $tag --repo $repoName --target $releaseCommit --draft --title "studev $versionName" --notes-file $notesPath
    if ($LASTEXITCODE -ne 0) { throw "GitHub release creation failed" }
}
& gh release upload $tag @assetPaths --repo $repoName --clobber
if ($LASTEXITCODE -ne 0) { throw "GitHub release asset upload failed" }
# This event triggers the Web deploy, whose gate independently checks both downloads.
& gh release edit $tag --repo $repoName --draft=false --latest
if ($LASTEXITCODE -ne 0) { throw 'GitHub release publication failed' }
try {
    Wait-PublishedApp $product.origin $product.campusOrigin $versionName $versionCode
    & node (Join-Path $repo 'scripts/release/put.mjs') (Join-Path $velopack 'releases.win.json') 'windows/releases.win.json'
    if ($LASTEXITCODE -ne 0) { throw 'Windows feed upload failed' }
    & node (Join-Path $PSScriptRoot 'prune.mjs') --apply
    if ($LASTEXITCODE -ne 0) { throw 'Historical download cleanup needs review' }
} catch {
    Write-Warning "$tag is already published. Keep the release and resume only the site check, Windows feed upload or history cleanup; do not publish the tag again. Artifacts retained at $tempRoot"
    throw
}
$releaseUrl = (& gh release view $tag --repo $repoName --json url --jq .url).Trim()
Write-Output "release APK: $apk"
Write-Output "release size: $((Get-Item $apk).Length) bytes"
Write-Output "release signature SHA-1: $sha1"
Write-Output "Windows portable: $feed/studev-$versionName-windows.zip"
Write-Output "GitHub release: $releaseUrl"
$resolvedTemp = (Resolve-Path -LiteralPath $tempRoot).Path
if (-not $resolvedTemp.StartsWith($tempBase + [System.IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Unsafe temporary directory: $resolvedTemp" }
Remove-Item -LiteralPath $resolvedTemp -Recurse -Force
