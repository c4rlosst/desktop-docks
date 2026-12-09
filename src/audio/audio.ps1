# Audio endpoint helper for Desktop Docks.
#   audio.ps1 -Action list -DllPath <dll>            -> JSON array of active endpoints
#   audio.ps1 -Action set  -DllPath <dll> -Id <id>   -> makes <id> the default (all roles)
#
# Windows has no public API for changing the default device, so "set" uses the
# undocumented IPolicyConfig COM interface (the same one the Sound settings page and
# tools like NirCmd use). The C# is compiled once into a DLL and reused afterwards.
param(
  [Parameter(Mandatory)][ValidateSet('list', 'set')][string]$Action,
  [Parameter(Mandatory)][string]$DllPath,
  [string]$Id
)
$ErrorActionPreference = 'Stop'

$src = @'
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
  [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, out IntPtr iface);
  [PreserveSig] int OpenPropertyStore(int access, out IntPtr properties);
  [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject { }

[ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig {
  [PreserveSig] int GetMixFormat([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr format);
  [PreserveSig] int GetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name, int isDefault, IntPtr format);
  [PreserveSig] int ResetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name);
  [PreserveSig] int SetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr endpointFormat, IntPtr mixFormat);
  [PreserveSig] int GetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string name, int isDefault, IntPtr defaultPeriod, IntPtr minimumPeriod);
  [PreserveSig] int SetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr period);
  [PreserveSig] int GetShareMode([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr mode);
  [PreserveSig] int SetShareMode([MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr mode);
  [PreserveSig] int GetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string name, int fxStore, IntPtr key, IntPtr value);
  [PreserveSig] int SetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string name, int fxStore, IntPtr key, IntPtr value);
  [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string name, int role);
  [PreserveSig] int SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string name, int visible);
}

[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
class PolicyConfigClient { }

public static class AudioSwitch {
  // flow: 0 = render (output), 1 = capture (input). Returns null if there is no default.
  public static string GetDefaultId(int flow) {
    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorComObject();
    IMMDevice device;
    if (enumerator.GetDefaultAudioEndpoint(flow, 0, out device) != 0) return null;
    string id;
    device.GetId(out id);
    return id;
  }

  public static void SetDefault(string id) {
    var policy = (IPolicyConfig)new PolicyConfigClient();
    for (int role = 0; role < 3; role++) {   // console, multimedia, communications
      int hr = policy.SetDefaultEndpoint(id, role);
      if (hr != 0) throw new Exception("SetDefaultEndpoint failed: 0x" + hr.ToString("X8"));
    }
  }
}
'@

if (-not (Test-Path $DllPath)) {
  New-Item -ItemType Directory -Force -Path (Split-Path $DllPath) | Out-Null
  Add-Type -TypeDefinition $src -OutputAssembly $DllPath
}
Add-Type -Path $DllPath

if ($Action -eq 'set') {
  if ($Id -notmatch '^\{0\.0\.[01]\.00000000\}\.\{[0-9A-Fa-f-]{36}\}$') { throw "Bad endpoint id: $Id" }
  [AudioSwitch]::SetDefault($Id)
  Write-Output 'ok'
  return
}

# list: active endpoints from the MMDevices registry hive, default flag from the COM API.
$root = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio'
$flows = @(
  @{ Name = 'Render';  Flow = 'output'; Index = 0; Prefix = '{0.0.0.00000000}.' },
  @{ Name = 'Capture'; Flow = 'input';  Index = 1; Prefix = '{0.0.1.00000000}.' }
)
$out = foreach ($f in $flows) {
  $default = [AudioSwitch]::GetDefaultId($f.Index)
  foreach ($key in Get-ChildItem "$root\$($f.Name)") {
    if ((Get-ItemProperty $key.PSPath).DeviceState -ne 1) { continue }   # 1 = active
    $props = Get-ItemProperty "$($key.PSPath)\Properties"
    # Windows composes the display name as "<description> (<adapter>)".
    $desc    = $props.'{a45c254e-df1c-4efd-8020-67d146a850e0},2'   # "Headphones"
    $adapter = $props.'{b3f8fa53-0004-438e-9003-51a46e139bfc},6'   # "SteelSeries Arctis 9 Game"
    if (-not $desc) { continue }
    $name = if ($adapter) { "$desc ($adapter)" } else { $desc }
    $id = $f.Prefix + $key.PSChildName
    [pscustomobject]@{
      id        = $id
      name      = [string]$name
      flow      = $f.Flow
      isDefault = ($default -ieq $id)
    }
  }
}
ConvertTo-Json -InputObject @($out) -Compress
