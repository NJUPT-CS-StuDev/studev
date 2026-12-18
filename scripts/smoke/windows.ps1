# The Windows app as it ships, opened and used before it is released, in a home of its own so no one's records are
# touched: a class chosen, the four boards, a search, and a desktop widget opened on one of its lessons. After every
# step the app must still be running and must not have written a crash log. Usage: pwsh windows.ps1 -Exe <StuDev.exe>
param([Parameter(Mandatory)] [string]$Exe, [switch]$KeepData, [switch]$Online, [switch]$RoutesOnly, [switch]$Conversations, [switch]$ParallelReplies)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-isolation.ps1')
. (Join-Path $PSScriptRoot 'windows-map-viewport.ps1')
$tempBase = 'D:\Temp\codex\studev-windows-smoke'
if ($env:STUDEV_SMOKE_ROOT) {
    $tempBase = [IO.Path]::GetFullPath($env:STUDEV_SMOKE_ROOT).TrimEnd('\')
    if (!$tempBase.StartsWith('D:\Temp\codex\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Use a dedicated Windows smoke directory.' }
}
if (![SmokeDesktop]::IsIsolated()) {
    if ($env:STUDEV_SMOKE_DESKTOP) { throw 'The app can only be tested on an isolated, non-input desktop.' }
    New-Item -ItemType Directory -Path $tempBase -Force | Out-Null
    $options = @{ Exe = (Resolve-Path -LiteralPath $Exe).Path }
    foreach ($name in 'KeepData', 'Online', 'RoutesOnly', 'Conversations', 'ParallelReplies') {
        if ($PSBoundParameters[$name]) { $options[$name] = $true }
    }
    Invoke-OnSmokeDesktop $PSCommandPath $options $tempBase
    return
}
Write-Output 'Windows acceptance is running on a separate, non-input desktop.'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$release = Get-Content -LiteralPath (Join-Path $repo '.data/campus-release.json') -Raw | ConvertFrom-Json
$product = Get-Content -LiteralPath (Join-Path $repo 'product.json') -Raw | ConvertFrom-Json
$places = Get-Content -LiteralPath (Join-Path $repo "public/data/$($release.version)/space/$($product.campus.id)/entities.json") -Raw | ConvertFrom-Json
$building = $places | Where-Object id -EQ $product.campus.opens | Select-Object -First 1
$origin = $places | Where-Object id -EQ "$($product.campus.id)/图书馆" | Select-Object -First 1
$knowledge = Get-Content -LiteralPath (Join-Path $repo "public/data/$($release.version)/knowledge/knowledge.json") -Raw | ConvertFrom-Json
$course = $knowledge.courses | Where-Object name -EQ '数据结构' | Select-Object -First 1
$topic = $knowledge.topics | Where-Object { $_.taught_by -contains $course.id -and $_.references.Count -gt 0 } | Select-Object -First 1
$reference = $topic.references | Select-Object -First 1
$ownSchedule = (Get-Content -LiteralPath (Join-Path $repo "public/data/$($release.version)/teaching/$($release.teaching)/classes/B240402.json") -Raw | ConvertFrom-Json).meetings
$managedCourse = $ownSchedule | Where-Object { $_.course.name -like '*计算机通信与网络*' } | Select-Object -First 1
$managedName = $managedCourse.course.name -replace '[（(].*?[)）]', ''
$allMeetings = @(Get-Content -LiteralPath (Join-Path $repo "public/data/$($release.version)/teaching/$($release.teaching)/meetings.json") -Raw | ConvertFrom-Json)
$ownTeachingGroups = @($ownSchedule.teaching_class.id)
$catalogCourse = $allMeetings | Where-Object { $_.teaching_class.id -notin $ownTeachingGroups -and $_.course.code -and $_.teachers.Count -gt 0 } | Select-Object -First 1
$catalogName = ($catalogCourse.course.name -replace '[（(].*?[)）]', '').Trim()
$navTeacher = ($ownSchedule | Where-Object { $_.teachers.Count -gt 0 } | Select-Object -First 1).teachers[0].name
$navExam = Get-Content -LiteralPath (Join-Path $repo "public/data/$($release.version)/exams/$($release.exams)/exams.json") -Raw | ConvertFrom-Json | Select-Object -First 1
$scheduleCopy = (Get-Content -LiteralPath (Join-Path $repo 'design/strings.json') -Raw | ConvertFrom-Json).schedule
$examIndex = Get-Content -LiteralPath (Join-Path $repo "public/data/$($release.version)/exams/$($release.exams)/index.json") -Raw | ConvertFrom-Json -DateKind String
$examChanges = @(Get-Content -LiteralPath (Join-Path $repo "public/data/$($release.version)/exams/$($release.exams)/changes.json") -Raw | ConvertFrom-Json -DateKind String)
$classIds = @((Get-Content -LiteralPath (Join-Path $repo "public/data/$($release.version)/teaching/$($release.teaching)/classes.json") -Raw | ConvertFrom-Json).id)
$affectedExam = $examChanges | Where-Object { $_.class -in $classIds } | Select-Object -First 1
if (-not $affectedExam -or -not ($examIndex.history | Where-Object baseline)) { throw 'the actual release has no exam baseline or affected class' }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -Path (Join-Path $PSScriptRoot 'windows-owned.cs')
$A = [System.Windows.Automation.AutomationElement]
$Tree = [System.Windows.Automation.TreeScope]
$home_ = Join-Path $tempBase ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $home_ | Out-Null
'{"tray":false}' | Set-Content -LiteralPath (Join-Path $home_ 'device.json') -Encoding utf8NoBOM
# A real public TCP conversation replay, stored through the application's normal chat schema.
# Viewing its recorded calls needs no account and never sends another request to a model.
$traceMessages = @(Get-Content -LiteralPath (Join-Path $PSScriptRoot 'fixtures/ai-tcp.json') -Raw | ConvertFrom-Json -AsHashtable)
$traceNodes = @(); $traceChosen = @{}; $traceParent = ''
for ($traceIndex = 0; $traceIndex -lt $traceMessages.Count; $traceIndex++) {
    $traceId = "ai-replay-message-$traceIndex"
    $traceNodes += @{ id = $traceId; parent = $traceParent; message = $traceMessages[$traceIndex] }
    $traceChosen[$traceParent] = $traceId; $traceParent = $traceId
}
$traceCalls = @($traceMessages | ForEach-Object { if ($_.ContainsKey('tool_calls')) { $_.tool_calls } })
$traceRead = $traceCalls | Where-Object { $_.function.name -eq 'read' } | Select-Object -First 1
if (-not $traceRead -or $traceMessages[-1].role -ne 'assistant') { throw 'the real AI conversation fixture is incomplete' }
$fixture = $null
if ($ParallelReplies) {
    $fixtureStart = [Diagnostics.ProcessStartInfo]::new((Get-Command node).Source)
    $fixtureStart.CreateNoWindow = $true
    $fixtureStart.ArgumentList.Add((Join-Path $PSScriptRoot 'replies.mjs'))
    $fixtureStart.ArgumentList.Add($home_)
    $fixture = [Diagnostics.Process]::Start($fixtureStart)
    for ($tryPort = 0; $tryPort -lt 60 -and !(Test-Path (Join-Path $home_ 'port')); $tryPort++) { Start-Sleep -Milliseconds 100 }
    if ($fixture.HasExited -or !(Test-Path (Join-Path $home_ 'port'))) { throw 'The local reply stream did not start' }
    $port = [int](Get-Content -LiteralPath (Join-Path $home_ 'port') -Raw)
    $provider = @{ id = '4b81b5b33d754c82bea23ed27c03a4ff'; name = '并发验收'; address = "http://127.0.0.1:$port/v1"; key = 'test-only'; enabled = $true; models = @(@{id='fixture'; enabled=$true}) }
    $catalog = @{ providers = @($provider) } | ConvertTo-Json -Depth 8 -Compress
    Add-Type -AssemblyName System.Security.Cryptography.ProtectedData
    New-Item -ItemType Directory -Path (Join-Path $home_ 'ai') -Force | Out-Null
    $protected = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($catalog), [Text.Encoding]::UTF8.GetBytes('studev-windows-v1'), [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes((Join-Path $home_ 'ai/providers.bin'), $protected)
}
if ($RoutesOnly) {
    # Ordinary public links exercise the same native entry used by actual AI route cards.
    $links = @(
        @{ label='楼内位置'; from='仙林/教1-102'; to='仙林/教1-101' },
        @{ label='楼内跨层'; from='仙林/教1-101'; to='仙林/教1-201' },
        @{ label='同一教室'; from='仙林/教1-101'; to='仙林/教1-101' },
        @{ label='查看二层'; from='仙林/教1-101'; to='仙林/教1/2' },
        @{ label='错误起点'; from='仙林/不存在的起点'; to='仙林/教1-101' },
        @{ label='跨楼骑行'; from='仙林/教1-101'; to='仙林/教2-101'; mode='bike' }
    ) | ForEach-Object { "[$($_.label)](/map/?from=$([uri]::EscapeDataString($_.from))&nav=$([uri]::EscapeDataString($_.to))$(if($_.mode){'&mode='+$_.mode}))" }
    $traceNodes = @(@{ id='route-links-question'; parent=''; message=@{ role='user'; content='查看这些校园地点的路线与楼层。' } }, @{ id='route-links'; parent='route-links-question'; message=@{ role='assistant'; content=$links -join "`n`n" } })
    $traceChosen = @{ ''='route-links-question'; 'route-links-question'='route-links' }
}
$traceSeed = @{ current = 'ai-replay'; chats = @(@{ id = 'ai-replay'; title = ''; updated = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); proposals = @(); thread = @{ nodes = $traceNodes; chosen = $traceChosen } }) }
if ($ParallelReplies) {
    $traceSeed.current = 'parallel-a'
    $traceSeed.chats = @(
        foreach ($letter in 'a','b') {
            $node = "intro-$letter"
            @{ id = "parallel-$letter"; title = "并发会话 $letter"; updated = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                modelChoice = @{ providerId = $provider.id; modelId = 'fixture' }; proposals = @()
                thread = @{ nodes = @(@{ id = $node; parent = ''; message = @{ role='user'; content="第 $letter 个会话" } }); chosen = @{ '' = $node } } }
        }
    )
}
New-Item -ItemType Directory -Path (Join-Path $home_ 'ai') -Force | Out-Null
$traceSeed | ConvertTo-Json -Depth 50 -Compress | Set-Content -LiteralPath (Join-Path $home_ 'ai/chats.json') -Encoding utf8NoBOM
# Before publication, exercise the exact compiled release through the normal offline cache.
# The isolated home is populated as a device that already fetched this release; app code has no test reader.
if (-not $Online) {
    $cacheRoot = Join-Path $home_ 'cache/campus-v5'
    New-Item -ItemType Directory -Path $cacheRoot -Force | Out-Null
    $facts = Join-Path $cacheRoot $release.base.TrimStart('/')
    New-Item -ItemType Directory -Path $facts -Force | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $repo "public$($release.base)") | Where-Object Name -NotIn @('space','knowledge','search','search-base','texts') | Copy-Item -Destination $facts -Recurse
    foreach ($base in @($release.map_base,$release.knowledge_base,$release.search_base,$release.texts_base,$release.search_stable_base) | Where-Object { $_ }) {
        $destination = Join-Path $cacheRoot $base.TrimStart('/')
        New-Item -ItemType Directory -Path (Split-Path $destination) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $repo "public$base") -Destination (Split-Path $destination) -Recurse
    }
    Copy-Item -LiteralPath (Join-Path $repo '.data/campus-release.json') -Destination (Join-Path $cacheRoot 'release.json')
}
$start = [Diagnostics.ProcessStartInfo]::new($Exe)
$start.Environment['STUDEV_DATA_DIR'] = $home_
$start.Environment['STUDEV_SMOKE_MAP_VIEWPORT'] = '1'
$start.ArgumentList.Add('--background')
$app = $null
$crashLog = Join-Path $home_ 'crash.log'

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
        # A release run keeps the screenshots independently of the disposable profile.
        $directory_ = Join-Path $(if ($env:STUDEV_SMOKE_ROOT -and !$KeepData) { $tempBase } else { $home_ }) 'screenshots'
        New-Item -ItemType Directory -Path $directory_ -Force | Out-Null
        $bitmap_.Save((Join-Path $directory_ "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $graphics_.Dispose(); $bitmap_.Dispose() }
}
$Prop = [System.Windows.Automation.PropertyCondition]
function Is($property, $value) { $Prop::new($property, $value) }
function Both($a, $b) { [System.Windows.Automation.AndCondition]::new($a, $b) }
$Pressable = [System.Windows.Automation.OrCondition]::new(
    (Is $A::IsInvokePatternAvailableProperty $true), (Is $A::IsTogglePatternAvailableProperty $true),
    (Is $A::IsSelectionItemPatternAvailableProperty $true))
function Invoke-Control($element) {
    $pattern = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
    } elseif ($element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) {
        $pattern.Select()
    } else {
        $element.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()
    }
}
$Editable = Both (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Edit)) (Is $A::IsValuePatternAvailableProperty $true)
# The search is the provider's own: a condition goes to the app, not every element through this script.
function Find($root, $condition, [scriptblock]$match, [string]$step, [int]$seconds = 20) {
    $elapsed = [Diagnostics.Stopwatch]::StartNew()
    while ($elapsed.Elapsed.TotalSeconds -lt $seconds) {
        if ($root) { foreach ($e in $root.FindAll($Tree::Descendants, $condition)) { try { if (-not $match -or (& $match $e)) { return $e } } catch {} } }
        Start-Sleep -Milliseconds 500
    }
    # What the window showed when the step was missed outlives the isolated home, which is removed with the run.
    try { Capture 'missed'; Copy-Item -LiteralPath (Join-Path $home_ 'screenshots\missed.png') -Destination (Join-Path $tempBase 'missed.png') -Force } catch {}
    try {
        $visible = $root.FindAll($Tree::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name } | Where-Object { $_ } | Select-Object -Unique -First 45
        Write-Host ('On screen: ' + ($visible -join ' | '))
    } catch {}
    throw "not found after ${seconds}s: $step"
}
function Press($root, $what, [string]$step, [int]$seconds = 20) {
    $e = if ($what -is [string]) { Find $root (Both $Pressable (Is $A::NameProperty $what)) $null $step $seconds } else { Find $root $Pressable $what $step $seconds }
    Invoke-Control $e
    Start-Sleep -Milliseconds 900
    Alive $step
}
function SetValue($element, [string]$text) { $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($text) }
function Fill($root, [scriptblock]$match, [string]$text, [string]$step) {
    $e = Find $root $Editable $match $step
    SetValue $e $text
    Start-Sleep -Milliseconds 1200
    if ($e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -cne $text) { throw "the input changed during: $step" }
    Alive $step
}
function InWindow($element, [string]$step) {
    $bounds_ = $element.Current.BoundingRectangle
    $windowBounds_ = $window.Current.BoundingRectangle
    if ($element.Current.IsOffscreen -or $bounds_.Width -le 0 -or $bounds_.Height -le 0 -or
        $bounds_.Left -lt $windowBounds_.Left -or $bounds_.Right -gt $windowBounds_.Right -or
        $bounds_.Top -lt $windowBounds_.Top -or $bounds_.Bottom -gt $windowBounds_.Bottom) { throw "the control is clipped: $step" }
    Alive $step
}
function PressText($root, [string]$text, [string]$step) {
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    for ($i = 0; $i -lt 40; $i++) {
        foreach ($e in $root.FindAll($Tree::Descendants, (Is $A::NameProperty $text))) {
            $parent = $e
            for ($depth = 0; $parent -and $depth -lt 4; $depth++) {
                if ($parent.GetCurrentPropertyValue($A::IsInvokePatternAvailableProperty) -or $parent.GetCurrentPropertyValue($A::IsTogglePatternAvailableProperty) -or $parent.GetCurrentPropertyValue($A::IsSelectionItemPatternAvailableProperty)) {
                    Invoke-Control $parent
                    Start-Sleep -Milliseconds 900
                    Alive $step
                    return
                }
                $parent = $walker.GetParent($parent)
            }
        }
        Start-Sleep -Milliseconds 500
    }
    throw "No control for ${text}: $step"
}

