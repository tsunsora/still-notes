# Still Notes 2.0.1

## What's new

- **Search everything.** Press `Ctrl+K` (or `Ctrl+P`, `Ctrl+Shift+F`), or click **Search** at the top of the sidebar, to find notes by title, folder, text, or link address across all your saved notebooks. Every word you type has to match, in any order; capitals and accents don't matter.
- **Jump to the line.** Matching lines are listed under each note. `Enter` opens the note at that line: selected in Write, highlighted in Read. Notes in another notebook open directly.
- **Open links straight from search.** `Shift+Enter`, or the arrow beside a line, opens that line's link in your browser without opening the note.
- **Recent notes.** With nothing typed, search lists your most recently changed notes.

## Fixes

- **Installed apps entry.** Upgrading from 1.x to 2.0 could leave a dead "Still Notes 1.9.0" entry in Windows' Installed apps, with no entry for 2.0. Updating to 2.0.1 removes the dead entry and registers Still Notes correctly, so it can be uninstalled from Settings again.
- **Window size after maximizing.** Maximizing right after moving or resizing the window could make "Restore down" return to an older size. The latest size is now kept.
- **Window controls.** When Still Notes reopened maximized, the caption button could still say "Maximize" instead of "Restore down".

## Install or upgrade

Version 1.6.7 and later update to this release automatically when you close Still Notes. Your notes, saved folders, preferences (`%APPDATA%\Still`), and shortcuts are kept. Earlier versions should download **Still-Notes-Setup-2.0.1.exe** below and run it once.

The installer does not have a Windows Authenticode certificate, so Windows may show an unknown-publisher warning. Automatic updates use a separate application-specific signing key and do not require that certificate.

Only open the installer manually. The accompanying `latest.yml` and `.exe.sig` files support automatic updates. **SHA256SUMS.txt** contains the installer checksum for manual download verification.
