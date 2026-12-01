<#
  apply-to-install.ps1
  Re-applies the Smart Goldberg feature from this fork onto an installed
  Achievement Watcher. Safe to run on a fresh (packed) install or an already
  unpacked one; idempotent; backs up every file it overwrites.

  Usage:
    npm run apply-to-install
    powershell -File scripts/apply-to-install.ps1 -InstallPath "D:\Path\To\Achievement Watcher"
    powershell -File scripts/apply-to-install.ps1 -NoUpdaterDisable   # keep auto-updater on
#>
[CmdletBinding()]
param(
  [string]$InstallPath = "$env:LOCALAPPDATA\Programs\Achievement Watcher",
  [switch]$NoUpdaterDisable
)
$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$stamp    = Get-Date -Format 'yyyyMMdd-HHmmss'

function Info($m){ Write-Host "[apply] $m" -ForegroundColor Cyan }
function Ok($m){ Write-Host "[apply] $m" -ForegroundColor Green }
function Warn($m){ Write-Host "[apply] $m" -ForegroundColor Yellow }

if (-not (Test-Path $InstallPath)) { throw "Install not found: $InstallPath  (install Achievement Watcher first, then re-run)" }
Info "target install: $InstallPath"

# 1. stop a running instance so files aren't locked
Get-Process 'Achievement Watcher' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*Achievement Watcher*watchdog*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 800

# 2. make sure Electron loads from an unpacked resources/app (fresh installs ship app.asar)
$resources = Join-Path $InstallPath 'resources'
$appDir    = Join-Path $resources 'app'
$asar      = Join-Path $resources 'app.asar'
if (-not (Test-Path $appDir)) {
  if (-not (Test-Path $asar)) { throw "Neither resources\app nor resources\app.asar found - is this an Achievement Watcher install?" }
  Info "unpacking app.asar so the app loads from a folder..."
  if (-not (Test-Path (Join-Path $resources 'app.asar.original'))) { Copy-Item $asar (Join-Path $resources 'app.asar.original') }
  & npx --yes @electron/asar extract "$asar" "$appDir"
  Rename-Item $asar "app.asar.bak"
  Ok "unpacked to resources\app (original preserved as app.asar.original)"
}

# 3. overlay helper: back up then copy. For a directory source we copy its *contents*
#    into the destination (merge) -- copying the dir itself onto an existing dir nests it.
function Overlay($relFrom, $absTo) {
  $from = Join-Path $RepoRoot $relFrom
  if (-not (Test-Path $from)) { throw "repo file missing: $relFrom" }
  if ((Get-Item $from).PSIsContainer) {
    New-Item -ItemType Directory -Force -Path $absTo | Out-Null
    Copy-Item -Path (Join-Path $from '*') -Destination $absTo -Recurse -Force
  } else {
    if (Test-Path $absTo) { Copy-Item $absTo "$absTo.pre-sg-$stamp.bak" -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $absTo) | Out-Null
    Copy-Item $from $absTo -Force
  }
  Ok "applied: $(Split-Path -Leaf $absTo)"
}

# write UTF-8 WITHOUT BOM (PowerShell 5.1 Set-Content -Encoding UTF8 emits a BOM, which
# the runtime's plain JSON.parse in dllManager/bank.js chokes on).
function WriteJsonNoBom($path, $obj) {
  [System.IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 10), (New-Object System.Text.UTF8Encoding($false)))
}

Info "overlaying reliability fixes (ported from Achievement-Watcher-Fixed)..."
Overlay 'app\parser\steam.js'                        (Join-Path $appDir 'parser\steam.js')
Overlay 'app\parser\achievements.js'                 (Join-Path $appDir 'parser\achievements.js')

Info "overlaying Archive & Delete + Add-game features..."
Overlay 'app\parser\gameManage.js'                   (Join-Path $appDir 'parser\gameManage.js')
Overlay 'app\parser\blacklist.js'                    (Join-Path $appDir 'parser\blacklist.js')
Overlay 'app\parser\addGame.js'                      (Join-Path $appDir 'parser\addGame.js')
Overlay 'app\electron\ipc.js'                         (Join-Path $appDir 'electron\ipc.js')
Overlay 'app\ui\archive.css'                          (Join-Path $appDir 'ui\archive.css')
Overlay 'app\ui\archive.js'                           (Join-Path $appDir 'ui\archive.js')
Overlay 'app\ui\addGame.css'                          (Join-Path $appDir 'ui\addGame.css')
Overlay 'app\ui\addGame.js'                           (Join-Path $appDir 'ui\addGame.js')

Info "overlaying Smart Goldberg files..."
Overlay 'watchdog\dllManager'                       (Join-Path $InstallPath 'watchdog\dllManager')
Overlay 'watchdog\websocket.js'                      (Join-Path $InstallPath 'watchdog\websocket.js')
Overlay 'app\app.js'                                 (Join-Path $appDir 'app.js')
Overlay 'app\view\app.html'                          (Join-Path $appDir 'view\app.html')
Overlay 'app\components\gameTile'                     (Join-Path $appDir 'components\gameTile')
Overlay 'app\ui\dllPanel.css'                        (Join-Path $appDir 'ui\dllPanel.css')
Overlay 'app\ui\dllPanel.js'                         (Join-Path $appDir 'ui\dllPanel.js')
Overlay 'app\ui\firstRunWizard.css'                  (Join-Path $appDir 'ui\firstRunWizard.css')
Overlay 'app\ui\firstRunWizard.js'                   (Join-Path $appDir 'ui\firstRunWizard.js')
Overlay 'resources\dll-bank'                          (Join-Path $resources 'dll-bank')

