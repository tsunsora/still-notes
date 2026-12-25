<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/icon-light-mode.svg">
    <img src="src/icon.svg" width="80" alt="">
  </picture>
</p>

<h1 align="center">Still Notes</h1>

<p align="center">
  A quiet place to write Markdown on Windows.<br>
  Your notebook is a folder of plain <code>.md</code> files that you own. No account, server, or cloud required.
</p>

<p align="center">
  <a href="https://github.com/tsunsora/still-notes/releases/latest"><b>Download for Windows</b></a>
  &nbsp;·&nbsp;
  <a href="RELEASE-NOTES.md">Release notes</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/tsunsora/still-notes/issues">Report an issue</a>
</p>

## At a glance

- **Plain Markdown.** Write and preview headings, lists, tasks, links, quotes, code blocks, and tables.
- **Saves on its own.** After a short pause, before you switch notes, and before closing.
- **Home.** Jot a line into Inbox with `Ctrl+J`, see what’s coming up, and return to pinned or recent notes.
- **Tabs.** Open notes sit beside Home in the title bar, each keeping its own place.
- **A notes list when you want it.** Folders, drag-and-drop, and note icons, one click or `Ctrl+\` away.
- **Search everything.** `Ctrl+K` finds notes by title, folder, text, or link address across all your notebooks.
- **Several notebooks.** Switch between local folders; each remembers its own session.
- **Picks up where you left off.** Window, notes list, open tabs, reading position, and text selection.
- **Material color.** Light, dark, or system theme, with a Material 3 palette generated from your Windows accent color or one of six presets, in any of eight palette styles. Dark mode can go pure black.

## Install

1. Download **`Still-Notes-VERSION-Windows.exe`** from the [latest release](https://github.com/tsunsora/still-notes/releases/latest). This file includes everything in the smaller update installer.
2. Choose an empty folder, decide whether to add a desktop shortcut and open Still Notes afterward, then select **Install**.
3. Start writing in the **Documents/Still Notes** notebook it creates, or open an existing folder from the notebook button at the top right.

Setup follows your Windows theme and adds Still Notes to Start. If you already have Still Notes, close it before choosing **Update** or **Repair**. Both actions use the registered folder and preserve your notes and settings. You can cancel during preparation, before setup starts replacing app files.

Automatic updates use the smaller `Still-Notes-Setup-VERSION.exe`. They repair existing Still Notes shortcuts that point to an old copy and leave deleted shortcuts alone. Windows may show an unknown-publisher warning for manual downloads. Still Notes uses a separate release-signing key for automatic updates.

Prefer a portable copy? Follow the [development steps](#development), run `npm run build`, and copy `src-tauri/target/release/Still Notes.exe` anywhere. It is a single file and uses the WebView2 runtime that ships with Windows 11.

> [!NOTE]
> **Already using Still?** Still Notes is the new name for the same app. The installer upgrades existing installations and shortcuts, keeps the `%APPDATA%\Still` profile and the `com.still.notes` Windows identity, and leaves your notes where they are.

## Everyday use

### Home

Choose **New note** to create a Markdown file. **Browse notes** opens the folder list. In an empty notebook, **Open notebook** lets you switch to an existing collection.

- **Quick capture** adds one line to **Inbox** or a pinned note. Press `Ctrl+J` while writing to save the current note and jump to the capture box. Type your thought, then press `Enter`. The destination picker appears when you pin another note. Click the note name in the confirmation to open it. Still Notes keeps unsubmitted drafts separate for each notebook while the app is open.
- **Coming up** puts today first, followed by future dates written in your notes. Try “Call Sam on May 12” or “Renew pass 2027-01-03”. Select an entry to jump to that line. Completed tasks (`- [x]`) are left out.
- **Past week** keeps up to eight dated lines from the previous seven days, newest first. Expand it to look back.
- **Recent** shows up to six recently changed notes that aren’t pinned, with a short preview. Hover over a note to see its path and last edit time.
- **Pinned** keeps frequently used notes close at hand. Hover over a recent note or focus it with the keyboard to reveal the pin. You can also pin or unpin an open note from its toolbar. The same action is available in the note and tab menus.

Pinned and Coming up each show four entries at first. Choose **Show more** to see the rest of your pins or up to eight upcoming lines. Dates can also look like `Dec 5th`, `October 17th 2027`, `Aug 23, 2031`, `5 March`, or `1/3/2027`. A date without a year means its next occurrence unless it just passed.

### Write and organize

| | |
| --- | --- |
| **Tabs** | Notes open in tabs beside Home. Click a tab to switch, middle-click or **×** to close; edits save first. Up to 12 tabs stay open. When they no longer fit, the down arrow lists every tab. With a tab focused, use the arrow keys to switch tabs or press Home or End to jump to the first or last tab. |
| **Create** | Choose **New note** on Home or **+** beside your open tabs. The notes list also has buttons to create a note or folder. `Ctrl+N` and `Ctrl+Shift+N` use the selected folder; click **Notes** above the tree to return to the top level. Names starting with a dot are rejected, since those would be hidden. |
| **Rename or move** | Edit a note's title, or use its three-dot menu. Deleting sends a note or folder to the Recycle Bin. |
| **Search** | Press `Ctrl+K` (or `Ctrl+P`, `Ctrl+Shift+F`), or click **Search** in the title bar. Type any words, in any order: notes match by title, folder, notebook, text, and link addresses, across every saved notebook. Matching lines are listed under each note; `Enter` opens the note at that line, and `Shift+Enter` or the arrow button opens the line's link in your browser. With nothing typed, it lists recently changed notes. |
| **Write** | Select text and click a formatting button at the bottom of the window. Lists apply to every selected line. `Enter` continues a list or quote, and pressing it on an empty item ends the list. `Tab` and `Shift+Tab` nest items and bring them back. Use `Ctrl+Z` to undo. The footer shows the word count. In narrow windows save messages briefly take its place. Save errors stay visible. |
| **Read** | Switch from **Write** to **Read** to preview. External links open in your browser; relative links such as `./Note.md` and `../Note.md` open notes in the notebook. Click a checkbox to tick the task in the file. Images stored in the notebook appear, such as `![Plan](images/plan.png)`, and HTTPS images load when you're online. In a wide window, headings are listed beside the page in both views. Use the outline button next to Write and Read to hide or show them. A first heading that repeats the note's title is hidden here. |
| **Reorganize** | Drag onto the middle of a folder to move inside it, between rows to reorder, or onto **Notes** to move to the top level. |
| **Import** | Drag Markdown files from Explorer onto a folder to import copies. The originals stay where they are. |
| **Customize** | Use **Change icon** on a note; the first icon resets it. Folder icons are fixed. Drag the notes list's edge to resize it, and double-click to reset. |
| **Settings** | Click the gear in the title bar. Under Appearance, pick Light, Dark, or System; turn on Pure black for black surfaces in the dark theme; pick a color (your Windows accent or Slate, Ink, Moss, Clay, Ochre, or Rose); and pick a **Color style** from Tonal spot, Vibrant, Expressive, Rainbow, Fruit salad, Monochrome, Neutral, or Content. Under Updates, check for a new version and choose whether to download and install it automatically. |

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `F1` | Show keyboard shortcuts, also available in Settings |
| `Ctrl+J` | Jump to quick capture on Home |
| `F6` | Move between the notes list and the document or Home |
| Arrow keys | Navigate notes and expand or collapse folders in the list |
| `Shift+F10` | Open options for the focused note or folder |
| `Esc` | Leave the editor or dismiss a dialog |
| `Ctrl+K` | Search notes and links |
| `Ctrl+N` | New note |
| `Ctrl+Shift+N` | New folder |
| `Ctrl+S` | Save now |
| `F5` | Refresh the notes list and the open note |
| `Ctrl+B` / `Ctrl+I` | Bold / italic while writing in the editor |
| `Ctrl+E` | Switch Write / Read |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+W` | Close tab |
| `Alt+Home` | Go to Home |
| `Ctrl+\` | Show / hide notes list |

### Switch notebooks

Click the notebook name in the title bar to pick a saved notebook or **Open notebook**. Pending edits save first, and each notebook remembers its own tabs, pins, and folder state.

Use **× → Remove** to forget a saved notebook, including one that is no longer available. Only the list entry goes; the folder and its notes stay on disk. Removing the active entry also closes that workspace.

### Session restore

Still Notes remembers the window's size, position, and maximized state, and moves it onto an available display if a monitor is disconnected. It also restores the notes list's width and visibility, Read/Write mode, and for each notebook the expanded folders, selected folder, open tabs, whether Home or a note was showing, and each tab's scroll position and text selection. Tabs, pins, and folder state follow renames and moves. Sessions save as you work and before closing, switching notebooks, or restarting for an update.

## Your files stay safe

- **Save status.** A dot beside Write/Read means a save is in progress; if one fails, **Not saved** appears instead. **Refresh** reloads the tree and the open note.
- **No silent overwrites.** If another app changes a note, Still Notes won't overwrite it. The status area lets you **Compare** both versions, **Reload from disk**, or **Save a copy** beside the original. If you close the window first, Still Notes asks whether to save a copy, discard the edits or keep editing.
- **Your file format stays put.** Windows or Unix line endings and byte order marks are kept when you edit. A note that isn't UTF-8 opens read-only, since saving it would damage characters the app can't read.
- **Recovery copies.** Every save keeps the previous version in a `.still-recovery` folder beside the note, including edits made through a file handle another editor held open. If a save is interrupted while the note is missing, the next scan restores it. Copies are kept until you delete them and can grow over time. To recover one, move it to another folder and rename `.bak` to `.md`.
- **One window.** Launching again brings the existing window forward instead of opening a second copy on the same profile. While a note loads, its title and text are briefly read-only.

Saving needs a filesystem with hard links, such as NTFS. On other filesystems your edits stay in the app and the original note is restored, so keep notebooks on a supported drive.

Notes live in the folder you choose; appearance, organization, and session settings live separately in Windows application data. Back up your notes folder like any other documents.

An Obsidian vault can be opened as a folder. Still Notes supports standard Markdown, not Obsidian plugins, databases, canvases, or wiki links, and hidden configuration folders don't appear in the notes list.

## Updates

Open **Settings → Updates** to see your version and the last successful check. **Check daily** is on by default. Still Notes remembers the last check across restarts. You can also check manually at any time.

- By default, a dot on the Settings gear tells you an update is available. Choose **Download**, then **Restart to update**. Closing the app normally leaves the update uninstalled.
- Turn on **Update automatically** to enable daily checks, download in the background, and install on exit. Turning off **Check daily** also turns off automatic updates.
- Notes and settings save before installation. If saving fails, your edits stay open. After a restart, Still Notes checks the release signature again before using a cached download. If an installation didn't finish, you can retry manually. Still Notes skips automatic installation of that same file.

The Windows updater checks that the running program, version, folder, and uninstaller match the registered installation. If you open a stale copy, open the installed version or reinstall from GitHub.

Installers are always available from [GitHub Releases](https://github.com/tsunsora/still-notes/releases/latest) without signing in, and running a newer one upgrades in place. Portable builds link to the installer instead of updating themselves. Development and test runs don't contact GitHub unless the optional live-feed check is run.

<details>
<summary><b>How updates are verified</b></summary>
<br>

Every update must carry a release signature made with the app's Ed25519 key. The app embeds the public key and checks the signed app identity, version, filename, and SHA-512 checksum before downloading, then rehashes the cached installer before installing. Altered or unsigned metadata and modified installers are rejected.

</details>

<details>
<summary><b>Upgrading from an older version</b></summary>
<br>

Version 2.0 moved Still Notes from Electron to Tauri. Version 1.6.7 and later update to it automatically: the new installer removes the Electron copy, keeps your notes, settings, and shortcuts, and starts the new version. Version 1.6.7 and later use the public `tsunsora/still-notes` feed without GitHub authentication and update automatically without a Windows signing certificate. Versions 1.6.5 and 1.6.6 had automatic updates turned off, and versions up to 1.6.2 used an older authenticated feed. Install the latest version manually once to move onto the automatic channel.

</details>

## Development

Use **Windows**, **Node.js 22**, and stable **Rust**. Building the one-window WinUI 3 setup also requires the **.NET 10 SDK** and **7-Zip** in its default location or on PATH. Still Notes uses **Tauri 2** with a Rust host in [src-tauri](src-tauri) and a web interface in [src](src), with Marked for Markdown, DOMPurify for sanitizing, and Material Color Utilities for theming.

```sh
git clone https://github.com/tsunsora/still-notes.git
cd still-notes
npm ci
npm start
```

| Command | Result |
| --- | --- |
| `npm start` | Runs the app from source |
| `npm run build:logo` | Regenerates the light and dark SVGs, 1024px PNGs, and Windows icons for the app and installer |
| `npm test` | Unit tests: Rust (updater, session state and tabs, note storage, paths, search) plus relative links, search matching, and dates in notes |
| `npm run test:integration` | All UI and integration checks; first run `npm run build:frontend` and `cargo build --features test-hooks --manifest-path src-tauri/Cargo.toml` |
| `npm run build` | Builds the app in `src-tauri/target/release`, the self-contained setup in `bundle/windows`, and the update package in `bundle/nsis` |
| `npm run build:setup` | Rebuilds only the WinUI setup from the matching NSIS package |
| `npm run test:setup` | Checks setup decisions, folder validation, arguments and integrity checks |
| `./tests/installer-update.ps1` | After the Windows build, tests setup cancellation, shortcut choices and automatic shortcut repair using temporary links |
| `npm run prepare-release` | Checks that the packages match, copies both to `release/` and writes `latest.yml` for the smaller installer |

<details>
<summary><b>Individual checks</b></summary>
<br>

Run these on Windows after building with test hooks as above. They drive the app's WebView2 window through Playwright. Set `STILL_EXE` to test another executable.

| Command | Covers |
| --- | --- |
| `node tests/regressions.cjs` | Editing guards during navigation, relative links, root-deletion guards, case-only renames, hidden names, single instance |
| `node tests/ui.cjs` | UI and save-before-update behavior |
| `node tests/session.cjs` | Session restore across restarts |
| `node tests/repositories.cjs` | Switching and removing notebooks |
| `node tests/folders.cjs` | Folder animation, icons, and reduced motion |
| `node tests/identity.cjs` | Reuse of the existing Still profile |
| `node tests/update-close.cjs` | Save handshakes before close and restart against a local signed feed, and rejection of wrong-key or wrong-checksum releases |
| `node tests/update-policy.cjs` | Daily checks, manual downloads, automatic installs, cache verification, and recovery after an interrupted installation |
| `node tests/unsigned-updates.cjs` | Automatic and manual update checks and their timing |
| `node tests/search.cjs` | Search: shortcuts, recent notes, matching across notebooks, hidden folders, unsaved edits, opening at the matching line |
| `node tests/workflows.cjs` | First note, capture drafts, pinning, undo, keyboard navigation and narrow windows |
| `node tests/home.cjs` | Home and tabs: dated lines, pins, quick capture, tab shortcuts, tabs following renames and removals, restoring tabs after a restart |
| `node tests/appearance.cjs` | Material color roles, theme modes, palette styles, pure black, color swatches, the Settings dialog, and persistence |
| `node tests/github-feed.cjs` | Optional live feed and signature check; needs `STILL_EXE` set to a test-hooks build |

Each test opens a real window that takes focus, so don't type while the suite runs. The live-feed check never installs anything. It checks metadata and signatures only, unless `STILL_FEED_DOWNLOAD_TEST=1` is set, in which case it also downloads and verifies the installer in an isolated cache.

</details>

<details>
<summary><b>Publishing a release</b></summary>
<br>

After `2.10.0`, use `YY.M.N` with a two-digit year, an unpadded month and a release count starting at 1 each month. The first version is `26.12.1`. Another December release would be `26.12.2`, and the first release in January 2027 would be `27.1.1`.

1. Update the version in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`, and edit [RELEASE-NOTES.md](RELEASE-NOTES.md).
2. Keep `STILL_UPDATE_SIGNING_KEY` set as a repository secret holding the Ed25519 private key that matches [src/update-public-key.pem](src/update-public-key.pem). The private key must stay out of the repository, with a protected backup. For local signing, point `STILL_UPDATE_SIGNING_KEY_FILE` at the private PEM file.
3. Push a matching `vVERSION` tag. The [release workflow](.github/workflows/release.yml) checks the version, runs unit and integration tests, builds the installer, signs and verifies its update metadata and checksum, and publishes a complete release through a draft. A missing key, an invalid signature, or a checksum mismatch stops publication.
4. To publish by hand, run `npm run build`, `npm run prepare-release`, then `npm run sign-update` with the release key configured. Run `npm run sign-update -- --verify` before uploading. Include **all five** files for this version in the stable release tagged `vVERSION`. They are `Still-Notes-VERSION-Windows.exe`, `Still-Notes-Setup-VERSION.exe`, its `.exe.sig`, `latest.yml`, and `SHA256SUMS.txt`.

The update feed needs `latest.yml` plus the matching installer signature and checksum. Release signing is always required for automatic updates; both Tauri builds and Electron-era installs verify it. Local builds never publish automatically, and portable development builds don't update.

> [!WARNING]
> Don't replace the embedded release public key without a migration plan. Existing installations trust that key and reject signatures made with any other.

</details>

## Credits

The Still Notes logo started as a GPT Image concept and is now drawn from exact geometry by [scripts/build-logo.cjs](scripts/build-logo.cjs), which writes every icon file. Interface icons are Google's rounded Material icons under the Apache 2.0 license, and color schemes come from Google's [Material Color Utilities](https://github.com/material-foundation/material-color-utilities), also Apache 2.0. The icons' [license notice](src/MATERIAL-ICONS-LICENSE.txt) ships with the app.

## Visitors

[![Still Notes visitor counter](https://count.getloli.com/@tsunsora-still-notes?theme=rule34&padding=8&offset=0&align=top&scale=1&pixelated=1&darkmode=auto)](https://count.getloli.com/)

Powered by [Moe Counter](https://github.com/journey-ad/Moe-Counter). It counts image requests, not unique visitors, and GitHub's image caching can affect the total.
