# Desktop Docks

Small, good-looking desktop docks for Windows:

- **Devices dock**: battery level of your wireless gear, plus a one-click switcher for your default
  audio output and input.
- **Now Playing dock**: a Spotify-style card with artwork, title, artist, progress and
  previous / play-pause / next. It follows whatever Windows reports as playing (Spotify, browsers,
  most media players).

Both docks are frameless, transparent and click-through everywhere except over a card. **Press and
hold a card for about half a second, then drag, to move that dock.** Positions are remembered.

## Supported devices

| Device | Battery |
| --- | --- |
| SteelSeries Arctis 9 (2.4 GHz dongle) | Works |
| RAKK Magan mouse (Telink 2.4 GHz dongle) | Works (percentage only; charging state is not detected) |

Neither device is Bluetooth, so Windows' built-in battery API cannot see them. Each one talks
a vendor-specific HID protocol, which is why each device has its own small reader.

## Install as a normal app (recommended)

Requires Windows 10/11 and Node.js, once, to build.

```powershell
npm install
npm run build
```

This creates `release/DesktopDocks/DesktopDocks.exe`. Run it once; from then on it starts with
Windows by itself, with no terminal and nothing to launch by hand. The tray menu has a
**Start with Windows** checkbox if you want to turn that off. Move the `DesktopDocks` folder
wherever you like before the first run (the startup entry remembers its location).

For development you can still run it from source with `npm start`.

If Electron's binary didn't download (some npm setups block install scripts), run
`node node_modules/electron/install.js` once.

### Tray menu

- **Refresh now**: re-read batteries and audio devices immediately.
- **Now Playing dock**: show or hide the media dock.
- **Start with Windows**.
- **Reset dock positions**: put both docks back in the bottom-right corner.
- **Quit**.

## Resource use

Measured on the packaged app, both docks open, idle, with media playing in a browser:

| | Before tuning | Now |
| --- | --- | --- |
| Private memory (all processes) | about 327 MB | about 150 MB |
| CPU | under 0.2% of one core average | under 0.4% of all cores |

What got it there:

- GPU acceleration is off (the UI is static, and the GPU process alone was about 100 MB). Set
  `DOCK_GPU=1` to turn it back on.
- Both docks share one renderer process.
- The audio list is polled every 20 s while the audio card is open and every 90 s while it is
  collapsed. Batteries every 30 s. Nothing runs per frame.
- Now Playing uses a small compiled helper (about 20 MB) instead of a PowerShell process (about
  77 MB). It is compiled by `npm run build`, or on first run from source.
- The settings file is only written when something actually changed.

An Electron app can't go much below this; the rest is the Chromium runtime itself.

## How it works

```
src/main.js            docks, tray, polling, drag handling
src/devices/           one reader per device; index.js lists what the devices dock shows
src/audio/             list/set default audio devices (PowerShell helper)
src/media/             Now Playing helper (Windows media session) and its compiler
src/renderer/          the UI (plain HTML, CSS and JS)
scripts/build.js       builds release/DesktopDocks/DesktopDocks.exe
```

**Battery readers.** Each device in `src/devices/index.js` provides a `poll()` that returns one of:

```js
{ state: 'ok', percent, charging }   // battery read
{ state: 'offline' }                 // dongle present, device asleep or off
{ state: 'missing' }                 // dongle not plugged in
{ state: 'unsupported' }             // present, but battery can't be read
{ state: 'error', detail }
```

To add a device, write a reader, add it to that list, and give it an icon `kind`
(`headphones` or `mouse`) if you want a new look.

**Arctis 9.** The reader opens HID interface 0 per poll (so it never holds the device against
SteelSeries GG), waits briefly, sends `00 20`, and reads the `0xAA` status reply: byte 3 is the
battery (raw `0x64`–`0x9A`), byte 4 is `0x01` while charging. The raw value is converted to a
percentage linearly. That conversion follows the open-source
[HeadsetControl](https://github.com/Sapd/HeadsetControl) project's constants and has not been
checked against SteelSeries' own number, so compare it with GG once.

**RAKK Magan.** Worked out by decompiling the vendor app (RAKK-MAGAN.exe) with Ghidra. The
dongle's vendor HID interface (usage page `0xFF01`) takes 8-byte feature reports on report ID 7:
send `07 89 00 00 00 00 00 00`, wait about 15 ms, read feature report 7 back. The reply is
`07 89 <battery %> <flag> ...`. Byte 2 matched the vendor app's battery icon (0x26 = 38%). Byte 3
read `01` while the mouse was idle; what it does while charging has not been observed, so the
widget does not show the mouse as charging. Only this read-only query is sent.

**Audio switching.** Windows has no public API for changing the default audio device, so
`src/audio/audio.ps1` uses the undocumented `IPolicyConfig` COM interface (the same one tools
like NirCmd use) and sets all three roles: console, multimedia and communications. A small C#
helper is compiled once into your user data folder and reused. A future Windows update could
break it.

**Now Playing.** `src/media/MediaHelper.cs` talks to the Windows media session API
(GlobalSystemMediaTransportControls), prints one JSON line when the track or play state changes,
and takes `toggle` / `next` / `prev` on stdin. Compiling it needs the C# compiler that ships with
Windows plus the Windows SDK metadata; without them the app falls back to `media.ps1`.

## Known limitations

- The docks are normal windows, not pinned to the desktop layer like a Rainmeter skin, so other
  windows can cover them.
- RAKK Magan shows no charging state (see above), and if the mouse is switched off the dongle may
  keep returning its last known percentage.
- Windows only.

## Development

Environment variables for checking the UI without the hardware:

| Variable | Effect |
| --- | --- |
| `DEBUG_HID=1` | Log raw Arctis replies and renderer console output |
| `DOCK_DEMO=1` | Use sample data (with `DOCK_SHOT`) |
| `DOCK_SHOT=<file.png>` | Render one dock once, save a screenshot, quit |
| `DOCK_NAME=player` | Which dock to screenshot (`devices` by default) |
| `DOCK_COLLAPSED=1` | Collapse the audio card before the screenshot |
| `DOCK_TEST_DRAG=1` | Run a scripted drag and print how far the window moved |
| `DOCK_GPU=1` | Turn GPU acceleration back on |

```powershell
$env:DOCK_DEMO = 1; $env:DOCK_SHOT = "$PWD\shot.png"; npx electron .
```

Only one instance runs at a time, so quit the tray instance before taking a screenshot.
