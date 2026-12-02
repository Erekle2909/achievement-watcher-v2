[CmdletBinding()]
param([Parameter(Mandatory)][string]$Installer,
      [ValidateSet('2.0.33','2.1.0')][string]$PreviousVersion = '2.1.0')

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or
    $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:AW_INSTALLER_SMOKE -ne '1') {
    throw 'This installer acceptance test requires an opted-in GitHub-hosted Windows runner.'
}
. (Join-Path $PSScriptRoot 'installer-smoke/recording.ps1')
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class InstallerSmokeWindow {
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool PostMessageW(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
}
'@

$artifact = (Resolve-Path -LiteralPath $Installer).Path
$candidateVersion = [regex]::Match([IO.Path]::GetFileName($artifact), '^Achievement\.Watcher\.Setup\.(\d+\.\d+\.\d+)\.exe$').Groups[1].Value
if (-not $candidateVersion) { throw 'Expected a versioned Achievement Watcher NSIS installer.' }
$evidence = Join-Path $env:GITHUB_WORKSPACE 'artifacts/installer-smoke'
$scratch = Join-Path $env:RUNNER_TEMP ('aw-smoke-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Force -Path $scratch,$evidence
$records = [Collections.Generic.List[object]]::new()
$obsProcess = $null
$sentinel = $null
$obsLog = $null
$userData = Join-Path $env:APPDATA 'Achievement Watcher'
$cfg = Join-Path $userData 'cfg/options.ini'
$awLog = Join-Path $userData 'logs/notification.log'
$installedRoot = $null
$nodeScript = Join-Path $scratch 'watchdog.js'
$marker = 'InstallerSmoke-' + [Guid]::NewGuid().ToString('N')
$lastObsFrame = 0

function Record([string]$Check, [object]$Result) {
    $row = [ordered]@{ utc = [DateTime]::UtcNow.ToString('o'); check = $Check; result = $Result }
    $records.Add($row)
    [IO.File]::WriteAllText((Join-Path $evidence 'checks.json'), (ConvertTo-Json -InputObject $records.ToArray() -Depth 6))
    Write-Host "$Check - $Result"
}
function Wait-Until([string]$Check, [scriptblock]$Condition, [int]$Seconds = 60) {
    $end = [DateTime]::UtcNow.AddSeconds($Seconds)
    do {
        $value = & $Condition
        if ($value) { return $value }
        Start-Sleep -Milliseconds 450
    } while ([DateTime]::UtcNow -lt $end)
    throw "Timed out after $Seconds seconds waiting for $Check."
}
function Download-Verified([string]$Url, [string]$Target, [string]$Expected) {
    Invoke-WebRequest -Uri $Url -OutFile $Target -MaximumRetryCount 3
    $actual = (Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash
    if ($actual -ne $Expected) { throw "Unexpected digest for $([IO.Path]::GetFileName($Target))." }
    Record ([IO.Path]::GetFileName($Target)) $actual
}
function Run-Setup([string]$File) {
    $proc = Start-Process -FilePath $File -ArgumentList '/S','/currentuser' -WindowStyle Hidden -PassThru
    if (-not $proc.WaitForExit(180000)) { throw "NSIS operation timed out: $File." }
    if ($proc.ExitCode -ne 0) { throw "NSIS operation failed with exit code $($proc.ExitCode): $File." }
}
function Installed-Entry {
    $keys = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue
    $keys | Where-Object { $_.DisplayName -match '^Achievement Watcher(\s+\d.*)?$' } | Select-Object -First 1
}
function Wait-Install([string]$version) {
    $entry = Wait-Until "uninstall entry version $version" {
        $item = Installed-Entry
        if ($item -and $item.DisplayVersion -eq $version) { $item }
    }
    $exe = [regex]::Match($entry.UninstallString, '^"([^"]+\.exe)"|^(.+?\.exe)(?:\s|$)', 'IgnoreCase')
    if (-not $exe.Success) { throw 'Unrecognized uninstall command.' }
    $path = ($exe.Groups[1].Value + $exe.Groups[2].Value)
    $install = [IO.Path]::GetDirectoryName($path)
    foreach ($file in @($path, (Join-Path $install 'Achievement Watcher.exe'))) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing installed file $file." }
    }
    return [pscustomobject]@{ root = $install; uninstall = $path }
}
function Check-Coexistence([string]$Phase) {
    if ($obsProcess.HasExited -or $sentinel.HasExited) { throw "Unrelated OBS or Node exited during $Phase." }
    $beat = Join-Path $scratch 'heartbeat.txt'
    $null = Wait-Until "unrelated Node heartbeat after $Phase" {
        (Test-Path -LiteralPath $beat) -and (((Get-Date).ToUniversalTime() - (Get-Item -LiteralPath $beat).LastWriteTimeUtc).TotalSeconds -lt 3)
    } 5
    $status = Wait-Until "OBS encoded new frames after $Phase" {
        $s = Read-SmokeRecording $recordFixture
        if ($s -and $s.stops -ne 0) { throw 'OBS recording stopped during a candidate operation.' }
        if ($s -and $s.frames -gt $script:lastObsFrame -and ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - $s.sampled) -le 3) { $s }
    } 12
    $script:lastObsFrame = $status.frames
    Record "$Phase coexistence" @{ obsPid = $obsProcess.Id; unrelatedNodePid = $sentinel.Id; encodedFrames = $status.frames; sampled = $status.sampled }
}
function Installed-Process([string]$executable) {
    $name = [IO.Path]::GetFileNameWithoutExtension($executable)
    Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $executable }
}
function Get-CandidateWindows([string]$Executable) {
    $pids = @(Installed-Process $Executable | ForEach-Object Id)
    foreach ($pidValue in $pids) {
        $byPid = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$pidValue)
        $windows = [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $byPid)
        foreach ($window in $windows) {
            try {
                $properties = $window.Current
                [pscustomobject]@{ title=$properties.Name; pid=$pidValue; handle=$properties.NativeWindowHandle; offscreen=$properties.IsOffscreen }
            } catch [Windows.Automation.ElementNotAvailableException] { }
        }
    }
}
function Check-Startup([string]$Phase, [string]$Root, [string]$Expected = 'inspect') {
    $runKey = Get-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue
    $launcher = Join-Path $Root 'nw/nw.exe'
    $expectedLauncher = [IO.Path]::GetFullPath($launcher)
    $owned = @()
    if ($runKey) {
        foreach ($name in $runKey.GetValueNames()) {
            $value = [string]$runKey.GetValue($name)
            if ($value.IndexOf($expectedLauncher,[StringComparison]::OrdinalIgnoreCase) -ge 0) {
                if ($value -notmatch '(?i)-config\s+"?watchdog\.json"?(?:\s|$)') { throw "Unexpected startup arguments for Achievement Watcher during $Phase." }
                $owned += $name
            }
        }
    }
    if (($Expected -eq 'enabled' -and $owned.Count -ne 1) -or ($Expected -eq 'disabled' -and $owned.Count -ne 0)) {
        throw "Expected startup $Expected during $Phase, found $($owned.Count) entries for the installed launcher."
    }
    Record "$Phase startup registration" @{ expectation=$Expected; entries=$owned; launcher=$expectedLauncher }
}
function Launch-And-Check([string]$Phase, [string]$GameId) {
    $mainExe = Join-Path $installedRoot 'Achievement Watcher.exe'
    $nodeExe = Join-Path $installedRoot 'node/node.exe'
    # This supported producer writes on exit; its application-process check is
    # disabled in the shipping folder configuration, as on an actual game exit.
    $saveDir = Join-Path $env:PROGRAMDATA "Steam/$GameId/stats"
    $schemaDir = Join-Path $userData 'steam_cache/schema/english'
    $null = New-Item -ItemType Directory -Force -Path $saveDir,$schemaDir
    $iconDir = Join-Path $userData "steam_cache/icon/$GameId"
    $null = New-Item -ItemType Directory -Force -Path $iconDir
    $bitmap = [Drawing.Bitmap]::new(16,16)
    try { $bitmap.Save((Join-Path $iconDir 'fixture.png'), [Drawing.Imaging.ImageFormat]::Png) } finally { $bitmap.Dispose() }
    $title = "Acceptance unlock $GameId"
    $schema = @{ appid = $GameId; name = 'Installer Smoke Fixture'; source = 'steam'
        achievement = @{ total = 1; list = @(@{name = 'FIRST'; displayName = $title; description = 'A synthetic acceptance fixture'; icon='fixture.png'; icongray='fixture.png' }) } }
    [IO.File]::WriteAllText((Join-Path $schemaDir "$GameId.db"), (ConvertTo-Json $schema -Depth 6))
    $main = Start-Process -FilePath $mainExe -WorkingDirectory $installedRoot -ArgumentList '--force-renderer-accessibility' -PassThru
    $window = Wait-Until "$Phase Electron library window" {
        Get-CandidateWindows $mainExe | Where-Object { $_.title -eq 'Achievement Watcher' -and $_.handle -ne 0 -and -not $_.offscreen } | Select-Object -First 1
    }
    Record "$Phase UI" $window
    # The main window is exposed after both Electron ready-to-show and the renderer's components-loaded event.
    # Use the packaged daemon's standalone entry point when no daemon was started by the UI.
    if (-not (Installed-Process $nodeExe)) {
        $daemon = Start-Process -FilePath $nodeExe -ArgumentList 'watchdog.js' -WorkingDirectory (Join-Path $installedRoot 'watchdog') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $evidence "$Phase-watchdog.stdout.log") -RedirectStandardError (Join-Path $evidence "$Phase-watchdog.stderr.log")
    }
    $null = Wait-Until "$Phase watchdog startup" {
        if ($daemon -and $daemon.HasExited) { throw "Installed watchdog exited with $($daemon.ExitCode) during $Phase startup." }
        if ((Installed-Process $nodeExe) -and (Test-Path -LiteralPath $awLog)) {
            # On a clean first launch the daemon reads defaults before this fixture writes options.ini.
            # Require the ready entry from the configuration that will handle this save.
            $fixtureConfigLine = Select-String -LiteralPath $awLog -SimpleMatch $marker | Select-Object -Last 1
            $readyLine = Select-String -LiteralPath $awLog -SimpleMatch 'Waiting for achievements' | Select-Object -Last 1
            $fixtureConfigLine -and $readyLine -and $readyLine.LineNumber -gt $fixtureConfigLine.LineNumber
        }
    }
    $timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    [IO.File]::WriteAllText((Join-Path $saveDir 'achievements.ini'), "[FIRST]`nAchieved=1`nUnlockTime=$timestamp`n")
    $shown = Wait-Until "$Phase visible Chromium notification with the expected fixture title" {
        $windowName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'Achievement Notification')
        $textName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$title)
        foreach ($toast in [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$windowName)) {
            try {
                $owner = Get-Process -Id $toast.Current.ProcessId -ErrorAction SilentlyContinue
                if ($owner.Path -ne $mainExe -or $toast.Current.IsOffscreen) { continue }
                $text = $toast.FindFirst([Windows.Automation.TreeScope]::Descendants,$textName)
                if ($text -and -not $text.Current.IsOffscreen -and $text.Current.BoundingRectangle.Width -gt 0) {
                    return $toast.Current.BoundingRectangle
                }
            } catch [Windows.Automation.ElementNotAvailableException] { }
        }
    } 40
    $pic = [Drawing.Bitmap]::new([int]$shown.Width,[int]$shown.Height)
    $graphics = [Drawing.Graphics]::FromImage($pic)
    try {
        $graphics.CopyFromScreen([int]$shown.Left,[int]$shown.Top,0,0,$pic.Size)
        $pic.Save((Join-Path $evidence "$Phase-notification.png"),[Drawing.Imaging.ImageFormat]::Png)
    } finally { $graphics.Dispose(); $pic.Dispose() }
    Record "$Phase visible Chromium notification" $title
    $cache = Join-Path $userData "steam_cache/data/$GameId.db"
    $null = Wait-Until "$Phase real watchdog save ingestion" {
        if (Test-Path -LiteralPath $cache) {
            try {
                (Get-Content -Raw -LiteralPath $cache | ConvertFrom-Json) | Where-Object { $_.name -eq 'FIRST' -and $_.Achieved -eq $true }
            } catch {}
        }
    } 35
    Copy-Item -LiteralPath $cache -Destination (Join-Path $evidence "$Phase-achievement.json")
    Record "$Phase tracked unlock" $GameId
    return $window
}

