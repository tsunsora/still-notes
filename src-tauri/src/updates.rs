//! Automatic updates from the GitHub releases of tsunsora/still-notes.
//!
//! Each release carries electron-builder style `latest.yml` metadata, the
//! installer, and `<installer>.sig`: an Ed25519 signature by the release key
//! over the app id, version, installer name, and installer SHA-512. The same
//! files let Electron builds (1.x) update into this version. An update is only
//! installed when the signature verifies against the key built into the app and
//! the downloaded installer matches the signed checksum.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use ed25519_dalek::{pkcs8::DecodePublicKey, Signature, Verifier, VerifyingKey};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha512};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const APP_ID: &str = "com.still.notes";
pub const OWNER: &str = "tsunsora";
pub const REPO: &str = "still-notes";
const PUBLIC_KEY: &str = include_str!("../../src/update-public-key.pem");
const DAY_MS: u64 = 24 * 60 * 60 * 1000;
const MAX_INSTALLER_SIZE: u64 = 512 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    daily: bool,
    automatic: bool,
    last_checked: u64,
    // For display only. No cached version or filename authorizes an install.
    offered: String,
}

impl Default for Preferences {
    fn default() -> Self {
        Self { daily: true, automatic: false, last_checked: 0, offered: String::new() }
    }
}

impl Preferences {
    fn change(&mut self, key: &str, enabled: bool) -> Result<(), String> {
        match key {
            "daily" => {
                self.daily = enabled;
                self.automatic &= enabled;
            }
            "automatic" => {
                self.automatic = enabled;
                self.daily |= enabled;
            }
            _ => return Err("Unknown update preference.".into()),
        }
        Ok(())
    }

