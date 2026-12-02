[CmdletBinding()]
param([switch]$Verify)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:AW_MEDIA_SMOKE -ne '1') {
    throw 'The interactive toast check requires an opted-in GitHub-hosted Windows runner.'
}
$evidence = Join-Path $env:GITHUB_WORKSPACE 'artifacts/product-media'
$null = New-Item -ItemType Directory $evidence -Force
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$user = [Security.Principal.WindowsPrincipal]::new($identity)
$admin = $user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$result = Join-Path $evidence 'interactive-toast-result.json'
if ($admin -and !$Verify) {
    # The classic WinRT transport can work for elevated callers on some editions.
    # Check the OS history directly before asking for a restricted token.
    $source = Join-Path (Split-Path $PSScriptRoot -Parent) 'smoke-product-media.ps1'
    try {
        & $source toast
        [IO.File]::WriteAllText($result, (ConvertTo-Json @{success=$true; elevated=$true; route='runner desktop';
            sid=$identity.User.Value; session=[Diagnostics.Process]::GetCurrentProcess().SessionId}))
        return
    } catch {
        [IO.File]::WriteAllText((Join-Path $evidence 'direct-toast-error.json'),(ConvertTo-Json @{error=$_.Exception.Message; elevated=$true}))
    }
    # The runner's checkout and temp have administrative ACLs on some images. Give
    # only the current user access to read the fixtures and use the evidence folder.
    $sid = '*' + $identity.User.Value
    foreach ($directory in @($PSScriptRoot, (Join-Path $env:RUNNER_TEMP 'AW-media-install'))) {
        & icacls $directory /grant ($sid + ':(OI)(CI)(RX)') /Q
        if ($LASTEXITCODE) { throw "Could not grant fixture access to $directory." }
    }
    & icacls $source /grant ($sid + ':(R)') /Q
    & icacls $evidence /grant ($sid + ':(OI)(CI)(M)') /Q
    & python (Join-Path $PSScriptRoot 'medium-toast.py')
    $code = $LASTEXITCODE
    if (Test-Path $result) { Get-Content $result }
    if ($code) { throw "Restricted interactive verification failed with code $code." }
    return
}
$groups = (& whoami /groups /fo csv /nh) -join [Environment]::NewLine
$medium = $groups.Contains('S-1-16-8192')
try {
    if ($admin -or !$medium) { throw 'Expected a non-administrator medium-integrity token.' }
    $source = Join-Path (Split-Path $PSScriptRoot -Parent) 'smoke-product-media.ps1'
    Start-Transcript -Path (Join-Path $evidence 'interactive-toast.log') -Force | Out-Null
    try { & $source toast } finally { Stop-Transcript | Out-Null }
    $success = $true
} finally {
    [IO.File]::WriteAllText($result, (ConvertTo-Json @{ success=[bool]$success; elevated=$admin; mediumIntegrity=$medium;
        sid=$identity.User.Value; session=[Diagnostics.Process]::GetCurrentProcess().SessionId;
        uac=(Get-ItemPropertyValue 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' 'EnableLUA') }))
}
