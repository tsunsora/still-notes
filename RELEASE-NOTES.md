# Still Notes 2.2.1

## What’s new

- **Home** shows previews and edit times for your six most recent notes. Pin a note from the list or the editor, and browse your folders directly from Home.
- **Quick capture** keeps a separate draft for each notebook while the app is open. After adding a line, click the note name to jump to it.
- **Tabs and editing** are easier to use in narrow windows. The down arrow lists every open tab. You can format multiple selected lines at once, undo the edit with `Ctrl+Z`, and press `F1` to see keyboard shortcuts.

## Fixes

- Windows updates now repair existing Start menu and desktop shortcuts that point to an older copy of Still Notes. Shortcuts you removed stay removed.
- `Alt+Home` takes you back to Home even while a note menu has focus.
- If a tab switch or reload fails, you can still save the text you were editing. If the last note is too large to open, Still Notes opens Home so you can choose another note.
- Search ranks an exact title above repeated matches in the body. Coming up can find a valid date after an invalid one on the same line.
- Home reads only the current notebook. Search still covers all your saved notebooks.

## Install or upgrade

Open **Settings** and choose **Check for updates**. Once the download finishes, choose **Restart to update** or close Still Notes to install the update. Your notes and preferences stay in place.

For a new installation or a manual upgrade, download and run **Still-Notes-Setup-2.2.1.exe**. Windows may show an unknown-publisher warning because the installer does not have an Authenticode certificate. Still Notes verifies automatic updates with its own signing key.

The updater uses `latest.yml` and the `.exe.sig` file. You can use `SHA256SUMS.txt` to check a manual download.
