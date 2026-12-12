# Run with pwsh on any host. Drive the real smoke policy with recorded-shape samples, no Win32 calls.
$ErrorActionPreference = 'Stop'
$smoke = Join-Path $PSScriptRoot '../../scripts/smoke'
Add-Type -Path (Join-Path $smoke 'windows-owned.cs')
$checks = 0
function Expect($target, $ms, $dpi, $w, $h, $expected) {
    $observed = $target.Observe($ms, $dpi, $w, $h)
    if ($observed.ToString() -cne $expected) { throw "At ${ms}ms expected $expected, got $observed ($target)" }
    $script:checks++
}

# SetWindowPos need not have taken effect on the first read. A momentary exact size
# followed by WinUI restoring its own initial placement is not a completed resize either.
$v = [TestViewport]::new(600, 880)
Expect $v 0   96 1280 880 Request
Expect $v 40  96 1280 880 Pending
Expect $v 80  96 600  880 Pending
Expect $v 120 96 1280 880 Pending
Expect $v 280 96 1280 880 Request
Expect $v 320 96 600  880 Pending
Expect $v 400 96 600  880 Pending
Expect $v 440 96 600  880 Ready

# Monitor changes invalidate both the target pixels and prior matching samples.
$v = [TestViewport]::new(1280, 880)
Expect $v 0   96  1280 880  Pending
Expect $v 100 120 1280 880  Request
Expect $v 140 120 1600 1100 Pending
Expect $v 240 144 1920 1320 Pending
Expect $v 360 144 1920 1320 Ready

foreach ($dpi in 96,120,144,168,192) {
    foreach ($width in 600,1280) {
        $v = [TestViewport]::new($width, 880)
        $w = $width * $dpi / 96; $h = 880 * $dpi / 96
        Expect $v 0   $dpi ($w - 1) $h Request
        if ($v.Width -ne $w -or $v.Height -ne $h) { throw "Wrong physical target: $v" }
        Expect $v 40  $dpi $w $h Pending
        Expect $v 160 $dpi $w ($h + 1) Pending
        Expect $v 200 $dpi $w $h Pending
        Expect $v 320 $dpi $w $h Ready
    }
}

# No tolerance, no deadline restart on a DPI change, and no silently accepted clamping.
$v = [TestViewport]::new(600, 880)
Expect $v 0 96 598 880 Request
try {
    $v.Observe(5000, 120, 749, 1100)
    throw 'One missing pixel should fail at the deadline'
} catch [TimeoutException] {
    if ($_.Exception.Message -notmatch '120 DPI: requested 750x1100px, observed 749x1100px') { throw }
    $checks++
}
try {
    $v.Observe(20, 0, 600, 880)
    throw 'Missing DPI should fail'
} catch [InvalidOperationException] { $checks++ }

Write-Output "Windows smoke viewport: $checks checks passed."
