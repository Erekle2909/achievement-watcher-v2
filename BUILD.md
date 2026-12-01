# Building the NSIS installer

The app uses **electron-builder** (NSIS target), driven from `app/`:

```
cd app
npm install            # app deps  (Electron 12.2.3 + electron-builder 22)
cd ../watchdog && npm install && cd ../app
npm run build          # -> app/dist/Achievement.Watcher.Setup.<version>.exe
```

`npm run build` runs `electron-builder --config electron-builder.yml --publish never`.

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

## Known blockers (must fix before a clean build)

1. **`../obs` extraFiles has no source.** `app/electron-builder.yml` lists
   `from: ../obs` (and `../obs/config/...`) but no `obs/` folder exists in the repo or
   in the shipped release — the app runs fine without it. **Fix:** delete the obs
   `extraFiles` entries (the `- from: ../obs ...` blocks) before building, or drop a real
   OBS-portable bundle at repo-root `obs/` if you want the video-souvenir feature.

2. **Native modules vs Electron 12 ABI.** `registry-js`, `sharp`, `canvas` (app) and the
   `@nodert-win10-rs4/*` pair (watchdog) are native. Run
   `npm run native-rebuild` (app) which calls `electron-rebuild`; the watchdog natives
   must match the bundled Node 14 in `node/`.

3. **Smart Goldberg DLL bank isn't wired into the package yet.** The bundled DLLs live at
   repo `resources/dll-bank/`. Add them to the build so they ship beside the app, e.g. in
   `electron-builder.yml`:
   ```yaml
   extraResources:
     - from: ../resources/dll-bank
       to: dll-bank
   ```
   and change `watchdog/dllManager/index.js` to resolve the bundled path app-relative
   (e.g. `process.resourcesPath/dll-bank/...`) instead of the seed's absolute `local_path`.
   Until then, a packaged install still works if `apply-to-install.ps1` seeds the bank.

4. **Version/branding.** Bump `app/package.json` `version` (e.g. `2.0.32-sg.1`) and, if
   distributing, change `electron-builder.yml` `publish.owner/repo` and the update channel
   in `app/package.json` `config.update` away from `darktakayanagi/Achievement-Watcher`
   so you don't pull their updates over your build.

## If the NSIS build fights you

You do **not** need the NSIS installer to preserve or reproduce the working setup. The
robust, build-free path is already in place:

- `npm run snapshot-install` → a portable, dated zip of the exact working install
  (unzip anywhere and run — Electron is portable).
- `npm run apply-to-install` → re-apply Smart Goldberg onto a fresh darktakayanagi
  install in one step.

The NSIS installer only matters for **public distribution** (a double-click Setup.exe for
other people) — i.e. the "ship it publicly" goal, not the "protect my setup" goal.
