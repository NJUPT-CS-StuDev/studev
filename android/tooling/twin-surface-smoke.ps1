#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][string]$Out,
    [string]$Sdk = $env:ANDROID_HOME,
    [int]$Port = 5596,
    [int]$ServerPort = 5055
)
$ErrorActionPreference = 'Stop'
$Out = [IO.Path]::GetFullPath($Out)
$Apk = [IO.Path]::GetFullPath($Apk)
$adb = Join-Path $Sdk 'platform-tools/adb.exe'
$emulator = Join-Path $Sdk 'emulator/emulator.exe'
$serial = "emulator-$Port"
$app = 'top.hicancan.studev.debug'
$component = "$app/top.hicancan.studev.map.TwinSurfaceSmokeActivity"
$env:ANDROID_USER_HOME = Join-Path $Out 'android'
$env:ANDROID_EMULATOR_HOME = $env:ANDROID_USER_HOME
$env:ANDROID_AVD_HOME = Join-Path $env:ANDROID_USER_HOME 'avd'
$env:ANDROID_ADB_SERVER_PORT = "$ServerPort"
$env:ADB_SERVER_SOCKET = "tcp:127.0.0.1:$ServerPort"
New-Item -Force -ItemType Directory -Path $Out, $env:ANDROID_AVD_HOME | Out-Null
if (Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object LocalPort -in @($Port, ($Port + 1), $ServerPort)) {
    throw 'Use unused ports for the isolated emulator and ADB server.'
}
$name = 'studev-surface-smoke'
$avd = Join-Path $env:ANDROID_AVD_HOME "$name.avd"
if (-not (Test-Path "$avd/config.ini")) {
    'no' | & "$Sdk/cmdline-tools/latest/bin/avdmanager.bat" create avd --name $name --path $avd --package 'system-images;android-36;google_apis;x86_64' --device pixel_2
    if ($LASTEXITCODE) { throw 'Could not create the isolated x86_64 emulator.' }
}
$config = "$avd/config.ini"
$settings = [IO.File]::ReadAllText($config)
foreach ($item in @(@('hw.lcd.width','640'),@('hw.lcd.height','480'),@('hw.lcd.density','160'))) {
    $pattern = '(?m)^' + [regex]::Escape($item[0]) + '\s*=.*$'
    if ($settings -match $pattern) { $settings = [regex]::Replace($settings, $pattern, ($item -join '=')) }
    else { $settings += [Environment]::NewLine + ($item -join '=') + [Environment]::NewLine }
}
[IO.File]::WriteAllText($config, $settings)
Add-Type -AssemblyName System.Drawing

function Device {
    & $adb -P $ServerPort -s $serial @args
    if ($LASTEXITCODE) { throw "ADB failed: $args" }
}
function Present([int]$Count) {
    for ($i = 0; $i -lt 70; $i++) {
        $lines = @(Device logcat -d -s 'TwinSurfaceSmoke:I' 'AndroidRuntime:E')
        if ($lines -match 'campus surface failed|FATAL EXCEPTION|Fatal signal') { throw ($lines -join [Environment]::NewLine) }
        $hits = @($lines | Select-String 'first-present adapter=.*draws=[1-9][0-9]*')
        if ($hits.Count -ge $Count) { return $hits[-1].Line }
        Start-Sleep -Seconds 1
    }
    throw 'No successful native present was logged.'
}
function Frame([string]$Label) {
    $path = Join-Path $Out "$Label.png"
    for ($tries = 0; $tries -lt 15; $tries++) {
        $resumed = Device shell dumpsys activity activities | Select-String 'topResumedActivity.*TwinSurfaceSmokeActivity'
        if (-not $resumed) { Start-Sleep -Seconds 1; continue }
        Device shell screencap -p /data/local/tmp/studev-surface-smoke.png | Out-Null
        Device pull /data/local/tmp/studev-surface-smoke.png $path | Out-Null
        $bitmap = [Drawing.Bitmap]::FromFile($path)
        try {
            $colors = [Collections.Generic.HashSet[int]]::new()
            $n = 0; $nonBlack = 0
            for ($y = [int]($bitmap.Height * .18); $y -lt $bitmap.Height * .8; $y += 8) {
                for ($x = [int]($bitmap.Width * .12); $x -lt $bitmap.Width * .88; $x += 8) {
                    $p = $bitmap.GetPixel($x, $y)
                    $n++
                    if ([Math]::Max([int]$p.R, [Math]::Max([int]$p.G, [int]$p.B)) -gt 18) { $nonBlack++ }
                    [void]$colors.Add((($p.R -shr 4) -shl 8) -bor (($p.G -shr 4) -shl 4) -bor ($p.B -shr 4))
                }
            }
            if ($colors.Count -ge 14 -and $nonBlack -gt .85 * $n) {
                return [ordered]@{ width = $bitmap.Width; height = $bitmap.Height; samples = $n
                    nonblack = $nonBlack; quantized_colors = $colors.Count
                    sha256 = (Get-FileHash $path).Hash.ToLowerInvariant() }
            }
        } finally { $bitmap.Dispose() }
        Start-Sleep -Seconds 1
    }
    throw "Surface present was reported but screen pixels did not verify: $path"
}

