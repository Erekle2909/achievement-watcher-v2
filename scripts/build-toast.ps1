$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$nativeDir = Join-Path $root 'watchdog\native'
$framework = Join-Path ${env:ProgramFiles(x86)} 'Reference Assemblies\Microsoft\Framework\.NETFramework\v4.8'
$sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\UnionMetadata'
$metadata = Get-ChildItem -LiteralPath $sdk -Directory | Where-Object { $_.Name -match '^10\.\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending | ForEach-Object { Join-Path $_.FullName 'Windows.winmd' } |
    Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (!$metadata) { throw 'Windows SDK 10 metadata required.' }
$csc = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$references = @($metadata, (Join-Path $framework 'Facades\System.Runtime.dll'))
& $csc /nologo /target:exe /optimize+ /platform:x64 "/out:$nativeDir\WindowsToast.exe" @($references | ForEach-Object { "/reference:$_" }) "$nativeDir\WindowsToast.cs" "$nativeDir\ToastShortcut.cs"
if ($LASTEXITCODE -ne 0) { throw 'Could not compile Windows toast helper.' }
