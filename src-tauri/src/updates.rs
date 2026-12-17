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
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha512};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const APP_ID: &str = "com.still.notes";
pub const OWNER: &str = "tsunsora";
pub const REPO: &str = "still-notes";
const PUBLIC_KEY: &str = include_str!("../../src/update-public-key.pem");
const POLL_INTERVAL: Duration = Duration::from_secs(4 * 60 * 60);
const RETRY_INTERVAL: Duration = Duration::from_secs(60);
const MAX_RETRY_INTERVAL: Duration = Duration::from_secs(60 * 60);
const MAX_INSTALLER_SIZE: u64 = 512 * 1024 * 1024;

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
    Network,
}

impl UpdateError {
    fn message(&self) -> &'static str {
        match self {
            UpdateError::InvalidRelease | UpdateError::Checksum => "The update did not pass release verification and will not be installed.",
            UpdateError::MissingMetadata => "The latest GitHub release needs its latest.yml update file. Try again after an update-enabled release is published.",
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
    if document["schema"] != json!(1) || document["app"] != json!(APP_ID) || document["version"] != json!(release.version) || document["file"] != json!(release.file) || document["sha512"] != json!(release.sha512) {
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
    let response = tokio::time::timeout(Duration::from_secs(20), client.get(url).send()).await.map_err(|_| UpdateError::Network)?.map_err(|_| UpdateError::Network)?;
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
    fn before_install(&self) -> Result<(), String>;
    fn launch_installer(&self, installer: &std::path::Path, relaunch: bool) -> Result<(), String>;
    fn install_failed(&self);
}

struct Inner {
    state: UpdateState,
    checking: bool,
    running: bool,
    failures: u32,
    last_check: Option<Instant>,
    generation: u64,
    release: Option<Release>,
    installer: Option<PathBuf>,
}

#[derive(Clone)]
pub struct Updates {
    inner: Arc<Mutex<Inner>>,
    host: Arc<dyn Host>,
    feed: Feed,
    downloads: PathBuf,
}

impl Updates {
    pub fn new(current_version: &str, disabled_reason: &str, feed: Feed, downloads: PathBuf, host: Arc<dyn Host>) -> Self {
        let state = UpdateState {
            status: if disabled_reason.is_empty() { "idle" } else { "disabled" }.into(),
            reason: disabled_reason.into(),
            current_version: current_version.into(),
            version: String::new(),
            percent: 0,
            message: String::new(),
            background: false,
        };
        Updates {
            inner: Arc::new(Mutex::new(Inner { state, checking: false, running: false, failures: 0, last_check: None, generation: 0, release: None, installer: None })),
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

    fn fail(&self, error: UpdateError) -> UpdateState {
        if self.snapshot().status == "installing" {
            self.host.install_failed();
        }
        self.publish(|s| {
            s.status = "error".into();
            s.message = error.message().into();
        })
    }

    fn disabled(&self) -> bool {
        !self.inner.lock().unwrap().state.reason.is_empty()
    }

    pub fn start(&self) {
        if self.disabled() {
            return;
        }
        {
            let mut inner = self.inner.lock().unwrap();
            if inner.running {
                return;
            }
            inner.running = true;
        }
        self.schedule(Duration::from_secs(10));
    }

    pub fn stop(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.running = false;
        inner.generation += 1;
    }

    fn schedule(&self, delay: Duration) {
        let generation = {
            let mut inner = self.inner.lock().unwrap();
            inner.generation += 1;
            if !inner.running || matches!(inner.state.status.as_str(), "ready" | "installing") {
                return;
            }
            inner.generation
        };
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(delay).await;
            if this.inner.lock().unwrap().generation == generation {
                this.check(true).await;
            }
        });
    }

    /// Timers drift across sleep; returning to the window is a natural moment to catch up.
    pub fn resume(&self) {
        let due = {
            let inner = self.inner.lock().unwrap();
            match inner.last_check {
                Some(last) if inner.running && !inner.checking && last.elapsed() >= RETRY_INTERVAL => inner.state.status == "error" || last.elapsed() >= POLL_INTERVAL,
                _ => false,
            }
        };
        if due {
            let this = self.clone();
            tauri::async_runtime::spawn(async move {
                this.check(true).await;
            });
        }
    }

    pub async fn check(&self, background: bool) -> UpdateState {
        {
            let mut inner = self.inner.lock().unwrap();
            if !inner.state.reason.is_empty() || matches!(inner.state.status.as_str(), "ready" | "installing") {
                return inner.state.clone();
            }
            if inner.checking {
                if !background && inner.state.background {
                    inner.state.background = false;
                    let state = inner.state.clone();
                    drop(inner);
                    self.host.notify(&state);
                    return state;
                }
                return inner.state.clone();
            }
            inner.checking = true;
            inner.generation += 1;
            inner.last_check = Some(Instant::now());
        }
        self.publish(|s| {
            s.status = "checking".into();
            s.message.clear();
            s.version.clear();
            s.percent = 0;
            s.background = background;
        });
        let state = match self.run_check().await {
            Ok(state) => state,
            Err(error) => self.fail(error),
        };
        let failures = {
            let mut inner = self.inner.lock().unwrap();
            inner.checking = false;
            inner.failures = if state.status == "error" { inner.failures + 1 } else { 0 };
            inner.failures
        };
        self.schedule(if failures > 0 { (RETRY_INTERVAL * 2u32.pow((failures - 1).min(6))).min(MAX_RETRY_INTERVAL) } else { POLL_INTERVAL });
        state
    }

    async fn run_check(&self) -> Result<UpdateState, UpdateError> {
        let client = client(&self.feed);
        let metadata = fetch_small(&client, &self.feed, &self.feed.latest, UpdateError::MissingMetadata).await?;
        let info: Value = serde_yaml::from_slice(&metadata).map_err(|_| UpdateError::InvalidRelease)?;
        let current = self.snapshot().current_version;
        let candidate = info["version"].as_str().unwrap_or("");
        if !newer(candidate, &current) {
            if !is_version(candidate) {
                return Err(UpdateError::InvalidRelease);
            }
            return Ok(self.publish(|s| {
                s.status = "current".into();
                s.message.clear();
            }));
        }
        let release = release_details(&info)?;
        let base = format!("{}/v{}/{}", self.feed.download_base, release.version, release.file);
        let signature = fetch_small(&client, &self.feed, &format!("{base}.sig"), UpdateError::InvalidRelease).await?;
        if signature.len() > 4096 {
            return Err(UpdateError::InvalidRelease);
        }
        let document: Value = serde_json::from_slice(&signature).map_err(|_| UpdateError::InvalidRelease)?;
        let release = verify_release_signature(&info, &document, &self.feed.key)?;
        let version = release.version.clone();
        self.publish(|s| {
            s.status = "downloading".into();
            s.version = version;
            s.percent = 0;
        });
        let installer = self.download(&client, &base, &release).await?;
        {
            let mut inner = self.inner.lock().unwrap();
            inner.release = Some(release.clone());
            inner.installer = Some(installer);
        }
        Ok(self.publish(|s| {
            s.status = "ready".into();
            s.version = release.version.clone();
            s.percent = 100;
            s.message.clear();
        }))
    }

    async fn download(&self, client: &reqwest::Client, url: &str, release: &Release) -> Result<PathBuf, UpdateError> {
        use tokio::io::AsyncWriteExt;
        let response = client.get(url).send().await.map_err(|_| UpdateError::Network)?;
        if !response.status().is_success() || (self.feed.trusted_hosts && !trusted_url(response.url())) {
            return Err(UpdateError::Network);
        }
        let total = response.content_length().unwrap_or(0);
        if total > MAX_INSTALLER_SIZE {
            return Err(UpdateError::InvalidRelease);
        }
        let _ = std::fs::remove_dir_all(&self.downloads);
        std::fs::create_dir_all(&self.downloads).map_err(|_| UpdateError::Network)?;
        let path = self.downloads.join(&release.file);
        let mut file = tokio::fs::File::create(&path).await.map_err(|_| UpdateError::Network)?;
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
            file.write_all(&chunk).await.map_err(|_| UpdateError::Network)?;
            if let Some(progress) = (received * 100).checked_div(total) {
                let percent = progress.min(100) as u32;
                if percent != self.snapshot().percent {
                    self.publish(|s| {
                        if s.status == "downloading" {
                            s.percent = percent;
                        }
                    });
                }
            }
        }
        file.flush().await.map_err(|_| UpdateError::Network)?;
        drop(file);
        if B64.encode(hasher.finalize()) != release.sha512 {
            let _ = std::fs::remove_file(&path);
            return Err(UpdateError::Checksum);
        }
        Ok(path)
    }

    /// Re-hashes the installer just before launching it, so a file swapped after
    /// download is never run.
    fn verify_installer(&self) -> Result<PathBuf, UpdateError> {
        let inner = self.inner.lock().unwrap();
        let (Some(release), Some(path)) = (&inner.release, &inner.installer) else { return Err(UpdateError::Checksum) };
        let bytes = std::fs::read(path).map_err(|_| UpdateError::Checksum)?;
        if path.file_name().map(|n| n.to_string_lossy().into_owned()) != Some(release.file.clone()) || B64.encode(Sha512::digest(&bytes)) != release.sha512 {
            return Err(UpdateError::Checksum);
        }
        Ok(path.clone())
    }

    pub fn install(&self, relaunch: bool) -> Result<UpdateState, String> {
        if self.snapshot().status != "ready" {
            return Err("No downloaded update is ready to install.".into());
        }
        self.publish(|s| {
            s.status = "installing".into();
            s.message.clear();
        });
        let installer = match self.verify_installer() {
            Ok(path) => path,
            Err(error) => return Err(self.fail(error).message),
        };
        if let Err(error) = self.host.before_install() {
            self.host.install_failed();
            self.publish(|s| {
                s.status = "ready".into();
                s.message = "Could not save pending changes. Please try again.".into();
            });
            return Err(error);
        }
        if self.host.launch_installer(&installer, relaunch).is_err() {
            return Err(self.fail(UpdateError::Network).message);
        }
        Ok(self.snapshot())
    }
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
    fn built_in_key_parses() {
        built_in_key();
    }

    #[test]
    fn payload_matches_json_stringify() {
        let release = Release { version: "1.2.3".into(), file: "Still-Notes-Setup-1.2.3.exe".into(), sha512: sha() };
        assert_eq!(String::from_utf8(signing_payload(&release)).unwrap(), format!("{{\"app\":\"com.still.notes\",\"version\":\"1.2.3\",\"file\":\"Still-Notes-Setup-1.2.3.exe\",\"sha512\":\"{}\"}}", sha()));
    }

    #[test]
    fn release_details_rejects_unexpected_metadata() {
        assert!(release_details(&info("2.0.0", &sha())).is_ok());
        assert!(release_details(&info("2.0.0-beta.1", &sha())).is_err());
        assert!(release_details(&info("02.0.0", &sha())).is_err());
        assert!(release_details(&info("2.0.0", "short")).is_err());
        assert!(release_details(&json!({"version":"2.0.0","files":[{"url":"Other.exe","sha512":sha()}]})).is_err());
        let duplicate = json!({"version":"2.0.0","files":[{"url":"Still-Notes-Setup-2.0.0.exe","sha512":sha()},{"url":"Still-Notes-Setup-2.0.0.exe","sha512":sha()}]});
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
