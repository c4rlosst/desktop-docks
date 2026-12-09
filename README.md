# Desktop Docks

Small, good-looking desktop docks for Windows:

- **Devices dock**: battery level of your wireless gear, plus a one-click switcher for your default
  audio output and input.
- **Now Playing dock**: a Spotify-style card with artwork, title, artist, progress and
  previous / play-pause / next. It follows whatever Windows reports as playing (Spotify, browsers,
  most media players).
- **System dock**: CPU, GPU and RAM as rings, with VRAM and memory in GB underneath. No
  temperatures: Windows doesn't expose them without a sensor driver.
- **Clock & calendar dock**: time, date and a month calendar that follows your locale's first day
  of the week.
- **Animated wallpaper** (optional): play a video or animated image behind your desktop icons.
- **Themes**: dark, light or match Windows, with ready-made accent colors or any color you pick.

The docks are frameless, transparent and click-through everywhere except over a card. **Press and
hold a card for about half a second, then drag, to move that dock.** Positions are remembered.

**Choose what shows from the tray icon.** Each dock has a checkbox, and "Show in devices dock" lets
you pick which devices (and the audio switcher) appear, so you can keep, say, only the mouse. A
dock or device you switch off isn't polled at all.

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
wherever you like before the first run (the startup entry remembers its location). If you move the
folder later, run the exe once from its new place and untick then tick **Start with Windows**.

The startup entry is the `DesktopDocks` value under
`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`. A dev run (`npm start`) uses its own
`DesktopDocks-dev` name, so the two never overwrite each other.

**It restarts itself after a crash.** The entry starts `DocksGuard.exe`, a tiny windowless program
that launches `DesktopDocks.exe` and starts it again about 3 seconds after it dies unexpectedly.
This exists because some crashes happen inside Windows itself (for example in its text-input layer
when a screenshot tool runs), where the app cannot catch them. The tray **Quit** is a normal exit,
so the guard stays quiet and the app stays closed. If the app crashes 5 times within 2 minutes the
guard gives up instead of looping. To stop the app by force (Task Manager or `taskkill`), end
`DocksGuard.exe` first, otherwise it brings the app straight back. Windows records every crash in
the Event Viewer under Windows Logs, Application ("Application Error", `DesktopDocks.exe`).

For development you can still run it from source with `npm start`.

If Electron's binary didn't download (some npm setups block install scripts), run
`node node_modules/electron/install.js` once.

### Tray menu

- **Docks**: a checkbox for each dock (Devices & audio, Now Playing, Clock & calendar, System stats).
- **Show in devices dock**: a checkbox for each device, plus the audio switcher.
- **Animated wallpaper**: On, Choose video or animation…, Pause, Remove.
- **Theme**: Dark / Light / Match Windows, a list of accent colors, and **Custom color…** which opens
  the theme window.
- **Refresh now**: re-read batteries and audio devices immediately.
- **Start with Windows**.
- **Reset dock positions**: put both docks back in the bottom-right corner.
- **Quit**.

## Resource use

Measured on the packaged app (private memory and CPU summed over every process, including the
helpers), idle, with media playing in a browser:

| | Memory | CPU (all cores) |
| --- | --- | --- |
| Devices + Now Playing, before tuning | about 327 MB | under 0.2% |
| Devices + Now Playing, tuned | about 150 MB | under 0.4% |
| All four docks | about 197 MB | about 0.7% |

The System dock is the main CPU cost (it samples every 3 s); hide it from the tray and it stops
completely.

What got it there:

- GPU acceleration is off (the UI is static, and the GPU process alone was about 100 MB). Set
  `DOCK_GPU=1` to turn it back on.
- Both docks share one renderer process.
- The audio list is polled every 20 s while the audio card is open and every 90 s while it is
  collapsed. Batteries every minute, or every 20 s while a device isn't connected so it appears soon
  after you switch it on. Nothing runs per frame.
- Now Playing uses a small compiled helper (about 20 MB) instead of a PowerShell process (about
  77 MB). It is compiled by `npm run build`, or on first run from source.
- The settings file is only written when something actually changed.

An Electron app can't go much below this; the rest is the Chromium runtime itself.

## Themes

Tray icon, **Theme**. Changes apply to every dock immediately and are remembered.

- **Appearance**: Dark (the original look), Light, or Match Windows (follows the Windows light/dark
  setting live).
