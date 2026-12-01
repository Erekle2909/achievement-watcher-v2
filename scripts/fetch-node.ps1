<#
.SYNOPSIS
  Downloads the Node.js runtime the watchdog runs on and places node.exe in node/.

.DESCRIPTION
  node/node.exe (~54 MB) is not stored in git. This script fetches the exact
  version named in node/VERSION from nodejs.org, checks the zip against the
  official SHASUMS256.txt, and extracts node.exe. Safe to re-run: it does
  nothing when the right node.exe is already present.

  Used by: nw/watchdog.json ("bin": "../node/node.exe") and
  app/electron-builder.yml (extraFiles from ../node).
#>
$ErrorActionPreference = 'Stop'

$root    = Split-Path -Parent $PSScriptRoot
$nodeDir = Join-Path $root 'node'
$target  = Join-Path $nodeDir 'node.exe'

# node/VERSION looks like "v14.16.1-win-x64"
$build   = (Get-Content (Join-Path $nodeDir 'VERSION') -Raw).Trim()
$version = $build -replace '-win-.*$', ''

if (Test-Path $target) {
    $current = (& $target -v).Trim()
    if ($current -eq $version) {
        Write-Host "node.exe $current already present."
        exit 0
    }
    Write-Host "node.exe is $current, expected $version. Replacing."
}

$base   = "https://nodejs.org/dist/$version"
$zip    = "node-$build.zip"
$tmp    = Join-Path ([IO.Path]::GetTempPath()) "aw-fetch-node-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $tmp | Out-Null

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $zipPath = Join-Path $tmp $zip
    Write-Host "Downloading $base/$zip"
    Invoke-WebRequest -Uri "$base/$zip" -OutFile $zipPath -UseBasicParsing
    $sums = (Invoke-WebRequest -Uri "$base/SHASUMS256.txt" -UseBasicParsing).Content

    $expected = ($sums -split "`n" | Where-Object { $_ -match "\s$([regex]::Escape($zip))$" }) -replace '\s.*$', ''
    if (-not $expected) { throw "No checksum for $zip in SHASUMS256.txt" }
    $actual = (Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLower()
    if ($actual -ne $expected.Trim().ToLower()) {
        throw "Checksum mismatch for $zip (expected $expected, got $actual)"
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        $entry = $archive.Entries | Where-Object { $_.FullName -eq "node-$build/node.exe" }
        if (-not $entry) { throw "node.exe not found inside $zip" }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
    } finally {
        $archive.Dispose()
    }
    Write-Host "Installed node.exe $((& $target -v).Trim()) to $nodeDir"
} finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