    fn normalize(&mut self, current: &str, now: u64) {
        self.automatic &= self.daily;
        if self.last_checked > now {
            self.last_checked = 0;
        }
        if !self.offered.is_empty() && (!is_version(&self.offered) || !newer(&self.offered, current)) {
            self.offered.clear();
            self.last_checked = 0;
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    pub status: String,
    pub reason: String,
    pub current_version: String,
    pub version: String,
    pub percent: u32,
    pub message: String,
    pub background: bool,
    pub failed_install: bool,
    #[serde(flatten)]
    pub preferences: Preferences,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Action {
    Background,
    Check,
    Download,
}

// Written before handing off to NSIS. Only a newer running version proves
// the handoff succeeded. A failed digest may be retried explicitly.
#[derive(Serialize, Deserialize)]
struct Attempt {
    version: String,
    sha512: String,
}

// Only remove files with the updater's own generated names. A process exit
// during a transfer can leave a partial download behind.
fn clean_cache(downloads: &Path, keep_version: &str) {
    let Ok(entries) = std::fs::read_dir(downloads) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let version = name.strip_prefix("Still-Notes-Setup-").and_then(|s| s.strip_suffix(".exe"));
        let partial = name.strip_prefix('.').and_then(|s| s.strip_suffix(".part").or_else(|| s.strip_suffix(".tmp")));
        if version.is_some_and(|v| is_version(v) && v != keep_version) || partial.is_some_and(|s| uuid::Uuid::parse_str(s).is_ok()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn pending_install(downloads: &Path, current: &str) -> Option<Attempt> {
    let path = downloads.join("install-pending.json");
    let attempt: Attempt = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
    if !is_version(&attempt.version) || !is_b64_sha512(&attempt.sha512) {
        return None;
    }
    if newer(&attempt.version, current) {
        Some(attempt)
    } else {
        let _ = std::fs::remove_file(path);
        None
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Release {
    pub version: String,
    pub file: String,
    pub sha512: String,
}

#[derive(Debug)]
pub enum UpdateError {
    InvalidRelease,
    Checksum,
    MissingMetadata,
    Storage,
    Network,
}

impl UpdateError {
    fn message(&self) -> &'static str {
        match self {
            UpdateError::InvalidRelease | UpdateError::Checksum => "The update did not pass release verification and will not be installed.",
            UpdateError::MissingMetadata => {
                "The latest GitHub release needs its latest.yml update file. Try again after an update-enabled release is published."
            }
            UpdateError::Storage => "Could not save update preferences or the installer.",
            UpdateError::Network => "Could not update Still Notes. Check your connection, then try again.",
        }
    }
}

fn is_version(v: &str) -> bool {
    v.len() <= 50 && semver::Version::parse(v).is_ok_and(|s| s.pre.is_empty() && s.build.is_empty() && v.split('.').all(|p| p == "0" || !p.starts_with('0')))
}

fn is_b64_sha512(v: &str) -> bool {
    v.len() == 88 && v.ends_with("==") && v[..86].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

/// Validates `latest.yml` and picks the one installer it lists.
pub fn release_details(info: &Value) -> Result<Release, UpdateError> {
    let version = info["version"].as_str().filter(|v| is_version(v)).ok_or(UpdateError::InvalidRelease)?;
    let file = format!("Still-Notes-Setup-{version}.exe");
    let matches: Vec<&Value> = info["files"].as_array().map(|f| f.iter().filter(|e| e["url"] == json!(file)).collect()).unwrap_or_default();
    match matches.as_slice() {
        [entry] => match entry["sha512"].as_str() {
            Some(sha) if is_b64_sha512(sha) => Ok(Release { version: version.into(), file, sha512: sha.into() }),
            _ => Err(UpdateError::InvalidRelease),
        },
        _ => Err(UpdateError::InvalidRelease),
    }
}

/// The exact bytes the release key signs, matching `JSON.stringify` in scripts/sign-update.cjs.
pub fn signing_payload(release: &Release) -> Vec<u8> {
    json!({"app": APP_ID, "version": release.version, "file": release.file, "sha512": release.sha512}).to_string().into_bytes()
}

pub fn verify_release_signature(info: &Value, document: &Value, key: &VerifyingKey) -> Result<Release, UpdateError> {
    let release = release_details(info)?;
    let signature = document["signature"].as_str().filter(|s| is_b64_sha512(s)).ok_or(UpdateError::InvalidRelease)?;
    if document["schema"] != json!(1)
        || document["app"] != json!(APP_ID)
        || document["version"] != json!(release.version)
        || document["file"] != json!(release.file)
        || document["sha512"] != json!(release.sha512)
    {
        return Err(UpdateError::InvalidRelease);
    }
    let bytes: [u8; 64] = B64.decode(signature).ok().and_then(|b| b.try_into().ok()).ok_or(UpdateError::InvalidRelease)?;
    key.verify(&signing_payload(&release), &Signature::from_bytes(&bytes)).map_err(|_| UpdateError::InvalidRelease)?;
    Ok(release)
}

pub fn built_in_key() -> VerifyingKey {
    VerifyingKey::from_public_key_pem(PUBLIC_KEY).expect("valid update public key")
}

/// Where release files come from. Tests point this at a local server.
#[derive(Clone)]
pub struct Feed {
    pub latest: String,
    pub download_base: String,
    pub key: VerifyingKey,
    /// Only GitHub hosts are trusted for the real feed.
    pub trusted_hosts: bool,
}

impl Feed {
    pub fn github() -> Self {
        Feed {
            latest: format!("https://github.com/{OWNER}/{REPO}/releases/latest/download/latest.yml"),
            download_base: format!("https://github.com/{OWNER}/{REPO}/releases/download"),
            key: built_in_key(),
            trusted_hosts: true,
        }
    }
}

fn trusted_url(url: &reqwest::Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|h| h == "github.com" || h.ends_with(".githubusercontent.com"))
}

fn client(feed: &Feed) -> reqwest::Client {
    let strict = feed.trusted_hosts;
    reqwest::Client::builder()
        .user_agent("Still Notes updater")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() > 5 || (strict && !trusted_url(attempt.url())) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .expect("http client")
}

async fn fetch_small(client: &reqwest::Client, feed: &Feed, url: &str, missing: UpdateError) -> Result<Vec<u8>, UpdateError> {
    let response = client.get(url).timeout(Duration::from_secs(20)).send().await.map_err(|_| UpdateError::Network)?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(missing);
    }
    if !response.status().is_success() || (feed.trusted_hosts && !trusted_url(response.url())) {
        return Err(UpdateError::Network);
    }
    let mut body = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        body.extend_from_slice(&chunk.map_err(|_| UpdateError::Network)?);
        if body.len() > 64 * 1024 {
            return Err(UpdateError::InvalidRelease);
        }
    }
    Ok(body)
}

pub fn newer(candidate: &str, current: &str) -> bool {
    match (semver::Version::parse(candidate), semver::Version::parse(current)) {
        (Ok(a), Ok(b)) => a > b,
        _ => false,
    }
}

/// Hooks into the app: notify the window, save before installing, and launch the installer.
pub trait Host: Send + Sync + 'static {
    fn notify(&self, state: &UpdateState);
    fn save_preferences(&self, prefs: &Preferences) -> Result<(), String>;
    fn before_install(&self) -> Result<(), String>;
    fn launch_installer(&self, installer: &std::path::Path, relaunch: bool) -> Result<(), String>;
    fn install_failed(&self);
}

struct Inner {
    state: UpdateState,
    busy: bool,
    running: bool,
    next_check: u64,
    release: Option<Release>,
    attempted: Option<Attempt>,
}

#[derive(Clone)]
pub struct Updates {
    inner: Arc<Mutex<Inner>>,
    wake: Arc<tokio::sync::Notify>,
    host: Arc<dyn Host>,
    feed: Feed,
    downloads: PathBuf,
}

impl Updates {
    pub fn new(current_version: &str, disabled_reason: &str, feed: Feed, downloads: PathBuf, host: Arc<dyn Host>, mut preferences: Preferences) -> Self {
        let now = now_ms();
        preferences.normalize(current_version, now);
        let attempted = if disabled_reason.is_empty() { pending_install(&downloads, current_version) } else { None };
        if preferences.offered.is_empty() {
            if let Some(last) = &attempted {
                preferences.offered.clone_from(&last.version);
            }
        }
        if disabled_reason.is_empty() {
            clean_cache(&downloads, &preferences.offered);
        }
        let status = if !disabled_reason.is_empty() {
            "disabled"
        } else if !preferences.offered.is_empty() {
            "known"
        } else if preferences.last_checked > 0 {
            "current"
        } else {
            "idle"
        };
        let next_check = (preferences.last_checked + DAY_MS).max(now + 10_000);
        let state = UpdateState {
            status: status.into(),
            reason: disabled_reason.into(),
            current_version: current_version.into(),
            version: preferences.offered.clone(),
            percent: 0,
            message: String::new(),
            background: false,
            failed_install: attempted.as_ref().is_some_and(|a| a.version == preferences.offered),
            preferences,
        };
        Updates {
            inner: Arc::new(Mutex::new(Inner { state, busy: false, running: false, next_check, release: None, attempted })),
            wake: Arc::new(tokio::sync::Notify::new()),
            host,
            feed,
            downloads,
        }
    }

    pub fn snapshot(&self) -> UpdateState {
        self.inner.lock().unwrap().state.clone()
    }

    fn publish(&self, change: impl FnOnce(&mut UpdateState)) -> UpdateState {
        let state = {
            let mut inner = self.inner.lock().unwrap();
            change(&mut inner.state);
            inner.state.clone()
        };
        self.host.notify(&state);
        state
    }

    pub fn set_preference(&self, key: &str, enabled: bool) -> Result<UpdateState, String> {
        let state = {
            let mut inner = self.inner.lock().unwrap();
            if !inner.state.reason.is_empty() || inner.state.status == "installing" {
                return Err("Update settings are unavailable.".into());
            }
            let mut prefs = inner.state.preferences.clone();
            prefs.change(key, enabled)?;
            self.host.save_preferences(&prefs)?;
            inner.state.preferences = prefs;
            if key == "automatic" && enabled && inner.state.status == "known" {
                inner.next_check = 0;
            }
            inner.state.clone()
        };
        self.host.notify(&state);
        self.resume();
        Ok(state)
    }

    pub fn start(&self) {
        {
            let mut inner = self.inner.lock().unwrap();
            if !inner.state.reason.is_empty() || inner.running {
                return;
            }
            inner.running = true;
        }
        // One timer for the lifetime of the app. Settings changes, manual
        // checks and returning from sleep all recalculate the same deadline.
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let delay = {
                    let inner = this.inner.lock().unwrap();
                    if !inner.running {
                        return;
                    }
                    if inner.busy || !inner.state.preferences.daily || inner.state.status == "installing" {
                        None
                    } else if inner.state.preferences.automatic && inner.state.status == "available" {
                        Some(0)
                    } else {
                        Some(inner.next_check.saturating_sub(now_ms()))
                    }
                };
                match delay {
                    None => this.wake.notified().await,
                    Some(0) => {
                        this.run(Action::Background).await;
                    }
                    Some(ms) => {
                        let _ = tokio::time::timeout(Duration::from_millis(ms), this.wake.notified()).await;
                    }
                }
            }
        });
    }

