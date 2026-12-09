// Compiles a C# helper with the C# compiler that ships with Windows (.NET Framework 4).
// The Windows SDK metadata is only needed for helpers that use WinRT (needsWinmd), and only when
// no pre-built .exe is shipped next to the source.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function findWinmd() {
  const root = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'UnionMetadata');
  let versions;
  try { versions = fs.readdirSync(root); } catch { return null; }
  versions = versions.filter((v) => /^\d/.test(v)).sort().reverse(); // newest SDK first, skip "Facade"
  for (const v of versions) {
    const f = path.join(root, v, 'Windows.winmd');
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// Returns true if `out` exists afterwards.
function compileHelper(source, out, needsWinmd = false, target = 'exe') {
  const fw = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const csc = path.join(fw, 'csc.exe');
  if (!fs.existsSync(csc)) return false;
  const refs = [];
  if (needsWinmd) {
    const winmd = findWinmd();
    if (!winmd) return false;
    refs.push(`/r:${path.join(fw, 'System.Runtime.WindowsRuntime.dll')}`, `/r:${path.join(fw, 'System.Runtime.dll')}`, `/r:${winmd}`);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync(csc, ['/nologo', '/optimize+', `/target:${target}`, `/out:${out}`, ...refs, source], { windowsHide: true, stdio: 'ignore' });
  return fs.existsSync(out);
}

module.exports = { compileHelper };
