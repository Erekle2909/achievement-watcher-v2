> For changes before v2.0, see the original Achievement Watcher repository: https://github.com/xan105/Achievement-Watcher

## [2.1.1] — Unreleased candidate

- Video souvenir settings offer opt-in software H.264 encoding (x264) for systems without supported NVIDIA or AMD hardware.

- Windows install, upgrade and uninstall now identify Achievement Watcher processes by the selected installation path. An unrelated Node process or OBS session can keep running.
- Updated the watchdog to Node 24 LTS. Native Windows toast notifications and the PowerShell transport preserve Unicode text, images, progress and activation. The overlay hotkey uses Windows’ RegisterHotKey API.
- Improved handling of repeated save-file changes and recovery from interrupted DLL operations. The installer retains both verified Goldberg builds and identifies the exact upstream releases.
- Windows builds install from checked-in lockfiles, verify the bundled runtime, test native modules and audit application and build dependencies. Electron 45.6.0 includes Chromium and Node updates. Verification builds include SHA-256 checksums, Authenticode status and GitHub build provenance. This candidate is unsigned.
- Updated installation instructions, source attribution, bundled license texts and the supported Windows build toolchain.

## [2.1.0] - 2026-12-01

### Added
- Themes: Black & Gold (default), Liquid Glass and Classic, with a switcher
  in Settings, plus matching notification presets and a motion system.
- Video souvenirs set themselves up: Achievement Watcher's own OBS gets an
  "AW" profile (replay buffer, your encoder) and an "AW" scene that records
  the primary monitor with the game on top.

### Changed
- Electron 12 → 45 (Chromium and security updates), sharp 0.35,
  electron-builder 26.
- Video souvenirs need OBS Studio (184 MB download). It is downloaded only
  after you agree in Settings; turning the option off offers to delete it.
- Our OBS is a separate portable copy on its own port and password: an OBS
  you installed yourself is never touched or closed.

### Fixed
- Notification, playtime and progress windows open for games that are not
  cached yet.
- OBS no longer asks to update on every start.
- Video souvenirs were black (no monitor was picked).
## [2.0.33] - 2026-12-01

First release of this fork (darktakayanagi 2.0.32 + Smart Goldberg).

### Added
- Smart Goldberg: detects each game's steam_api64.dll, swaps in a bundled
  GBE-fork Goldberg build with a backup, and reverts on request.
- Add game: add a game by folder or exe; it shows up at 0% right away.
- Archive: hide a game, restore it later, or delete its data for good.

### Fixed
- Achievements no longer hang on "loading" for games without an API key:
  the schema now comes from Steam's own community page (steamhunters.com is
  behind a Cloudflare challenge). Hidden achievements keep their descriptions.
- A game whose schema failed to load once is no longer blacklisted forever;
  an empty schema is re-checked after 24 hours.
- The DLL bank works on any install location, not only after the
  apply-to-install script.
- Updates now come from this fork instead of the upstream release channel.

### Build
- The app runs from source again (`npm run setup`, `npm start`) and
  `npm run build` produces a working installer.

## [2.0.x] - Beta Period

- Steam API key no longer required for full app functionality
- Support for GOG/EPIC/UPLAY games
- Support for more Steam emus
- Play button to run games from within the app
- Video souvenir captures moments before triggering achievements
- Chromium Notifications integration
- Dinamic game list loading
