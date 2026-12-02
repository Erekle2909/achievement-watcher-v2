using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

internal static class ToastShortcut {
    // Protocol activation (ach:) uses a stable desktop toast CLSID for Action Center persistence.
    internal const string ActivatorId = "{B6F59342-07AE-4D94-9173-3C17885A022F}";
    private const string AppId = "io.github.xan105.achievement.watcher";

    [StructLayout(LayoutKind.Sequential)]
    private struct Key {
        internal Guid Format;
        internal uint Id;
        internal Key(Guid format, uint id) { Format = format; Id = id; }
    }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct Value {
        [FieldOffset(0)] internal ushort Type;
        [FieldOffset(8)] internal IntPtr Data;
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore {
        void GetCount(out uint count);
        void GetAt(uint index, out Key key);
        void GetValue(ref Key key, out Value value);
        void SetValue(ref Key key, ref Value value);
        void Commit();
    }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLink {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder path, int size, IntPtr data, uint flags);
    }

    [DllImport("ole32.dll")] private static extern int PropVariantClear(ref Value value);

    internal static void Register(string shortcut) {
        if (!File.Exists(shortcut) || !String.Equals(Path.GetExtension(shortcut), ".lnk", StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("A Start menu shortcut is required.");
        object link = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046")));
        try {
            var file = (IPersistFile)link;
            file.Load(shortcut, 2);
            var store = (IPropertyStore)link;
            var target = new System.Text.StringBuilder(32768);
            ((IShellLink)link).GetPath(target, target.Capacity, IntPtr.Zero, 0);
            var expected = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "..", "Achievement Watcher.exe"));
            if (!String.Equals(expected, target.ToString(), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("The Start menu shortcut does not target the installed app.");
            var group = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
            var idKey = new Key(group, 5);
            var clsidKey = new Key(group, 26);
            var id = new Value { Type = 31, Data = Marshal.StringToCoTaskMemUni(AppId) };
            var clsid = new Value { Type = 72, Data = Marshal.AllocCoTaskMem(16) };
            try {
                Marshal.StructureToPtr(new Guid(ActivatorId), clsid.Data, false);
                store.SetValue(ref idKey, ref id);
                store.SetValue(ref clsidKey, ref clsid);
                store.Commit();
                file.Save(shortcut, true);
            } finally { PropVariantClear(ref id); PropVariantClear(ref clsid); }
        } finally { Marshal.FinalReleaseComObject(link); }
    }
}