$process = $null
$server = $false
$booted = $false
try {
    & $adb -P $ServerPort start-server
    if ($LASTEXITCODE) { throw 'Isolated ADB server did not start.' }
    $server = $true
    $argv = @('-avd', $name, '-port', "$Port", '-no-window', '-no-snapshot', '-no-audio',
        '-no-boot-anim', '-camera-back', 'none', '-camera-front', 'none', '-gpu', 'swangle',
        '-cores', '2', '-memory', '2048', '-no-metrics')
    $process = Start-Process $emulator -ArgumentList $argv -PassThru -RedirectStandardOutput (Join-Path $Out 'emulator.stdout.log') -RedirectStandardError (Join-Path $Out 'emulator.stderr.log')
    $now = [Diagnostics.Stopwatch]::StartNew()
    while ($now.Elapsed.TotalSeconds -lt 170) {
        Start-Sleep -Seconds 2
        if ($process.HasExited) { throw "Emulator exited: $(Get-Content (Join-Path $Out 'emulator.stderr.log') -Tail 4)" }
        $value = & $adb -P $ServerPort -s $serial shell getprop sys.boot_completed 2>$null
        if ("$value".Trim() -eq '1') { $booted = $true; break }
    }
    if (-not $booted) { throw 'The isolated Android guest did not finish booting.' }
    Device shell wm size 640x480 | Out-Null
    Device shell wm density 160 | Out-Null
    Device shell svc wifi disable | Out-Null
    Device shell svc data disable | Out-Null
    Device shell input keyevent 82 | Out-Null
    Device install -r $Apk | Out-Host
    Device logcat -c | Out-Null
    Device shell am start -W -n $component | Out-Host
    $first = Present 1
    $frame = Frame 'surface'
    Device shell input keyevent 3 | Out-Null
    Start-Sleep -Seconds 2
    Device shell am start -W -n $component | Out-Host
    $resume = Present 2
    $resumedFrame = Frame 'surface-resumed'
    $result = [ordered]@{
        app = $app; device = 'isolated emulator, Android 36 x86_64, swangle'; network_disabled = $true
        first_present = $first; surface = $frame; resumed_present = $resume; resumed_surface = $resumedFrame
        apk_bytes = (Get-Item $Apk).Length; apk_sha256 = (Get-FileHash $Apk).Hash.ToLowerInvariant()
    }
    $result | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $Out 'smoke.json') -Encoding utf8
    Get-Content (Join-Path $Out 'smoke.json')
} finally {
    if ($booted) {
        & $adb -P $ServerPort -s $serial logcat -d > (Join-Path $Out 'logcat.txt')
        & $adb -P $ServerPort -s $serial emu kill 2>$null | Out-Null
    }
    if ($process -and -not $process.HasExited -and -not $process.WaitForExit(6000)) {
        & taskkill.exe /PID $process.Id /T /F | Out-Null
    }
    if ($server) { & $adb -P $ServerPort kill-server 2>$null | Out-Null }
}
