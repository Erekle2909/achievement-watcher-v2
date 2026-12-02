[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('install','toast','overlay','video')][string]$Mode)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:AW_MEDIA_SMOKE -ne '1') {
    throw 'Installed media acceptance requires an opted-in GitHub-hosted Windows runner.'
}
$evidence = Join-Path $env:GITHUB_WORKSPACE 'artifacts/product-media'
$null = New-Item -ItemType Directory -Path $evidence -Force
$root = Join-Path $env:RUNNER_TEMP 'AW-media-install'
$userData = Join-Path $env:APPDATA 'Achievement Watcher'
$mainExe = Join-Path $root 'Achievement Watcher.exe'
$nodeExe = Join-Path $root 'node/node.exe'
$helper = Join-Path $PSScriptRoot 'installer-smoke/product-media.cjs'
function Wait-For([string]$Label, [scriptblock]$Probe, [int]$Seconds = 60) {
    $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
    do {
        $value = & $Probe
        if ($value) { return $value }
        Start-Sleep -Milliseconds 350
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "Timed out waiting for $Label."
}
function Save-Evidence([string]$File, $Result) {
    [IO.File]::WriteAllText((Join-Path $evidence $File), (ConvertTo-Json -InputObject $Result -Depth 5))
}
try {
    if ($Mode -eq 'install') {
        $bundle = Join-Path $env:GITHUB_WORKSPACE 'candidate-artifact'
        $package = Get-Item (Join-Path $bundle 'Achievement.Watcher.Setup.2.1.1.exe')
        $expected = ((Get-Content (Join-Path $bundle 'SHA256SUMS.txt') -Raw).Trim() -split '\s+')[0]
        $digest = (Get-FileHash $package.FullName -Algorithm SHA256).Hash
        if ($digest -ne $expected) { throw 'The downloaded installer differs from the verified build.' }
        $setup = Start-Process -FilePath $package.FullName -ArgumentList "/S /currentuser /D=$root" -WindowStyle Hidden -PassThru
        if (!$setup.WaitForExit(180000) -or $setup.ExitCode -ne 0) { throw 'Candidate installation failed.' }
        foreach ($file in @($mainExe,$nodeExe,(Join-Path $root 'watchdog/native/WindowsToast.exe'))) {
            if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Installed payload missing $file." }
        }
        Save-Evidence 'installer.json' @{ sha256=$digest; version=(Get-Item $mainExe).VersionInfo.ProductVersion }
        return
    }
    if ($Mode -eq 'toast') {
        $appID = 'io.github.xan105.achievement.watcher'
        $null = Start-Process -FilePath $mainExe -ArgumentList '--force-renderer-accessibility' -WorkingDirectory $root -PassThru
        $null = Wait-For 'first launch of the installed desktop app' {
            Get-Process -Name 'Achievement Watcher' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $mainExe -and $_.MainWindowHandle -ne 0 -and $_.Responding }
        }
        $windows = [Environment]::OSVersion.Version.ToString()
        $registry = Get-ItemProperty -LiteralPath "HKCU:\Software\Classes\AppUserModelId\$appID" -ErrorAction SilentlyContinue
        $services = @(Get-Service -Name 'Wpn*' -ErrorAction SilentlyContinue | Select-Object Name,@{n='state';e={$_.Status.ToString()}})
        $shortcutIDs = @()
        $shortcutActivators = @()
        $startMenu = Join-Path $env:APPDATA 'Microsoft/Windows/Start Menu/Programs'
        $shell = New-Object -ComObject Shell.Application
        foreach ($shortcut in @(Get-ChildItem -LiteralPath $startMenu -Recurse -Filter '*Achievement Watcher*.lnk')) {
            $folder = $shell.NameSpace($shortcut.DirectoryName)
            $item = $folder.ParseName($shortcut.Name)
            $shortcutIDs += $item.ExtendedProperty('System.AppUserModel.ID')
            $shortcutActivators += $item.ExtendedProperty('System.AppUserModel.ToastActivatorCLSID')
        }
        Save-Evidence 'windows-notification-environment.json' @{ os=$windows; session=[Diagnostics.Process]::GetCurrentProcess().SessionId; registeredName=$registry.DisplayName; shortcutIDs=$shortcutIDs; shortcutActivators=$shortcutActivators; notificationServices=$services }
        $until = [DateTime]::UtcNow.AddSeconds(25)
        do {
            & $nodeExe $helper toast $root $evidence
            if ($LASTEXITCODE -eq 0) { break }
            Start-Sleep -Seconds 2
        } while ([DateTime]::UtcNow -lt $until)
        if ($LASTEXITCODE) { throw 'The installed WinRT sender failed.' }
        $request = Get-Content (Join-Path $evidence 'toast-request.json') -Raw | ConvertFrom-Json
        $null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
        $receipt = Wait-For 'the exact achievement in Windows notification history' {
            foreach ($entry in [Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory($request.appID)) {
                if ($entry.Tag -eq $request.tag -and $entry.Group -eq $request.tag -and $entry.Content.GetXml().Contains($request.title)) {
                    return @{ appID=$request.appID; title=$request.title; tag=$entry.Tag; group=$entry.Group }
                }
            }
        } 30
        Save-Evidence 'windows-toast-history.json' $receipt
        return
    }
    if ($Mode -eq 'overlay') {
        Add-Type -AssemblyName UIAutomationClient
        Add-Type -AssemblyName UIAutomationTypes
        Add-Type -AssemblyName System.Drawing
        $id = '991876542'
        $title = 'Hosted overlay ' + ([guid]::NewGuid().ToString('N').Substring(0,8))
        $save = Join-Path $env:APPDATA "Goldberg SteamEmu Saves/$id"
        $schema = Join-Path $userData 'steam_cache/schema/english'
        $icon = Join-Path $userData "steam_cache/icon/$id"
        $null = New-Item -ItemType Directory -Path $save,$schema,$icon -Force
        $bitmap = [Drawing.Bitmap]::new(16,16)
        try { $bitmap.Save((Join-Path $icon 'fixture.png'), [Drawing.Imaging.ImageFormat]::Png) } finally { $bitmap.Dispose() }
        $fixture = @{ appid=$id; name='Hosted overlay fixture'; source='steam'; img=@{header='header';background='page_bg_generated_v6b';portrait='portrait';icon='fixture.png'}; achievement=@{total=1;list=@(
            @{name='FIRST'; displayName=$title; description='Acceptance fixture'; icon='fixture.png'; icongray='fixture.png'})} }
        [IO.File]::WriteAllText((Join-Path $schema "$id.db"),(ConvertTo-Json $fixture -Depth 6))
        $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        [IO.File]::WriteAllText((Join-Path $save 'achievements.json'), (ConvertTo-Json @{FIRST=@{earned=$true;earned_time=$stamp}}))
        $main = Start-Process -FilePath $mainExe -ArgumentList '--force-renderer-accessibility' -WorkingDirectory $root -PassThru
        $null = Wait-For 'main app ready to accept overlay requests' {
            Get-Process -Name 'Achievement Watcher' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $mainExe -and $_.MainWindowHandle -ne 0 -and $_.Responding }
        }
        $open = '--wintype=overlay',"--appid=$id",'--description=open'
        $null = Start-Process -FilePath $mainExe -ArgumentList $open -WorkingDirectory $root -PassThru
        $windowProp = [Windows.Automation.AutomationElement]::NameProperty
        $window = [Windows.Automation.PropertyCondition]::new($windowProp,'Achievements Overlay')
        $desktop = [Windows.Automation.AutomationElement]::RootElement
        $rect = Wait-For 'an on-screen overlay row with the expected achievement and unlocked status' {
            $windows = @()
            foreach ($view in $desktop.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition)) {
                try {
                    if ((Get-Process -Id $view.Current.ProcessId -ErrorAction SilentlyContinue).Path -ne $mainExe -or $view.Current.IsOffscreen) { continue }
                    $items = $view.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
                    $names = @($items | Where-Object { !$_.Current.IsOffscreen -and $_.Current.Name } | ForEach-Object { $_.Current.Name })
                    $windows += @{ window=$view.Current.Name; names=@($names | Select-Object -First 65) }
                    $isOverlay = $view.Current.Name -eq 'Achievements Overlay' -or $names -contains 'Achievements Overlay'
                    if ($isOverlay -and ($names -like "*$title*") -and ($names -match '\bUnlocked\b')) { return $view.Current.BoundingRectangle }
                } catch [Windows.Automation.ElementNotAvailableException] {}
            }
            Save-Evidence 'overlay-accessibility.json' $windows
        }
        $image = [Drawing.Bitmap]::new([int]$rect.Width,[int]$rect.Height)
        $graphics = [Drawing.Graphics]::FromImage($image)
        try {
            $graphics.CopyFromScreen([int]$rect.Left,[int]$rect.Top,0,0,$image.Size)
            $image.Save((Join-Path $evidence 'overlay.png'),[Drawing.Imaging.ImageFormat]::Png)
        } finally { $graphics.Dispose(); $image.Dispose() }
        $null = Start-Process -FilePath $mainExe -ArgumentList '--wintype=overlay','--appid=0','--description=close' -WorkingDirectory $root -PassThru
        $null = Wait-For 'overlay to close' { $desktop.FindAll([Windows.Automation.TreeScope]::Children,$window).Count -eq 0 }
        Save-Evidence 'overlay.json' @{ title=$title; unlocked=$true; closed=$true; width=$rect.Width; height=$rect.Height }
        return
    }
    if ($Mode -eq 'video') {
        $patternScript = Join-Path $PSScriptRoot 'installer-smoke/media-pattern.ps1'
        $pattern = Start-Process -FilePath powershell.exe -ArgumentList "-STA -NoProfile -File `"$patternScript`"" -WindowStyle Hidden -PassThru
        try {
            & $nodeExe $helper video $root $evidence
            if ($LASTEXITCODE) { throw 'Product-owned OBS souvenir verification failed.' }
        } finally {
            if (!$pattern.HasExited) { $pattern.Kill() }
            $pattern.Dispose()
        }
    }
} catch {
    Save-Evidence "$Mode-error.json" @{ error=$_.Exception.Message; location=$_.InvocationInfo.PositionMessage }
    throw
} finally {
    $appLog = Join-Path $userData 'logs/notification.log'
    if (Test-Path $appLog) { Get-Content $appLog -Tail 120 | Set-Content (Join-Path $evidence "$Mode-notification.log") }
    if ($Mode -eq 'overlay') {
        foreach ($name in @('parser.log','renderer.log')) {
            $sourceLog = Join-Path $userData "logs/$name"
            if (Test-Path $sourceLog) { Get-Content $sourceLog -Tail 100 | Set-Content (Join-Path $evidence "overlay-$name") }
        }
    }
    $obsLogs = Join-Path $userData 'obs/config/obs-studio/logs'
    if (Test-Path $obsLogs) {
        Get-ChildItem $obsLogs -Filter '*.txt' | ForEach-Object {
            Get-Content $_.FullName | Where-Object { $_ -match 'fail|error|adapter|monitor|encoder|device|x264' -and $_ -notmatch 'password|secret|token' }
        } | Set-Content (Join-Path $evidence "$Mode-obs.log")
    }
}
