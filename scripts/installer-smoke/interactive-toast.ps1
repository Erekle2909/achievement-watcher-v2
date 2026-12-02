[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:AW_MEDIA_SMOKE -ne '1') {
    throw 'The interactive toast check requires an opted-in GitHub-hosted Windows runner.'
}
# Windows notification delivery is a per-user desktop service. Run the actual app and
# query that same interactive user's history, even when the Actions runner is elevated.
$evidence = Join-Path $env:GITHUB_WORKSPACE 'artifacts/product-media'
$null = New-Item -ItemType Directory $evidence -Force
$source = Join-Path (Split-Path $PSScriptRoot -Parent) 'smoke-product-media.ps1'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    & $source toast
    return
}
$taskName = 'AchievementWatcher-Toast-' + [guid]::NewGuid().ToString('N')
$result = Join-Path $evidence 'interactive-toast-result.json'
$log = Join-Path $evidence 'interactive-toast.log'
function Quote-Literal([string]$Value) { "'" + $Value.Replace("'","''") + "'" }
$child = @(
    '$ErrorActionPreference = "Stop"'
    '$env:GITHUB_ACTIONS = "true"; $env:RUNNER_OS = "Windows"; $env:RUNNER_ENVIRONMENT = "github-hosted"; $env:AW_MEDIA_SMOKE = "1"'
    ('$env:GITHUB_WORKSPACE = ' + (Quote-Literal $env:GITHUB_WORKSPACE))
    ('$env:RUNNER_TEMP = ' + (Quote-Literal $env:RUNNER_TEMP))
    'try {'
    '  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()'
    '  $user = [Security.Principal.WindowsPrincipal]::new($identity)'
    '  if ($user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Scheduled test account still has an elevated token." }'
    ('  & ' + (Quote-Literal $source) + ' toast *> ' + (Quote-Literal $log))
    '  $record = @{ success=$true; elevated=$false; sid=$identity.User.Value; session=[Diagnostics.Process]::GetCurrentProcess().SessionId }'
    '} catch { $record = @{ success=$false; error=$_.Exception.Message } }'
    ('[IO.File]::WriteAllText(' + (Quote-Literal $result) + ', (ConvertTo-Json $record))')
) -join [Environment]::NewLine
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoLogo -NoProfile -NonInteractive -EncodedCommand $encoded"
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$limited = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$null = Register-ScheduledTask -TaskName $taskName -Principal $limited -Action $action
try {
    Start-ScheduledTask -TaskName $taskName
    $deadline = [DateTime]::UtcNow.AddSeconds(165)
    while (!(Test-Path -LiteralPath $result)) {
        if ([DateTime]::UtcNow -ge $deadline) {
            $state = Get-ScheduledTaskInfo -TaskName $taskName
            throw "Interactive token task did not finish, scheduler result $($state.LastTaskResult)."
        }
        Start-Sleep -Milliseconds 400
    }
    if (Test-Path $log) { Get-Content $log }
    $record = Get-Content $result -Raw | ConvertFrom-Json
    if (!$record.success) { throw "Standard-user toast verification failed: $($record.error)" }
} finally {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
}
