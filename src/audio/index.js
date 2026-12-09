const { execFile } = require('child_process');
const path = require('path');
const { app } = require('electron');

const SCRIPT = path.join(__dirname, 'audio.ps1');
const ID_PATTERN = /^\{0\.0\.[01]\.00000000\}\.\{[0-9A-Fa-f-]{36}\}$/;

function run(args) {
  const dll = path.join(app.getPath('userData'), 'audio-v1.dll');
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-DllPath', dll, ...args],
      { windowsHide: true, timeout: 30_000 },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout))
    );
  });
}

// Serialize calls: the first one compiles the helper DLL and must not race a second.
let queue = Promise.resolve();
const enqueue = (fn) => (queue = queue.then(fn, fn));

const list = () =>
  enqueue(async () => JSON.parse((await run(['-Action', 'list'])).trim() || '[]'));

const setDefault = (id) =>
  enqueue(async () => {
    if (!ID_PATTERN.test(id)) throw new Error('Invalid audio endpoint id');
    await run(['-Action', 'set', '-Id', id]);
  });

module.exports = { list, setDefault };
