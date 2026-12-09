// A long-lived native helper process that prints one JSON object per line and reads simple
// commands from stdin. Used by Now Playing and the System dock.
//
// The helper is a small C# program. A pre-built .exe next to the .cs file (made by
// `npm run build`) is used if present; otherwise it is compiled once into the user data folder.
// If that fails and a `fallback` command is given, that is run instead.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { compileHelper } = require('./compile');

// Finds the .exe for a C# helper: the one shipped next to the source, or one compiled into the
// user data folder (rebuilt when the source is newer). Returns null if neither is possible.
function resolveHelperExe(source, needsWinmd = false) {
  const shipped = source.replace(/\.cs$/i, '.exe');
  if (fs.existsSync(shipped)) return shipped;
  try {
    const { app } = require('electron');
    const out = path.join(app.getPath('userData'), path.basename(shipped));
    const stale = !fs.existsSync(out) || fs.statSync(out).mtimeMs < fs.statSync(source).mtimeMs;
    if (!stale || compileHelper(source, out, needsWinmd)) return out;
  } catch (err) {
    console.error(`[${path.basename(source)}] could not compile helper:`, err.message);
  }
  return null;
}

function createHelper({ source, needsWinmd = false, args = [], fallback = null }) {
  let proc = null;
  let listener = null;
  let restartTimer = null;
  let buffer = '';
  let exe; // undefined = not looked up yet, null = none available

  function resolveExe() {
    if (exe === undefined) exe = resolveHelperExe(source, needsWinmd);
    return exe;
  }

  function start(onLine) {
    listener = onLine;
    if (proc) return;
    const bin = resolveExe();
    const opts = { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] };
    if (bin) proc = spawn(bin, args, opts);
    else if (fallback) proc = spawn(fallback.command, fallback.args, opts);
    else return;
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

  function send(line) {
    if (proc) proc.stdin.write(line + '\n');
  }

  return { start, stop, send };
}

module.exports = { createHelper, resolveHelperExe };
