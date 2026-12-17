# Still Notes 2.3.0

## Choose when to update

Starting with 2.3.0, Still Notes checks daily and waits for you to choose **Download**. A dot on the Settings gear lets you know when a new version is available. Choose **Restart to update** when you’re ready.

Prefer automatic updates? Turn on **Settings → Updates → Update automatically**. Still Notes will download updates in the background and install them when you close the app. Turning off **Check daily** also turns off automatic updates. You can still check manually at any time.

## More reliable Windows updates

- Still Notes checks that the running copy matches the version and location registered with Windows. This keeps an old or cached copy from starting an update.
- If an installation fails, Still Notes offers a manual retry and skips automatic retries for that same installer.
- Still Notes remembers the last successful check across restarts. It verifies a saved download against the signed release before reusing it.

## Install or upgrade

From 2.2.1, open **Settings**, choose **Check for updates**, then **Restart to update** once the download finishes. Your notes and preferences stay in place.

For a new installation or a manual upgrade, download and run **Still-Notes-Setup-2.3.0.exe**. Windows may show an unknown-publisher warning because the installer does not have an Authenticode certificate. Still Notes verifies in-app updates with its own signing key.

The updater uses `latest.yml` and the `.exe.sig` file. You can use `SHA256SUMS.txt` to check a manual download.
