# SAB (Simple Ad Blocker)

A small Microsoft Edge extension: hold right-click for 5 seconds to solve,
and it blocks focus/fullscreen monitoring on supported exam pages.

Supported hosts (from `ext/manifest.json`):

- `*://*.cazboxedu.id/*`
- `*://*.lmspro.id/*`
- `*://*.webbrowsertools.com/*`

## Install

1. Run `SAB-Setup.exe` (or `Install.cmd`).
   It copies the extension to `%LOCALAPPDATA%\SimpleAdBlocker\ext`.
2. In Edge, open `edge://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select `%LOCALAPPDATA%\SimpleAdBlocker\ext`.

SAB shows up enabled. Keep **Developer mode** on so Edge keeps it loaded.

> Edge 158 no longer allows self-hosted `.crx` installs: extension files
> installed through the registry are force-disabled with
> "This extension is not from any known source" and cannot be turned on.
> That is why this project uses **Load unpacked** instead.

To reopen the extensions page later, run
`%LOCALAPPDATA%\SimpleAdBlocker\SAB Extensions.cmd`.

Uninstall: `SAB-Setup.exe --uninstall`, then click **Remove** on SAB in
`edge://extensions`.

## Build

`Build-EXE.cmd` (or `Build-EXE.ps1`) packs `Install.cmd` and `ext\` into
`SAB-Setup.exe`. Requires Windows PowerShell and the .NET Framework
`csc.exe`. `SFX.cs` is the self-extractor launcher.

## Layout

- `ext/` – the extension itself (manifest, service worker, content scripts)
- `Install.cmd` – copies the extension into `%LOCALAPPDATA%`
- `SFX.cs` – self-extractor used by the build
- `Build-EXE.cmd` / `Build-EXE.ps1` – build script
