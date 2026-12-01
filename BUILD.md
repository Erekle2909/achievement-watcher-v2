# Building the NSIS installer

The app uses **electron-builder** (NSIS target), driven from `app/`:

```
cd app
npm install            # app deps  (Electron 12.2.3 + electron-builder 22)
cd ../watchdog && npm install && cd ../app
npm run build          # -> app/dist/Achievement.Watcher.Setup.<version>.exe
```

`npm run build` runs `electron-builder --config electron-builder.yml --publish never`.

## Running from source

```
npm run setup    # once: Node runtime, app + watchdog deps, native modules
npm start        # launches Electron in dev mode (watchdog starts via nw/nw.exe)
```

`setup` (scripts/setup-dev.ps1) needs Node >= 18 + npm, Python 3 and Visual Studio
2019/2022 with "Desktop development with C++". It handles the two runtimes:
the app's native deps are N-API prebuilds that work in Electron 12 as-is, while
the watchdog's NAN modules are compiled against the bundled Node in `node/`.
NodeRT's binding.gyp is patched (watchdog/patches) so it finds `platform.winmd`
and `Windows.winmd` on current Visual Studio / Windows SDK versions.
`win-screen-resolution` additionally needs the VS "C++ MFC" component; without it
the script reuses the binary from an installed Achievement Watcher.

In dev mode the app uses the same user data folder as the installed app
(`%APPDATA%\Achievement Watcher`) and skips the auto-update check.

## Node runtime for the watchdog

`node/node.exe` (~54 MB) is not kept in git. Fetch it once after cloning:

```
npm run fetch-node
```

This downloads the version in `node/VERSION` from nodejs.org, verifies it against
the official `SHASUMS256.txt`, and puts `node.exe` in `node/`. The setup step
`setup/rcedit/rcedit_node.cmd` later rebrands the installed copy as
"Achievement Watchdog", so the repo keeps the stock, signed binary.

## Toolchain

- **Node**: the app declares `engines.node ~14`. electron-builder 22 + these 2021-era
  deps install most reliably on **Node 14 or 16 x64**. On Node 20+/24 expect native and
  postinstall friction (see below) — use `nvm-windows` to switch if needed.
- **Python 3.x** + **VS C++ Build Tools** (node-gyp) for native modules.
- electron-builder downloads Electron 12.2.3 and NSIS on first run.

## Build status

`npm run build` produces a working `app/dist/Achievement.Watcher.Setup.<version>.exe`
(~150 MB); the unpacked app in `app/dist/win-unpacked` starts with its watchdog.

- **OBS:** the `../obs` extraFiles have no source in the repo; electron-builder logs
  "file source doesn't exist" and skips them. Only video souvenirs need OBS; drop an
  OBS-portable bundle at repo-root `obs/` to ship it.
- **DLL bank:** shipped to `<install>/resources/dll-bank` and resolved by the watchdog
  relative to its own folder (`watchdog/dllManager/bundle.js`); the shipped seed is merged
  into the user's `dll-bank.json` on load.
- **Version:** `app/package.json` is still `2.0.32`. Bump it above the installed version
  (e.g. `2.0.33`) before publishing, or the updater will not offer it. A prerelease suffix
  such as `2.0.32-sg.1` sorts *below* `2.0.32` in semver.
- **Signing:** the installer is unsigned, so SmartScreen warns on first run.

## If the NSIS build fights you

You do **not** need the NSIS installer to preserve or reproduce the working setup. The
robust, build-free path is already in place:

- `npm run snapshot-install` → a portable, dated zip of the exact working install
  (unzip anywhere and run — Electron is portable).
- `npm run apply-to-install` → re-apply Smart Goldberg onto a fresh darktakayanagi
  install in one step.

The NSIS installer only matters for **public distribution** (a double-click Setup.exe for
other people) — i.e. the "ship it publicly" goal, not the "protect my setup" goal.
