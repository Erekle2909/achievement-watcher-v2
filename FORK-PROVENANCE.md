# Achievement Watcher — Smart Goldberg fork

This repository is a **buildable, reproducible fork** of Achievement Watcher that adds
the **Smart Goldberg** in-app DLL manager (one-click crack-DLL → GBE-fork Goldberg
upgrade from inside the app), on top of darktakayanagi's 2.0.32 release.

It exists so the working setup **can never be silently lost** to a reinstall or an
auto-update: the complete source lives here in git, and `scripts/apply-to-install.ps1`
re-applies it to any fresh install in one step.

## Why the base had to be reconstructed from the release binary

darktakayanagi's public GitHub tree does **not** match their released 2.0.32 installer:

| | GitHub `main` / tag `2.0.32` (`0eb24a70`) | Installed 2.0.32 release binary |
|---|---|---|
| watchdog GOG/Epic support (`gog.js`, `epic.js`) | ❌ absent | ✅ present |
| tray lifecycle, overlay hotkey rework | ❌ absent | ✅ present |
| dozens of parser/source changes | ❌ absent | ✅ present |
| `watchdog.js` | old tree | ~100 lines newer |

The tag literally reads *"update locale files to 2.0.30"*. **The real 2.0.32 source was
never published** — it exists only inside the shipped binary. So this fork's base is
reconstructed from the install itself, using GitHub only for the (release-independent)
build harness.

## How this tree was assembled

Base commit — **the real 2.0.32 release, reconstructed**:
- `app/` — extracted from `resources/app.asar.original` (the exact shipped asar, v2.0.32)
- `watchdog/` — copied from the installed `watchdog/` (real release), with the Smart
  Goldberg additions removed for a clean base
- `node/`, `nw/`, `setup/`, `app/build/`, `app/electron-builder.yml`, `.github/`, root
  docs — from darktakayanagi's published repo (build harness)

Feature commits — **Smart Goldberg**, byte-identical to the validated install:
1. `watchdog/dllManager/` (discover · detect · bank · swap · errors · index) + 28
   `node:test` unit tests + real-DLL fixtures, and the `dll-scan/dll-swap/dll-revert`
   websocket IPC handlers.
2. Renderer UI — `components/gameTile/dll-badge.*` (per-tile status badge),
   `ui/firstRunWizard.*` (bulk-upgrade wizard), `ui/dllPanel.*` (per-game panel),
   wired via +6 includes in `view/app.html` and a +15-line trigger in `app.js`.
3. Bundled GBE-fork Goldberg DLL pair (2025-03-20) + `dll-bank.seed.json`.

Reconstruction was verified: every feature file is byte-identical to the working
install, `app/` reproduces the install source with zero diff, and all 28 unit tests
pass from this tree.

## Our complete footprint on top of the release

```
NEW    watchdog/dllManager/**                      (backend + tests + fixtures)
NEW    app/components/gameTile/dll-badge.{css,js}   (per-tile badge)
NEW    app/ui/dllPanel.{css,js}                     (per-game panel)
NEW    app/ui/firstRunWizard.{css,js}               (first-run wizard)
NEW    resources/dll-bank/**                         (bundled GBE-fork DLLs + seed)
EDIT   watchdog/websocket.js    +1 require, +37-line dll-* IPC block
EDIT   app/app.js               +15-line first-run wizard trigger (appended)
EDIT   app/view/app.html        +6 <script>/<link> includes
```

## Working with this repo

```
npm test               # run the 28 dllManager unit tests
npm run apply-to-install   # re-apply Smart Goldberg to an installed Achievement Watcher
npm run snapshot-install   # zip the current working install to a dated backup
npm start              # (from a full dev env) launch the app from source
npm run build          # (from a full dev env) electron-builder NSIS installer — see BUILD.md
```

## Known follow-ups (tracked, not yet done)

- `resources/dll-bank/dll-bank.seed.json` `local_path` is an absolute machine path in
  the committed seed; `apply-to-install.ps1` rewrites it to the target install at apply
  time, but the runtime should resolve the bundled bank app-relative so a packaged build
  is portable.
- The NSIS `npm run build` needs harness surgery (Electron 12 native rebuild; the
  `../obs` extraFiles entry has no source folder and must be stripped or stubbed). See
  `BUILD.md`.

Licensed LGPL-3.0-only, inheriting xan105 → darktakayanagi. Not affiliated with either.
