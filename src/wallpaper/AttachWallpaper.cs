// One-shot helper: makes a window the desktop wallpaper, i.e. puts it behind the desktop icons
// and above the static wallpaper (the trick Wallpaper Engine and Lively use).
//
//   AttachWallpaper.exe <hwnd> <x> <y> <width> <height>     (screen coordinates, physical pixels)
//
// Windows has two desktop layouts. Classic: a top-level WorkerW window holds the icons and a
// second, empty WorkerW sits behind it; the window becomes a child of that second one. Windows 11
// 24H2: the icons (SHELLDLL_DefView) and a WorkerW are both children of Progman; the window
// becomes a child of Progman, placed just behind the icons.
// Prints the layout it used, exits 0 on success.
using System;
using System.Runtime.InteropServices;

static class AttachWallpaper
{
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int index);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr h, int index, IntPtr value);

    const int GWL_STYLE = -16;
    const long WS_POPUP = 0x80000000L;
    const long WS_CHILD = 0x40000000L;
    const uint SWP_NOACTIVATE = 0x0010;
    const uint SWP_SHOWWINDOW = 0x0040;

    static int Main(string[] a)
    {
        if (a.Length < 5) { Console.Error.WriteLine("usage: hwnd x y w h"); return 1; }
        IntPtr hwnd = new IntPtr(long.Parse(a[0]));
        int x = int.Parse(a[1]), y = int.Parse(a[2]), w = int.Parse(a[3]), h = int.Parse(a[4]);
        SetProcessDPIAware(); // so the coordinates are physical pixels, like the ones we were given

        IntPtr progman = FindWindow("Progman", null);
        if (progman == IntPtr.Zero) { Console.Error.WriteLine("no Progman"); return 2; }

        // Ask Explorer to create the WorkerW window behind the icons.
        IntPtr result;
        SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), new IntPtr(1), 0, 1000, out result);

        IntPtr iconHolder = IntPtr.Zero;
        EnumWindows(delegate (IntPtr top, IntPtr l)
        {
            if (FindWindowEx(top, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) iconHolder = top;
            return true;
        }, IntPtr.Zero);

        IntPtr parent;
        IntPtr insertAfter = IntPtr.Zero; // HWND_TOP among the new parent's children
        string layout;
        if (iconHolder != IntPtr.Zero && iconHolder != progman)
        {
            parent = FindWindowEx(IntPtr.Zero, iconHolder, "WorkerW", null);
            layout = "classic";
        }
        else
        {
            IntPtr icons = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (icons == IntPtr.Zero) { Console.Error.WriteLine("desktop icons window not found"); return 3; }
            parent = progman;
            insertAfter = icons; // directly behind the icons, in front of the wallpaper
            layout = "progman-child";
        }
        if (parent == IntPtr.Zero) { Console.Error.WriteLine("no WorkerW"); return 4; }

        long style = GetWindowLongPtr(hwnd, GWL_STYLE).ToInt64();
        style = (style & ~WS_POPUP) | WS_CHILD;
        SetWindowLongPtr(hwnd, GWL_STYLE, new IntPtr(style));
        SetParent(hwnd, parent);

        POINT p = new POINT { X = x, Y = y };
        ScreenToClient(parent, ref p);
        if (!SetWindowPos(hwnd, insertAfter, p.X, p.Y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW)) { Console.Error.WriteLine("SetWindowPos failed"); return 5; }

        Console.WriteLine(layout);
        return 0;
    }
}
