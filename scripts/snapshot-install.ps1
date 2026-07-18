<#
  snapshot-install.ps1
  Zips the current working Achievement Watcher install to a dated, self-contained
  backup. This is the belt-and-suspenders restore: unzip anywhere and it runs
  (Electron is portable) - no reinstall, no npm, no build required.

  Usage:
    npm run snapshot-install
    powershell -File scripts/snapshot-install.ps1 -OutDir "D:\Backups"
#>
[CmdletBinding()]
param(
  [string]$InstallPath = "$env:LOCALAPPDATA\Programs\Achievement Watcher",
  [string]$OutDir      = "$env:USERPROFILE\Desktop\AW-Snapshots"
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $InstallPath)) { throw "Install not found: $InstallPath" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$zip   = Join-Path $OutDir "AchievementWatcher-SmartGoldberg-$stamp.zip"

Write-Host "[snapshot] stopping running instance..." -ForegroundColor Cyan
Get-Process 'Achievement Watcher' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*Achievement Watcher*watchdog*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 800

Write-Host "[snapshot] compressing $InstallPath ..." -ForegroundColor Cyan
Compress-Archive -Path (Join-Path $InstallPath '*') -DestinationPath $zip -CompressionLevel Optimal -Force
$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "[snapshot] DONE -> $zip  (${size} MB)" -ForegroundColor Green
Write-Host "[snapshot] restore: unzip into a folder and run 'Achievement Watcher.exe'." -ForegroundColor DarkGray
