param([Parameter(Mandatory)][string]$InstallRoot, [switch]$RemoveStartupOnly)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($InstallRoot).TrimEnd('\')
$appFile = Join-Path $root 'Achievement Watcher.exe'
$daemon = Join-Path $root 'node\node.exe'
$entry = Join-Path $root 'watchdog\watchdog.js'
$runtime = Join-Path $root 'nw\watchdog.json'
if (!(Test-Path -LiteralPath $appFile -PathType Leaf) -or
    !(Test-Path -LiteralPath $entry -PathType Leaf) -or
    !(Test-Path -LiteralPath $runtime -PathType Leaf)) { exit 0 }
if ($RemoveStartupOnly) {
    $launcher = [regex]::Escape((Join-Path $root 'nw\nw.exe'))
    $command = '^\s*(?:"' + $launcher + '"|' + $launcher + ')\s+-config\s+(?:"watchdog\.json"|watchdog\.json)\s*$'
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Run', $true)
    if ($key) {
        try {
            foreach ($name in $key.GetValueNames()) {
                if ([string]$key.GetValue($name) -match $command) { $key.DeleteValue($name, $false) }
            }
        } finally { $key.Dispose() }
    }
    exit 0
}
# Only the bundled executable running the daemon entry is ours. Keep the
# process handle open while checking the command line and awaiting exit.
$allowedArgs = @('watchdog', 'watchdog.js', $entry)
$sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
foreach ($proc in @(Get-Process -Name 'Achievement Watcher', 'node' -ErrorAction SilentlyContinue)) {
    try {
        if ($proc.SessionId -ne $sessionId -or $proc.HasExited) { continue }
        try { $handle = $proc.Handle; $image = $proc.MainModule.FileName }
        catch [ComponentModel.Win32Exception] { continue }
        if ($image -ne $appFile -and $image -ne $daemon) { continue }
        if ($image -eq $daemon) {
            $info = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $proc.Id)
            if ($proc.HasExited -or !$info -or $info.ExecutablePath -ne $daemon) { continue }
            $line = $info.CommandLine.Trim()
            $starts = @(('"' + $daemon + '"'), $daemon)
            $arg = $null
            foreach ($start in $starts) {
                if ($line.StartsWith($start + ' ', [StringComparison]::OrdinalIgnoreCase)) {
                    $arg = $line.Substring($start.Length).Trim().Trim('"')
                    break
                }
            }
            if ($allowedArgs -notcontains $arg) { continue }
        }
        if ($proc.MainWindowHandle -ne 0 -and $proc.CloseMainWindow() -and $proc.WaitForExit(3000)) { continue }
        if (!$proc.HasExited) { $proc.Kill() }
        if (!$proc.WaitForExit(10000)) { throw "Timed out stopping the installed process $($proc.Id)." }
    } catch [InvalidOperationException] {
        if (!$proc.HasExited) { throw }
    } finally { $proc.Dispose() }
}
