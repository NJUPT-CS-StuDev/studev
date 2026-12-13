# Windows PowerShell 5.1 x64 STA. No app or WebView2 settings are changed.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$SiteArchive,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ArchiveSha256,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$ManifestSha256,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$WebSha,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$PilotSha,
    [Parameter(Mandatory)][string]$Output,
    [ValidatePattern('^(W1|P4)-web(gpu|gl2)(,(W1|P4)-web(gpu|gl2))*$')][string]$Cases='W1-webgpu,P4-webgl2,P4-webgpu,W1-webgl2',
    [ValidateSet('legacy','natural','matched')][string]$Viewport='legacy',
    [ValidateSet('matrix','cold-motion')][string]$Probe='matrix',
    [ValidateRange(480,8192)][int]$ClientWidth=2220,
    [ValidateRange(360,8192)][int]$ClientHeight=1510,
    [string]$Sdk = (Join-Path $HOME '.nuget/packages/microsoft.web.webview2/1.0.3719.77')
)
$ErrorActionPreference = 'Stop'
$cold = $Probe -eq 'cold-motion'
if ($cold) {
    $entries = $Cases.Split(',')
    if ($Viewport -eq 'legacy' -or @($entries | Where-Object { $_ -notmatch '^W1-web(gpu|gl2)$' }).Count -or
        @($entries | Sort-Object -Unique).Count -ne $entries.Count) {
        throw 'Cold motion needs natural/matched viewport and unique W1-only cases.'
    }
}
if (-not [Environment]::UserInteractive -or -not [Environment]::Is64BitProcess -or
    [Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') { throw 'Interactive x64 STA desktop required.' }
$SiteArchive = (Resolve-Path -LiteralPath $SiteArchive).Path
if ((Get-FileHash -LiteralPath $SiteArchive -Algorithm SHA256).Hash -ine $ArchiveSha256) { throw 'Archive hash mismatch.' }
if (@(Get-ChildItem Env: | Where-Object Name -in @('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS',
    'WEBVIEW2_BROWSER_EXECUTABLE_FOLDER','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_RELEASE_CHANNEL_PREFERENCE')).Count) {
    throw 'Check WebView2 overrides before running.'
}
if (Test-Path -LiteralPath $Output) { throw 'New output directory required.' }
$Output=[IO.Path]::GetFullPath($Output)
New-Item -ItemType Directory -Path $Output | Out-Null
$work=Join-Path ([IO.Path]::GetTempPath()) ('wv-scene-'+[Guid]::NewGuid().ToString('N'))
$site=Join-Path $work 'site'
New-Item -ItemType Directory -Path $site | Out-Null
$server=$null
$oldPath=$env:PATH
try {
    & tar.exe -xzf $SiteArchive -C $site
    if ($LASTEXITCODE -ne 0) { throw 'Site extraction failed.' }
    $manifest=Join-Path $site 'world/next/assets/manifest.json'
    if ((Get-FileHash $manifest -Algorithm SHA256).Hash -ine $ManifestSha256) { throw 'Manifest hash mismatch.' }
    Copy-Item $manifest (Join-Path $Output 'manifest.json')
    $ready=Join-Path $work 'port'
    $journal=Join-Path $Output 'server.jsonl'
    $node=(Get-Command node.exe -ErrorAction Stop).Source
    $server=Start-Process -FilePath $node -ArgumentList ('"{0}" "{1}" "{2}" "{3}"' -f (Join-Path $PSScriptRoot 'serve.cjs'),$site,$ready,$journal) -PassThru -WindowStyle Hidden
    for ($i=0;$i -lt 200 -and -not (Test-Path $ready);$i++){
        if ($server.HasExited) {throw 'Server exited early.'}
        Start-Sleep -Milliseconds 100
    }
    $port=[int](Get-Content $ready -Raw)
    $page="http://127.0.0.1:$port/world/next/"
    $core=Join-Path $Sdk 'lib/net462/Microsoft.Web.WebView2.Core.dll'
    $win=Join-Path $Sdk 'lib/net462/Microsoft.Web.WebView2.WinForms.dll'
    $env:PATH=(Join-Path $Sdk 'runtimes/win-x64/native')+';'+$oldPath
    [void][Reflection.Assembly]::LoadFrom($core)
    [void][Reflection.Assembly]::LoadFrom($win)
    if (-not ('SceneHost' -as [type])) {
        Add-Type -ReferencedAssemblies @('System.Windows.Forms.dll','System.Drawing.dll','System.Web.Extensions.dll',$core,$win) -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'Host.cs') -Raw)
    }
    $observer = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'observe.js') -Raw
    if ($cold) {
        $scene = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
        $refs = @($scene.chunks) + @($scene.models | Where-Object { 'W1' -notin $_.cameras })
        $config = @{spawn=$scene.cameras.W1.position;refs=@($refs | ForEach-Object {
            @{file=$_.file;bounds=$_.bounds}
        })} | ConvertTo-Json -Depth 8 -Compress
        $observer = 'globalThis.__coldManifest=' + $config + ";`n" +
            (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'cold-observe.js') -Raw)
    }
    [ordered]@{probe=$Probe;web=$WebSha;pilot=$PilotSha;archive=$ArchiveSha256;manifest=$ManifestSha256;viewport=$Viewport;requestedClient=@($ClientWidth,$ClientHeight);node=(& node.exe --version)} |
        ConvertTo-Json | Set-Content (Join-Path $Output 'versions.json') -Encoding UTF8
    [SceneHost]::Run($page,$work,$Output,$observer,$Cases,$Viewport,$ClientWidth,$ClientHeight,$cold)
} finally {
    $env:PATH=$oldPath
    if ($server -and -not $server.HasExited) {Stop-Process -Id $server.Id -ErrorAction SilentlyContinue}
    try {
        $failures = @()
        foreach ($trace in (Get-ChildItem -LiteralPath $work -File -Filter '*.trace')) {
            $prefix = Join-Path $Output $trace.BaseName
            if ($cold) {
                & node.exe (Join-Path $PSScriptRoot 'trace-archive.cjs') pack $trace.FullName $prefix
            } else {
                & node.exe (Join-Path $PSScriptRoot 'extract.cjs') $trace.FullName ($prefix+'-presentation.json')
            }
            if ($LASTEXITCODE -ne 0) { $failures += $trace.BaseName }
        }
        if ($failures.Count) { throw ('Trace archive or presentation extraction failed: '+($failures -join ', ')) }
    } finally {
        Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    }
}
