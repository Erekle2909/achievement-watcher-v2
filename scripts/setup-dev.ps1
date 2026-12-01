<#
.SYNOPSIS
  One-shot developer setup: installs app + watchdog dependencies so that
  `npm start` runs Achievement Watcher straight from source.

.DESCRIPTION
  Two runtimes are involved, and their native modules must match each one:

  app/       runs inside Electron 12. Its native deps (registry-js, sharp,
             canvas) are N-API, so the prebuilt binaries npm downloads work
             in Electron as-is. A plain `npm install` is enough.

  watchdog/  runs on the bundled Node in node/ (see node/VERSION), started via
             nw/nw.exe. Several of its native deps (NodeRT toast bindings,
             extract-file-icon, node-window-manager) use NAN, so they must be
             compiled against that exact Node version, not against the Node
             running npm. iohook ships prebuilds and picks one from the
             running process, so its installer is run with the bundled Node.

  Requirements: Node >= 18 with npm on PATH, Python 3, and Visual Studio
  (2019 or 2022) with the "Desktop development with C++" workload.
#>
$ErrorActionPreference = 'Stop'

$root     = Split-Path -Parent $PSScriptRoot
$watchdog = Join-Path $root 'watchdog'
$app      = Join-Path $root 'app'
$nodeExe  = Join-Path $root 'node\node.exe'

function Invoke-Step([string]$title, [scriptblock]$body) {
    Write-Host "`n== $title" -ForegroundColor Cyan
    & $body
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "$title failed (exit $LASTEXITCODE)" }
}

Invoke-Step 'Bundled Node runtime' {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'fetch-node.ps1')
}

$target = (& $nodeExe -v).Trim().TrimStart('v')

Invoke-Step 'App dependencies (Electron)' {
    Push-Location $app
    try {
        # Puppeteer uses the installed Chrome (chrome-launcher) or downloads one on demand.
        $env:PUPPETEER_SKIP_DOWNLOAD = '1'
        npm install --no-audit --no-fund
    } finally { Pop-Location }
}

Invoke-Step "Watchdog dependencies (Node $target)" {
    Push-Location $watchdog
    try {
        npm install --no-audit --no-fund --ignore-scripts
        if ($LASTEXITCODE) { return }
        npx --no-install patch-package
    } finally { Pop-Location }
}

Invoke-Step 'Watchdog: iohook prebuild for the bundled Node' {
    Push-Location $watchdog
    try { & $nodeExe node_modules/iohook/install.js } finally { Pop-Location }
}

Invoke-Step 'Watchdog: registry-js N-API prebuild' {
    Push-Location (Join-Path $watchdog 'node_modules\registry-js')
    # The bundled prebuild-install 5.x skips downloads outside an npm lifecycle; 7.x does not.
    try { npx --yes prebuild-install@7 -r napi } finally { Pop-Location }
}

$npmDir = Split-Path -Parent (Get-Command npm).Source
$nodeGyp = Join-Path $npmDir 'node_modules\npm\node_modules\node-gyp\bin\node-gyp.js'
if (-not (Test-Path $nodeGyp)) { throw "node-gyp not found next to npm ($nodeGyp)" }

$nanModules = @(
    '@nodert-win10-rs4/windows.data.xml.dom',
    '@nodert-win10-rs4/windows.ui.notifications',
    'extract-file-icon',
    'node-window-manager'
)
foreach ($m in $nanModules) {
    Invoke-Step "Watchdog: compile $m for Node $target" {
        Push-Location (Join-Path $watchdog "node_modules\$m")
        try {
            node $nodeGyp rebuild --target=$target --dist-url=https://nodejs.org/dist
        } finally { Pop-Location }
    }
}

# win-screen-resolution (used by video souvenirs) is N-API but its sources need
# MFC (afxwin.h), i.e. the VS component "C++ MFC for latest build tools".
# Without it, reuse the binary from an installed Achievement Watcher if present.
Write-Host "`n== Watchdog: win-screen-resolution" -ForegroundColor Cyan
$wsr = Join-Path $watchdog 'node_modules\win-screen-resolution'
Push-Location $wsr
try {
    # stderr from a failing native build must not abort the script (PowerShell 5.1).
    $ErrorActionPreference = 'Continue'
    node $nodeGyp rebuild *> $null
    $built = $LASTEXITCODE -eq 0
    $ErrorActionPreference = 'Stop'
} finally { Pop-Location }
if (-not $built) {
    $installed = Join-Path $env:LOCALAPPDATA 'Programs\Achievement Watcher\watchdog\node_modules\win-screen-resolution\build\Release'
    if (Test-Path (Join-Path $installed 'resolution.node')) {
        New-Item -ItemType Directory -Force (Join-Path $wsr 'build\Release') | Out-Null
        Copy-Item (Join-Path $installed '*.node') (Join-Path $wsr 'build\Release') -Force
        Write-Host 'Compile failed (MFC missing); copied the N-API binary from the installed app.' -ForegroundColor Yellow
    } else {
        Write-Warning 'win-screen-resolution not built: install the VS "C++ MFC" component. Only video souvenirs are affected.'
    }
}
$LASTEXITCODE = 0

Invoke-Step 'Watchdog: load check under the bundled Node' {
    Push-Location $watchdog
    try {
        $check = "for (const m of process.argv.slice(1)) { require(m); console.log('ok', m) } process.exit(0)"
        & $nodeExe -e $check @($nanModules + 'iohook', 'native-reg', 'ffi-napi', 'registry-js')
    } finally { Pop-Location }
}

Write-Host "`nDone. Run 'npm start' from the repo root." -ForegroundColor Green
