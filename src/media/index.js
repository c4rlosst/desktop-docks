const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const COMMANDS = new Set(['toggle', 'next', 'prev']);
const SHIPPED_EXE = path.join(__dirname, 'MediaHelper.exe'); // compiled by `npm run build`
const PS_SCRIPT = path.join(__dirname, 'media.ps1'); // slower fallback (~60 MB more memory)

let proc = null;
let listener = null;
let restartTimer = null;
let buffer = '';
let cachedExe;

// Prefer a ready-made helper; otherwise compile one once into the user data folder.
function helperExe() {
  if (cachedExe !== undefined) return cachedExe;
  cachedExe = null;
  if (fs.existsSync(SHIPPED_EXE)) {
    cachedExe = SHIPPED_EXE;
  } else {
    try {
      const { app } = require('electron');
      const out = path.join(app.getPath('userData'), 'MediaHelper.exe');
      const stale = !fs.existsSync(out) ||
        fs.statSync(out).mtimeMs < fs.statSync(path.join(__dirname, 'MediaHelper.cs')).mtimeMs;
      if (!stale || require('./compile').compileHelper(out)) cachedExe = out;
    } catch (err) {
      console.error('[media] could not compile helper, using PowerShell:', err.message);
    }
  }
  return cachedExe;
}

function start(onUpdate) {
  listener = onUpdate;
  if (proc) return;
  const exe = helperExe();
  proc = exe
    ? spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    : spawn('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line || !listener) continue;
      try { listener(JSON.parse(line)); } catch { /* ignore a malformed line */ }
    }
  });
  proc.stdin.on('error', () => {}); // helper may exit while we write
  proc.on('exit', () => {
    proc = null;
    buffer = '';
    if (listener) restartTimer = setTimeout(() => start(listener), 5000); // crashed: try again
  });
}

function stop() {
  listener = null; // makes the exit handler skip the restart
  clearTimeout(restartTimer);
  if (!proc) return;
  try { proc.stdin.end(); } catch { /* already closed */ }
  proc.kill();
  proc = null;
}

function command(cmd) {
  if (proc && COMMANDS.has(cmd)) proc.stdin.write(cmd + '\n');
}

module.exports = { start, stop, command };
