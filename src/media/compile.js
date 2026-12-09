// Compiles MediaHelper.cs with the C# compiler that ships with Windows (no SDK install needed
// to RUN the helper; the Windows SDK metadata is only needed to compile it, and only when no
// pre-built MediaHelper.exe is shipped).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const SOURCE = path.join(__dirname, 'MediaHelper.cs');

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
function compileHelper(out) {
  const fw = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const csc = path.join(fw, 'csc.exe');
  const winmd = findWinmd();
  if (!fs.existsSync(csc) || !winmd) return false;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync(csc, [
    '/nologo', '/optimize+', '/target:exe', `/out:${out}`,
    `/r:${path.join(fw, 'System.Runtime.WindowsRuntime.dll')}`,
    `/r:${path.join(fw, 'System.Runtime.dll')}`,
    `/r:${winmd}`,
    SOURCE,
  ], { windowsHide: true, stdio: 'ignore' });
  return fs.existsSync(out);
}

module.exports = { compileHelper };
