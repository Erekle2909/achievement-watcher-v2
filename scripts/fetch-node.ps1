$ErrorActionPreference = 'Stop'
$nodeDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'node'
$build = (Get-Content -Raw -LiteralPath (Join-Path $nodeDir 'VERSION')).Trim()
if ($build -notmatch '^(v\d+\.\d+\.\d+)-win-x64$') { throw "Invalid runtime build: $build" }
$version = $Matches[1]
$expected = (Get-Content -Raw -LiteralPath (Join-Path $nodeDir 'SHASUM256')).Trim()
if ($expected -notmatch '^[a-fA-F0-9]{64}$') { throw 'Missing pinned SHA-256 checksum' }
$archiveFile = Join-Path ([IO.Path]::GetTempPath()) ("aw-node-" + [guid]::NewGuid() + '.zip')
try {
    $url = "https://nodejs.org/dist/$version/node-$build.zip"
    Invoke-WebRequest -Uri $url -OutFile $archiveFile -UseBasicParsing
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($archiveFile)
    try { $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $sha.Dispose(); $stream.Dispose() }
    if ($actual -ne $expected) {
        throw 'Node distribution checksum mismatch'
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($archiveFile)
    try {
        foreach ($name in @('node.exe', 'LICENSE')) {
            $entry = $archive.GetEntry("node-$build/$name")
            if (!$entry) { throw "Missing runtime file: $name" }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $nodeDir $name), $true)
        }
    } finally { $archive.Dispose() }
} finally {
    if (Test-Path -LiteralPath $archiveFile) { Remove-Item -LiteralPath $archiveFile }
}
Write-Host "Verified and installed Node $version"
