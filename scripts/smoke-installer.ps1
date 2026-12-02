[CmdletBinding()]
param([Parameter(Mandatory)][string]$Installer)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or
    $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:AW_INSTALLER_SMOKE -ne '1') {
    throw 'This installer acceptance test requires an opted-in GitHub-hosted Windows runner.'
}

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
    Record "$Phase coexistence" "OBS PID $($obsProcess.Id), unrelated Node PID $($sentinel.Id)"
}
function Installed-Process([string]$executable) {
    $name = [IO.Path]::GetFileNameWithoutExtension($executable)
    Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $executable }
}
function Launch-And-Check([string]$Phase, [string]$GameId) {
    $mainExe = Join-Path $installedRoot 'Achievement Watcher.exe'
    $nodeExe = Join-Path $installedRoot 'node/node.exe'
    # This supported producer writes on exit; its application-process check is
    # disabled in the shipping folder configuration, as on an actual game exit.
    $saveDir = Join-Path $env:PROGRAMDATA "Steam/$GameId/stats"
    $schemaDir = Join-Path $userData 'steam_cache/schema/english'
    $null = New-Item -ItemType Directory -Force -Path $saveDir,$schemaDir
    $schema = @{ appid = $GameId; name = 'Installer Smoke Fixture'; source = 'steam'
        achievement = @{ total = 1; list = @(@{name = 'FIRST'; displayName = 'First unlock'; description = 'A synthetic acceptance fixture' }) } }
    [IO.File]::WriteAllText((Join-Path $schemaDir "$GameId.db"), (ConvertTo-Json $schema -Depth 6))
    $main = Start-Process -FilePath $mainExe -WorkingDirectory $installedRoot -PassThru
    $window = Wait-Until "$Phase Electron window" {
        Installed-Process $mainExe | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Responding } | Select-Object -First 1
    }
    Record "$Phase UI" @{ title = $window.MainWindowTitle; pid = $window.Id; handle = $window.MainWindowHandle.ToInt64() }
    # The main window is exposed after both Electron ready-to-show and the renderer's components-loaded event.
    # Use the packaged daemon's standalone entry point when no daemon was started by the UI.
    if (-not (Installed-Process $nodeExe)) {
        $daemon = Start-Process -FilePath $nodeExe -ArgumentList 'watchdog.js' -WorkingDirectory (Join-Path $installedRoot 'watchdog') -WindowStyle Hidden -PassThru
    }
    $null = Wait-Until "$Phase watchdog startup" {
        (Installed-Process $nodeExe) -and (Test-Path -LiteralPath $awLog) -and
            (Select-String -Path $awLog -Pattern 'Waiting for achievements' -Quiet)
    }
    $timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    [IO.File]::WriteAllText((Join-Path $saveDir 'achievements.ini'), "[FIRST]`nAchieved=1`nUnlockTime=$timestamp`n")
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
}

try {
    if (Installed-Entry) { throw 'Runner already has Achievement Watcher installed.' }
    $localOld = Join-Path $scratch 'Achievement.Watcher.Setup.2.0.33.exe'
    Download-Verified 'https://github.com/Erekle2909/achievement-watcher-v2/releases/download/v2.0.33/Achievement.Watcher.Setup.2.0.33.exe' $localOld '5bd5828305f58adca79d8c7cbbf77f3d7f01f55d44f284757d90b25e91f9e455'
    # This historical installer closes OBS by image name. Run it before the independent session exists.
    Run-Setup $localOld
    $old = Wait-Install '2.0.33'
    Record 'Historical installation' $old.root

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
notify=false
rumble=false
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
    $obsProcess = Start-Process -FilePath $obsExe -WorkingDirectory (Split-Path -Parent $obsExe) -ArgumentList '--portable','--multi','--disable-shutdown-check','--disable-updater','--disable-missing-files-check','--only-bundled-plugins' -WindowStyle Hidden -PassThru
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
    Launch-And-Check 'upgrade' '919901'

    Run-Setup $candidate.uninstall
    $null = Wait-Until 'candidate uninstalled, including its daemon' {
        -not (Installed-Entry) -and -not (Installed-Process (Join-Path $installedRoot 'node/node.exe')) -and
            -not (Test-Path -LiteralPath (Join-Path $installedRoot 'Achievement Watcher.exe'))
    } 120
    Check-Coexistence 'after uninstall'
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
    $null = Start-Process -FilePath $mainExe -WorkingDirectory $installedRoot -PassThru
    $freshWindow = Wait-Until 'clean profile first-run UI' {
        Installed-Process $mainExe | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Responding } | Select-Object -First 1
    }
    Record 'Clean profile first-run window' $freshWindow.MainWindowTitle
    $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $cfg)
    [IO.File]::WriteAllText($cfg, $fixtureSettings)
    Launch-And-Check 'clean' '919902'
    Run-Setup $candidate.uninstall
    $null = Wait-Until 'clean installation uninstalled' {
        -not (Installed-Entry) -and -not (Installed-Process (Join-Path $installedRoot 'node/node.exe')) -and -not (Test-Path -LiteralPath $mainExe)
    } 120
    Check-Coexistence 'after final uninstall'
    Record 'Acceptance' 'passed'
} catch {
    Record 'Acceptance failure' $_.Exception.Message
    throw
} finally {
    if ($obsLog) { Copy-Item -LiteralPath $obsLog.FullName -Destination (Join-Path $evidence 'independent-obs.log') -ErrorAction SilentlyContinue }
    elseif ($obsRoot -and (Test-Path -LiteralPath $obsRoot)) {
        Get-ChildItem -LiteralPath $obsRoot -Filter '*.txt' -File -Recurse -ErrorAction SilentlyContinue |
            Where-Object DirectoryName -Like '*obs-studio\logs' | Select-Object -First 1 |
            Copy-Item -Destination (Join-Path $evidence 'independent-obs-startup.log') -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $awLog) { Copy-Item -LiteralPath $awLog -Destination (Join-Path $evidence 'watchdog.log') -ErrorAction SilentlyContinue }
    foreach ($owned in @($obsProcess, $sentinel)) {
        if ($owned -and -not $owned.HasExited) { $owned.Kill() }
    }
}