- **Color**: Default keeps the original teal, amber, rose and sky. Picking Ocean, Violet, Rose,
  Sunset, Gold, Forest or Mono recolors the docks with that accent and tints the cards with it.
  Battery and load warnings (amber, red) keep their warning colors on purpose.
- **Custom color**: **Theme window…** (or **Custom color…**) has a color picker and a hex field, plus a
  switch to turn the card tint off and keep only the accent.
- **Bars & rings**: the rings, progress bars, graphs and the play button normally change color with
  the level they show (good, fair, low, charging). In the theme window, **By level** lets you set
  each of those four colors, and **One color** uses a single color for every ring and bar. The
  icon drawn on a colored fill (the play button, today's date) switches between light and dark
  so it stays readable on any color you choose.

## Animated wallpaper

Tray icon, **Animated wallpaper**, **Choose video or animation…**. It accepts mp4, webm, m4v, mov,
ogv, gif, webp, apng, png, jpg and svg. There is no bundled wallpaper; use your own file.

It is attached to the desktop layer the way Wallpaper Engine and Lively do it: between Windows'
own wallpaper and your desktop icons, so icons and the taskbar stay on top. It covers the primary
monitor only.

What it costs, measured with a 1080p 30 fps H.264 video:

| Situation | CPU (all cores) |
| --- | --- |
| Desktop visible, playing | about 2.8% |
| A window is maximized or fullscreen (auto-paused) | about 0.03% |

It pauses itself when a maximized or fullscreen window covers the desktop, when the screen is
locked, or when you tick **Pause**. Use a 1080p, 30 fps H.264 file for the lowest cost; 4K or
60 fps costs noticeably more. The docks use software rendering, which is also what the wallpaper
video uses, so there is no GPU process to pay for.

**Sharpness comes from the file.** The wallpaper plays your video pixel for pixel (a 1080p video on
a 1080p screen is not resized), so a soft-looking wallpaper means a soft file. Free wallpaper
sites often compress heavily: a 1080p clip around 0.4 Mbps, or a 4K clip around 1.5 Mbps, looks
smeary on dark scenes. Look for roughly 5 to 10 Mbps at 1080p (a 100 second clip is then about 60
to 120 MB). `ffprobe` shows a file's bitrate.

## How it works

```
src/main.js            docks, tray, polling, drag handling, wallpaper wiring
src/devices/           one reader per device; index.js lists what the devices dock shows
src/audio/             list/set default audio devices (PowerShell helper)
src/media/             Now Playing helper (Windows media session)
src/system/            CPU/RAM from Node, GPU load and VRAM from a small helper
src/theme.js           theme presets and validation (shared by the tray and the theme window)
src/wallpaper/         wallpaper window, desktop attach helper, covered-desktop detector
src/native/            shared code that compiles and runs the small C# helpers
src/guard/             DocksGuard: starts the app and restarts it after a crash
src/renderer/          the UI (plain HTML, CSS and JS)
scripts/build.js       builds release/DesktopDocks/DesktopDocks.exe
```

**Native helpers.** The small C# programs (`MediaHelper`, `StatsHelper`, `AttachWallpaper`,
`CoverHelper`) are compiled with the C# compiler that ships with Windows. `npm run build` bakes
them into the package; from source they are compiled once into your user data folder.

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
| `DOCK_NAME=<name>` | Which dock to screenshot: `devices` (default), `player`, `system`, `clock` |
| `DOCK_WALLTEST=<file>` | Attach a test wallpaper; with `DOCK_SHOT` it also screenshots the desktop (sends Win+D) |
| `DOCK_THEME=<json>` | Try a theme without saving it, e.g. `{"mode":"light","accent":"#fb7185","tint":true}` |
| `DOCK_THEMETEST=1` | Drive the theme window like a person would and print what a dock looks like after each step |
| `DOCK_COLLAPSED=1` | Collapse the audio card before the screenshot |
| `DOCK_TEST_DRAG=1` | Run a scripted drag and print how far the window moved |
| `DOCK_GPU=1` | Turn GPU acceleration back on |

```powershell
$env:DOCK_DEMO = 1; $env:DOCK_SHOT = "$PWD\shot.png"; npx electron .
```

Only one instance runs at a time, so quit the tray instance before taking a screenshot.
