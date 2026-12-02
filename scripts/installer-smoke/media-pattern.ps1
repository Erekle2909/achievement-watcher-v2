$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:AW_MEDIA_SMOKE -ne '1') { throw 'Expected an opted-in hosted runner.' }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = [Windows.Forms.Form]::new()
$form.Text = 'Achievement Watcher synthetic capture scene'
$form.FormBorderStyle = 'None'
$form.WindowState = 'Maximized'
$form.TopMost = $true
$form.BackColor = [Drawing.Color]::Red
$timer = [Windows.Forms.Timer]::new()
$timer.Interval = 850
$timer.add_Tick({
    if ($form.BackColor -eq [Drawing.Color]::Red) { $form.BackColor = [Drawing.Color]::Lime }
    else { $form.BackColor = [Drawing.Color]::Red }
    $form.Activate()
})
$timer.Start()
try { [Windows.Forms.Application]::Run($form) } finally { $timer.Dispose(); $form.Dispose() }
