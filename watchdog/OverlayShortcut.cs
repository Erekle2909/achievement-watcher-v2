using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class OverlayShortcut {
    [StructLayout(LayoutKind.Sequential)]
    private struct Message {
        public IntPtr Window;
        public uint Id;
        public UIntPtr WParam;
        public IntPtr LParam;
        public uint Time;
        public int X, Y;
        public uint Private;
    }
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint vk);
    [DllImport("user32.dll")]
    private static extern bool UnregisterHotKey(IntPtr window, int id);
    [DllImport("user32.dll", EntryPoint = "PeekMessageW")]
    private static extern bool PeekMessage(out Message message, IntPtr window, uint min, uint max, uint remove);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern short VkKeyScanW(char character);

    public static void Listen(int parentPid, uint modifiers, uint key, int character) {
        using (var parent = Process.GetProcessById(parentPid)) {
            if (character != 0) {
                short scan = VkKeyScanW((char)character);
                if (scan == -1) throw new ArgumentException("Key unavailable on this keyboard layout.");
                key = (uint)(scan & 255);
            }
            const uint NoRepeat = 0x4000, HotkeyMessage = 0x0312;
            if (!RegisterHotKey(IntPtr.Zero, 1, modifiers | NoRepeat, key))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            try {
                Console.WriteLine("ready");
                while (!parent.WaitForExit(50)) {
                    Message message;
                    while (PeekMessage(out message, IntPtr.Zero, HotkeyMessage, HotkeyMessage, 1))
                        Console.WriteLine("pressed");
                }
            } finally {
                UnregisterHotKey(IntPtr.Zero, 1);
            }
        }
    }
}
