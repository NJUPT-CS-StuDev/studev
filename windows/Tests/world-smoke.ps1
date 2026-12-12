# Run from an isolated x64 Debug build; -Artifacts uses a fresh per-run directory.
# -Preview uses the first-party /world/ URL or a trusted HTTP loopback route; no URLs are supplied to Release.
# Positive smoke expects the published /world/ host and its same-origin /world/runtime/ child.
# Inspect world-after-escape-content.png for the actual pause menu; a key event is not visual proof.
# For a controlled no-isolation page pass -Negative; for an HTTP error endpoint pass -LoadError.
param([Parameter(Mandatory)][string]$Exe,[Parameter(Mandatory)][string]$Artifacts,[Parameter(Mandatory)][string]$Preview,[switch]$Negative,[switch]$LoadError)
$ErrorActionPreference='Stop'
$root=(Resolve-Path "$PSScriptRoot/../..").Path
. "$root/scripts/smoke/windows-isolation.ps1"
[IO.Directory]::CreateDirectory($Artifacts)|Out-Null
if(![SmokeDesktop]::IsIsolated()){
    if($env:STUDEV_SMOKE_DESKTOP){throw 'Expected an isolated desktop'}
    $opts=@{Exe=$Exe;Artifacts=$Artifacts;Preview=$Preview};if($Negative){$opts.Negative=$true};if($LoadError){$opts.LoadError=$true}
    Invoke-OnSmokeDesktop $PSCommandPath $opts $Artifacts
    return
}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Drawing
Add-Type @"
using System;using System.Runtime.InteropServices;
public static class WorldWin {
 [StructLayout(LayoutKind.Sequential)]public struct Rect{public int Left,Top,Right,Bottom;}
 [DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr hwnd,out Rect r);
 public delegate bool Each(IntPtr h, IntPtr ctx);
 [DllImport("user32.dll")]static extern bool EnumWindows(Each cb, IntPtr ctx);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowTextW(IntPtr hwnd,System.Text.StringBuilder buf,int len);
 [DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr hwnd,int n);
 public static IntPtr Of(uint id){IntPtr result=IntPtr.Zero;EnumWindows((h,c)=>{GetWindowThreadProcessId(h,out uint pid);if(pid==id){var b=new System.Text.StringBuilder(100);GetWindowTextW(h,b,100);if(b.ToString()=="StuDev"){result=h;return false;}}return true;},IntPtr.Zero);return result;}
 [DllImport("user32.dll")]public static extern bool PrintWindow(IntPtr hwnd,IntPtr dc,uint flags);
}
"@
$dir=Join-Path $Artifacts ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
'{"tray":false}'|Set-Content "$dir/device.json" -Encoding utf8NoBOM
$start=[Diagnostics.ProcessStartInfo]::new($Exe)
$start.WorkingDirectory=Split-Path $Exe
$start.Environment['STUDEV_DATA_DIR']=$dir
$start.Environment['STUDEV_WORLD_SMOKE']='1'
$start.Environment['STUDEV_WORLD_PREVIEW_URL']=$Preview
$start.Environment['WEBVIEW2_USER_DATA_FOLDER']="$dir/web"
$start.Environment['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']='--remote-debugging-port=0 --remote-debugging-address=127.0.0.1'
$start.ArgumentList.Add('--background'); $app=[Diagnostics.Process]::Start($start)
$A=[System.Windows.Automation.AutomationElement];$T=[System.Windows.Automation.TreeScope];$C=[System.Windows.Automation.PropertyCondition]
function Grab([string]$name) {
  $b=[WorldWin+Rect]::new(); $h=[WorldWin]::Of([uint32]$app.Id)
  if(![WorldWin]::GetWindowRect($h,[ref]$b)){throw 'No window'}
  $bmp=[Drawing.Bitmap]::new($b.Right-$b.Left,$b.Bottom-$b.Top)
  $g=[Drawing.Graphics]::FromImage($bmp)
  try { $dc=$g.GetHdc();try{if(![WorldWin]::PrintWindow($h,$dc,2)){throw 'PrintWindow failed'}}finally{$g.ReleaseHdc($dc)}
    $bmp.Save("$Artifacts/$name.png",[Drawing.Imaging.ImageFormat]::Png)
  }finally{$g.Dispose();$bmp.Dispose()}
}
function ById([string]$id) {
    $c=$C::new($A::AutomationIdProperty,$id)
    for($i=0;$i -lt 65;$i++){
        if($app.HasExited){throw "App exited: $($app.ExitCode) $((Get-Content "$dir/crash.log" -Raw -EA Ignore))" }
        if(($e=$win.FindFirst($T::Descendants,$c))){return $e}
        Start-Sleep -Milliseconds 200
    };throw "Missing control $id"
}
function InvokeId([string]$id){
    $e=ById $id
    try{$e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()}
    catch{$e.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()}
}
try {
    $h=[IntPtr]::Zero; for($i=0;$i -lt 90 -and !$h.ToInt64();$i++){if($app.HasExited){throw "Startup failed $($app.ExitCode)"};Start-Sleep -Milliseconds 300;$app.Refresh();$h=[WorldWin]::Of([uint32]$app.Id)}
    if(!$h.ToInt64()){throw 'No window owned by test process'}; [WorldWin]::ShowWindow($h,4)|Out-Null; $win=$A::FromHandle($h); $label=(ById 'map').Current.Name
    if($label -ne '世界'){throw "Wrong world tab: $label"}
    InvokeId 'map'; $game=ById 'world-game'
    if(!$game.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected){throw 'Default is not game'}
    if($Negative -or $LoadError){
        $copy=(Get-Content -LiteralPath (Join-Path $root 'design/strings.json') -Raw | ConvertFrom-Json).world
        $expected=if($Negative){$copy.unsupported}else{$copy.loadError}
        for($i=0;$i -lt 45;$i++){$message=(ById 'world-game-status').Current.Name;if($message -ceq $expected){break};Start-Sleep -Milliseconds 300}
        if($message -cne $expected){throw "No unsupported explanation: $message"}
        $shot=if($Negative){'world-unsupported'}else{'world-unavailable'}; Grab $shot; @{status=$message;pid=$app.Id}|ConvertTo-Json > "$Artifacts/fallback.json"
    }else{
        $activePort=$null
        for($i=0;$i -lt 60 -and !$activePort;$i++){$activePort=Get-ChildItem "$dir/web" -Filter 'DevToolsActivePort' -Recurse -ErrorAction Ignore|Select -First 1;Start-Sleep -Milliseconds 250}
        if(!$activePort){throw 'Owned runtime has no DevToolsActivePort'}
        $port=[int](Get-Content $activePort.FullName -First 1)
        & node "$PSScriptRoot/world-view-probe.mjs" $port $Preview $Artifacts
        if($LASTEXITCODE){throw "Embedded page probe failed (rc $LASTEXITCODE)"}
        Grab 'world-game-window'
    }
    InvokeId 'world-map'; Start-Sleep -Milliseconds 700
    if(!(ById 'world-map').GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected){throw 'Map selection failed'}
    Grab 'world-map-window'
    InvokeId 'world-game'; Start-Sleep -Milliseconds 600; InvokeId 'timetable'; Start-Sleep -Milliseconds 700;InvokeId 'map';Start-Sleep -Milliseconds 700
    if(!(ById 'world-game').GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected){throw 'Return to game failed'}
    if(!$Negative -and !$LoadError){
      & node "$PSScriptRoot/world-view-probe.mjs" $port $Preview $Artifacts resume
      if($LASTEXITCODE){throw 'Resume probe failed'}
      $events=Get-Content "$dir/world-lifecycle.tsv"
      $events|Set-Content "$Artifacts/lifecycle.tsv"
      if(!($events -match 'hidden\s+True') -or !($events -match 'visible\s+False')){throw 'No native suspend and resume receipts'}
    }
    if($app.HasExited -or (Test-Path "$dir/crash.log")){throw 'App terminated during smoke'}
    @{pid=$app.Id;nativeWorldLabel=$label;mapSelection=$true;tabReturn=$true;time=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json > "$Artifacts/shell.json"
}finally{if(!$app.HasExited){$app.Kill();$app.WaitForExit()}}