function MapHealthy() {
    foreach ($message in '地图暂时打不开，请稍后重试。', '没有找到路线。') {
        if ($window.FindFirst($Tree::Descendants, (Is $A::NameProperty $message))) { throw "map failure: $message" }
    }
}

function Assert-Selection([string]$label, [string]$value) {
    $group = Find $window (Both (Is $A::NameProperty $label) (Is $A::IsSelectionPatternAvailableProperty $true)) $null "the $label selector"
    $selected = $group.GetCurrentPattern([System.Windows.Automation.SelectionPattern]::Pattern).Current.GetSelection()
    if ($selected.Count -ne 1 -or $selected[0].Current.Name -cne $value) { throw "expected $label to select only $value" }
    InWindow $selected[0] "$label selects $value"
}

function PickFilter([string]$label, [string]$value) {
    $group_ = Find $window (Is $A::AutomationIdProperty "filter:$label") $null "the $label filter"
    $item_ = Find $group_ (Both (Is $A::IsSelectionItemPatternAvailableProperty $true) (Is $A::NameProperty $value)) $null "the $value filter choice"
    $item_.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
    Start-Sleep -Milliseconds 350
}

function FilterSheet() {
    function Scope() { Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -match '^2024级 · 计算机科学与技术(?: · \d+项筛选)?$' } 'the inherited knowledge scope' }
    Assert-Selection '知识视图' '课程目录'
    Press $window '课程关系' 'open relations in the same knowledge scope'
    Assert-Selection '知识视图' '课程关系'
    Find $window (Is $A::NameProperty '查看课程') $null 'focus the graph on a course' | Out-Null
    Press $window '课程目录' 'return to the catalog'
    Assert-Selection '知识视图' '课程目录'
    $original_ = (Scope).Current.Name
    if ($window.FindFirst($Tree::Descendants, (Is $A::AutomationIdProperty 'filter:学年'))) { throw 'the knowledge homepage exposes advanced filter fields' }
    Press $window '筛选' 'open the knowledge filter sheet'
    foreach ($label_ in '入学年份', '专业', '学年', '课程类别', '修读要求') {
        Find $window (Is $A::AutomationIdProperty "filter:$label_") $null "the $label_ filter belongs to the sheet" | Out-Null
    }
    PickFilter '学年' '大四'
    Capture 'knowledge-filter-sheet'
    Press $window '取消' 'cancel draft knowledge filters'
    if ((Scope).Current.Name -cne $original_) { throw 'cancelling draft filters changed the knowledge scope' }
    Press $window '筛选' 'reopen knowledge filters'
    PickFilter '学年' '大二'
    Press $window '应用筛选' 'apply the chosen knowledge filters together'
    if ((Scope).Current.Name -notmatch ' · 1项筛选$') { throw 'applying a draft filter did not update the scope summary' }
    Press $window '筛选' 'open the applied knowledge filters'
    Press $window '重置' 'reset only the draft to the personal scope'
    Press $window '应用筛选' 'apply the personal knowledge scope'
    if ((Scope).Current.Name -cne $original_) { throw 'reset did not restore the inherited personal scope' }
    Alive 'knowledge filters stay in their sheet; cancel, apply and reset preserve their intended state'
}