try {
    if (Installed-Entry) { throw 'Runner already has Achievement Watcher installed.' }
    $digests = @{ '2.0.33'='5bd5828305f58adca79d8c7cbbf77f3d7f01f55d44f284757d90b25e91f9e455'; '2.1.0'='c3fe0471531d7f38ecc05a76dc974dc981beb52d07376a627f1752e7c68de448' }
    $oldName = "Achievement.Watcher.Setup.$PreviousVersion.exe"
    $localOld = Join-Path $scratch $oldName
    Download-Verified "https://github.com/Erekle2909/achievement-watcher-v2/releases/download/v$PreviousVersion/$oldName" $localOld $digests[$PreviousVersion]
    # This historical installer closes OBS by image name. Run it before the independent session exists.
    Run-Setup $localOld
    $old = Wait-Install $PreviousVersion
    Record 'Historical installation' $old.root
    Check-Startup 'prior install' $old.root

    $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $cfg)
    $fixtureSettings = @"
[general]
username=$marker
closeToTray=false
[achievement]
lang=english
[watchdog]
startAtLogin=false
keepRunning=false
[notification]
notify=true
rumble=false
[overlay]
duration=200
[notification_transport]
chromium=true
toast=false
gntp=false
websocket=false
[notification_toast]
customToastAudio=0
[notification_advanced]
checkIfProcessIsRunning=false
[souvenir_screenshot]
screenshot=false
[souvenir_video]
video=0
obsConsent=false
"@
    [IO.File]::WriteAllText($cfg, $fixtureSettings)
    $obsZip = Join-Path $scratch 'OBS-Studio-32.0.4-Windows-x64.zip'
    Download-Verified 'https://github.com/obsproject/obs-studio/releases/download/32.0.4/OBS-Studio-32.0.4-Windows-x64.zip' $obsZip 'fd367a7f156319426f1a600720c1288ad0011da168dff41e0f94dbb18cc1dc0f'
    $obsRoot = Join-Path $scratch 'independent-obs'
    Expand-Archive -LiteralPath $obsZip -DestinationPath $obsRoot
    $obsExe = (Get-ChildItem -LiteralPath $obsRoot -Recurse -Filter 'obs64.exe' -File | Select-Object -First 1).FullName
    $recordFixture = Join-Path $scratch 'independent-recording'
    Initialize-SmokeRecording $obsRoot $recordFixture
    $obsProcess = Start-Process -FilePath $obsExe -WorkingDirectory (Split-Path -Parent $obsExe) -ArgumentList '--portable','--multi','--profile','Acceptance','--collection','Acceptance','--disable-shutdown-check','--disable-updater','--disable-missing-files-check','--only-bundled-plugins' -WindowStyle Hidden -PassThru
    $obsLog = Wait-Until 'an independent initialized OBS session' {
        if ($obsProcess.HasExited) { throw "Independent OBS exited with $($obsProcess.ExitCode)." }
        Get-ChildItem -Path "$obsRoot/config/obs-studio/logs/*.txt" -ErrorAction SilentlyContinue |
            Where-Object { Select-String -Path $_.FullName -Pattern 'Startup complete' -Quiet } | Select-Object -First 1
    } 90
    Record 'Independent OBS initialized' $obsProcess.Id

    [IO.File]::WriteAllText($nodeScript, "const fs=require('fs'),path=require('path');setInterval(()=>fs.writeFileSync(path.join(__dirname,'heartbeat.txt'),String(Date.now())),300);")
    $sentinel = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList ('"' + $nodeScript + '"') -WindowStyle Hidden -PassThru
    Check-Coexistence 'before upgrade'
    Record 'Candidate SHA256' (Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash
    Run-Setup $artifact
    $candidate = Wait-Install $candidateVersion
    $installedRoot = $candidate.root
    if ($installedRoot -ne $old.root -or -not (Select-String -LiteralPath $cfg -SimpleMatch $marker -Quiet)) {
        throw 'Upgrade changed install location or lost the user preference.'
    }
    Record 'Upgrade preserved settings and path' $installedRoot
    Check-Coexistence 'after upgrade'
    $library = Launch-And-Check 'upgrade' '919901'
    Check-Startup 'upgraded profile opted out' $installedRoot 'disabled'
    $mainExe = Join-Path $installedRoot 'Achievement Watcher.exe'
    $openWindows = @(Get-CandidateWindows $mainExe)
    Record 'Windows before normal library close' $openWindows
    if (-not ($openWindows | Where-Object { $_.pid -eq $library.pid -and $_.handle -eq $library.handle -and $_.title -eq $library.title -and -not $_.offscreen })) {
        throw 'Could not identify the original visible library window before the normal close.'
    }
    # A toast from this same Electron process is also visible. Close the library window verified before the unlock.
    if (-not [InstallerSmokeWindow]::PostMessageW([IntPtr]$library.handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) {
        throw 'Windows rejected the normal close message to the library window.'
    }
    $null = Wait-Until 'normal application quit after upgrade' { -not (Installed-Process $mainExe) }
    Check-Coexistence 'after normal application quit'
    $null = Start-Process -FilePath (Join-Path $installedRoot 'Achievement Watcher.exe') -WorkingDirectory $installedRoot -PassThru
    $null = Wait-Until 'application relaunched for a running uninstall' {
        Installed-Process (Join-Path $installedRoot 'Achievement Watcher.exe') | Where-Object { $_.MainWindowHandle -ne 0 }
    }
    Run-Setup $candidate.uninstall
    $null = Wait-Until 'candidate uninstalled, including its daemon' {
        -not (Installed-Entry) -and -not (Installed-Process (Join-Path $installedRoot 'node/node.exe')) -and
            -not (Test-Path -LiteralPath (Join-Path $installedRoot 'Achievement Watcher.exe'))
    } 120
    Check-Coexistence 'after uninstall'
    Check-Startup 'after upgraded copy uninstalled' $installedRoot 'disabled'
    Record 'Uninstalled while running' $true

    # Keep upgrade evidence and give the next install a completely fresh application profile.
    if (Test-Path -LiteralPath $userData) {
        $profile = (Resolve-Path -LiteralPath $userData).Path
        if ($profile -ne [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'Achievement Watcher'))) { throw 'Unexpected profile location.' }
        [IO.Directory]::Move($profile, (Join-Path $env:APPDATA ('aw-smoke-upgrade-profile-' + [Guid]::NewGuid().ToString('N'))))
    }
    Run-Setup $artifact
    $candidate = Wait-Install $candidateVersion
    $installedRoot = $candidate.root
    Check-Coexistence 'after clean install'
    # Confirm the real first-run UI on an empty application profile before adding our synthetic test preferences.
    $mainExe = Join-Path $installedRoot 'Achievement Watcher.exe'
    $null = Start-Process -FilePath $mainExe -WorkingDirectory $installedRoot -ArgumentList '--force-renderer-accessibility' -PassThru
    $freshWindow = Wait-Until 'clean profile first-run UI' {
        Installed-Process $mainExe | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Responding } | Select-Object -First 1
    }
    Record 'Clean profile first-run window' $freshWindow.MainWindowTitle
    Check-Startup 'clean profile default' $installedRoot 'enabled'
    $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $cfg)
    [IO.File]::WriteAllText($cfg, $fixtureSettings.Replace('startAtLogin=false','startAtLogin=true'))
    $null = Launch-And-Check 'clean' '919902'
    Check-Startup 'before uninstall with startup enabled' $installedRoot 'enabled'
    Run-Setup $candidate.uninstall
    $null = Wait-Until 'clean installation uninstalled' {
        -not (Installed-Entry) -and -not (Installed-Process (Join-Path $installedRoot 'node/node.exe')) -and -not (Test-Path -LiteralPath $mainExe)
    } 120
    Check-Coexistence 'after final uninstall'
    Check-Startup 'after clean copy uninstalled' $installedRoot 'disabled'
    [IO.File]::WriteAllText((Join-Path $recordFixture 'finish-recording'), 'finish')
    $finished = Wait-Until 'fixture OBS finalized its continuous recording' {
        $s = Read-SmokeRecording $recordFixture
        if ($s -and $s.stops -eq 1) { $s }
    } 20
    $movies = @(Get-ChildItem -LiteralPath (Join-Path $recordFixture 'video') -Filter '*.mkv' -File)
    if ($movies.Count -ne 1 -or $movies[0].Length -lt 1000) { throw 'Expected exactly one finalized recording.' }
    $wallSeconds = $finished.sampled - $finished.started
    $encodedSeconds = $finished.frames / 30.0
    if ($wallSeconds -lt 4 -or [Math]::Abs($encodedSeconds - $wallSeconds) -gt [Math]::Max(3,$wallSeconds * 0.08)) {
        throw "Recording time discontinuity: $encodedSeconds encoded seconds versus $wallSeconds wall seconds."
    }
    Copy-Item -LiteralPath $movies[0].FullName -Destination (Join-Path $evidence 'offline-color-recording.mkv')
    Record 'Continuous offline recording' @{ encodedFrames=$finished.frames; fps=30; encodedSeconds=$encodedSeconds; wallSeconds=$wallSeconds; bytes=$movies[0].Length }
    if (Get-Command ffprobe -ErrorAction SilentlyContinue) {
        $probe = (& ffprobe -v error -select_streams v:0 -count_frames -show_entries 'stream=codec_name,width,height,nb_read_frames:format=duration' -of json $movies[0].FullName) -join "`n"
        if ($LASTEXITCODE) { throw 'ffprobe could not decode the recorded stream.' }
        $verified = $probe | ConvertFrom-Json
        if ($verified.streams.Count -ne 1 -or $verified.streams[0].codec_name -ne 'h264' -or $verified.streams[0].width -ne 320 -or $verified.streams[0].height -ne 180 -or [Math]::Abs([int]$verified.streams[0].nb_read_frames - $finished.frames) -gt 60 -or [Math]::Abs([double]$verified.format.duration - $encodedSeconds) -gt 3) { throw 'Finalized video stream disagrees with OBS output events.' }
        [IO.File]::WriteAllText((Join-Path $evidence 'ffprobe.json'),$probe)
    }
    if (Get-Command ffmpeg -ErrorAction SilentlyContinue) {
        $pixelFile = Join-Path $scratch 'first-frame.rgb'
        & ffmpeg -hide_banner -loglevel error -i $movies[0].FullName -frames:v 1 -vf 'scale=1:1' -f rawvideo -pix_fmt rgb24 $pixelFile
        if ($LASTEXITCODE) { throw 'Could not decode the first color fixture frame.' }
        $rgb = [IO.File]::ReadAllBytes($pixelFile)
        if ($rgb.Count -ne 3 -or $rgb[1] -lt 150 -or $rgb[0] -gt 80 -or $rgb[2] -gt 80) { throw 'The decoded recording did not contain the synthetic green source.' }
        Record 'Decoded fixture RGB' ($rgb -join ',')
    }
    Record 'Acceptance' 'passed'
} catch {
    Record 'Acceptance failure' $_.Exception.Message
    if ($installedRoot) {
        $mainExe = Join-Path $installedRoot 'Achievement Watcher.exe'
        Record 'Candidate processes at failure' @(Installed-Process $mainExe | Select-Object Id,ProcessName,MainWindowTitle,Responding)
        Record 'Candidate windows at failure' @(Get-CandidateWindows $mainExe)
    }
    throw
} finally {
    if ($recordFixture -and (Test-Path -LiteralPath (Join-Path $recordFixture 'recording.events'))) {
        Copy-Item -LiteralPath (Join-Path $recordFixture 'recording.events') -Destination $evidence -ErrorAction SilentlyContinue
    }
    if ($obsLog) { Copy-Item -LiteralPath $obsLog.FullName -Destination (Join-Path $evidence 'independent-obs.log') -ErrorAction SilentlyContinue }
    elseif ($obsRoot -and (Test-Path -LiteralPath $obsRoot)) {
        Get-ChildItem -LiteralPath $obsRoot -Filter '*.txt' -File -Recurse -ErrorAction SilentlyContinue |
            Where-Object DirectoryName -Like '*obs-studio\logs' | Select-Object -First 1 |
            Copy-Item -Destination (Join-Path $evidence 'independent-obs-startup.log') -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $awLog) { Copy-Item -LiteralPath $awLog -Destination (Join-Path $evidence 'watchdog.log') -ErrorAction SilentlyContinue }
    $rendererLog = Join-Path $userData 'logs/renderer.log'
    if (Test-Path -LiteralPath $rendererLog) {
        Select-String -LiteralPath $rendererLog -Pattern 'failure|failed|error|opening.*window|notification|schema' |
            ForEach-Object Line | Select-Object -Last 60 | Set-Content (Join-Path $evidence 'renderer-diagnostics.log')
    }
    foreach ($owned in @($obsProcess, $sentinel)) {
        if ($owned -and -not $owned.HasExited) { $owned.Kill() }
    }
}
