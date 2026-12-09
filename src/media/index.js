const path = require('path');
const { createHelper } = require('../native/helper');

const COMMANDS = new Set(['toggle', 'next', 'prev']);

const helper = createHelper({
  source: path.join(__dirname, 'MediaHelper.cs'),
  needsWinmd: true,
  // Slower fallback (about 60 MB more memory) if the helper can't be compiled.
  fallback: {
    command: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'media.ps1')],
  },
});

module.exports = {
  start: helper.start,
  stop: helper.stop,
  command: (cmd) => { if (COMMANDS.has(cmd)) helper.send(cmd); },
};