function TaskCourse {
    Press $window '还书' 'edit the saved task'
    Press $window {param($e) $e.Current.Name -like '关联课程，*'} 'open searchable courses'
    Fill $window {param($e) $e.Current.Name -eq '搜索课程'} $managedName 'find the full course name'
    $code = $managedCourse.course.code.ToUpperInvariant()
    Press $window {param($e) $e.Current.AutomationId -eq $code} 'link the course to the saved task'
    $linked = Get-Content $taskFile -Raw | ConvertFrom-Json | Where-Object title -EQ '还书'
    if ($linked.course -cne $code -or $linked.due.date -ne $quick[0].due.date) { throw 'Linking the course changed the task or its deadline.' }
    Press $window {param($e) $e.Current.Name -like '关联课程，*'} 'reopen the same list'
    Fill $window {param($e) $e.Current.Name -eq '搜索课程'} '没有这一门课程' 'filter the selected course out'
    Fill $window {param($e) $e.Current.Name -eq '搜索课程'} '' 'restore all courses'
    $option = Find $window (Is $A::AutomationIdProperty $code) $null 'the selected course is available after clearing the query'
    if (!$option.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { throw 'The selected course was lost after clearing the query.' }
    Press $window '不关联课程' 'remove only the course link'
    $unlinked = Get-Content $taskFile -Raw | ConvertFrom-Json | Where-Object title -EQ '还书'
    if ($unlinked.course -or $unlinked.due.date -ne $quick[0].due.date) { throw 'Removing the link changed the task or its deadline.' }
    Press $window '关闭' 'return from saved task'
}

function ManagedCourses() {
    Press $window { param($e) $e.Current.AutomationId -eq 'me' } 'the labeled personal entry'
    Press $window { param($e) $e.Current.AutomationId -eq 'menu:profile:schedule' } 'schedule management'
    Press $window '课程' 'one list for public and personal courses'
    Assert-Selection '课程显示状态' '已显示'
    Press $window $managedName 'open the actual public course details'
    Find $window (Is $A::NameProperty '上课安排') $null 'course details show all published arrangements' | Out-Null
    Press $window '编辑名称' 'open personal course-name editing'
    Fill $window { param($e) $e.Current.Name -eq '课程名称' } 'SmokeRenamed' 'rename this public course for the current person'
    Capture 'course-name-edit'
    Press $window '保存名称' 'save the personal course name'
    Find $window (Is $A::NameProperty 'SmokeRenamed') $null 'the course details show the saved personal name' | Out-Null
    Press $window '编辑名称' 'reopen personal name editing'
    Press $window '恢复原名' 'restore its original public name'
    Find $window (Is $A::NameProperty $managedName) $null 'the course details show the restored public name' | Out-Null
    $beforeLabs = (Get-Content -LiteralPath (Join-Path $home_ 'preferences.json') -Raw | ConvertFrom-Json).labs | ConvertTo-Json -Depth 20 -Compress
    Press $window '隐藏这门课' 'hide the public teaching class'
    $afterHide = Get-Content -LiteralPath (Join-Path $home_ 'preferences.json') -Raw | ConvertFrom-Json
    if ($afterHide.timetable.($release.teaching).hidden -notcontains $managedCourse.teaching_class.id) { throw 'hiding the course did not persist its public teaching-class identity' }
    if (($afterHide.labs | ConvertTo-Json -Depth 20 -Compress) -cne $beforeLabs) { throw 'hiding a theoretical course changed laboratory attendance' }
    Press $window '已隐藏' 'show hidden courses only'
    Assert-Selection '课程显示状态' '已隐藏'
    Press $window $managedName 'hidden courses retain their details'
    if ($window.FindFirst($Tree::Descendants, (Is $A::NameProperty '相关实验'))) { throw 'unconfirmed lab in personal course' }
    Press $window '恢复到课表' 'restore the hidden public course'
    Press $window '添加课程' 'choose how to add a course'
    Press $window '手动添加课程' 'add a personal course through the same course manager'
    Fill $window { param($e) $e.Current.Name -eq '课程名称' } 'SmokeCourse' 'name a personal course'
    Fill $window { param($e) $e.Current.Name -eq '地点' } 'SmokeRoom' 'set its place'
    Fill $window { param($e) $e.Current.Name -eq '教师' } 'SmokeTeacher' 'set its teacher'
    Press $window '添加课程' 'save the new personal course'
    $personalBefore = (Get-Content -LiteralPath (Join-Path $home_ 'preferences.json') -Raw | ConvertFrom-Json).timetable.($release.teaching).custom | Where-Object name -EQ 'SmokeCourse'
    if (@($personalBefore).Count -ne 1) { throw 'adding the personal course did not create exactly one course' }
    Press $window 'SmokeCourse' 'open the personal course details'
    Find $window (Is $A::NameProperty 'SmokeTeacher') $null 'the personal teacher is visible in details' | Out-Null
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -like '*SmokeRoom*' } 'the personal place is visible in details' | Out-Null
    Press $window '编辑课程' 'edit the same personal course'
    Fill $window { param($e) $e.Current.Name -eq '课程名称' } 'SmokeEdited' 'edit its name'
    Fill $window { param($e) $e.Current.Name -eq '地点' } 'SmokeRoom2' 'edit its place'
    Press $window '保存修改' 'save personal course changes'
    $personalAfter = (Get-Content -LiteralPath (Join-Path $home_ 'preferences.json') -Raw | ConvertFrom-Json).timetable.($release.teaching).custom | Where-Object id -EQ $personalBefore.id
    if (@($personalAfter).Count -ne 1 -or $personalAfter.name -cne 'SmokeEdited' -or $personalAfter.room -cne 'SmokeRoom2' -or $personalAfter.teacher -cne 'SmokeTeacher') { throw 'editing a personal course did not preserve its identity and update its fields' }
    Find $window (Is $A::NameProperty 'SmokeEdited') $null 'updated name in open course details' | Out-Null
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -like '*SmokeRoom2*' } 'updated place in open course details' | Out-Null
    Press $window '删除自定义课程' 'remove the personal course from this isolated test instance'
    $removed = (Get-Content -LiteralPath (Join-Path $home_ 'preferences.json') -Raw | ConvertFrom-Json).timetable.($release.teaching).custom | Where-Object id -EQ $personalBefore.id
    if ($null -ne $removed) { throw 'the removed course remains stored' }
    Press $window '返回' 'back to schedule management'
    Press $window '导入实验表' 'experiments belong to schedule management'
    Find $window (Is $A::NameProperty '复制提示词') $null 'lab prompt' | Out-Null
    $sheet = @{ term = $release.teaching; issues = @(); rows = @(@{course='云计算';project='实验上机';week=3;weekday=4;periods=@(6,7);location='计科楼401'}) } | ConvertTo-Json -Compress -Depth 6
    Fill $window { param($e) $e.Current.Name -eq '实验表 JSON' } $sheet 'enter the lab transcription'
    Press $window '预览实验表' 'review the imported lab'
    Press $window '确认导入' 'adopt the reviewed lab'
    Press $window { param($e) $e.Current.AutomationId -eq 'me' } 'open profile after importing'
    Press $window { param($e) $e.Current.AutomationId -eq 'menu:profile:schedule' } 'open schedule after importing'
    Press $window '导入实验表' 'show the adopted lab'
    Find $window (Is $A::IsTogglePatternAvailableProperty $true) { param($e) $e.Current.Name -match '^参加.+实验$' } 'experiment attendance is independent' | Out-Null
    Press $window { param($e) $e.Current.Name -match ' · \d+ 次$' } 'open experimental sessions separately from attendance'
    Capture 'lab-detail'
    Press $window '关闭' 'close labs'
    Alive 'public course rename/hide/restore, independent labs and personal course create/edit/delete'
}

function ReferenceGroups() {
    Press $window { param($e) $e.Current.Name -eq '知识' -and $e.Current.AutomationId -ne 'knowledge' } 'return to the course catalog'
    Fill $window { param($e) $e.Current.Name -eq '筛选课程' } '军事理论' 'find a course with many real reference passages'
    PressText $window '军事理论' 'open the military-theory course outline'
    $military = $knowledge.topics | Where-Object id -EQ '军事理论/现代国防观' | Select-Object -First 1
    PressText $window $military.title 'open the topic with a large reference group'
    $group = $military.references | Group-Object material | Sort-Object Count -Descending | Select-Object -First 1
    $prefix = "knowledge-reference:$($group.Name)#"
    function RefCount() { @($window.FindAll($Tree::Descendants, $Pressable) | Where-Object { $_.Current.AutomationId.StartsWith($prefix, [StringComparison]::Ordinal) }).Count }
    Find $window (Both $Pressable (Is $A::NameProperty "展开全部 $($group.Count) 处")) $null 'the long reference group starts collapsed' 30 | Out-Null
    if ((RefCount) -ne 3) { throw 'the long reference group must start with three preview passages' }
    Press $window "展开全部 $($group.Count) 处" 'expand every recorded passage'
    Find $window (Is $A::NameProperty '收起') { param($e) $e.GetCurrentPropertyValue($A::IsExpandCollapsePatternAvailableProperty) -and [string]$e.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq 'Expanded' } 'expanded references announce their state' | Out-Null
    if ((RefCount) -ne $group.Count) { throw 'the expanded group did not retain every exact reference' }
    Press $window '收起' 'collapse the large reference group again'
    if ((RefCount) -ne 3) { throw 'the reference group did not return to three previews' }
    Alive 'large reference groups expand and collapse without losing links'
}

