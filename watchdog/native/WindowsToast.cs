using System;
using System.Text;
using System.Web.Script.Serialization;
using Windows.Data.Xml.Dom;
using Windows.UI.Notifications;

internal class ToastRequest {
    public string appID { get; set; }
    public string xml { get; set; }
    public string tag { get; set; }
}

internal class WindowsToast {
    private static int Main(string[] args) {
        string stage = "reading toast payload";
        try {
            if (args.Length == 2 && args[0] == "--register-shortcut") {
                stage = "registering the installed notification shortcut";
                ToastShortcut.Register(args[1]);
                return 0;
            }
            Console.InputEncoding = new UTF8Encoding(false);
            var request = new JavaScriptSerializer().Deserialize<ToastRequest>(Console.In.ReadToEnd());
            if (request == null || String.IsNullOrEmpty(request.appID)) throw new ArgumentException("Missing toast application ID");
            var doc = new XmlDocument();
            doc.LoadXml(request.xml);
            if (args.Length == 1 && args[0] == "--validate") return 0;
            var notification = new ToastNotification(doc);
            if (!String.IsNullOrEmpty(request.tag)) { notification.Tag = request.tag; notification.Group = request.tag; }
            stage = "creating notifier for " + request.appID;
            var notifier = ToastNotificationManager.CreateToastNotifier(request.appID);
            stage = "reading Windows notification settings for " + request.appID;
            try {
                var setting = notifier.Setting;
                if (setting != NotificationSetting.Enabled) throw new InvalidOperationException("Windows notifications: " + setting);
            } catch (Exception e) {
                if (e.HResult != unchecked((int)0x80070490)) throw;
                // Windows can report ELEMENT_NOT_FOUND for a newly registered desktop sender.
                // Show remains authoritative and still enforces the user's notification settings.
            }
            stage = "showing toast for " + request.appID;
            notifier.Show(notification);
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(stage + ": " + error.Message);
            return 1;
        }
    }
}
