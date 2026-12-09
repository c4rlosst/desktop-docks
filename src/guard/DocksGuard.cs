// Starts DesktopDocks.exe and starts it again if it dies unexpectedly.
//
// Some crashes happen inside Windows itself (for example in the text-input layer when a screenshot
// tool is used), where the app cannot catch them. This is the only thing that can notice and bring
// the docks back. It has no window and sleeps while the app runs, so it costs nothing.
//
//   exit code 0  -> the app was closed on purpose (tray "Quit"): the guard exits too
//   anything else -> crash or kill: relaunch after a short pause, unless it keeps happening
//
// Build: csc /target:winexe DocksGuard.cs   (npm run build does this)
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

static class DocksGuard
{
    const int RestartDelayMs = 3000;
    const int MaxCrashes = 5;                       // this many crashes...
    static readonly TimeSpan Window = TimeSpan.FromMinutes(2); // ...inside this long means something is badly wrong: stop

    static int Main(string[] args)
    {
        // One guard at a time. A second launch (for example Windows starting it twice) just ends.
        bool first;
        using (var mutex = new Mutex(true, "Local\\DesktopDocksGuard", out first))
        {
            if (!first) return 0;

            string dir = AppDomain.CurrentDomain.BaseDirectory;
            string exe = Path.Combine(dir, "DesktopDocks.exe");
            if (!File.Exists(exe)) return 2;

            string cmd = string.Join(" ", Array.ConvertAll(args, Quote));
            var crashes = new System.Collections.Generic.Queue<DateTime>();

            while (true)
            {
                int code;
                try
                {
                    var psi = new ProcessStartInfo(exe, cmd) { UseShellExecute = false, WorkingDirectory = dir };
                    using (var p = Process.Start(psi))
                    {
                        p.WaitForExit();
                        code = p.ExitCode;
                    }
                }
                catch { return 3; }

                if (code == 0) return 0; // quit from the tray

                DateTime now = DateTime.UtcNow;
                crashes.Enqueue(now);
                while (crashes.Count > 0 && now - crashes.Peek() > Window) crashes.Dequeue();
                if (crashes.Count >= MaxCrashes) return 4; // crash loop: don't hammer the machine

                Thread.Sleep(RestartDelayMs);
            }
        }
    }

    static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
        return "\"" + a.Replace("\"", "\\\"") + "\"";
    }
}