function ExamHistory {
    Press $window '学期' 'open the personal term'
    InWindow (Find $window (Is $A::NameProperty '切换学期，第一学期') $null 'the selected term') 'closed semester fits on one line'
    Capture 'timetable-first-term'
    Press $window '算法与数据结构设计' 'open the real practice course details'
    Find $window (Is $A::NameProperty '无固定课时') $null 'practice notes match the term' | Out-Null
    Find $window (Is $A::NameProperty '陈兴国 的课表') $null 'the practice teacher links to a timetable' | Out-Null
    Capture 'practice-detail'
    Press $window '不上这门课' 'hide an off-grid practice'
    Press $window '已隐藏 1 门' 'inspect hidden practice courses'
    Press $window '算法与数据结构设计' 'open the hidden practice'
    Press $window '恢复这门课' 'restore the practice'
    Press $window '切换学期，第一学期' 'open the semester menu'
    Assert-Selection '切换学期' '第一学期 · 本学期'
    Capture 'timetable-semester-picker'
    Press $window '第二学期' 'open the published second term'
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name.StartsWith('暑假 ·') } 'the second term has its published summer break' | Out-Null
    Capture 'timetable-second-term'
    Press $window '排早锻炼' 'plan without a published spring notice'
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -match '^2月22日 – \d+月\d+日 · \d\d:\d\d–\d\d:\d\d$' } 'the run date range and time are readable' | Out-Null
    Press $window { param($e) $e.Current.Name -like '2月22日*点一下排上' } 'select a morning on the calendar'
    Find $window (Is $A::NameProperty '已排 1') $null 'selected morning counts once' | Out-Null
    Press $window { param($e) $e.Current.Name -like '2月23日*点一下排上' } 'also select a day without a first-period class'
    Find $window (Is $A::NameProperty '已排 2') $null 'two planned mornings' | Out-Null
    Capture 'timetable-run'
    Press $window '完成' 'return to the spring calendar'
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Button)) { param($e) $e.Current.Name -like '2月22日*早锻炼*' } 'the calendar keeps the planned morning' | Out-Null
    Press $window '周' 'show the planned morning on the same week axis as classes'
    foreach ($width in 600, 1280) {
        [Owned]::ResizeForTest($mainHandle, $app.Id, $width, 880)
        Start-Sleep -Milliseconds 600
        $first = Find $window $Pressable { param($e) $e.Current.Name -like '2027-02-22 * 08:00–*' } 'Monday starts with a class at eight'
        $start = $first.Current.BoundingRectangle.Top
        $row = $null
        foreach ($morningDate in '2027-02-22', '2027-02-23') {
            $morning = Find $window $Pressable { param($e) $e.Current.Name -like "$morningDate 早锻炼 *" } 'accessible morning time and date'
            InWindow $morning "morning remains actionable at width $width"
            $name = Find $morning (Is $A::NameProperty '早锻炼') { param($e) !$e.Current.IsOffscreen -and $e.Current.BoundingRectangle.Height -gt 0 } 'visible morning label'
            InWindow $name 'morning label fits within its slot'
            $target = $morning.Current.BoundingRectangle
            $ink = $name.Current.BoundingRectangle
            if ($ink.Top -lt $target.Top -or $ink.Bottom -gt $target.Bottom -or $ink.Height -lt $target.Height / 2) { throw 'clipped morning label' }
            if ($target.Bottom -gt $start) { throw 'morning tap target crossed first period' }
            if ([Math]::Abs(($ink.Left + $ink.Right) - ($target.Left + $target.Right)) -gt 2) { throw "morning label off centre at width $width on ${morningDate}: label=$ink button=$target, X delta=$(($ink.Left + $ink.Right - $target.Left - $target.Right) / 2)" }
            Write-Host "verified morning centre at width $width on ${morningDate}: X delta=$(($ink.Left + $ink.Right - $target.Left - $target.Right) / 2) px"
            if ($null -ne $row -and [Math]::Abs($ink.Top - $row) -gt 1) { throw 'morning labels on different rows' }
            $row = $ink.Top
        }
        Capture "timetable-week-run-$width"
    }
    [Owned]::ResizeForTest($mainHandle, $app.Id, 600, 880)
    Press $window '学期' 'return to the planned morning'
    Press $window '排早锻炼' 'edit the spring plan'
    Press $window { param($e) $e.Current.Name -like '2月22日*点一下去掉' } 'remove the planned morning'
    Press $window { param($e) $e.Current.Name -like '2月23日*点一下去掉' } 'remove the second planned morning'
    Press $window '完成' 'finish editing the spring calendar'
    Press $window '周' 'keep the selected semester in week view'
    Find $window (Is $A::NameProperty '第 1 周') $null 'spring opens at the first week' | Out-Null
    Press $window '切换学期，第二学期' 'check the semester in week view'
    Assert-Selection '切换学期' '第二学期'
    Find $window (Is $A::NameProperty '第一学期 · 本学期') $null 'the actual semester is still marked' | Out-Null
    Press $window '第二学期' 'keep the selected semester and dismiss the menu'
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Button)) { param($e) $e.Current.Name.Contains('编译原理') } 'the first week displays the actual class courses' | Out-Null
    Capture 'timetable-spring-week'
    Press $window '今天' 'return to the current semester'
    Find $window (Is $A::NameProperty '切换学期，第一学期') $null 'the actual semester is selected' | Out-Null
    [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
    Press $window '考试' 'open the personal exam arrangements'
    $latest = $examIndex.history[-1]
    $count = @($examChanges | Where-Object { $_.version -eq $latest.id -and $_.class -eq 'B240402' }).Count
    $impact = if ($count) { "本班 $count 门考试有变动" } else { $scheduleCopy.classUnchanged }
    $latestExamVersion = Find $window (Is $A::AutomationIdProperty "exam-version:$($latest.id)") { param($e) $e.Current.Name.EndsWith("$impact · 当前版本") } 'the latest update reports the published class impact' 30
    InWindow $latestExamVersion 'the latest exam update is visible without scrolling'
    $examHeading = Find $window (Is $A::NameProperty '班级考表更新记录') $null 'the exam history has a heading'
    if ($examHeading.Current.BoundingRectangle.Left -le ($window.Current.BoundingRectangle.Left + $window.Current.BoundingRectangle.Width / 2)) {
        throw 'exam history should occupy the second column in a wide window'
    }
    Capture 'exam-wide'
    $baseline = $examIndex.history | Where-Object baseline | Select-Object -First 1
    Press $window { param($e) $e.Current.AutomationId -eq "exam-version:$($baseline.id)" } 'open the original exam baseline'
    [Owned]::ResizeForTest($mainHandle, $app.Id, 600, 880)
    [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
    Find $window (Is $A::AutomationIdProperty "exam-version:$($baseline.id)") { param($e) [string]$e.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq 'Expanded' } 'the selected history survives a responsive redraw' | Out-Null
    Find $window (Is $A::NameProperty '当前版本') $null 'the current version remains identified while viewing history' | Out-Null
    Capture 'exam-unaffected-baseline'

    Press $window { param($e) $e.Current.AutomationId -eq 'me' } 'open personal settings to select an affected class'
    Press $window { param($e) $e.Current.AutomationId -eq 'menu:profile:schedule' } 'schedule from profile'
    Press $window '班级' 'choose another real class'
    Fill $window { param($e) $e.Current.Name -eq '班号或专业' } $affectedExam.class 'find a real affected class'
    Press $window { param($e) $e.Current.AutomationId -eq $affectedExam.class } 'select the affected class'
    Press $window { param($e) $e.Current.AutomationId -eq 'timetable' } 'return to the affected class timetable'
    Press $window '学期' 'open the affected class term'
    Press $window { param($e) $e.Current.Name.StartsWith('考试') -and $e.Current.Name.Length -lt 8 } 'open the affected class exams'
    Press $window { param($e) $e.Current.AutomationId -eq "exam-version:$($affectedExam.version)" } 'open the real update affecting this class'
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name.Contains($affectedExam.course.name) } 'the actual changed course is named' | Out-Null
    $sitting = if ($affectedExam.after) { $affectedExam.after[0] } else { $affectedExam.before[0] }
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name.Contains($sitting.date) -and $e.Current.Name.Contains($sitting.start) } 'the actual added or previous sitting is explained' | Out-Null
    $version = $examIndex.history | Where-Object id -EQ $affectedExam.version | Select-Object -First 1
    Find $window (Is $A::NameProperty "学校发布的文件 · $($version.files.Count) 份") $null 'the selected version shows its files directly' | Out-Null
    foreach ($file in $version.files) { Find $window (Both $Pressable (Is $A::NameProperty ("官方附件：" + ($file.file -replace '^\d{4}-\d{2}-\d{2}-', '')))) $null 'the official file name links directly to its attachment' | Out-Null }
    $announcements = @($window.FindAll($Tree::Descendants, $Pressable) | Where-Object { $_.Current.Name.StartsWith('官方公告：') })
    if ($announcements.Count -ne @($version.files.notice | Select-Object -Unique).Count) { throw 'the same official announcement is repeated for each file' }
    Capture 'exam-affected-official-sources'
    Alive 'real exam versions, baseline, class impact and official sources'

    Press $window { param($e) $e.Current.AutomationId -eq 'me' } 'restore the personal class after exam acceptance'
    Press $window { param($e) $e.Current.AutomationId -eq 'menu:profile:schedule' } 'schedule from profile'
    Press $window '班级' 'restore the original class'
    Fill $window { param($e) $e.Current.Name -eq '班号或专业' } 'B240402' 'find the original class'
    Press $window { param($e) $e.Current.AutomationId -eq 'B240402' } 'restore B240402'
    Press $window { param($e) $e.Current.AutomationId -eq 'timetable' } 'return to the original timetable'
}