    pub fn stop(&self) {
        self.inner.lock().unwrap().running = false;
        self.resume();
    }

    pub fn resume(&self) {
        self.wake.notify_one();
    }

    // Keep the check, cache verification and download mutually exclusive. Only a
    // verified signature from this session can be used for a manual download.
    pub async fn run(&self, action: Action) -> UpdateState {
        let background = action == Action::Background;
        let (state, selected) = {
            let mut inner = self.inner.lock().unwrap();
            if !inner.state.reason.is_empty()
                || inner.state.status == "installing"
                || inner.busy
                || (background && (!inner.running || !inner.state.preferences.daily))
                || (action == Action::Download && inner.state.status != "available")
            {
                return inner.state.clone();
            }
            let download = action == Action::Download || (background && inner.state.preferences.automatic && inner.state.status == "available");
            if background && !download && now_ms() < inner.next_check {
                return inner.state.clone();
            }
            let selected = if download { inner.release.clone() } else { None };
            inner.busy = true;
            inner.state.status = if selected.is_some() { "downloading" } else { "checking" }.into();
            inner.state.background = background;
            inner.state.percent = 0;
            inner.state.message.clear();
            (inner.state.clone(), selected)
        };
        self.host.notify(&state);
        let checking = selected.is_none();
        let result = self.run_check(selected).await;
        let state = {
            let mut inner = self.inner.lock().unwrap();
            inner.busy = false;
            if checking {
                inner.next_check = now_ms() + if result.is_err() { 60 * 60 * 1000 } else { DAY_MS };
            }
            match result {
                Ok(status) => inner.state.status = status.into(),
                Err(error) => {
                    inner.state.status = "error".into();
                    inner.state.message = error.message().into();
                }
            }
            inner.state.clone()
        };
        self.host.notify(&state);
        self.resume();
        state
    }

