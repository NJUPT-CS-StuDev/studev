# Read after the app stops, before the release smoke deletes its disposable home.
# Diagnostics must never replace the smoke result or its original exception.
function Write-MapViewportLog([string]$HomeDir) {
    try {
        $path = Join-Path $HomeDir 'map-viewport.ndjson'
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) {
            Write-Output 'note: no map viewport samples were recorded'
            return
        }
        foreach ($line in Get-Content -LiteralPath $path) {
            Write-Output "map viewport $line"
        }
    } catch {
        Write-Output "note: could not read map viewport samples: $($_.Exception.Message)"
    }
}