function SearchNavigation {
    Press $window { param($e) $e.Current.AutomationId -eq 'search' } 'open native entity search'
    Press $window '教务' 'scope search to campus academic entities'
    Fill $window { param($e) $e.Current.Name -eq '搜索' } 'B240402' 'search a real class'
    Press $window 'B240402' 'open the class timetable inside Windows' 45
    Find $window (Is $A::NameProperty '我的课表') $null 'the class result opened a native timetable' | Out-Null

    Press $window { param($e) $e.Current.AutomationId -eq 'search' } 'search a teacher'
    Fill $window { param($e) $e.Current.Name -eq '搜索' } $navTeacher 'search a released teacher'
    Press $window $navTeacher 'open the teacher timetable inside Windows' 45
    Find $window (Is $A::NameProperty "$navTeacher 老师") $null 'the teacher result retains its identity' | Out-Null

    Press $window { param($e) $e.Current.AutomationId -eq 'search' } 'search a course catalogue entry'
    Fill $window { param($e) $e.Current.Name -eq '搜索' } $catalogCourse.course.code 'search a released course code'
    Press $window $catalogName 'open the native course catalogue details' 45
    Find $window (Is $A::NameProperty '选择教学班') $null 'the course details are inside the app' | Out-Null
    Press $window { param($e) $e.Current.AutomationId -eq "catalog-teaching-class:$($catalogCourse.teaching_class.id)" } 'inspect a real teaching group'
    Find $window (Is $A::NameProperty '上课安排') $null 'course arrangements reuse the course manager details' | Out-Null
    Press $window '预览课表' 'preview that teaching group over the personal timetable'
    Find $window (Is $A::NameProperty "预览 · $catalogName") $null 'the preview retains its teaching group' | Out-Null
    Capture 'native-course-preview'
    Press $window '加入课表' 'add the previewed published group'
    $added = (Get-Content -LiteralPath (Join-Path $home_ 'preferences.json') -Raw | ConvertFrom-Json).timetable.($release.teaching).added
    if ($added -notcontains $catalogCourse.teaching_class.id) { throw 'the native preview did not add its teaching group' }
    Press $window { param($e) $e.Current.AutomationId -eq 'search' } 'return to the same course result'
    Press $window $catalogName 'reopen the chosen native course' 45
    Press $window { param($e) $e.Current.AutomationId -eq "catalog-teaching-class:$($catalogCourse.teaching_class.id)" } 'inspect the chosen teaching group'
    Press $window '从我的课表移除' 'restore this isolated timetable after the add test'

    Press $window { param($e) $e.Current.AutomationId -eq 'search' } 'search a real exam'
    $examName = ($navExam.course.name -replace '[（(].*?[)）]', '').Trim()
    Fill $window { param($e) $e.Current.Name -eq '搜索' } "$examName 考试 $($navExam.date)" 'search the exact course and exam date'
    Press $window "$examName 考试" 'open the exam result inside Windows' 45
    Press $window $examName 'open the actual exam tile on the linked day'
    $date = [DateOnly]::ParseExact($navExam.date, 'yyyy-MM-dd')
    $dateSaid = "$($date.Month)月$($date.Day)日"
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name.Contains($dateSaid) -and $e.Current.Name.Contains($navExam.start) } 'the exam link preserved its actual day and time' | Out-Null
    Capture 'native-exam-search-link'
    Press $window '关闭' 'close the native exam details'
    Press $window '我的课表' 'return from the course timetable to the personal timetable'
    Alive 'class, teacher, course, preview/add/remove and exam search results remain native'
}