    async fn latest(&self, client: &reqwest::Client) -> Result<Option<Release>, UpdateError> {
        let metadata = fetch_small(client, &self.feed, &self.feed.latest, UpdateError::MissingMetadata).await?;
        let info: Value = serde_yaml::from_slice(&metadata).map_err(|_| UpdateError::InvalidRelease)?;
        let candidate = info["version"].as_str().filter(|v| is_version(v)).ok_or(UpdateError::InvalidRelease)?;
        if !newer(candidate, &self.snapshot().current_version) {
            return Ok(None);
        }
        let release = release_details(&info)?;
        let url = format!("{}/v{}/{}.sig", self.feed.download_base, release.version, release.file);
        let signature = fetch_small(client, &self.feed, &url, UpdateError::InvalidRelease).await?;
        if signature.len() > 4096 {
            return Err(UpdateError::InvalidRelease);
        }
        let document = serde_json::from_slice(&signature).map_err(|_| UpdateError::InvalidRelease)?;
        verify_release_signature(&info, &document, &self.feed.key).map(Some)
    }

    async fn run_check(&self, selected: Option<Release>) -> Result<&'static str, UpdateError> {
        let client = client(&self.feed);
        let download = selected.is_some();
        let release = if let Some(release) = selected {
            release
        } else {
            let found = self.latest(&client).await?;
            let mut inner = self.inner.lock().unwrap();
            let mut prefs = inner.state.preferences.clone();
            prefs.last_checked = now_ms();
            prefs.offered = found.as_ref().map(|r| r.version.clone()).unwrap_or_default();
            self.host.save_preferences(&prefs).map_err(|_| UpdateError::Storage)?;
            if inner.state.preferences.offered != prefs.offered {
                clean_cache(&self.downloads, &prefs.offered);
            }
            inner.state.version.clone_from(&prefs.offered);
            inner.state.preferences = prefs;
            inner.state.failed_install = found.as_ref().is_some_and(|r| inner.attempted.as_ref().is_some_and(|a| a.sha512 == r.sha512));
            inner.release.clone_from(&found);
            let Some(release) = found else { return Ok("current") };
            release
        };
        let path = self.downloads.join(&release.file);
        if path.is_file() {
            let cached = path.clone();
            let expected = release.clone();
            let valid = tokio::task::spawn_blocking(move || verified_file(&cached, &expected).is_some()).await.map_err(|_| UpdateError::Storage)?;
            if valid {
                self.publish(|s| s.percent = 100);
                return Ok("ready");
            }
            let _ = std::fs::remove_file(&path);
            if !download && !self.snapshot().preferences.automatic {
                self.publish(|s| s.message = "The saved download failed verification. Download it again.".into());
            }
        }
        if !download && !self.snapshot().preferences.automatic {
            return Ok("available");
        }
        self.publish(|s| s.status = "downloading".into());
        let url = format!("{}/v{}/{}", self.feed.download_base, release.version, release.file);
        self.download(&client, &url, &release).await?;
        self.publish(|s| s.percent = 100);
        Ok("ready")
    }

    async fn download(&self, client: &reqwest::Client, url: &str, release: &Release) -> Result<(), UpdateError> {
        use tokio::io::AsyncWriteExt;
        let response = client.get(url).send().await.map_err(|_| UpdateError::Network)?;
        if !response.status().is_success() || (self.feed.trusted_hosts && !trusted_url(response.url())) {
            return Err(UpdateError::Network);
        }
        let total = response.content_length().unwrap_or(0);
        if total > MAX_INSTALLER_SIZE {
            return Err(UpdateError::InvalidRelease);
        }
        tokio::fs::create_dir_all(&self.downloads).await.map_err(|_| UpdateError::Storage)?;
        let temp = self.downloads.join(format!(".{}.part", uuid::Uuid::new_v4()));
        let mut file = tokio::fs::OpenOptions::new().write(true).create_new(true).open(&temp).await.map_err(|_| UpdateError::Storage)?;
        let result = async {
            let mut hasher = Sha512::new();
            let mut received: u64 = 0;
            let mut stream = response.bytes_stream();
            while let Some(chunk) = stream.next().await {
                let chunk = chunk.map_err(|_| UpdateError::Network)?;
                received += chunk.len() as u64;
                if received > MAX_INSTALLER_SIZE {
                    return Err(UpdateError::InvalidRelease);
                }
                hasher.update(&chunk);
                file.write_all(&chunk).await.map_err(|_| UpdateError::Storage)?;
                if let Some(progress) = (received * 100).checked_div(total) {
                    let percent = progress.min(99) as u32;
                    if percent != self.snapshot().percent {
                        self.publish(|s| s.percent = percent);
                    }
                }
            }
            file.flush().await.map_err(|_| UpdateError::Storage)?;
            drop(file);
            if B64.encode(hasher.finalize()) != release.sha512 {
                return Err(UpdateError::Checksum);
            }
            tokio::fs::rename(&temp, self.downloads.join(&release.file)).await.map_err(|_| UpdateError::Storage)
        }
        .await;
        if result.is_err() {
            let _ = tokio::fs::remove_file(temp).await;
        }
        result
    }

    /// Returns false when an ordinary close should proceed without an installer.
    pub fn install(&self, relaunch: bool) -> Result<bool, String> {
        let (state, release) = {
            let mut inner = self.inner.lock().unwrap();
            if inner.state.status == "installing" {
                return Ok(true);
            }
            if !relaunch && (!inner.state.preferences.automatic || inner.state.failed_install) {
                return Ok(false);
            }
            if inner.busy || inner.state.status != "ready" {
                return if relaunch { Err("No downloaded update is ready to install.".into()) } else { Ok(false) };
            }
            let release = inner.release.clone().ok_or("No verified release.")?;
            inner.state.status = "installing".into();
            inner.state.message.clear();
            (inner.state.clone(), release)
        };
        self.host.notify(&state);
        let path = self.downloads.join(&release.file);
        let result = self.launch(&path, &release, relaunch);
        if let Err(error) = result {
            self.host.install_failed();
            self.publish(|s| {
                s.status = "error".into();
                s.message.clone_from(&error);
                s.background = false;
            });
            self.resume();
            return Err(error);
        }
        Ok(true)
    }

    fn launch(&self, path: &Path, release: &Release, relaunch: bool) -> Result<(), String> {
        // Keep the read handle open through CreateProcess to prevent a Windows
        // writer from swapping out the file after the final checksum.
        let _file = verified_file(path, release).ok_or(UpdateError::Checksum.message())?;
        self.host.before_install()?;
        let attempt = Attempt { version: release.version.clone(), sha512: release.sha512.clone() };
        let temp = self.downloads.join(format!(".{}.tmp", uuid::Uuid::new_v4()));
        let bytes = serde_json::to_vec(&attempt).map_err(|_| UpdateError::Storage.message())?;
        if std::fs::write(&temp, bytes).and_then(|_| std::fs::rename(&temp, self.downloads.join("install-pending.json"))).is_err() {
            let _ = std::fs::remove_file(temp);
            return Err(UpdateError::Storage.message().into());
        }
        if self.host.launch_installer(path, relaunch).is_err() {
            let mut inner = self.inner.lock().unwrap();
            inner.attempted = Some(attempt);
            inner.state.failed_install = true;
            return Err("Could not start the installer. Check for updates to retry.".into());
        }
        Ok(())
    }
}

