# Achievement Watcher

Achievement Watcher displays achievements from supported local PC game saves and can notify you when those files record an unlock. Supported sources include Goldberg and GSE JSON, CODEX, 3DM and TENOKE INI files, and local Epic and GOG emulator saves. Live tracking requires a supported save source. A game's Steam store listing supplies metadata. This Windows x64 fork builds on the original project by Xan105 and the 2.x work by Darktakayanagi.

## Install and try it

1. Choose a [published Windows release](https://github.com/Erekle2909/achievement-watcher-v2/releases) or the [2.1.1 verification builds](https://github.com/Erekle2909/achievement-watcher-v2/actions/workflows/build-windows.yml?query=branch%3Averification%2F2.1.1). To try a candidate, open a successful run and download its **windows-x64-candidate** artifact.
2. If a checksum is provided, run `Get-FileHash -Algorithm SHA256 -LiteralPath ".\Achievement.Watcher.Setup.2.1.1.exe"` in the download folder and compare the result with `SHA256SUMS.txt`. Unsigned candidates show **Unknown publisher** in Windows. The Actions artifact also includes the Authenticode status.
3. Open Achievement Watcher, select the folders containing your achievement saves in **Settings**, then use **Settings → Debug** to send a test notification. The watchdog must be running for live unlock notifications.
4. Use **Add Game** to select the game installation folder. Steam metadata can be retrieved without a Steam Web API key. Existing keys remain supported. Network access is needed to fetch missing metadata and artwork.

**Video souvenirs** use a dedicated portable OBS installation. Enabling the feature prompts for the OBS download. Choose **Software (x264 / H.264)** for CPU encoding or select NVIDIA/AMD for a supported hardware encoder. Screenshots work independently. **Smart Goldberg** can modify supported game DLLs when you select that operation. Keep the generated backup until you have verified the game and any planned revert. **Archive** hides a game. The separate delete action removes selected saved data.

User settings, cache and configured resources live under `%APPDATA%\Achievement Watcher`. Uninstall from **Windows Settings → Apps**. The verification workflow exercises clean install, upgrade and uninstall on a disposable Windows runner.

## Build and report issues

Build instructions and native prerequisites are in [BUILD.md](BUILD.md). See [CHANGELOG.md](CHANGELOG.md) for version history. When opening an [issue](https://github.com/Erekle2909/achievement-watcher-v2/issues), include your app and Windows versions, achievement source, steps to reproduce, and the relevant log excerpt with personal paths and credentials removed.

## Credits and licenses

The original [Achievement Watcher](https://github.com/xan105/Achievement-Watcher) and [Darktakayanagi’s fork](https://github.com/darktakayanagi/Achievement-Watcher) provided the foundation of this project. See [NOTICE.md](NOTICE.md) for component credits and source references and [LICENSE](LICENSE) for the application license.
