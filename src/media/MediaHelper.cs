// Now-playing helper (compiled once with the C# compiler that ships with Windows).
// Long-lived: prints one JSON object per line when something changes, and reads commands
// ("toggle", "next", "prev") from stdin. Exits when stdin closes. Uses the Windows media
// session (SMTC), so it works with Spotify and any other player that reports to Windows.
// Written for C# 5 (the compiler in the .NET Framework folder).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Windows.Media.Control;
using Windows.Storage.Streams;

static class MediaHelper
{
    static GlobalSystemMediaTransportControlsSessionManager mgr;
    static StreamWriter stdout;
    static readonly Queue<string> commands = new Queue<string>();
    static volatile bool stdinClosed;

    static string lastTrack;
    static string lastStatus;
    static bool wasNone;
    static DateTime lastEmit = DateTime.MinValue;
    static DateTime lastPoll = DateTime.MinValue;

    static void Main()
    {
        stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        stdout.AutoFlush = true;

        var reader = new Thread(delegate ()
        {
            string line;
            while ((line = Console.In.ReadLine()) != null)
                lock (commands) commands.Enqueue(line.Trim());
            stdinClosed = true; // parent closed the pipe: shut down
        });
        reader.IsBackground = true;
        reader.Start();

        Run().GetAwaiter().GetResult();
    }

    static async Task Run()
    {
        mgr = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
        while (!stdinClosed)
        {
            bool force = false;
            string cmd;
            while ((cmd = Dequeue()) != null)
            {
                await Handle(cmd);
                force = true;
            }
            if (force) await Task.Delay(250); // let the player apply the command

            DateTime now = DateTime.UtcNow;
            // Poll every 1.5 s (or right after a command); sleeping in between keeps CPU near zero.
            if (force || (now - lastPoll).TotalSeconds >= 1.5)
            {
                lastPoll = now;
                try { await Poll(force); } catch (Exception) { /* transient COM errors: try next tick */ }
            }
            await Task.Delay(250);
        }
    }

    static string Dequeue()
    {
        lock (commands) return commands.Count > 0 ? commands.Dequeue() : null;
    }

    static GlobalSystemMediaTransportControlsSession GetSession()
    {
        foreach (var s in mgr.GetSessions())
            if (s.SourceAppUserModelId.ToLowerInvariant().Contains("spotify")) return s;
        return mgr.GetCurrentSession();
    }

    static async Task Handle(string cmd)
    {
        var s = GetSession();
        if (s == null) return;
        try
        {
            if (cmd == "toggle") await s.TryTogglePlayPauseAsync();
            else if (cmd == "next") await s.TrySkipNextAsync();
            else if (cmd == "prev") await s.TrySkipPreviousAsync();
        }
        catch (Exception) { }
    }

    static async Task Poll(bool force)
    {
        var s = GetSession();
        if (s == null)
        {
            if (!wasNone) { Emit("{\"available\":false}"); wasNone = true; lastTrack = null; lastStatus = null; }
            return;
        }
        wasNone = false;

        var props = await s.TryGetMediaPropertiesAsync();
        var info = s.GetPlaybackInfo();
        var tl = s.GetTimelineProperties();
        string status = info.PlaybackStatus.ToString();
        bool playing = status == "Playing";
        string track = props.Title + "|" + props.Artist + "|" + props.AlbumTitle;

        double pos = tl.Position.TotalSeconds;
        if (playing) pos += (DateTimeOffset.Now - tl.LastUpdatedTime).TotalSeconds;
        double dur = tl.EndTime.TotalSeconds - tl.StartTime.TotalSeconds;

        bool changed = track != lastTrack || status != lastStatus;
        DateTime now = DateTime.UtcNow;
        // Re-sync the position every 10 s; the UI animates the bar itself in between.
        if (!(changed || force || (now - lastEmit).TotalSeconds >= 10)) return;

        var sb = new StringBuilder();
        sb.Append("{\"available\":true");
        sb.Append(",\"title\":").Append(Quote(props.Title));
        sb.Append(",\"artist\":").Append(Quote(props.Artist));
        sb.Append(",\"album\":").Append(Quote(props.AlbumTitle));
        sb.Append(",\"playing\":").Append(playing ? "true" : "false");
        sb.Append(",\"position\":").Append(Num(Math.Max(pos, 0)));
        sb.Append(",\"duration\":").Append(Num(Math.Max(dur, 0)));
        sb.Append(",\"app\":").Append(Quote(s.SourceAppUserModelId));
        if (track != lastTrack) sb.Append(",\"art\":").Append(Quote(await GetArt(props))); // only on track change
        sb.Append("}");
        Emit(sb.ToString());

        lastTrack = track;
        lastStatus = status;
        lastEmit = now;
    }

    static async Task<string> GetArt(GlobalSystemMediaTransportControlsSessionMediaProperties props)
    {
        try
        {
            if (props.Thumbnail == null) return "";
            using (var stream = await props.Thumbnail.OpenReadAsync())
            {
                var reader = new DataReader(stream);
                await reader.LoadAsync((uint)stream.Size);
                var bytes = new byte[stream.Size];
                reader.ReadBytes(bytes);
                string mime = string.IsNullOrEmpty(stream.ContentType) ? "image/jpeg" : stream.ContentType;
                return "data:" + mime + ";base64," + Convert.ToBase64String(bytes);
            }
        }
        catch (Exception) { return ""; }
    }

    static void Emit(string json)
    {
        stdout.WriteLine(json);
    }

    static string Num(double d)
    {
        return Math.Round(d, 1).ToString("0.0", CultureInfo.InvariantCulture);
    }

    static string Quote(string s)
    {
        if (s == null) return "\"\"";
        var sb = new StringBuilder("\"");
        foreach (char c in s)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                    else sb.Append(c);
                    break;
            }
        }
        return sb.Append('"').ToString();
    }
}
