// GPU stats helper (compiled with the C# compiler that ships with Windows).
// Prints one JSON line every <interval> ms:  {"gpu":12,"vram":2147483648}
// or {"gpu":null} when Windows has no GPU counters. Exits when stdin closes.
//
// GPU load is computed the way Task Manager does it: per engine type (3D, Compute, Copy, ...)
// sum the utilization of every process on the busiest adapter, then take the highest engine.
// All counters are read with one ReadCategory call per sample, which is far cheaper than keeping
// one PerformanceCounter object per process.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;

static class StatsHelper
{
    static volatile bool stdinClosed;

    static void Main(string[] args)
    {
        int interval = 3000;
        if (args.Length > 0) int.TryParse(args[0], out interval);
        if (interval < 1000) interval = 1000;

        var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
        stdout.AutoFlush = true;

        var reader = new Thread(delegate ()
        {
            while (Console.In.ReadLine() != null) { }
            stdinClosed = true; // parent closed the pipe: shut down
        });
        reader.IsBackground = true;
        reader.Start();

        PerformanceCounterCategory engines = null, memory = null;
        try
        {
            engines = new PerformanceCounterCategory("GPU Engine");
            memory = new PerformanceCounterCategory("GPU Adapter Memory");
        }
        catch (Exception) { }

        InstanceDataCollectionCollection prev = null;
        while (!stdinClosed)
        {
            string json = "{\"gpu\":null}";
            if (engines != null)
            {
                try { json = Sample(engines, memory, ref prev); }
                catch (Exception) { prev = null; }
            }
            stdout.WriteLine(json);
            Thread.Sleep(interval);
        }
    }

    static string Sample(PerformanceCounterCategory engines, PerformanceCounterCategory memory,
        ref InstanceDataCollectionCollection prev)
    {
        // The adapter that holds the most video memory is the real GPU (virtual display
        // adapters use almost none).
        string adapter = null;
        long vram = 0;
        var mem = memory.ReadCategory();
        if (mem.Contains("Dedicated Usage"))
        {
            foreach (InstanceData d in mem["Dedicated Usage"].Values)
            {
                if (adapter == null || d.RawValue > vram) { adapter = d.InstanceName; vram = d.RawValue; }
            }
        }

        var cur = engines.ReadCategory();
        string result = "{\"gpu\":null}";
        if (prev != null && cur.Contains("Utilization Percentage") && prev.Contains("Utilization Percentage"))
        {
            var now = cur["Utilization Percentage"];
            var before = prev["Utilization Percentage"];
            var perEngine = new Dictionary<string, double>();
            foreach (InstanceData d in now.Values)
            {
                string name = d.InstanceName;
                if (adapter != null && name.IndexOf(adapter, StringComparison.Ordinal) < 0) continue;
                if (!before.Contains(name)) continue;
                double v = CounterSample.Calculate(before[name].Sample, d.Sample);
                int e = name.IndexOf("_engtype_", StringComparison.Ordinal);
                string type = e >= 0 ? name.Substring(e + 9) : "?";
                double sum;
                perEngine.TryGetValue(type, out sum);
                perEngine[type] = sum + v;
            }
            double top = 0;
            foreach (var kv in perEngine) if (kv.Value > top) top = kv.Value;
            if (top > 100) top = 100;
            result = "{\"gpu\":" + Math.Round(top).ToString(CultureInfo.InvariantCulture)
                   + ",\"vram\":" + vram.ToString(CultureInfo.InvariantCulture) + "}";
        }
        prev = cur;
        return result;
    }
}
