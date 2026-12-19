# Package only the exact native executable from the admitted hosted candidate.
param([Parameter(Mandatory)][string]$Candidate, [Parameter(Mandatory)][string]$OldZip, [Parameter(Mandatory)][string]$Output)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$p = Get-Content product.json -Raw | ConvertFrom-Json
$package = $p.windows.packageId
$v = $p.version
$root = Join-Path $env:RUNNER_TEMP 'windows-release-exercise'
New-Item -ItemType Directory -Path $root, $Output | Out-Null
$pack = Join-Path $root 'vpk'
[xml]$project = Get-Content windows/StuDev/StuDev.csproj -Raw
$pin = @($project.Project.ItemGroup.PackageReference | Where-Object Include -ceq Velopack)
if ($pin.Count -ne 1 -or $pin[0].Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Pin vpk to the app Velopack version' }
dotnet tool install vpk --tool-path $pack --version $pin[0].Version
& "$pack/vpk.exe" pack --runtime win-x64 --packId $package --packVersion $v --packDir $Candidate --mainExe StuDev.exe --packTitle StuDev --packAuthors 'NJUPT StuDev' --delta None --icon windows/StuDev/Assets/StuDev.ico --shortcuts 'Desktop,StartMenuRoot' --outputDir "$root/packages"
$zipName="studev-$v-windows.zip"
$fullName="$package-$v-full.nupkg"
Copy-Item "$root/packages/$package-win-Portable.zip" "$Output/$zipName"
Copy-Item "$root/packages/$fullName","$root/packages/releases.win.json" $Output
$feed=(Get-Content "$Output/releases.win.json" -Raw | ConvertFrom-Json).Assets
if (@($feed).Count -ne 1 -or $feed[0].PackageId -cne $package -or $feed[0].Version -cne $v -or $feed[0].Type -cne 'Full' -or $feed[0].FileName -cne $fullName -or $feed[0].SHA256 -ine (Get-FileHash "$Output/$fullName").Hash -or [long]$feed[0].Size -ne (Get-Item "$Output/$fullName").Length) { throw 'Update feed does not point to the exact full package' }
python scripts/release/cloud-inputs.py unpack --src "$Output/$zipName" --dest "$root/new"
python scripts/release/cloud-inputs.py unpack --src $OldZip --dest "$root/old"
$reference=(Get-FileHash "$Candidate/StuDev.exe").Hash
if ((Get-FileHash "$root/new/current/StuDev.exe").Hash -cne $reference) { throw 'Portable app differs from tested candidate' }
# Exercise the previous stable updater on an isolated portable installation, without touching the real feed.
$from = (Get-Item "$root/old/current/StuDev.exe").VersionInfo.ProductVersion
if ($from -notmatch ('^'+[regex]::Escape($env:PREVIOUS.Substring(1))+'(?:$|[.+-])')) { throw 'Old install does not match selected stable version' }
# Update.exe is a GUI-subsystem binary: a plain & invocation can return before the file switch.
$updater = Start-Process -FilePath "$root/old/Update.exe" -ArgumentList @('--silent','--rootDir',('"{0}"' -f "$root/old"),'apply','--norestart','--package',('"{0}"' -f "$Output/$fullName")) -PassThru -Wait
if ($updater.ExitCode -ne 0) { throw "Previous stable updater exited $($updater.ExitCode)" }
if ((Get-FileHash "$root/old/current/StuDev.exe").Hash -cne $reference -or (Get-FileHash "$root/old/current/campus.zip").Hash -cne (Get-FileHash "$Candidate/campus.zip").Hash) { throw 'The real previous updater failed to install the tested candidate' }
