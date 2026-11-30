# Still Notes 2.0.0

## What's new

- **Much smaller and lighter.** Still Notes now runs on Tauri instead of Electron. The installer shrinks from about 100 MB to about 2 MB, the app uses far less memory, and it starts faster. It uses the WebView2 runtime built into Windows 11; on Windows 10 the installer adds it if it's missing.
- **Same app, same files.** The interface, notes, folders, icons, themes, and session restore are unchanged. Saving still keeps every replaced revision in `.still-recovery`.
- **Dropping Markdown files** into the sidebar imports them as before.

## Install or upgrade

Version 1.6.7 and later update to this release automatically when you close Still Notes. The new installer removes the Electron copy, then installs Still Notes to `%LOCALAPPDATA%\Still Notes`. Your notes, saved folders, preferences (`%APPDATA%\Still`), and Start menu and desktop shortcuts are kept. Earlier versions should download **Still-Notes-Setup-2.0.0.exe** below and run it once.

The installer does not have a Windows Authenticode certificate, so Windows may show an unknown-publisher warning. Automatic updates use a separate application-specific signing key and do not require that certificate.

Only open the installer manually. The accompanying `latest.yml` and `.exe.sig` files support automatic updates. **SHA256SUMS.txt** contains the installer checksum for manual download verification.
