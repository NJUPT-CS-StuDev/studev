param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$release = Get-Content -LiteralPath (Join-Path $root 'src/data/campus-release.json') -Raw | ConvertFrom-Json -AsHashtable
$facts = Join-Path $root "public$($release.base)"
$teaching = "teaching/$($release.teaching)"
$paths = @('calendar.json', 'morning-run.json', "$teaching/term.json", "$teaching/periods.json", "$teaching/classes.json")
$slices = @($teaching)
foreach ($kind in @('exams', 'labs')) {
    if ($release[$kind]) {
        $term = "$kind/$($release[$kind])"
        $paths += "$term/index.json"
        $slices += $term
    }
}
foreach ($term in $slices) {
    $paths += Get-ChildItem -LiteralPath (Join-Path $facts "$term/classes") -File -Filter '*.json' |
        ForEach-Object { "$term/classes/$($_.Name)" }
}
# The old startup-only snapshot remains buildable; do not guess a Twinview pack from filenames.
$mapPaths = @()
if ($null -ne $release.formats.twin -or $null -ne $release.twin) {
    if ($release.formats.twin -ne 'njupt-twin/2' -or !$release.twin -or $release.map_base -notmatch '^/space/[A-Za-z0-9._-]+$') {
        throw 'The campus release must describe one immutable Twinview 2 map.'
    }
    $product = Get-Content -LiteralPath (Join-Path $root 'product.json') -Raw | ConvertFrom-Json
    $map = "$($release.map_base)/$($product.campus.id)"
    $origin = [uri]$product.campusOrigin
    foreach ($pair in @(@('manifest','manifest.json'), @('pack','twin.pack'))) {
        $path = "$map/twin/$($pair[1])"
        $asset = $release.twin[$pair[0]]
        $file = Join-Path $root "public$path"
        if (!$asset -or $asset.sha256 -notmatch '^[0-9a-f]{64}$' -or $asset.bytes -le 0 -or
            [uri]::new($origin, [string]$asset.url).AbsoluteUri -cne [uri]::new($origin, $path).AbsoluteUri -or
            !(Test-Path -LiteralPath $file -PathType Leaf) -or
            (Get-Item -LiteralPath $file).Length -ne $asset.bytes -or
            (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $asset.sha256) {
            throw "The published Twinview asset is missing or failed its receipt: $path"
        }
        $mapPaths += $path
    }
    $manifest = Get-Content -LiteralPath (Join-Path $root "public$map/twin/manifest.json") -Raw | ConvertFrom-Json -AsHashtable
    $graph = Get-Content -LiteralPath (Join-Path $root "public$map/network.json") -Raw | ConvertFrom-Json -AsHashtable
    if ($manifest.format -ne $release.formats.twin -or $manifest.pack -ne 'twin.pack' -or
        $graph.format -ne 'wayfind-graph/2' -or $release.formats.wayfind -ne $graph.format) {
        throw 'The published map manifest and navigation graph must match their release formats.'
    }
    $mapPaths += @("$map/entities.json", "$map/model.json", "$map/network.json")
    # Per-date availability is still fetched/cached on demand; missing days must not look like free rooms.
    $paths += @('hours.json','rooms/index.json')
    foreach ($path in $mapPaths) {
        if (!(Test-Path -LiteralPath (Join-Path $root "public$path") -PathType Leaf)) { throw "The campus map snapshot is incomplete: $path" }
    }
}
$snapshotPresent = $paths | Where-Object { !(Test-Path -LiteralPath (Join-Path $facts $_) -PathType Leaf) }
if ($snapshotPresent) { throw 'The campus snapshot is incomplete. Run npm run data:pull before building Windows.' }
$release.Remove('all')
$release.Remove('offline')
$release.Remove('core')
$searchPaths = @("$($release.search_base)/manifest.json", "$($release.search_base)/pack-000.bin")
if ($release.search_stable_base) {
    $searchPaths += "$($release.search_stable_base)/pack-000.bin"
    $increment = Get-ChildItem -LiteralPath (Join-Path $root "public$($release.search_base)") -File -Filter 'pack-*.bin'
    if (($increment | Measure-Object Length -Sum).Sum -le 2MB) {
        $searchPaths += $increment | Where-Object Name -NE 'pack-000.bin' | ForEach-Object { "$($release.search_base)/$($_.Name)" }
    }
}
$output = [IO.Path]::GetFullPath($Destination)
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($output)) | Out-Null
$pending = "$output.$PID.tmp"
try {
    $archive = [IO.Compression.ZipFile]::Open($pending, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $writer = [IO.StreamWriter]::new($archive.CreateEntry('release.json').Open())
        try { $writer.Write(($release | ConvertTo-Json -Depth 12 -Compress)) } finally { $writer.Dispose() }
        foreach ($path in $searchPaths) {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, (Join-Path $root "public$path"), $path.TrimStart('/'),
                [IO.Compression.CompressionLevel]::NoCompression) | Out-Null
        }
        foreach ($path in $mapPaths) {
            $compression = if ($path.EndsWith('/twin.pack', [StringComparison]::Ordinal)) {
                [IO.Compression.CompressionLevel]::NoCompression
            } else { [IO.Compression.CompressionLevel]::Optimal }
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, (Join-Path $root "public$path"), $path.TrimStart('/'), $compression) | Out-Null
        }
        foreach ($path in $paths) {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, (Join-Path $facts $path), $release.base.TrimStart('/') + '/' + $path,
                [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $archive.Dispose() }
    [IO.File]::Move($pending, $output, $true)
} finally {
    if ([IO.File]::Exists($pending)) { [IO.File]::Delete($pending) }
}
