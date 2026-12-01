# 2.1.0 integration plan

Three branches become one release:

| Branch | What it brings | Files it owns |
| --- | --- | --- |
| `smart-goldberg` | Release line (2.0.33) plus fixes: notification windows, OBS opt-in, isolated OBS without update prompts, AW scene | parser, util, watchdog, settings |
| `electron-upgrade` | Electron 12 → 45, `@electron/remote` 2, sharp 0.35, electron-builder 26 (one commit on top of `smart-goldberg`) | `app/package.json`, lockfile, `app/electron/init.js` |
| `ui-black-gold` | Black & Gold, Liquid Glass and Classic themes, theme switcher | CSS, presets, views, `app/ui/settings.js` (+9 lines) |

## Order

1. Finish fixes on `smart-goldberg`; rebase `electron-upgrade` on it after each fix.
2. Rebase `ui-black-gold` on `smart-goldberg` (it is 4 fix commits behind).
3. Make a `release/2.1.0` branch from `electron-upgrade`, merge `ui-black-gold` into it.
4. Bump the version to 2.1.0 (root `package.json`, `app/package.json`, lockfile), write the CHANGELOG entry.
5. Run the checks below, build the installer, tag `v2.1.0`, publish.
6. Fast-forward `smart-goldberg` to the release so it stays the release line.

## Expected conflicts

A dry-run merge (`git merge-tree`) on 2026-12-01 found none, either for
`smart-goldberg` + `ui-black-gold` or for `electron-upgrade` + `ui-black-gold`.
The two lines touch different files, except for these shared ones, which
merged cleanly:

- `app/ui/settings.js`: OBS consent (save handler) and theme switcher (load).
- `app/settings.js`: `obsConsent` and the theme option, in different sections.
- `app/locale/lang/english.json`: OBS text and theme labels.

Watch for: a new top-level `const` in a renderer script that collides with
one in `app.js` (they share global scope); themes that rely on Electron 12
CSS behaviour.

## Checks before tagging

- `npm test` at the root: all suites pass.
- `npm start` on Electron 45: games load; notify, playtime and progress
  test windows open in every theme.
- Settings: turning video souvenir on asks before any OBS download; Cancel
  turns it back off.
- Our OBS starts with no update prompt and saves a replay that is not black.
- Watchdog starts from the installed build and logs "Waiting for achievements".
- One real unlock in a game: toast, screenshot, video souvenir.
- Installer: install over 2.0.33, settings and games kept; the updater sees
  2.1.0 from `latest.yml`.

## Still open

- Watchdog runs on Node 14.16.1; upgrading it is separate work after 2.1.0.
- The auto-updater on Electron 45 is unverified until a 2.1.0 → 2.1.1 update.