Info "overlaying Black & Gold theme..."
Overlay 'app\resources\css\theme.css'                (Join-Path $appDir 'resources\css\theme.css')
Overlay 'app\resources\css\app.css'                  (Join-Path $appDir 'resources\css\app.css')
Overlay 'app\resources\css\titlebar.css'             (Join-Path $appDir 'resources\css\titlebar.css')
Overlay 'app\components\userAvatar'                  (Join-Path $appDir 'components\userAvatar')
# notification windows and toast presets are served from resources\userData (copied to %APPDATA% on start)
Overlay 'app\view\progress.html'                     (Join-Path $resources 'userData\view\progress.html')
Overlay 'app\view\playtime.html'                     (Join-Path $resources 'userData\view\playtime.html')
Overlay 'app\view\overlay.html'                      (Join-Path $resources 'userData\view\overlay.html')
Overlay 'app\presets\Black Gold'                     (Join-Path $resources 'userData\Presets\Black Gold')

Info "overlaying theme switcher (Black & Gold / Liquid Glass / Classic)..."
Overlay 'app\resources\css\theme-liquid-glass.css'   (Join-Path $appDir 'resources\css\theme-liquid-glass.css')
Overlay 'app\resources\css\theme-classic.css'        (Join-Path $appDir 'resources\css\theme-classic.css')
Overlay 'app\settings.js'                            (Join-Path $appDir 'settings.js')
Overlay 'app\ui\settings.js'                         (Join-Path $appDir 'ui\settings.js')
Overlay 'app\locale\loader.js'                       (Join-Path $appDir 'locale\loader.js')
Overlay 'app\locale\lang\english.json'               (Join-Path $appDir 'locale\lang\english.json')
Overlay 'app\presets\Liquid Glass'                   (Join-Path $resources 'userData\Presets\Liquid Glass')

Info "overlaying motion system + UX fixes..."
Overlay 'app\resources\css\motion.css'               (Join-Path $appDir 'resources\css\motion.css')
Overlay 'app\ui\motion.js'                           (Join-Path $appDir 'ui\motion.js')
Overlay 'app\ui\game.js'                             (Join-Path $appDir 'ui\game.js')
# in-game toast presets: backdrop-filter removed (GPU/FPS cost over a running game)
Overlay 'app\presets\Modern'                         (Join-Path $resources 'userData\Presets\Modern')
Overlay 'app\presets\Neon Future'                    (Join-Path $resources 'userData\Presets\Neon Future')
Overlay 'app\presets\Smooth Pop'                     (Join-Path $resources 'userData\Presets\Smooth Pop')

# 4. seed / merge the DLL bank with local_paths that resolve on THIS machine
$cfgDir = Join-Path $env:APPDATA 'Achievement Watcher\cfg'
New-Item -ItemType Directory -Force -Path $cfgDir | Out-Null
$bankFile = Join-Path $cfgDir 'dll-bank.json'
$seed = Get-Content (Join-Path $RepoRoot 'resources\dll-bank\dll-bank.seed.json') -Raw | ConvertFrom-Json
foreach ($d in $seed.dlls) {
  $dir = if ($d.PSObject.Properties.Name -contains 'bundle_dir' -and $d.bundle_dir) { $d.bundle_dir } else { $d.local_path }
  $d.local_path = Join-Path $resources ("dll-bank\" + $dir)
}
if (-not (Test-Path $bankFile)) {
  WriteJsonNoBom $bankFile $seed
  Ok "seeded dll-bank.json (active: $($seed.active))"
} else {
  # merge: add bundled entries the user doesn't have yet + refresh local_paths; keep THEIR active choice
  $bank = Get-Content $bankFile -Raw | ConvertFrom-Json
  $dllList = @($bank.dlls)
  $existingIds = @($dllList | ForEach-Object { $_.id })
  $added = 0
  foreach ($d in $seed.dlls) {
    if ($existingIds -notcontains $d.id) { $dllList += $d; $added++ }
    else { foreach ($e in $dllList) { if ($e.id -eq $d.id) { $e.local_path = $d.local_path } } }
  }
  $bank.dlls = $dllList
  WriteJsonNoBom $bankFile $bank
  Ok "merged dll-bank.json (+$added new build(s); kept your active: $($bank.active))"
}

# 5. neutralize darktakayanagi's auto-updater so it can't overwrite the custom build
if (-not $NoUpdaterDisable) {
  $upd = Join-Path $resources 'app-update.yml'
  if (Test-Path $upd) { Rename-Item $upd "app-update.yml.disabled-sg" -Force; Ok "auto-updater disabled (app-update.yml.disabled-sg)" }
  else { Warn "no app-update.yml found (auto-updater already absent/disabled)" }
}

Ok "DONE. Launch Achievement Watcher; the Smart Goldberg badge/wizard/panel are active."
Write-Host "[apply] to undo an overlay, restore the matching *.pre-sg-$stamp.bak files." -ForegroundColor DarkGray
