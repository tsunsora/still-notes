# Still Notes 2.6.0

**[Download Still Notes 2.6.0 for Windows](https://github.com/tsunsora/still-notes/releases/download/v2.6.0/Still-Notes-2.6.0-Windows.exe)** for a new installation or manual upgrade. If you already have Still Notes, open **Settings → Updates**, check for updates, then choose **Download** and **Restart to update**.

## Reading and writing

- Click a checkbox in **Read** to tick the task in the file.
- **Enter** continues a list or quote, and pressing it on an empty item ends the list. **Tab** and **Shift+Tab** nest list items and bring them back.
- In a wide window, headings are listed beside the page in both views. Click one to jump to it.
- Images stored in the notebook now appear in Read. A first heading that repeats the note's title is hidden there.

## Safer editing

- When another app changes a note you're editing, a bar lets you **Compare** both versions, **Load theirs** or **Save mine as a copy**. Closing the window with edits that can't be saved now asks what to do with them.
- Windows or Unix line endings and byte order marks are kept when you edit. Notes that aren't UTF-8 open read-only, so saving can't damage them.
- **F5** refreshes the notes list and the open note without losing unsaved text.
- Renaming or moving a note, or deleting a different one, no longer causes false conflict warnings on open notes.
- If the settings file is damaged, Still Notes sets it aside and starts with defaults. One unreadable folder no longer stops the rest of the notebook from loading.
- Fixed upcoming dates around New Year and leap days.
- Fixed a bug where a maximized window could forget its previous size after being minimized.

## Faster

- Loading Home and preparing search are more than three times as fast in our test with 3,000 notes.
- Settings are written to disk only when something changes.

## Windows downloads

For manual installation, use **Still-Notes-2.6.0-Windows.exe**. The smaller `Still-Notes-Setup-2.6.0.exe` is for the in-app updater, which verifies its signature and checksum. Windows may show an unknown-publisher warning because the installers lack Authenticode certificates. Both downloads are listed in `SHA256SUMS.txt`.
