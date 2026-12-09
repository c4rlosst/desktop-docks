// System stats for the System dock. CPU and RAM come straight from Node (cheap); GPU load and
// video memory come from a small helper that reads Windows' GPU performance counters.
// Nothing runs unless the dock is shown.
const os = require('os');
const path = require('path');
const { createHelper } = require('../native/helper');

const SAMPLE_MS = 3000;

const gpuHelper = createHelper({
  source: path.join(__dirname, 'StatsHelper.cs'),
  args: [String(SAMPLE_MS)],
});

let timer = null;
let gpu = null; // { util, vram } or null when unavailable
let prevCpu = null;

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function start(onSample) {
  if (timer) return;
  prevCpu = cpuTimes();
  gpu = null;
  gpuHelper.start((m) => { gpu = m.gpu == null ? null : { util: m.gpu, vram: m.vram || 0 }; });
  timer = setInterval(() => {
    const now = cpuTimes();
    const dt = now.total - prevCpu.total;
    const cpu = dt > 0 ? Math.round((1 - (now.idle - prevCpu.idle) / dt) * 100) : 0;
    prevCpu = now;
    const total = os.totalmem();
    onSample({
      cpu: Math.min(Math.max(cpu, 0), 100),
      threads: os.cpus().length,
      ram: { used: total - os.freemem(), total },
      gpu,
    });
  }, SAMPLE_MS);
}

function stop() {
  clearInterval(timer);
  timer = null;
  gpuHelper.stop();
}

module.exports = { start, stop };
