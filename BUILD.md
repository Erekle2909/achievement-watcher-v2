# Build Achievement Watcher for Windows x64

Use Windows x64 with Node.js 24 x64 and npm, Python 3.11, Visual Studio 2022 **Desktop development with C++**, the Windows 10/11 SDK, and the .NET Framework 4.8 targeting pack. CI uses Node 24.23.0. A working copy of Achievement Watcher is unnecessary.

From the checkout root in PowerShell, run each command and check its exit code before continuing.

```powershell
npm.cmd run setup
npm.cmd test
npm.cmd --prefix app audit --include=dev
npm.cmd --prefix watchdog audit --include=dev
npm.cmd run build
```

Setup installs the two committed npm lockfiles. It verifies the pinned Node distribution SHA-256, installs its runtime and license, applies the local patches, builds the Windows native dependencies, and compiles the native Windows toast helper. It probes both toast transports using Windows' XML parser without posting a notification. The host and watchdog must run as x64.

The node-gyp patch passes its checksummed Node header stream to the pinned tar 8 extractor. A fresh header cache exercises this path each time CI builds.

The Electron app can be launched with `npm.cmd start`. A source launch uses the same Windows account data location as the installed app. Use a disposable Windows account for first-run, upgrade and uninstall tests. Building prunes watchdog development dependencies. Run setup again before editing dependency patches.

## Installer and verification

electron-builder packages the Windows x64 NSIS installer into `app/dist` alongside its blockmap and update manifest. OBS is fetched only through the app's opt-in installation flow. The packaging command passes `--publish never`.

The **Verify Windows candidate** workflow builds a fresh runner, runs the tests and audits, records the installer SHA-256 and Authenticode status, and exercises installation, upgrade and uninstall. The verification branch stores the installer and test evidence as Actions artifacts. Current candidates are unsigned. Windows displays **Unknown publisher** and may display a SmartScreen warning. A SHA-256 match identifies the exact file from that build. The provenance attestation identifies its GitHub build workflow.

To check a retrieved candidate:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath ".\Achievement.Watcher.Setup.2.1.1.exe"
Get-AuthenticodeSignature -LiteralPath ".\Achievement.Watcher.Setup.2.1.1.exe"
gh attestation verify ".\Achievement.Watcher.Setup.2.1.1.exe" --repo Erekle2909/achievement-watcher-v2
```

Compare the hash with `SHA256SUMS.txt` in the same Actions artifact. Interactive install and uninstall tests belong on a disposable Windows machine, since they register app protocol handlers and login options.
