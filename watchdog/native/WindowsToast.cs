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
            if (notifier.Setting != NotificationSetting.Enabled) throw new InvalidOperationException("Windows notifications: " + notifier.Setting);
            stage = "showing toast for " + request.appID;
            notifier.Show(notification);
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(stage + ": " + error.Message);
            return 1;
        }
    }
}
