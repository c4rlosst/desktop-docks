// Tells the wallpaper when it can't be seen. Prints {"covered":true} / {"covered":false} whenever
// that changes: covered means some normal window on the primary monitor is maximized or
// fullscreen and not minimized. Polls twice a second (a handful of window queries each time).
// Exits when stdin closes.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class CoverHelper
{
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public int Flags; }

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(POINT p, uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);

    const int GWL_EXSTYLE = -20;
    const int WS_EX_TRANSPARENT = 0x20;  // click-through overlay
    const int WS_EX_TOOLWINDOW = 0x80;
    const int DWMWA_CLOAKED = 14;

    static volatile bool stdinClosed;

    static bool IsShell(string cls)
    {
        return cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd"
            || cls == "Windows.UI.Core.CoreWindow" || cls == "XamlExplorerHostIslandWindow";
    }

    static bool Covered()
    {
        IntPtr primary = MonitorFromPoint(new POINT(), 1 /* MONITOR_DEFAULTTOPRIMARY */);
        MONITORINFO mi = new MONITORINFO();
        mi.Size = Marshal.SizeOf(typeof(MONITORINFO));
        if (!GetMonitorInfo(primary, ref mi)) return false;
        bool covered = false;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (!IsWindowVisible(h) || IsIconic(h)) return true;
            int cloaked;
            if (DwmGetWindowAttribute(h, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;
            int ex = GetWindowLong(h, GWL_EXSTYLE);
            if ((ex & (WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW)) != 0) return true;
            var cls = new StringBuilder(128);
            GetClassName(h, cls, 128);
            if (IsShell(cls.ToString())) return true;
            if (MonitorFromWindow(h, 0) != primary) return true;
            RECT r;
            GetWindowRect(h, out r);
            bool fullscreen = r.L <= mi.Monitor.L && r.T <= mi.Monitor.T && r.R >= mi.Monitor.R && r.B >= mi.Monitor.B;
            if (IsZoomed(h) || fullscreen) { covered = true; return false; }
            return true;
        }, IntPtr.Zero);
        return covered;
    }

    static void Main()
    {
        var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        stdout.AutoFlush = true;
        var reader = new Thread(delegate ()
        {
            while (Console.In.ReadLine() != null) { }
            stdinClosed = true; // parent closed the pipe: shut down
        });
        reader.IsBackground = true;
        reader.Start();

        int last = -1;
        while (!stdinClosed)
        {
            int now = Covered() ? 1 : 0;
            if (now != last)
            {
                stdout.WriteLine(now == 1 ? "{\"covered\":true}" : "{\"covered\":false}");
                last = now;
            }
            Thread.Sleep(500);
        }
    }
}