function ConversationAcceptance() {
    Press $window '分享 StuDev' 'open sharing from the window header'
    $shareLink = Find $window (Is $A::NameProperty 'StuDev 官网链接') $null 'the public site link is available to share'
    if ($shareLink.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -cne "$($product.origin)/") {
        throw 'sharing should offer the public site URL'
    }
    Capture 'share'
    Press $window '关闭' 'close sharing'
    Press $window 'AI' 'the AI board'
    [Owned]::ResizeForTest($mainHandle, $app.Id, 480, 330)
    Start-Sleep -Milliseconds 600
    $question = { param($e) $e.Current.Name -eq '问点什么' }
    Fill $window $question ($traceMessages[-1].content -replace '\s+', ' ') 'draft a multiline follow-up without sending'
    InWindow (Find $window (Is $A::AutomationIdProperty 'ai-provider') $null 'model selector') 'model remains visible below the draft'
    InWindow (Find $window (Both $Pressable (Is $A::NameProperty '发送')) $null 'send control') 'send remains visible below the draft'
    Capture 'ai-short-draft'
    Fill $window $question '' 'clear local draft'
    [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
    Press $window '对话选项' 'conversation actions'
    Press $window '重命名' 'open rename'
    Find $window (Both $Editable (Is $A::NameProperty '对话名称')) $null 'title is editable' | Out-Null
    Capture 'ai-rename'
    Press $window '取消' 'cancel rename'
    Press $window '对话选项' 'more conversation actions'
    Press $window '删除' 'review before deleting a conversation'
    Find $window (Is $A::NameProperty '删除对话？') $null 'ask before removing this chat' | Out-Null
    Press $window '取消' 'retain this conversation'
    Find $window $Pressable { param($element) $element.Current.Name -like '*TCP*真题*' } 'the saved conversation remains available' | Out-Null
    InWindow (Find $window (Is $A::AutomationIdProperty 'ai-provider') $null 'the model trigger') 'model is inside the composer'
    Press $window {param($e) $e.Current.AutomationId -eq 'ai-provider'} 'choose model'
    Capture 'ai-model-menu'
    Fill $window { param($e) $e.Current.Name -eq '搜索模型或服务商' } 'ModelNameDoesNotExist' 'filter unavailable model'
    Find $window (Is $A::NameProperty '没有匹配的模型') $null 'empty model state' | Out-Null
    Fill $window { param($e) $e.Current.Name -eq '搜索模型或服务商' } '' 'clear the model filter'
    Find $window (Is $A::AutomationIdProperty 'free/auto') $null 'the default model is still available' | Out-Null
    Press $window '添加或管理模型…' 'model settings'
    Capture 'ai-models'
    Press $window '返回' 'return from models'
    Fill $window { param($element) $element.Current.Name -eq '搜索对话' } 'TCP' 'find a real conversation by its title'
    Find $window $Pressable { param($element) $element.Current.Name -like '*TCP*真题*' } 'the saved conversation matches history search' | Out-Null
    $traceHeadId = 'ai-steps:ai-replay-message-0'
    $traceHead = Find $window (Is $A::AutomationIdProperty $traceHeadId) $null 'the recorded AI tool calls'
    if ($traceHead.Current.Name -notmatch '读原文') { throw 'the real AI trace summary omits the recorded reads' }
    Press $window { param($e) $e.Current.AutomationId -eq $traceHeadId } 'expand the real AI tool-call record'
    $shownCalls = @($window.FindAll($Tree::Descendants, $Pressable) | Where-Object { $_.Current.AutomationId.StartsWith('ai-call:') })
    if ($shownCalls.Count -ne $traceCalls.Count) { throw "the AI trace shows $($shownCalls.Count) calls instead of all $($traceCalls.Count)" }
    $traceReadId = "ai-call:$($traceRead.id)"
    Press $window { param($e) $e.Current.AutomationId -eq $traceReadId } 'inspect the exact arguments and result of an original-text read'
    $readArgument = ($traceRead.function.arguments | ConvertFrom-Json).id
    $traceArguments = Find $window (Is $A::AutomationIdProperty 'ai-call-arguments') $null 'the AI call arguments'
    $traceResult = Find $window (Is $A::AutomationIdProperty 'ai-call-result') $null 'the AI call result'
    if (-not $traceArguments.Current.Name.Contains($readArgument) -or -not $traceResult.Current.Name.Contains('TCP')) { throw 'the AI call details lost their original reference or text result' }
    Capture 'ai-call-details'
    Press $window '关闭' 'close the AI call details'
    Press $window { param($e) $e.Current.AutomationId -eq $traceHeadId } 'collapse the AI tool-call record'
    Alive 'the complete recorded AI calls and their raw JSON details remain inspectable'
    $resourceId = 'ai-resources:ai-replay-message-0'
    Find $window (Is $A::AutomationIdProperty $resourceId) { param($e) [string]$e.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq 'Collapsed' } 'the references start as one folded line' | Out-Null
    Press $window { param($e) $e.Current.AutomationId -eq $resourceId } 'expand the real reference links'
    Find $window (Is $A::AutomationIdProperty $resourceId) { param($e) [string]$e.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq 'Expanded' } 'the compact reference rows are expanded' | Out-Null
    Capture 'ai-references'
    Press $window '新对话' 'return to the welcome screen without deleting the saved chat'
    Find $window (Is $A::NameProperty 'StuDev AI') $null 'the new conversation carries the product name' | Out-Null
    InWindow (Find $window (Is $A::NameProperty '找空教室') $null 'the short classroom suggestion') 'the classroom suggestion is fully visible'
    Capture 'ai-welcome'
    Press $window '找空教室' 'draft the classroom question'
    $draft = Find $window (Both $Editable (Is $A::NameProperty '问点什么')) $null 'the conversation input'
    if ($draft.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -cne '今天下午哪里有空教室？') {
        throw 'the suggestion did not fill the editable input'
    }
    Press $window { param($e) $e.Current.Name -like '工具权限*' } 'open tool permissions'
    $item = Find $window (Is $A::NameProperty '管理工具') $null 'manage tools'
    $item.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Find $window (Is $A::NameProperty 'StuDev MCP') $null 'campus tools' | Out-Null
    Find $window (Is $A::NameProperty '外部 MCP') $null 'external tools' | Out-Null
    Find $window (Is $A::NameProperty '实验功能') $null 'experiments after providers' | Out-Null
    $switch = Find $window (Is $A::NameProperty 'Local Runtime') { param($e) $e.GetCurrentPropertyValue($A::IsTogglePatternAvailableProperty) } 'optional local tools'
    $setting = $switch.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    if ([string]$setting.Current.ToggleState -ne 'Off') { throw 'Local Runtime was enabled before consent' }
    Capture 'tool-groups'
    $setting.Toggle()
    Find $window (Is $A::NameProperty 'Local Runtime 客户端密钥') $null 'local token only after opt in' | Out-Null
    $setting.Toggle()
    Find $window (Is $A::NameProperty 'Local Runtime') { param($e) $e.GetCurrentPropertyValue($A::IsTogglePatternAvailableProperty) -and [string]$e.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -eq 'Off' } 'disable local tools' | Out-Null
    Press $window '返回' 'return from tools'
}

function ParallelAcceptance() {
    function Seen([string]$id) {
        $seenFile = Join-Path $home_ "$id.started"
        for ($poll = 0; $poll -lt 75 -and !(Test-Path -LiteralPath $seenFile); $poll++) { Start-Sleep -Milliseconds 100 }
        if (!(Test-Path -LiteralPath $seenFile)) { throw "Conversation $id never sent its request" }
    }
    Press $window 'AI' 'open the conversation board'
    Fill $window { param($e) $e.Current.Name -eq '问点什么' } '这周有哪些考试' 'ask in the first conversation'
    Press $window '发送' 'start the first held response'
    Seen 'a'
    Find $window $Pressable { param($e) $e.Current.Name -like '工具权限*' -and $e.Current.IsEnabled } 'tool settings remain available' | Out-Null
    Find $window $Pressable { param($e) $e.Current.Name -like '选择模型*' -and $e.Current.IsEnabled } 'the model picker remains available' | Out-Null
    Press $window '新对话' 'open a new conversation while the first runs'
    Press $window '并发会话 b' 'open a second conversation while the first runs'
    Fill $window { param($e) $e.Current.Name -eq '问点什么' } '今天哪里有空教室' 'ask in the second conversation'
    Press $window '发送' 'start the second held response without releasing the first'
    Seen 'b'
    Press $window { param($e) $e.Current.AutomationId -eq 'search' } 'navigate away during both replies'
    Press $window 'AI' 'return to ongoing replies'
    Press $window '并发会话 a' 'reopen the first reply'
    Press $window '停止' 'stop only the first reply'
    Find $window (Is $A::NameProperty '发送') $null 'the first request stopped' | Out-Null
    Press $window '并发会话 b' 'reopen the independent second reply'
    Find $window (Is $A::NameProperty '停止') $null 'the second request is still writing' | Out-Null
    Set-Content -LiteralPath (Join-Path $home_ 'b.finish') -Value ''
    Find $window (Is $A::NameProperty '发送') $null 'the second reply completed' | Out-Null
    $record = Get-Content -LiteralPath (Join-Path $home_ 'ai/chats.json') -Raw | ConvertFrom-Json -AsHashtable
    $answersA = @(($record.chats | Where-Object id -ceq 'parallel-a').thread.nodes.message | Where-Object role -ceq 'assistant' | ForEach-Object content)
    $answersB = @(($record.chats | Where-Object id -ceq 'parallel-b').thread.nodes.message | Where-Object role -ceq 'assistant' | ForEach-Object content)
    if ($answersA.Count -ne 1 -or $answersB.Count -ne 1 -or $answersA[0] -cne '考试的部分回答' -or $answersB[0] -cne '空教室的完整回答') {
        throw "Replies were not saved to their own conversations: $answersA / $answersB"
    }
    Write-Output 'Windows independent streamed replies passed'
}

function PersonalMenuAcceptance {
    Press $window { param($e) $e.Current.AutomationId -eq 'me' } 'the me board'
    Find $window (Both $Pressable (Is $A::NameProperty '收集')) $null 'collections have a browser entry' | Out-Null
    Find $window (Is $A::NameProperty '意见反馈 · 提供校园资料') $null 'one collection entry explains feedback and contributions' | Out-Null
    if ($window.FindFirst($Tree::Descendants, (Both $Pressable (Is $A::NameProperty '成员')))) { throw 'members must be hidden for guests' }
    Capture 'collaboration-browser-entries'
    if (!$Online) {
        Press $window '登录或注册' 'open login'
        Press $window { param($e) $e.Current.AutomationId -eq 'account-submit' } 'reject blank login locally'
        Find $window (Is $A::NameProperty '请填写学号。') $null 'login asks for a student number' | Out-Null
        Capture 'login-invalid'
        Fill $window { param($e) $e.Current.AutomationId -eq 'account-login-student' } 'X000000' 'type an example student number'
        Press $window { param($e) $e.Current.AutomationId -eq 'account-submit' } 'reject blank password locally'
        Find $window (Is $A::NameProperty '请填写密码。') $null 'login asks for a password' | Out-Null
        Press $window { param($e) $e.Current.AutomationId -eq 'account-register' } 'open registration'
        Press $window { param($e) $e.Current.AutomationId -eq 'account-register-submit' } 'reject blank registration locally'
        Find $window (Is $A::NameProperty '请填写学号。') $null 'registration asks for a student number' | Out-Null
        Capture 'register-invalid'
        Fill $window { param($e) $e.Current.AutomationId -eq 'account-register-student' } 'X000001' 'type a different example on the registration form'
        Press $window { param($e) $e.Current.AutomationId -eq 'account-register-submit' } 'registration checks the next field'
        Find $window (Is $A::NameProperty '请填写真实姓名。') $null 'missing name error' | Out-Null
        Press $window '返回' 'back to login'
        $number=Find $window (Is $A::AutomationIdProperty 'account-login-student') $null 'the original draft is present'
        if ($number.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -cne 'X000000') {throw 'login draft was lost upon returning'}
        Press $window '返回' 'back to profile'
    }
    Press $window '关于 StuDev' 'show the active data release'
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name.EndsWith("数据 $($release.version)") } 'show the release ID independently of the app version' | Out-Null
    Capture 'release-version'
    Press $window '返回' 'return from About'
    Press $window { param($e) $e.Current.AutomationId -eq 'menu:profile:appearance' } 'open appearance'
    Press $window '搜索下移' 'move search below knowledge'
    Find $window (Both $Pressable (Is $A::NameProperty '搜索上移')) { param($e) $e.Current.IsEnabled } 'search can now move up' | Out-Null
    Capture 'custom-navigation'
    Press $window '恢复默认导航' 'restore the default entries'
    Press $window '返回' 'return from appearance to profile'
    Press $window { param($e) $e.Current.AutomationId -eq 'menu:profile:schedule' } 'schedule is available from the profile'
    Press $window '导入考表' 'the exam import guide'
    Find $window (Both $Pressable (Is $A::NameProperty '选择个人考表')) $null 'the exam file picker is available' | Out-Null
    Capture 'personal-exam-guide'
    Press $window '返回' 'return to the schedule menu'
    Find $window (Both $Pressable (Is $A::NameProperty '导入课表')) $null 'the course import is in the same menu' | Out-Null
    Press $window '导出到日历' 'open calendar export in the schedule menu'
    Find $window (Both $Pressable (Is $A::NameProperty '保存日历文件')) { param($e) $e.Current.IsEnabled } 'local entries are available to save' | Out-Null
    Capture 'calendar-export'
    Press $window '返回' 'return from calendar to the schedule menu'
    Press $window '关闭' 'close the schedule menu'
    Press $window { param($e) $e.Current.AutomationId -eq 'me' } 'reopen the personal menu'
}

function Get-SmokeWindow($process) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while (!$process.HasExited -and $clock.Elapsed.TotalSeconds -lt 30) {
        $handle = [Owned]::Of([uint32]$process.Id, 'StuDev') | Select-Object -First 1
        if ($handle) {
            [Owned]::ShowForTest($handle)
            return $handle
        }
        Start-Sleep -Milliseconds 50
    }
    throw 'the main window never appeared'
}

# With a wide first layout there may be no breakpoint change to redraw the page.
# Hold the refresh connection open so it cannot rescue a missed first render.
function Test-BundledWeek {
    $dir = Join-Path $home_ 'first-launch'
    New-Item -ItemType Directory -Path $dir | Out-Null
    '{"class":"B240402"}' | Set-Content -LiteralPath (Join-Path $dir 'preferences.json') -Encoding utf8NoBOM
    $today = [DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-dd')
    ConvertTo-Json -InputObject @(@{id = 'report'; title = 'Report'; due = @{date = $today}; modified = [DateTimeOffset]::UtcNow.ToString('o')}) |
        Set-Content -LiteralPath (Join-Path $dir 'tasks.json') -Encoding utf8NoBOM
    '{"tray":false}' | Set-Content -LiteralPath (Join-Path $dir 'device.json') -Encoding utf8NoBOM
    $hold = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $hold.Start()
    try {
        $launch = [Diagnostics.ProcessStartInfo]::new($Exe)
        $launch.Environment['STUDEV_DATA_DIR'] = $dir
        $launch.Environment['HTTPS_PROXY'] = "http://127.0.0.1:$($hold.LocalEndpoint.Port)"
        $launch.Environment['NO_PROXY'] = ''
        $launch.ArgumentList.Add('--background')
        $app = [Diagnostics.Process]::Start($launch)
        $mainHandle = Get-SmokeWindow $app
        [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
        $window = $A::FromHandle($mainHandle)
        Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -like '*B240402*' } 'packaged class before any online response' 10 | Out-Null
        Find $window (Both $Pressable (Is $A::NameProperty '周')) $null 'packaged week controls' 3 | Out-Null
        Write-Output 'ok  wide first launch renders the bundled timetable before the network responds'
        $layers = Find $window (Is $A::NameProperty '日程图层') $null 'layer menu on the week axis'
        $clock = $layers.FindFirst($Tree::Descendants, (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)))
        $clockHeight = if ($clock) { $clock.Current.BoundingRectangle.Height } else { 0 }
        [Owned]::ResizeForTest($mainHandle, $app.Id, 480, 330)
        Start-Sleep -Milliseconds 600
        foreach ($title in '周', '今天', '日程图层', '截止', 'Report') {
            InWindow (Find $window (Is $A::NameProperty $title) $null $title) "short window keeps $title visible"
        }
        if ($clockHeight -gt 0) {
            $layers = Find $window (Is $A::NameProperty '日程图层') $null 'compact layer menu'
            $clock = Find $layers (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) $null 'live clock'
            InWindow $clock 'live clock remains visible above deadlines'
            if ($clock.Current.BoundingRectangle.Height -lt $clockHeight - 1) { throw 'the deadline row clipped the clock' }
        }
        Capture 'timetable-short'
        $viewer = Find $window (Is $A::IsScrollPatternAvailableProperty $true) {
            param($item) $item.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern).Current.VerticallyScrollable
        } 'scrollable week'
        $viewer.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern).SetScrollPercent(-1, 100)
        Start-Sleep -Milliseconds 600
        InWindow (Find $window (Is $A::NameProperty '12') $null 'last period') 'the last period is reachable'
        Capture 'timetable-short-end'
    } finally {
        $hold.Stop()
        if ($app -and !$app.HasExited) { $app.Kill(); $app.WaitForExit(5000) | Out-Null }
    }
}

