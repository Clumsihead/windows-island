# Windows Island

A notch-style island at the top-centre of your screen. Hover the top edge to open it, move away to
close it. The rest of the time the window is transparent and click-through, so it never gets in the
way.

Built with Tauri 2 (Rust + Win32) and React. Windows 10 and 11 only.

Inspired by the island on [hitodama.in](https://hitodama.in/). Not affiliated with it.

## Install

**From a release:** download the latest `...-setup.exe` from the Releases page and run it. It
installs for your current user only, so there is no admin prompt. On first launch the island
registers itself to start at login; you can switch that off in the tray menu.

Windows SmartScreen may say "Windows protected your PC" because the installer isn't code-signed.
Choose *More info*, then *Run anyway*.

**Build it yourself:** double-click `installer.bat`. It checks for Node.js, Rust and the Visual
Studio C++ Build Tools (offering to install anything missing with winget), builds the installer and
offers to run it. The first build compiles a lot of Rust and takes 5–10 minutes.

## Using it

| Do this | Result |
|---|---|
| Move the cursor to the top-centre of the screen | The notch opens after about 90 ms |
| Move away | It closes after about 220 ms |
| Scroll the wheel over the notch | Walks down a ladder: notch → media card → full panel |
| Click a tab | Switches the panel; the wheel and the tab bar move it again |
| `Ctrl+Alt+Shift+I` | Open or close the island (works over other apps) |
| `Ctrl+Alt+A` | Open straight to app and file search |
| `Esc` or the chevron | Close |

The notch shows the clock, and a small media widget when something is playing. Scrolling once
expands it to a wide card with the now-playing track and progress; scrolling again opens the full
panel.

Tray icon, right-click:

- **Windows Island v…** (current version)
- **Toggle island** `Ctrl+Alt+Shift+I`
- **Visibility:** *Only on desktop* or *Everywhere (peek over apps)*
- **In full screen:** *Keep visible* or *Hide*
- **Launch at login** (also a switch in Settings → *Start with Windows*; both drive the same entry)
- **Island size:** *Small*, *Medium*, *Large*
- **Check for updates**
- **Quit**

## What's inside

Nine tabs:

- **Controls** — quick tiles for Wi-Fi, Bluetooth, audio, battery, dark mode and airplane mode.
  Wi-Fi and Bluetooth tiles open their own panels: scan and join networks (password prompt, forget a
  saved network), connect or disconnect paired Bluetooth devices, and pick the default output or
  input audio device. Below them: volume and brightness sliders, plus the now-playing card with
  album art, seek and prev/play/next.
- **Today** — clock (click to switch 12/24-hour), weather from Open-Meteo with a rough location
  from your IP address (three key-less lookup services are tried in turn; click the card to
  refresh), this week's dates, a local note, and a countdown timer.
- **Stats** — CPU, GPU and RAM rings, disk usage, current network throughput, uptime, the top apps
  by RAM or CPU, and an internet speed test.
- **Clipboard** — history of copied text with pin, paste and delete. It is kept in memory only,
  and anything a password manager marks as a secret is skipped.
- **Shelf** — a place to park files. Drop them on the card that slides down at the top edge, then
  browse them in a grid or a folder tree, filter by kind, search, pin, rename, recycle, open or
  reveal them, drag them back out to Explorer or another app, and copy them into a folder. You can
  add whole folders to the shelf and browse inside them.
- **Apps** — search Start Menu apps and recent files, with icons, and launch them.
- **Wallpaper** — pick from recent pictures, the Windows wallpapers or a folder of your own. The
  change plays a short reveal animation unless *reduce motion* is on.
- **Power** — lock, sleep, restart and shut down. Everything but lock asks for a second click.
- **Settings** — theme (see below), island size, clock format, visibility, full-screen behaviour, start with Windows,
  appearance
  (classic or filled tiles, colour swatches, hue/intensity/brightness, transparency, text colour on
  filled tiles), update checks, and a list of the shortcuts.

## Where your data lives

Everything stays on your PC, in `%APPDATA%\in.clumsihead.windowsisland`:

- `settings.json` — size, visibility, full-screen mode, auto-update
- `shelf.json` — the shelf
- `first-run-done` — set once, so the launch-at-login default is only applied on the very first run
- `last-version` — the version the "What's new" panel has been settled for; a different one raises it once
- `last-update-check.txt`, `shelf-drag.log` — diagnostics, safe to delete

Appearance and a few view preferences are kept in the webview's local storage instead.

## Uninstall

## Themes

Settings → *Theme* switches between three looks. Each theme remembers its own colours.

- **Minimal** — the original dark, rounded look (island colour, transparency, Controls style).
- **Neobrutalism** — flat colour blocks, thick outlines, hard offset shadows. Colours: surface, accent, pop, outline; sliders: outline width, shadow offset, roundness.
- **Skeuomorphism** — brushed/grained material, recessed wells, glossy buttons, glowing LEDs. Colours: material, LED; sliders: depth, gloss, texture.

Every non-Minimal theme also has ready-made palettes and a text colour choice (Auto picks light or dark so it stays readable). The theme engine is `src/themes.ts` (options and colour maths) and `src/themes.css` (drawing).

Use *Settings, Apps*, or the uninstaller in the install folder. It also removes the launch-at-login
entry. The folder above is left behind; delete it if you want the settings gone too.

## Build from source

Needs Node 20+, Rust (MSVC toolchain) and the Visual Studio C++ Build Tools. WebView2 ships with
Windows.

```powershell
npm install
npm run tauri dev      # run in development
npm run tauri build    # build the installer into src-tauri/target/release/bundle/nsis
```

`npm run build` on its own type-checks the front end and builds it to `dist`; `npm run typecheck`
only type-checks.

Dev notes:

- Vite serves on port 1420 with `strictPort`, so quit anything else using it.
- If an installed copy is running, quit it from the tray: it registers the same global hotkeys.
- `tauri dev` is exempt from the single-instance plugin, so development works while an installed
  copy is open. Release builds do use it: starting a second copy toggles the running island.

Push a version tag and GitHub Actions builds the signed installer in `.github/workflows/release.yml`
and attaches it to a **draft** release. Installed copies only see the update after you publish that
release.

### Auto-update

Updates need a signing key and an updater config, which contributors don't have. Do this once:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-updater.ps1
```

It creates a key in `%USERPROFILE%\.tauri`, writes `src-tauri/tauri.updater.conf.json` using the
`origin` remote, and uploads the private key to the repo's Actions secrets. Local and dev builds
skip the updater entirely, so no key is needed to build.

Then `release.bat` (or `scripts/release.ps1`) commits, pushes and tags a release for you.

The first launch of a new version drops a small **What's new** panel out of the island. A normal
release needs no work for this: `scripts/release.ps1` writes the commit subjects of the release into
`src/release-notes.ts`, which ships inside the app and is what the panel shows. Bumping the version
by hand instead falls back to the hand-written entries in `src/changelog.ts`, keyed by version, and
a version with neither still opens the panel, just without a list.

The panel is tied to version changes, not to starts: `last-version` in the app-data folder records
the version whose notes have been settled, and a *different* one raises the panel once. The version
is recorded only once the panel has actually been on screen, so a launch that is cut short leaves it
unrecorded and the next start tries again. An app that has run here before but recorded no version
(it updated from a release older than the marker) counts as an upgrade, not a first install. A real
first install never sees it, and it can never appear twice for the same version.

## How it works

- **One window, never resized.** A transparent 1320×760 window sits at the top of the screen. The
  island is a box inside it, animated by a small spring (`src/spring.ts`) that writes width, height
  and corner radius to the element each frame. Opening overshoots slightly; closing is critically
  damped. Sizes are logical px and get multiplied by the island size preset, with a correction for
  Windows display scaling.
- **Click-through.** The transparent area around the island passes clicks to whatever is beneath
  it. A Rust thread tracks the cursor (`src-tauri/src/island.rs`) and only lets the island itself
  take the mouse. Show, hide and click-through use Win32 directly, because mixing them with Tauri's
  own window calls makes the window vanish.
- **Visibility modes.** *Only on desktop* asks `foreground.rs` whether any real application window
  is open on the main monitor, instead of guessing from focus. *Everywhere* keeps a thin edge
  visible at the top of the screen so you can still hover it.
- **Shelf drop card.** A second window (`shelfdrop`) is created at startup and parked off-screen.
  When the mouse button is held near the top edge, Rust slips that window under the cursor — only a
  window that is actually there can be dropped on — and the card is painted just once the webview
  reports a real file drag. `shelf.rs` owns the shelf, the drop card and dragging items back out
  (a shell data object with `CF_HDROP` and `Shell ID List Array`, so Explorer and other apps accept
  it, plus the item's icon through the OLE drag helper, so the file or folder — not just the
  cursor — follows the pointer).
- **Scrolling.** A native mouse hook (`src-tauri/src/scroll.rs`) reports wheel steps even when the
  pointer is over another app; the webview has a fallback for when the hook can't be installed.

## Tuning

| What | Where |
|---|---|
| Tab panel sizes, notch width/height, peek size, ladder constants | `src/App.tsx` (`TABS`, `NOTCH_W`, `COMPACT_H`, `PEEK`, `TUCK_SHOW`) |
| Spring feel | `src/spring.ts` (`OPEN`, `RETAB`, `CLOSE`) |
| Hover delays, base window size, drop-card trigger | `src-tauri/src/island.rs` (`HOVER_OPEN`, `LEAVE_CLOSE`, `BASE_W`/`BASE_H`) and `src-tauri/src/shelf.rs` (`ARM_AFTER`, `DROP_EDGE`) |
| Launch at login on first run | `AUTOSTART_BY_DEFAULT` in `src-tauri/src/main.rs` |
| Installer look and behaviour | `src-tauri/installer-hooks.nsh`, `bundle.windows.nsis` in `tauri.conf.json` |

If you change the window size in `tauri.conf.json`, change `BASE_W`/`BASE_H` in `src/App.tsx` and
`src-tauri/src/island.rs` with it.

## Known limits

- Brightness control only works on laptop panels; the slider is disabled where Windows has no
  brightness interface.
- WEP networks aren't supported, and enterprise Wi-Fi needs a work or school sign-in, so those rows
  point you at Windows' own settings.
- Bluetooth devices have to be paired in Windows first; the island connects and disconnects them.
- The icons are placeholders. Replace them with `npm run tauri icon path/to/icon.png`.

## License

MIT, see `LICENSE`.