fn verified_file(path: &Path, release: &Release) -> Option<std::fs::File> {
    use std::io::Read;
    if path.file_name()?.to_str()? != release.file || !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1); // FILE_SHARE_READ
    }
    let mut file = options.open(path).ok()?;
    let mut hasher = Sha512::new();
    let size = std::io::copy(&mut (&mut file).take(MAX_INSTALLER_SIZE + 1), &mut hasher).ok()?;
    (size <= MAX_INSTALLER_SIZE && B64.encode(hasher.finalize()) == release.sha512).then_some(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn info(version: &str, sha: &str) -> Value {
        json!({"version": version, "files": [{"url": format!("Still-Notes-Setup-{version}.exe"), "sha512": sha}]})
    }

    fn sha() -> String {
        B64.encode(Sha512::digest(b"installer"))
    }

    fn sign(key: &SigningKey, release: &Release) -> Value {
        json!({"schema":1,"app":APP_ID,"version":release.version,"file":release.file,"sha512":release.sha512,"signature":B64.encode(key.sign(&signing_payload(release)).to_bytes())})
    }

    #[test]
    fn preferences_default_to_daily_checks_and_manual_downloads() {
        let mut prefs: Preferences = serde_json::from_str("{}").unwrap();
        assert!(prefs.daily && !prefs.automatic);
        prefs.change("daily", false).unwrap();
        assert!(!prefs.daily && !prefs.automatic);
        prefs.change("automatic", true).unwrap();
        assert!(prefs.daily && prefs.automatic);
        prefs.change("daily", false).unwrap();
        assert!(!prefs.daily && !prefs.automatic);
        assert!(prefs.change("offered", true).is_err());
        let mut saved: Preferences = serde_json::from_value(json!({"automatic":true,"daily":false,"lastChecked":99,"offered":"1.0.0"})).unwrap();
        saved.normalize("1.1.0", 100);
        assert_eq!(saved.last_checked, 0);
        assert!(!saved.automatic && saved.offered.is_empty());
        saved.last_checked = u64::MAX;
        saved.normalize("1.1.0", 100);
        assert_eq!(saved.last_checked, 0);
    }

    #[test]
    fn handoff_is_only_cleared_after_running_the_updated_version() {
        let dir = tempfile::tempdir().unwrap();
        let pending = dir.path().join("install-pending.json");
        let installer = dir.path().join("Still-Notes-Setup-3.0.0.exe");
        let other = dir.path().join("unrelated.exe");
        std::fs::write(&installer, b"installer").unwrap();
        std::fs::write(&other, b"unrelated").unwrap();
        std::fs::write(&pending, json!({"version":"3.0.0","sha512":sha()}).to_string()).unwrap();
        assert_eq!(pending_install(dir.path(), "2.2.1").unwrap().sha512, sha());
        assert!(pending.exists() && installer.exists());
        assert!(pending_install(dir.path(), "3.0.0").is_none());
        let partial = dir.path().join(format!(".{}.part", uuid::Uuid::new_v4()));
        std::fs::write(&partial, b"partial").unwrap();
        clean_cache(dir.path(), "");
        assert!(!pending.exists() && !installer.exists() && !partial.exists() && other.exists());
    }

    #[test]
    fn cached_installer_requires_the_expected_name_and_digest() {
        let dir = tempfile::tempdir().unwrap();
        let release = release_details(&info("3.0.0", &sha())).unwrap();
        let path = dir.path().join(&release.file);
        let other = dir.path().join("wrong.exe");
        std::fs::write(&path, b"installer").unwrap();
        std::fs::write(&other, b"installer").unwrap();
        assert!(verified_file(&path, &release).is_some());
        assert!(verified_file(&other, &release).is_none());
        std::fs::write(&path, b"tampered").unwrap();
        assert!(verified_file(&path, &release).is_none());
    }

    #[test]
    fn built_in_key_parses() {
        built_in_key();
    }

    #[test]
    fn payload_matches_json_stringify() {
        let release = Release { version: "1.2.3".into(), file: "Still-Notes-Setup-1.2.3.exe".into(), sha512: sha() };
        assert_eq!(
            String::from_utf8(signing_payload(&release)).unwrap(),
            format!("{{\"app\":\"com.still.notes\",\"version\":\"1.2.3\",\"file\":\"Still-Notes-Setup-1.2.3.exe\",\"sha512\":\"{}\"}}", sha())
        );
    }

    #[test]
    fn release_details_rejects_unexpected_metadata() {
        assert!(release_details(&info("2.0.0", &sha())).is_ok());
        assert!(release_details(&info("2.0.0-beta.1", &sha())).is_err());
        assert!(release_details(&info("02.0.0", &sha())).is_err());
        assert!(release_details(&info("2.0.0", "short")).is_err());
        assert!(release_details(&json!({"version":"2.0.0","files":[{"url":"Other.exe","sha512":sha()}]})).is_err());
        let duplicate =
            json!({"version":"2.0.0","files":[{"url":"Still-Notes-Setup-2.0.0.exe","sha512":sha()},{"url":"Still-Notes-Setup-2.0.0.exe","sha512":sha()}]});
        assert!(release_details(&duplicate).is_err());
    }

    #[test]
    fn signatures_bind_version_file_and_checksum() {
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let verifying = key.verifying_key();
        let metadata = info("2.0.0", &sha());
        let release = release_details(&metadata).unwrap();
        let document = sign(&key, &release);
        assert_eq!(verify_release_signature(&metadata, &document, &verifying).unwrap(), release);
        let other = info("2.0.1", &sha());
        assert!(verify_release_signature(&other, &document, &verifying).is_err());
        let mut tampered = document.clone();
        tampered["sha512"] = json!(B64.encode(Sha512::digest(b"other")));
        assert!(verify_release_signature(&metadata, &tampered, &verifying).is_err());
        let stranger = SigningKey::from_bytes(&[9u8; 32]);
        assert!(verify_release_signature(&metadata, &sign(&stranger, &release), &verifying).is_err());
    }

    #[test]
    fn calendar_releases_upgrade_legacy_versions_and_sort_numerically() {
        let versions = ["2.10.0", "26.12.1", "26.12.2", "26.12.10", "27.1.1", "27.2.1", "27.10.1"];
        for pair in versions.windows(2) {
            assert!(is_version(pair[1]));
            assert!(newer(pair[1], pair[0]));
            assert!(!newer(pair[0], pair[1]));
        }
    }

    #[test]
    fn only_newer_stable_versions_update() {
        assert!(newer("2.0.0", "1.9.0"));
        assert!(!newer("1.9.0", "1.9.0"));
        assert!(!newer("1.8.0", "1.9.0"));
    }

    #[test]
    fn only_github_hosts_are_trusted() {
        assert!(trusted_url(&"https://github.com/a".parse().unwrap()));
        assert!(trusted_url(&"https://objects.githubusercontent.com/a".parse().unwrap()));
        assert!(!trusted_url(&"http://github.com/a".parse().unwrap()));
        assert!(!trusted_url(&"https://github.com.evil.example/a".parse().unwrap()));
    }
}