try {
    if (!$Online -and !$RoutesOnly -and !$ParallelReplies) { Test-BundledWeek }
    $app = [Diagnostics.Process]::Start($start)
    $mainHandle = Get-SmokeWindow $app
    $window = $A::FromHandle($mainHandle)
    # The title is set before Shell.Place(); the first tab exists only after that startup resize.
    Find $window (Is $A::AutomationIdProperty 'timetable') $null 'the shell completed its initial placement' 30 | Out-Null
    [Owned]::ResizeForTest($mainHandle, $app.Id, 600, 880)
    Alive 'open the app'
    if ($ParallelReplies) {
        [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
        ParallelAcceptance
        return
    }
    if ($Conversations) {
        [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
        ConversationAcceptance
        PersonalMenuAcceptance
        Find $window (Both $Pressable (Is $A::NameProperty '收集')) $null 'feedback is in the collection catalog' | Out-Null
        Press $window '关于 StuDev' 'open About'
        Find $window (Both $Pressable (Is $A::NameProperty '产品介绍')) $null 'the product introduction' | Out-Null
        Capture 'help-back'
        Press $window '返回' 'return beside the Help page title'
        Write-Output 'Windows conversation and sharing acceptance passed'
        return
    }
    if ($RoutesOnly) {
        Press $window 'AI' 'open the saved route links'
        # The released network reaches these two classroom doors. A distinct room has a real path,
        # while trying to route to oneself should only present the locations.
        foreach ($case in @(@('楼内位置','教1-101'), @('楼内跨层','教1-201'), @('同一教室','教1-101'))) {
            PressText $window $case[0] 'follow a public route link'
            if ($case[0] -eq '同一教室') {
                Find $window (Is $A::NameProperty '同在教1') $null 'identical room presents locations' 30 | Out-Null
                Find $window (Is $A::NameProperty "目的地：1 层 · $($case[1])") $null 'same room location' | Out-Null
            } else {
                Find $window (Is $A::NameProperty "到 $($case[1])") $null 'walk to the door of the requested classroom' 30 | Out-Null
                Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -match '^步行 (?:不到 1|\d+) 分钟 · [1-9]' } 'an actual indoor walk with a positive distance' 30 | Out-Null
            }
            if ($window.FindFirst($Tree::Descendants, (Both (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) (Is $A::NameProperty '0 米')))) { throw 'indoor location produced a zero-metre road' }
            Capture $case[0]
            Press $window 'AI' 'return to the same saved route links'
        }
        PressText $window '查看二层' 'follow a floor entity link'
        Press $window '查看楼层' 'open the requested floor'
        Find $window (Is $A::NameProperty '教1 2 层') $null 'the floor link selects floor two' 30 | Out-Null
        Capture 'route-floor'
        Press $window 'AI' 'return to route links'
        PressText $window '错误起点' 'follow an invalid explicit origin'
        Find $window (Is $A::NameProperty '没有找到出发地。') $null 'invalid explicit origin does not use GPS' | Out-Null
        Press $window 'AI' 'return to route links'
        PressText $window '跨楼骑行' 'follow the cycling route'
        Find $window (Is $A::NameProperty '路线终点为教2入口') $null 'road guidance ends at the real entrance' 30 | Out-Null
        Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -match '^骑行 (?:不到 1|\d+) 分钟 · [1-9]' } 'the URL retains cycling and a positive measured road distance' | Out-Null
        Find $window (Is $A::NameProperty '进入教2后，前往1 层 · 教2-101') $null 'the indoor target follows the measured road leg' | Out-Null
        Capture 'route-entrance'
        Write-Output 'Windows room/building/road routing acceptance passed'
        return
    }
    Find $window (Both $Pressable (Is $A::NameProperty '周')) $null 'week opens before class selection' 90 | Out-Null
    foreach ($label in '手动添加课程', '选择班级', '导入课表', '添加课程') {
        if ($window.FindFirst($Tree::Descendants, (Both $Pressable (Is $A::NameProperty $label)))) { throw "duplicate action on empty week: $label" }
    }
    Press $window '日程管理' 'unified entry without a class'
    Press $window '课程' 'open personal courses without a class'
    Press $window '添加课程' 'open adding options'
    Find $window (Both $Pressable (Is $A::NameProperty '手动添加课程')) $null 'manual schedules require no class' | Out-Null
    Press $window '返回' 'back to the course list'
    Press $window '返回' 'back to schedule'
    Press $window '班级' 'open the optional class picker'
    Fill $window $null 'B240402' 'search a class'
    InWindow (Find $window $Editable $null 'the class input') 'the class picker input fits the compact window'
    Capture 'compact-class-picker'
    Press $window { param($e) $e.Current.AutomationId -eq 'B240402' } 'choose B240402' 30
    foreach ($scale in '周', '学期', '待办', '天') {
        Press $window $scale "the $scale view" 30
        if ($scale -eq '周') {
            $first = Find $window $Pressable { param($e) $e.Current.Name -like '*查看当天' } 'a weekday opens its agenda'
            InWindow $first 'the selectable date is visible'
            InWindow (Find $window (Both $Pressable (Is $A::NameProperty '日程图层')) $null 'the layer settings') 'the layer settings fit'
            Capture 'compact-week'
        }
        if ($scale -eq '学期') {
            $dates_ = @($window.FindAll($Tree::Descendants, $Pressable) | Where-Object { $_.Current.Name -match '^\d+月\d+日' -and -not $_.Current.IsOffscreen })
            if ($dates_.Count -lt 7) { throw 'the compact term calendar has no visible week' }
            $left_ = ($dates_ | ForEach-Object { $_.Current.BoundingRectangle.Left } | Measure-Object -Minimum).Minimum
            $right_ = ($dates_ | ForEach-Object { $_.Current.BoundingRectangle.Right } | Measure-Object -Maximum).Maximum
            $windowBounds_ = $window.Current.BoundingRectangle
            if ($left_ -lt $windowBounds_.Left -or $right_ -gt $windowBounds_.Right -or $right_ - $left_ -lt $windowBounds_.Width * .7) { throw 'the compact term calendar is clipped or squeezed beside its secondary panel' }
            Capture 'compact-term-calendar'
            Alive 'the compact term calendar has room for all seven weekdays'
        }
        if ($scale -eq '待办') {
            if (@($window.FindAll($Tree::Descendants, (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text))) | Where-Object { $_.Current.Name.StartsWith('暂无待办') }).Count -ne 1) { throw 'Expected one empty-state label.' }
            if ($window.FindFirst($Tree::Descendants, (Both $Pressable (Is $A::NameProperty '周五前 交实验报告')))) { throw 'Example tasks are not saved tasks.' }
            Fill $window { param($e) $e.Current.Name -eq '添加待办' } 'Smoke task' 'type in the compact task input'
            InWindow (Find $window $Editable { param($e) $e.Current.Name -eq '添加待办' } 'the task input') 'the compact task input is fully visible'
            InWindow (Find $window (Both $Pressable (Is $A::NameProperty '添加')) $null 'the add-task action') 'the add-task action fits beside the input'
            Capture 'compact-task-input'
            Fill $window { param($e) $e.Current.Name -eq '添加待办' } '' 'clear the isolated task draft'
            $taskFile = Join-Path $home_ 'tasks.json'
            if ($window.FindFirst($Tree::Descendants, (Both $Pressable (Is $A::NameProperty '添加到待办')))) { throw 'Suggestions must be collapsed initially.' }
            if ($window.FindFirst($Tree::Descendants, (Both $Pressable (Is $A::NameProperty '待办建议')))) {
                Press $window '待办建议' 'open suggestions independently of saved tasks'
                Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -match '^\d+月\d+日 (实验|考试)$' } 'the original event date, not a deadline' | Out-Null
                Capture 'compact-task-offers'
                Press $window '添加到待办' 'preview a suggested task'
                Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -like '*暂不设置截止日期*' } 'confirmation explains when the task is due' | Out-Null
                Press $window '取消' 'cancel adding the suggested task'
                if ((Test-Path $taskFile) -and (Get-Content $taskFile -Raw | ConvertFrom-Json)) { throw 'Cancelled suggestion created a task.' }
                Press $window '添加到待办' 'preview the suggestion again'
                Press $window '保存' 'explicitly save one task'
                $saved = @(Get-Content $taskFile -Raw | ConvertFrom-Json)
                if ($saved.Count -ne 1 -or !$saved[0].title -or !$saved[0].course -or $saved[0].due -or $saved[0].date -or $null -ne $saved[0].start -or $saved[0].remind) {
                    throw 'A recommendation should create exactly one linked, unscheduled task after explicit consent.'
                }
                Alive 'saved suggestion has no date, deadline or reminder'
                Press $window $saved[0].title 'open the saved suggestion'
                Press $window '删除' 'review deletion'
                Find $window (Is $A::NameProperty '删除待办？') $null 'confirm task deletion' | Out-Null
                Press $window '取消' 'keep the task'
                Press $window '安排时间' 'choose a time for the saved task'
                Press $window '找一段空闲' 'preview the available slots'
                if (@(Get-Content $taskFile -Raw | ConvertFrom-Json)[0].date) { throw 'Previewing slots scheduled a task.' }
                Press $window '明天' 'schedule the task for tomorrow'
                Press $window '准时' 'request one on-time reminder'
                $scheduled = @(Get-Content $taskFile -Raw | ConvertFrom-Json)[0]
                if (!$scheduled.date -or $null -eq $scheduled.start -or $scheduled.due -or $scheduled.remind.Count -ne 1 -or $scheduled.remind[0] -ne 0) {
                    throw 'The task must have one reminder on the selected plan and no deadline.'
                }
                Press $window '不安排时间' 'remove the plan'
                $unscheduled = @(Get-Content $taskFile -Raw | ConvertFrom-Json)[0]
                if ($unscheduled.date -or $null -ne $unscheduled.start -or $unscheduled.remind) { throw 'Removing the plan kept its reminders.' }
                Press $window '关闭' 'return to the saved tasks'
            }
            Fill $window { param($e) $e.Current.Name -eq '添加待办' } '周五前 还书' 'enter an actual quick task'
            Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name.EndsWith(' 截止') } 'preview the deadline before saving' | Out-Null
            Press $window '添加' 'confirm the quick task'
            $draft = Find $window $Editable { param($e) $e.Current.Name -eq '添加待办' } 'the cleared task draft'
            if ($draft.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value.Length) { throw 'The saved title stayed in the task input.' }
            Press $window '完成 · 还书' 'complete only the selected task'
            Press $window '已完成 1 项' 'inspect its completed state'
            Press $window '标为未完成 · 还书' 'restore the same task'
            $quick = @(Get-Content $taskFile -Raw | ConvertFrom-Json | Where-Object title -EQ '还书')
            if ($quick.Count -ne 1 -or !$quick[0].due.date -or $quick[0].done) { throw 'The typed deadline, task identity or undo state was lost.' }
            Alive 'saving clears the input and undo preserves the quick task'
            TaskCourse
        }
    }
    ExamHistory
    SearchNavigation
    ManagedCourses
    [Owned]::ResizeForTest($mainHandle, $app.Id, 600, 880)
    Press $window '世界' 'the world tab'
    Find $window (Is $A::AutomationIdProperty 'world-views') $null 'the native map view picker' | Out-Null
    Find $window (Both $Pressable (Is $A::NameProperty $building.names[0])) { param($e) -not $e.Current.IsOffscreen } 'a real building projected over a rendered map frame' 60 | Out-Null
    MapHealthy
    Alive 'the map, drawn with its released building label'
    Capture 'map-campus'
    Press $window $building.names[0] 'select the building on the map'
    Find $window (Both $Pressable (Is $A::NameProperty '1 层')) $null 'the building floor controls' 30 | Out-Null
    Press $window '1 层' 'open the first floor'
    MapHealthy
    Find $window (Is $A::NameProperty "$($building.names[0]) 1 层") $null 'the selected floor in a narrow window' 30 | Out-Null
    Capture 'map-narrow-floor'
    [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
    Find $window (Both $Pressable (Is $A::NameProperty '1 层')) { param($e) -not $e.Current.IsOffscreen } 'the same floor controls after widening the window' 30 | Out-Null
    Capture 'map-wide-floor'
    Alive 'the map and floor controls work in both narrow and wide windows'
    Press $window '去这里' 'navigate to the selected building'
    Fill $window { param($e) $e.Current.Name -eq '出发地' } $origin.names[0] 'choose a route origin by place name'
    $from = Find $window $Editable { param($e) $e.Current.Name -eq '出发地' } 'the route origin'
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $routePanel = $walker.GetParent($from)
    Press $routePanel $origin.names[0] 'select the route origin'
    foreach ($travel in '步行', '骑行') {
        if ($travel -eq '骑行') { Press $window $travel 'switch to a bicycle route' }
        Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -match "^$travel [1-9][0-9]* 分钟 · ([0-9.]+ 公里|[0-9]+ 米)$" } "a computed $travel duration and distance" 30 | Out-Null
        MapHealthy
        Alive "the $travel route has a distance, duration and guidance"
    }
    Press $window '结束导航' 'finish navigation'
    [Owned]::ResizeForTest($mainHandle, $app.Id, 600, 880)
    Press $window '搜索' 'the search board'
    Press $window '全部' 'return from the academic scope to all search results'
    Press $window '近一周' 'switch to the last week'
    Assert-Selection '发布时间' '近一周'
    Press $window '全部时间' 'clear the time filter'
    Assert-Selection '发布时间' '全部时间'
    Fill $window { param($e) $e.Current.Name -eq '搜索' } '计算机' 'search 计算机'
    Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name -match '条结果' } 'search results (the search kernel)' 30 | Out-Null
    Alive 'search results'
    Fill $window { param($e) $e.Current.Name -eq '搜索' } '' 'browse community without a query'
    Press $window '社区' 'open the shared community search scope'
    Press $window '来源，全部来源' 'the community sources'
    $sourceSearch = { param($e) $e.Current.Name -eq '搜索来源' }
    Fill $window $sourceSearch '历年' 'search for the exam archive'
    Find $window (Both (Is $A::IsSelectionItemPatternAvailableProperty $true) (Is $A::NameProperty '南邮历年资料')) $null 'the exam archive source has its published name' | Out-Null
    Fill $window $sourceSearch '生存' 'search for the survival guide'
    Press $window '南邮生存手册' 'select the survival guide by its published name'
    Find $window (Both $Pressable (Is $A::NameProperty '来源，南邮生存手册')) $null 'the source picker shows the selected guide' | Out-Null
    Press $window '知识' 'the knowledge board'
    FilterSheet
    $input = Find $window $Editable { param($e) $e.Current.Name -eq '筛选课程' } 'the course input' 60
    $identity = [string]::Join(',', $input.GetRuntimeId())
    $code = [string]$course.codes[0]
    foreach ($value in @($code.Substring(0, 1), $code.Substring(0, 2), $code.Substring(0, 5), $code, '数据', $course.name, '', $code)) {
        SetValue $input $value
        Start-Sleep -Milliseconds 250
        $current = Find $window $Editable { param($e) $e.Current.Name -eq '筛选课程' } 'the same course input'
        if ([string]::Join(',', $current.GetRuntimeId()) -ne $identity) { throw "course input recreated after '$value'" }
        if ($current.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -cne $value) { throw "course query changed after '$value'" }
    }
    Alive 'the course input survives incremental typing, replacement and clearing'
    Capture 'knowledge-catalog'
    PressText $window $course.name 'open the course outline'
    PressText $window $topic.title 'open a topic from the outline'
    Find $window (Is $A::NameProperty '关联资料') $null 'the topic references' 30 | Out-Null
    Press $window { param($e) $e.Current.AutomationId -eq "knowledge-reference:$($reference.material)#$($reference.anchor)" } 'open the exact referenced material passage'
    $heading = Find $window (Is $A::ControlTypeProperty ([System.Windows.Automation.ControlType]::Text)) { param($e) $e.Current.Name.Trim() -eq $reference.heading -and -not $e.Current.IsOffscreen } 'the referenced passage scrolled into view' 30
    Alive 'read a linked knowledge passage'
    $count = @($topic.references | Where-Object material -EQ $reference.material).Count
    PressText $window "$($topic.title) · $count 处" 'return through the material topic backlink'
    Find $window (Is $A::NameProperty '关联资料') $null 'the returned topic references' 30 | Out-Null
    Alive 'course to topic to material and back to topic'
    ReferenceGroups
    [Owned]::ResizeForTest($mainHandle, $app.Id, 1280, 880)
    ConversationAcceptance
    PersonalMenuAcceptance
    Press $window '桌面小组件' 'the widgets sheet'
    $adds = @($window.FindAll($Tree::Descendants, (Both $Pressable (Is $A::NameProperty '添加'))))
    if ($adds.Count -lt 2) { throw 'the widgets sheet offers no list and calendar to add' }
    $adds[1].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Seconds 3; Alive 'add a calendar widget'
    $widget = $null; for ($i = 0; -not $widget -and $i -lt 40; $i++) { $hwnd = [Owned]::Of([uint32]$app.Id, 'StuDev 桌面小组件') | Select-Object -First 1; if ($hwnd) { $widget = $A::FromHandle($hwnd) } else { Start-Sleep -Milliseconds 250 } }
    if (-not $widget) { throw 'the calendar widget never appeared' }
    $tools = '切换显示内容', '往前', '回到现在', '往后', '更多', '系统', '关闭', '最小化', '最大化'
    $lesson = $null; foreach ($e in $widget.FindAll($Tree::Descendants, $Pressable)) { if (-not $lesson -and $e.Current.Name -and $tools -notcontains $e.Current.Name) { $lesson = $e } }
    if ($lesson) {
        $lesson.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Seconds 2
        Alive "open $($lesson.Current.Name) in the widget"
    } else { Write-Output 'note: the widget shows nothing to open today' }
    Write-Output 'Windows smoke passed'
} catch {
    try { Capture 'failure' } catch { }
    throw
} finally {
    if ($app -and !$app.HasExited) { $app.Kill(); $app.WaitForExit(5000) | Out-Null }
    Write-MapViewportLog $home_
    if ($fixture -and !$fixture.HasExited) { $fixture.Kill(); $fixture.WaitForExit(5000) | Out-Null }
    $resolvedHome = (Resolve-Path -LiteralPath $home_).Path
    if (-not $resolvedHome.StartsWith($tempBase + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw "Unexpected smoke directory: $resolvedHome" }
    if ($KeepData) { Write-Output "Smoke data retained at $resolvedHome" }
    else { Remove-Item -LiteralPath $resolvedHome -Recurse -Force }
}
