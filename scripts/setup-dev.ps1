$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'app'
$watchdog = Join-Path $root 'watchdog'
$runtime = Join-Path $root 'node\node.exe'
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$gyp = Join-Path (Split-Path -Parent $npm) 'node_modules\npm\node_modules\node-gyp\bin\node-gyp.js'
if (!(Test-Path -LiteralPath $gyp)) { throw "node-gyp not found in the npm installation: $gyp" }
if ((& node --version) -notmatch '^v24\.') { throw 'Install Node 24 x64 for development.' }

function Run([string]$command, [string[]]$arguments) {
    & $command @arguments
    if ($LASTEXITCODE -ne 0) { throw "$command $($arguments -join ' ') exited $LASTEXITCODE" }
}

Run powershell @('-NoProfile','-ExecutionPolicy','Bypass','-File', (Join-Path $PSScriptRoot 'fetch-node.ps1'))
Push-Location $app
try {
    Run $npm @('ci','--ignore-scripts','--no-audit','--no-fund')
    Run (Join-Path $app 'node_modules\.bin\patch-package.cmd') @()
    # Native modules and the Electron executable are the only needed app lifecycle steps.
    Run $npm @('rebuild','canvas','registry-js','electron','--foreground-scripts')
} finally { Pop-Location }

Push-Location $watchdog
try {
    Run $npm @('ci','--ignore-scripts','--no-audit','--no-fund')
    Run (Join-Path $watchdog 'node_modules\.bin\patch-package.cmd') @()
    foreach ($module in @('extract-file-icon','node-window-manager','registry-js','win-screen-resolution')) {
        Push-Location (Join-Path $watchdog "node_modules\$module")
        try { Run $runtime @($gyp,'rebuild','--napi_build_version=3') }
        finally { Pop-Location }
    }
    Run powershell @('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $PSScriptRoot 'build-toast.ps1'))
    Run $runtime @((Join-Path $PSScriptRoot 'check-watchdog-runtime.cjs'), $watchdog)
} finally { Pop-Location }