#[cfg(test)]
mod js_compat {
    /// Made by scripts/update-trust.cjs `signingPayload` and Node's Ed25519 signing,
    /// as scripts/sign-update.cjs does for each release.
    const FIXTURE: &str = r#"{"info": {"version": "2.0.1", "files": [{"url": "Still-Notes-Setup-2.0.1.exe", "sha512": "pKvURIxJVi2CgRXROh/M6pJ/UrTVRZKX+LQ+QtqJI4vBNibkPcs43bCCSIkn7JBPtCBXRDmD6IWFF51QVRr+Yg=="}]}, "doc": {"schema": 1, "app": "com.still.notes", "version": "2.0.1", "file": "Still-Notes-Setup-2.0.1.exe", "sha512": "pKvURIxJVi2CgRXROh/M6pJ/UrTVRZKX+LQ+QtqJI4vBNibkPcs43bCCSIkn7JBPtCBXRDmD6IWFF51QVRr+Yg==", "signature": "XhDsOSMjHgrqnlbpDe9covvuTR0Iv40HQVo8dFwuzniLApA4yIR19jkaB09lvreseIxwJ0QARt5ZLyv4mbZQAw=="}, "pem": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAoeyTqpgXr9qUV3f2As5LEd76q772qQFDQZBnkLxn9v0=\n-----END PUBLIC KEY-----\n"}"#;

    #[test]
    fn verifies_signatures_made_by_the_node_signing_script() {
        use ed25519_dalek::pkcs8::DecodePublicKey;
        let fixture: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
        let key = ed25519_dalek::VerifyingKey::from_public_key_pem(fixture["pem"].as_str().unwrap()).unwrap();
        super::verify_release_signature(&fixture["info"], &fixture["doc"], &key).unwrap();
    }
}
