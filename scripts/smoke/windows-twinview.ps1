# Exercise the actual unpackaged WinUI app on a non-input desktop, using only its disposable data home.
param(
    [Parameter(Mandatory)][string]$Exe,
    [Parameter(Mandatory)][string]$HomeDir,
    [Parameter(Mandatory)][string]$Out,
    [Parameter(Mandatory)][string]$Places,
    [string]$Building = '仙林/教4',
    [string]$Origin = '仙林/图书馆'
)
$ErrorActionPreference = 'Stop'
$Exe = (Resolve-Path -LiteralPath $Exe).Path
$home_ = (Resolve-Path -LiteralPath $HomeDir).Path
if (!(Test-Path -LiteralPath (Join-Path $home_ '.twinview-smoke-home') -PathType Leaf)) {
    throw 'Create .twinview-smoke-home in a disposable data directory, never in the ordinary StuDev data home.'
}
$Places = (Resolve-Path -LiteralPath $Places).Path
$Out = [IO.Path]::GetFullPath($Out)
$null = New-Item -ItemType Directory -Force $Out
. (Join-Path $PSScriptRoot 'windows-isolation.ps1')
. (Join-Path $PSScriptRoot 'windows-map-viewport.ps1')
if (![SmokeDesktop]::IsIsolated()) {
    if ($env:STUDEV_SMOKE_DESKTOP) { throw 'The map may only be tested on a separate non-input desktop.' }
    Invoke-OnSmokeDesktop $PSCommandPath @{ Exe=$Exe; HomeDir=$home_; Out=$Out; Places=$Places; Building=$Building; Origin=$Origin } $Out
    return
}
if (!(Test-Path -LiteralPath (Join-Path $home_ 'device.json'))) { '{"tray":false}' | Set-Content -LiteralPath (Join-Path $home_ 'device.json') -Encoding utf8NoBOM }
$record = Get-Content -LiteralPath $Places -Raw | ConvertFrom-Json
$target = ($record | Where-Object id -EQ $Building | Select-Object -First 1).names[0]
$fromName = ($record | Where-Object id -EQ $Origin | Select-Object -First 1).names[0]
$start = [Diagnostics.ProcessStartInfo]::new($Exe)
$start.Environment['STUDEV_DATA_DIR'] = $home_
$start.Environment['STUDEV_SMOKE_MAP_VIEWPORT'] = '1'
$start.Environment['STUDEV_SMOKE_MAP_TRACE'] = '1'
$start.ArgumentList.Add('--background')
$app = [Diagnostics.Process]::Start($start)
$crashLog = Join-Path $home_ 'crash.log'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -Path (Join-Path $PSScriptRoot 'windows-owned.cs')
$A = [System.Windows.Automation.AutomationElement]
$Tree = [System.Windows.Automation.TreeScope]
function Alive([string]$step) {
    if ($app.HasExited) { throw "the app is gone after: $step`n$(if (Test-Path $crashLog) { Get-Content $crashLog -Raw })" }
    if (Test-Path $crashLog) { throw "the app crashed during: $step`n$(Get-Content $crashLog -Raw)" }
    Write-Output "ok  $step"
}
function Windows() { $A::RootElement.FindAll($Tree::Children, [System.Windows.Automation.PropertyCondition]::new($A::ProcessIdProperty, $app.Id)) }
function Capture([string]$name) {
    $bounds_ = [Owned]::CaptureBounds($mainHandle, $app.Id)
    $bitmap_ = [System.Drawing.Bitmap]::new($bounds_.Right - $bounds_.Left, $bounds_.Bottom - $bounds_.Top)
    $graphics_ = [System.Drawing.Graphics]::FromImage($bitmap_)
    try {
        $context_ = $graphics_.GetHdc()
        try { if (-not [Owned]::PrintWindow($mainHandle, $context_, 2)) { throw "cannot capture owned window: $name" } }
        finally { $graphics_.ReleaseHdc($context_) }
        $directory_ = $Out
        New-Item -ItemType Directory -Path $directory_ -Force | Out-Null
        $bitmap_.Save((Join-Path $directory_ "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $graphics_.Dispose(); $bitmap_.Dispose() }
}
$Prop = [System.Windows.Automation.PropertyCondition]
function Is($property, $value) { $Prop::new($property, $value) }
function Both($a, $b) { [System.Windows.Automation.AndCondition]::new($a, $b) }
$Pressable = Is $A::IsInvokePatternAvailableProperty $true
$Editable = Both (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Edit)) (Is $A::IsValuePatternAvailableProperty $true)
# The search is the provider's own: a condition goes to the app, not every element through this script.
function Find($root, $condition, [scriptblock]$match, [string]$step, [int]$seconds = 20) {
    $elapsed = [Diagnostics.Stopwatch]::StartNew()
    while ($elapsed.Elapsed.TotalSeconds -lt $seconds) {
        if ($root) { foreach ($e in $root.FindAll($Tree::Descendants, $condition)) { try { if (-not $match -or (& $match $e)) { return $e } } catch {} } }
        Start-Sleep -Milliseconds 500
    }
    throw "not found after ${seconds}s: $step"
}
function Press($root, $what, [string]$step, [int]$seconds = 20) {
    $e = if ($what -is [string]) { Find $root (Both $Pressable (Is $A::NameProperty $what)) $null $step $seconds } else { Find $root $Pressable $what $step $seconds }
    $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Start-Sleep -Milliseconds 900
    Alive $step
}
function Healthy {
    Alive 'map remains running'
    if ($window.FindFirst($Tree::Descendants, (Is $A::NameProperty '地图暂时打不开，请稍后重试。'))) { throw 'The map reported a load error.' }
}
function AssertLabel([string]$name, [int]$seconds=25) {
    Find $window (Is $A::NameProperty $name) { param($e) -not $e.Current.IsOffscreen } "visible $name" $seconds | Out-Null
}
try {
    for ($i = 0; $i -lt 120; $i++) {
        $mainHandle = [Owned]::Of([uint32]$app.Id, 'StuDev') | Select-Object -First 1
        if ($mainHandle) { break }
        Start-Sleep -Milliseconds 250
    }
    if (!$mainHandle) { throw 'the main window never appeared' }
    [Owned]::ShowForTest($mainHandle)
    $window = $A::FromHandle($mainHandle)
    # The title is set before Shell.Place(); the first tab exists only after that startup resize.
    Find $window (Is $A::AutomationIdProperty 'timetable') $null 'the shell completed its initial placement' 30 | Out-Null
    [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
    try {
        $picker = Find $window (Is $A::NameProperty '你在哪个班？') $null 'optional first-run class picker' 6
        if ($picker) {
            $edit = Find $window $Editable $null 'class input'
            $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('B240402')
            Press $window 'B240402' 'select a public class in the isolated home'
        }
    } catch { if (!$picker) { Alive 'existing timetable preferences' } else { throw } }
    Press $window '地图' 'open the real map board' 30
    $label = Find $window (Both $Pressable (Is $A::NameProperty $target)) { param($e) -not $e.Current.IsOffscreen } 'rendered, projected campus building' 14
    $placeMarker = $label.Current.BoundingRectangle
    if ($placeMarker.Width -le 0 -or $placeMarker.Height -le 0) { throw 'the projected building label has no extent' }
    Healthy
    Capture '01-campus'
    $mapModules = @($app.Modules | Where-Object { $_.ModuleName -match '(?i)maplibre|twinview|d3d12' } | Select-Object -ExpandProperty ModuleName)
    if ('twinview_native.dll' -notin $mapModules -or ($mapModules -match '(?i)maplibre')) { throw 'Wrong renderer modules loaded in StuDev.exe.' }
    [pscustomobject]@{ app=$Exe; pid=$app.Id; modules=$mapModules; building=$target } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $Out 'process.json')
    Press $window $target 'select the visible teaching building'
    Press $window '1 层' 'open the first floor'
    AssertLabel "$target 1 层"
    Start-Sleep -Milliseconds 350
    Capture '02-floor-wide'
    [Owned]::ResizeForTest($mainHandle, $app.Id, 600, 880)
    AssertLabel "$target 1 层"
    Capture '03-floor-narrow'
    [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)

    # The app's ordinary WinUI pointer path is tried without switching the user's input desktop.
    $evening = $false
    try {
    $ruler = Find $window (Is $A::NameProperty '查看时间') { param($e) -not $e.Current.IsOffscreen } 'campus-time ruler' 4
    $bounds = $ruler.Current.BoundingRectangle
    $x = [int]($bounds.Left + $bounds.Width * .92)
    $y = [int]($bounds.Top + 13)
    [Owned]::Mouse($mainHandle,$x,$y,0x0200,0)
    [Owned]::Mouse($mainHandle,$x,$y,0x0201,1)
    Start-Sleep -Milliseconds 150
    [Owned]::Mouse($mainHandle,$x,$y,0x0202,0)
    Start-Sleep -Milliseconds 1200
    $evening = @($window.FindAll($Tree::Descendants, (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text))) |
        Where-Object {$_.Current.Name -match '^(20|21):[0-5][0-9]$'}).Count -gt 0
    if ($evening) { Capture '04-evening' }
    } catch { Alive 'time and capture attempt' }
    if (!$evening) { Write-Output 'unverified: ruler pointer from the isolated desktop' }
    Press $window '后一天' 'change the campus date using the existing control'
    Press $window '前一天' 'return to the original campus date'


    Press $window '去这里' 'start shared route selection'
    $edit = Find $window $Editable { param($e) $e.Current.Name -eq '出发地' } 'route origin entry'
    $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($fromName)
    $routePanel = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($edit)
    Press $routePanel $fromName 'select the campus library origin'
    foreach ($mode in '步行', '骑行') {
        if ($mode -eq '骑行') { Press $window $mode 'switch to bicycle routing' }
        Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -match "^$mode [1-9][0-9]* 分钟 · ([0-9.]+ 公里|[0-9]+ 米)$" } "computed $mode route" 18 | Out-Null
        Healthy
        Start-Sleep -Milliseconds 350
        Capture $(if($mode -eq '步行'){'05-route-walk'}else{'06-route-bike'})
    }
    Press $window '结束导航' 'end routing'
    Healthy
    [pscustomobject]@{ use='winui-off-input-desktop'; map=$true; floorWide=$true; floorNarrow=$true; walk=$true; bike=$true; timePointer=$evening; modules=$mapModules } |
        ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $Out 'acceptance.json')
} catch {
    try {
        Capture 'failure'
        $window.FindAll($Tree::Descendants, [System.Windows.Automation.Condition]::TrueCondition) |
            Where-Object { -not $_.Current.IsOffscreen -and $_.Current.Name } |
            ForEach-Object { $_.Current.Name } | Select-Object -First 180 |
            Set-Content -LiteralPath (Join-Path $Out 'visible-controls.txt') -Encoding utf8NoBOM
    } catch {}
    throw
} finally {
    if (!$app.HasExited) { $app.Kill(); $app.WaitForExit(5000) | Out-Null }
    Write-MapViewportLog $home_
    $proof = Join-Path $home_ 'twinview-map-proof.ndjson'
    if (Test-Path -LiteralPath $proof) { Copy-Item -LiteralPath $proof -Destination $Out -Force }
    foreach ($bitmap in Get-ChildItem -LiteralPath $home_ -File -Filter 'twinview-*.bmp') {
        $view = [System.Drawing.Bitmap]::new($bitmap.FullName)
        try { $view.Save((Join-Path $Out ($bitmap.BaseName + '.png')), [System.Drawing.Imaging.ImageFormat]::Png) }
        finally { $view.Dispose() }
    }
}
