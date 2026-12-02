param([switch]$Validate)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$document = New-Object Windows.Data.Xml.Dom.XmlDocument
$document.LoadXml($payload.xml)
if ($Validate) { exit 0 }
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
$toast = [Windows.UI.Notifications.ToastNotification]::new($document)
if ($payload.tag) { $toast.Tag = $payload.tag; $toast.Group = $payload.tag }
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($payload.appID)
try {
    $setting = $notifier.Setting
    if ($null -ne $setting -and $setting -ne 'Enabled') { throw "Windows notifications: $setting" }
} catch {
    if ($_.Exception.GetBaseException().HResult -ne -2147023728) { throw }
}
$notifier.Show($toast)
