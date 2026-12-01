> For changes before v2.0, see the original Achievement Watcher repository: https://github.com/xan105/Achievement-Watcher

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
