//! Still Notes: the Tauri host. The window talks to it through one command,
//! `call(name, args)`, which keeps the request names and `{ok, value | error}`
//! replies the renderer has always used.

mod paths;
mod search;
mod session;
mod storage;
#[cfg(windows)]
mod installation;
mod updates;
#[cfg(windows)]
mod windows_accent;

use paths::{basename, dirname, ends_with_md, is_absolute, join, remap, valid_name, within_prefix, SEP};
use serde_json::{json, Map, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use storage::{hash, RealIo};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use updates::{Action, Feed, Host, Preferences, UpdateState, Updates};

const MAX_NOTE: u64 = 8 * 1024 * 1024;
const MAX_IMAGE: u64 = 20 * 1024 * 1024;
const DEFAULT_SEED: &str = "#56707a";
const PALETTE_STYLES: [&str; 8] = ["tonalSpot", "vibrant", "expressive", "rainbow", "fruitSalad", "monochrome", "neutral", "content"];
const ICON_CATALOG: &str = include_str!("../../src/icon-catalog.json");

type Result<T> = std::result::Result<T, String>;

fn io_error(error: std::io::Error) -> String {
    match error.kind() {
        ErrorKind::NotFound => "This item no longer exists. Refresh the sidebar and try again.".into(),
        ErrorKind::PermissionDenied => "Still Notes does not have permission to change this item.".into(),
        _ => error.to_string(),
    }
}

struct Core {
    data: PathBuf,
    settings: Map<String, Value>,
    root: String,
    revisions: HashMap<String, String>,
    /// The settings as last written, so a save that changes nothing skips the disk.
    written: RefCell<Vec<u8>>,
}

impl Core {
    fn settings_file(&self) -> PathBuf {
        self.data.join("settings.json")
    }

    fn save(&self) -> Result<()> {
        std::fs::create_dir_all(&self.data).map_err(io_error)?;
        let bytes = serde_json::to_vec(&self.settings).map_err(|e| format!("Could not encode settings: {e}"))?;
        if *self.written.borrow() == bytes && self.settings_file().is_file() {
            return Ok(());
        }
        let temp = self.data.join(format!("settings.json.{}.tmp", uuid::Uuid::new_v4()));
        let result = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .and_then(|mut f| {
                std::io::Write::write_all(&mut f, &bytes)?;
                // Without this, a power cut after the rename can leave an empty file.
                f.sync_all()
            })
            .and_then(|_| std::fs::rename(&temp, self.settings_file()));
        let _ = std::fs::remove_file(&temp);
        result.map_err(|e| format!("Could not save settings: {e}"))?;
        self.written.replace(bytes);
        Ok(())
    }

    /// For requests whose real work is already done on disk. Reporting a settings
    /// problem as their failure would leave the window showing the old path.
    fn save_quietly(&self) {
        if let Err(error) = self.save() {
            eprintln!("{error}");
        }
    }

    /// Open notes stay saveable when they, or anything else, are renamed or moved.
    fn migrate_revisions(&mut self, old: &str, next: &str) {
        self.revisions = std::mem::take(&mut self.revisions).into_iter().map(|(p, r)| (remap(&p, old, next), r)).collect();
    }

    fn str_setting(&self, key: &str) -> String {
        self.settings.get(key).and_then(Value::as_str).unwrap_or("").to_string()
    }

    fn repositories(&self) -> Vec<String> {
        self.settings.get("repositories").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
    }

    fn remember_root(&mut self) {
        let mut repositories = self.repositories();
        if !self.root.is_empty() && !repositories.iter().any(|p| p.to_lowercase() == self.root.to_lowercase()) {
            repositories.push(self.root.clone());
        }
        self.settings.insert("repositories".into(), json!(repositories));
    }

    /// Per-notebook metadata, keyed by the SHA-256 of the lower-cased folder path.
    fn meta(&mut self) -> &mut Map<String, Value> {
        let key = hash(&self.root.to_lowercase());
        let workspaces = self.settings.entry("workspaces").or_insert_with(|| json!({}));
        if !workspaces.is_object() {
            *workspaces = json!({});
        }
        let meta = workspaces.as_object_mut().unwrap().entry(key).or_insert_with(|| json!({"icons": [], "orders": [], "pins": []}));
        if !meta.is_object() {
            *meta = json!({"icons": [], "orders": [], "pins": []});
        }
        let meta = meta.as_object_mut().unwrap();
        for key in ["icons", "orders", "pins"] {
            if !meta.get(key).is_some_and(Value::is_array) {
                meta.insert(key.into(), json!([]));
            }
        }
        meta
    }

    fn pairs(&mut self, key: &str) -> Vec<(String, Value)> {
        self.meta()[key].as_array().unwrap().iter().filter_map(|pair| Some((pair.get(0)?.as_str()?.to_string(), pair.get(1)?.clone()))).collect()
    }

    fn set_pairs(&mut self, key: &str, pairs: Vec<(String, Value)>) {
        self.meta().insert(key.into(), Value::from(pairs.into_iter().map(|(p, v)| json!([p, v])).collect::<Vec<_>>()));
    }

    fn pins(&mut self) -> Vec<String> {
        self.meta()["pins"].as_array().unwrap().iter().filter_map(|p| p.as_str().map(String::from)).collect()
    }

    fn order_ranks(&mut self, dir: &str) -> HashMap<&str, usize> {
        let order = self.meta()["orders"]
            .as_array()
            .unwrap()
            .iter()
            .rev()
            .find(|pair| pair.get(0).and_then(Value::as_str) == Some(dir))
            .and_then(|pair| pair.get(1)?.as_array());
        let mut ranks = HashMap::new();
        if let Some(items) = order {
            for (rank, path) in items.iter().filter_map(Value::as_str).enumerate() {
                ranks.entry(path).or_insert(rank);
            }
        }
        ranks
    }

    fn migrate_meta(&mut self, old: &str, next: &str) {
        let icons = self.pairs("icons").into_iter().map(|(p, i)| (remap(&p, old, next), i)).collect();
        self.set_pairs("icons", icons);
        let orders = self
            .pairs("orders")
            .into_iter()
            .map(|(p, items)| {
                let items: Vec<Value> = items.as_array().map(|a| a.iter().filter_map(|v| v.as_str()).map(|v| Value::from(remap(v, old, next))).collect()).unwrap_or_default();
                (remap(&p, old, next), Value::from(items))
            })
            .collect();
        self.set_pairs("orders", orders);
        let pins = self.pins().into_iter().map(|p| Value::from(remap(&p, old, next))).collect::<Vec<_>>();
        self.meta().insert("pins".into(), Value::from(pins));
        let last = self.str_setting("last");
        if !last.is_empty() {
            self.settings.insert("last".into(), json!(remap(&last, old, next)));
        }
        let meta = self.meta();
        if let Some(last) = meta.get("last").and_then(Value::as_str).filter(|l| !l.is_empty()).map(String::from) {
            meta.insert("last".into(), json!(remap(&last, old, next)));
        }
        if let Some(state) = meta.get("session").and_then(|s| session::remap_workspace_state(s, old, next)) {
            meta.insert("session".into(), state);
        }
    }

    fn root_path(&self) -> PathBuf {
        PathBuf::from(&self.root)
    }

    /// Resolves a notebook-relative path, refusing anything outside the notebook,
    /// including links that lead elsewhere.
    fn safe(&self, relative: &str, exists: bool) -> Result<PathBuf> {
        if self.root.is_empty() || is_absolute(relative) {
            return Err("Choose a notes folder first.".into());
        }
        let normalized = join(&[relative]);
        if normalized == ".." || normalized.starts_with("..\\") || normalized.contains(':') {
            return Err("This path is outside your notes folder.".into());
        }
        let root = self.root_path();
        let target = if normalized.is_empty() { root.clone() } else { root.join(&normalized) };
        let check = if exists { target.clone() } else { target.parent().map(Path::to_path_buf).unwrap_or(root.clone()) };
        let real = paths::realpath(&check).map_err(io_error)?;
        if !paths::is_within(&root, &real) {
            return Err("Linked folders outside your notes folder are not supported.".into());
        }
        Ok(target)
    }

    fn scan(&mut self, dir: &str) -> Result<Vec<Value>> {
        let folder = self.safe(dir, true)?;
        // Recovery is retried on every scan. A problem with it must not hide the notes.
        if let Err(error) = storage::recover_interrupted_saves(&folder, &RealIo) {
            eprintln!("Could not check interrupted saves in {}: {error}", folder.display());
        }
        let mut result: Vec<(Value, String, bool)> = Vec::new();
        for entry in std::fs::read_dir(&folder).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };
            if name.starts_with('.') || kind.is_symlink() {
                continue;
            }
            let rel = join(&[dir, &name]);
            if kind.is_dir() {
                // A protected folder, or one removed during the scan, shows as empty
                // instead of keeping the whole notebook from opening.
                let children = self.scan(&rel).unwrap_or_default();
                result.push((json!({"name": name, "path": rel, "type": "folder", "children": children}), name, true));
            } else if kind.is_file() && ends_with_md(&name) {
                let stem = name[..name.len() - 3].to_string();
                result.push((json!({"name": stem, "path": rel, "type": "note"}), stem, false));
            }
        }
        let order = self.order_ranks(dir);
        let rank = |p: &str| order.get(p).copied().unwrap_or(usize::MAX);
        result.sort_by(|a, b| {
            rank(a.0["path"].as_str().unwrap())
                .cmp(&rank(b.0["path"].as_str().unwrap()))
                .then(b.2.cmp(&a.2))
                .then_with(|| natural_cmp(&a.1, &b.1))
        });
        Ok(result.into_iter().map(|(v, _, _)| v).collect())
    }

    fn snapshot(&mut self) -> Result<Value> {
        let tree = if self.root.is_empty() { vec![] } else { self.scan("")? };
        let (session, icons, pins) = if self.root.is_empty() {
            (Value::Null, json!({}), json!([]))
        } else {
            let session = self.meta().get("session").and_then(session::normalize_workspace_state).unwrap_or(Value::Null);
            let icons: Map<String, Value> = self.pairs("icons").into_iter().collect();
            (session, Value::Object(icons), json!(self.pins()))
        };
        Ok(json!({
            "root": self.root,
            "repositories": self.repositories(),
            "name": if self.root.is_empty() { String::new() } else { Path::new(&self.root).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| self.root.clone()) },
            "tree": tree,
            "last": self.str_setting("last"),
            "mode": if self.str_setting("mode") == "preview" { "preview" } else { "edit" },
            "sidebarWidth": self.settings.get("sidebarWidth").and_then(Value::as_f64).filter(|w| *w > 0.0).unwrap_or(280.0),
            "browseOpen": self.settings.get("browseOpen") == Some(&json!(true)),
            "appearance": normalize_appearance(self.settings.get("appearance")),
            "accentColor": accent_color(),
            "session": session,
            "icons": icons,
            "pins": pins,
        }))
    }

    fn activate_root(&mut self, next: &Path) -> Result<Value> {
        let resolved = paths::realpath(next).map_err(|_| "This notes folder is unavailable.".to_string())?;
        if !resolved.is_dir() {
            return Err("This notes folder is unavailable.".into());
        }
        if !self.root.is_empty() {
            let last = self.str_setting("last");
            self.meta().insert("last".into(), json!(last));
        }
        let previous = (self.root.clone(), self.str_setting("last"));
        self.root = resolved.to_string_lossy().into_owned();
        self.settings.insert("root".into(), json!(self.root));
        let last = self.meta().get("last").and_then(Value::as_str).unwrap_or("").to_string();
        self.settings.insert("last".into(), json!(last));
        let result = self.snapshot().and_then(|snapshot| {
            self.remember_root();
            self.save()?;
            Ok(snapshot)
        });
        match result {
            Ok(mut snapshot) => {
                self.revisions.clear();
                snapshot["repositories"] = json!(self.repositories());
                Ok(snapshot)
            }
            Err(error) => {
                self.root = previous.0;
                self.settings.insert("root".into(), json!(self.root));
                self.settings.insert("last".into(), json!(previous.1));
                Err(error)
            }
        }
    }

    fn move_item(&mut self, rel: &str, parent: &str) -> Result<String> {
        let old = self.safe(rel, true)?;
        let next = join(&[parent, &basename(rel)]);
        if next == rel {
            return Ok(next);
        }
        if next.to_lowercase().starts_with(&format!("{}{SEP}", rel.to_lowercase())) {
            return Err("A folder cannot be moved inside itself.".into());
        }
        let dest = self.safe(&next, false)?;
        if std::fs::symlink_metadata(&dest).is_ok() {
            return Err("An item with that name already exists here.".into());
        }
        std::fs::rename(&old, &dest).map_err(io_error)?;
        self.migrate_meta(rel, &next);
        self.migrate_revisions(rel, &next);
        self.save_quietly();
        Ok(next)
    }

    fn prune(&mut self, rel: &str) {
        let keep = |p: &str| !within_prefix(p, rel);
        let icons = self.pairs("icons").into_iter().filter(|(p, _)| keep(p)).collect();
        self.set_pairs("icons", icons);
        let orders = self
            .pairs("orders")
            .into_iter()
            .filter(|(p, _)| keep(p))
            .map(|(p, items)| (p, Value::from(items.as_array().map(|a| a.iter().filter(|v| v.as_str().is_some_and(keep)).cloned().collect::<Vec<_>>()).unwrap_or_default())))
            .collect();
        self.set_pairs("orders", orders);
        let pins = self.pins().into_iter().filter(|p| keep(p)).map(Value::from).collect::<Vec<_>>();
        self.meta().insert("pins".into(), Value::from(pins));
        let meta = self.meta();
        if let Some(state) = meta.get("session").and_then(|s| session::remove_workspace_paths(s, rel)) {
            meta.insert("session".into(), state);
        }
        if meta.get("last").and_then(Value::as_str).is_some_and(|l| !l.is_empty() && !keep(l)) {
            meta.insert("last".into(), json!(""));
        }
        let last = self.str_setting("last");
        if !last.is_empty() && !keep(&last) {
            self.settings.insert("last".into(), json!(""));
        }
    }
}

/// Like `localeCompare(…, {numeric: true})` for file names: case-insensitive,
/// with runs of digits compared by value.
fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    fn chunks(s: &str) -> Vec<(bool, String)> {
        let mut out: Vec<(bool, String)> = Vec::new();
        for c in s.chars() {
            let digit = c.is_ascii_digit();
            match out.last_mut() {
                Some((d, text)) if *d == digit => text.push(c),
                _ => out.push((digit, c.to_string())),
            }
        }
        out
    }
    let (left, right) = (chunks(a), chunks(b));
    for (x, y) in left.iter().zip(right.iter()) {
        let ordering = match (x.0, y.0) {
            (true, true) => {
                let (tx, ty) = (x.1.trim_start_matches('0'), y.1.trim_start_matches('0'));
                tx.len().cmp(&ty.len()).then_with(|| tx.cmp(ty))
            }
            _ => x.1.to_lowercase().cmp(&y.1.to_lowercase()),
        };
        if ordering.is_ne() {
            return ordering;
        }
    }
    left.len().cmp(&right.len()).then_with(|| b.cmp(a))
}

fn normalize_appearance(value: Option<&Value>) -> Value {
    let value = value.unwrap_or(&Value::Null);
    let mode = value["mode"].as_str().filter(|m| matches!(*m, "system" | "light" | "dark")).unwrap_or("dark");
    let seed = match value["seed"].as_str() {
        Some(s) if s == "accent" || (s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())) => s.to_lowercase(),
        _ => DEFAULT_SEED.into(),
    };
    let style = value["style"].as_str().filter(|s| PALETTE_STYLES.contains(s)).unwrap_or("tonalSpot");
    json!({"mode": mode, "seed": seed, "style": style, "pureBlack": value["pureBlack"] == json!(true)})
}

fn accent_color() -> String {
    #[cfg(windows)]
    {
        windows_accent::accent().unwrap_or_default()
    }
    #[cfg(not(windows))]
    {
        String::new()
    }
}

fn theme_for(mode: &str) -> Option<tauri::Theme> {
    match mode {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    }
}

/// Asks Windows directly. Tauri's own flag is updated after the window has already
/// moved, so for a moment a maximized window would pass for one at its normal size.
fn is_zoomed(win: &WebviewWindow) -> bool {
    win.hwnd().is_ok_and(|hwnd| unsafe { windows::Win32::UI::WindowsAndMessaging::IsZoomed(windows::Win32::Foundation::HWND(hwnd.0)) }.as_bool())
}

struct Shared {
    app: AppHandle,
    core: Mutex<Core>,
    updates: OnceLock<Updates>,
    closing: AtomicBool,
    shown: AtomicBool,
    window_saves: AtomicU64,
    window_save_waiting: AtomicBool,
    maximized: AtomicBool,
    /// The latest restore-down bounds, recorded on every move or resize while the
    /// window is neither maximized nor minimized. Saving to disk is debounced, so
    /// without this a quick maximize would keep older bounds.
    normal_bounds: Mutex<Option<Value>>,
}

impl Shared {
    fn window(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window("main")
    }

    fn updates(&self) -> &Updates {
        self.updates.get().expect("updater ready")
    }

    /// Window bounds in device-independent pixels, as Electron saved them.
    fn capture_window_state(&self, core: &mut Core) {
        let Some(win) = self.window() else { return };
        let mut state = core.settings.get("window").cloned().filter(Value::is_object).unwrap_or_else(|| json!({}));
        if win.is_minimized().unwrap_or(true) {
            // Bounds can't be read while minimized, but the maximized state is
            // tracked on every resize, so a quick minimize doesn't lose it.
            state["maximized"] = json!(self.maximized.load(Ordering::SeqCst));
            core.settings.insert("window".into(), state);
            return;
        }
        let maximized = is_zoomed(&win);
        if !maximized {
            self.record_normal_bounds(&win);
        }
        if let Some(bounds) = self.normal_bounds.lock().unwrap().clone() {
            state["bounds"] = bounds;
        }
        state["maximized"] = json!(maximized);
        core.settings.insert("window".into(), state);
    }

    /// Remembers the window's current bounds as its restore-down bounds.
    fn record_normal_bounds(&self, win: &WebviewWindow) {
        if let (Ok(position), Ok(size), Ok(scale)) = (win.outer_position(), win.inner_size(), win.scale_factor()) {
            // The window may have been maximized or minimized while it was measured.
            if is_zoomed(win) || win.is_minimized().unwrap_or(true) {
                return;
            }
            *self.normal_bounds.lock().unwrap() = Some(json!({
                "x": (position.x as f64 / scale).round() as i64,
                "y": (position.y as f64 / scale).round() as i64,
                "width": (size.width as f64 / scale).round() as i64,
                "height": (size.height as f64 / scale).round() as i64,
            }));
        }
    }

    fn queue_window_save(self: &Arc<Self>) {
        if self.closing.load(Ordering::SeqCst) {
            return;
        }
        self.window_saves.fetch_add(1, Ordering::SeqCst);
        // Dragging a window reports every step. One waiting thread covers them all.
        if self.window_save_waiting.swap(true, Ordering::SeqCst) {
            return;
        }
        let shared = self.clone();
        std::thread::spawn(move || {
            loop {
                let generation = shared.window_saves.load(Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(250));
                if shared.closing.load(Ordering::SeqCst) {
                    shared.window_save_waiting.store(false, Ordering::SeqCst);
                    return;
                }
                if shared.window_saves.load(Ordering::SeqCst) != generation {
                    continue;
                }
                shared.window_save_waiting.store(false, Ordering::SeqCst);
                // A step reported just before the flag cleared still needs this thread.
                if shared.window_saves.load(Ordering::SeqCst) == generation || shared.window_save_waiting.swap(true, Ordering::SeqCst) {
                    break;
                }
            }
            let mut core = shared.core.lock().unwrap();
            shared.capture_window_state(&mut core);
            if let Err(error) = core.save() {
                eprintln!("Could not save window state: {error}");
            }
        });
    }

    fn persist_window_state(&self) -> Result<()> {
        self.window_saves.fetch_add(1, Ordering::SeqCst);
        let mut core = self.core.lock().unwrap();
        self.capture_window_state(&mut core);
        core.save()
    }

    fn show_window(&self) {
        if self.shown.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Some(win) = self.window() {
            let maximized = self.core.lock().unwrap().settings.get("window").is_some_and(|w| w["maximized"] == json!(true));
            let _ = win.show();
            if maximized {
                let _ = win.maximize();
            }
            let _ = win.set_focus();
        }
    }

    fn finish_close(&self) {
        self.closing.store(true, Ordering::SeqCst);
        self.updates().stop();
        if let Some(win) = self.window() {
            let _ = win.destroy();
        }
    }
}

struct AppHost(Arc<OnceLock<Arc<Shared>>>);

impl Host for AppHost {
    fn notify(&self, state: &UpdateState) {
        if let Some(shared) = self.0.get() {
            let _ = shared.app.emit_to("main", "update-state", state);
        }
    }
    fn save_preferences(&self, prefs: &Preferences) -> Result<()> {
        let shared = self.0.get().ok_or("Not ready.")?;
        let mut core = shared.core.lock().unwrap();
        let previous = core.settings.insert("updatePreferences".into(), json!(prefs));
        if let Err(error) = core.save() {
            if let Some(value) = previous {
                core.settings.insert("updatePreferences".into(), value);
            } else {
                core.settings.remove("updatePreferences");
            }
            return Err(error);
        }
        Ok(())
    }
    fn before_install(&self) -> Result<()> {
        if !disabled_reason().is_empty() {
            return Err("The Windows installation has changed. Reopen the installed copy of Still Notes.".into());
        }
        let shared = self.0.get().ok_or("Not ready.")?;
        shared.persist_window_state()?;
        shared.closing.store(true, Ordering::SeqCst);
        Ok(())
    }
    fn install_failed(&self) {
        if let Some(shared) = self.0.get() {
            shared.closing.store(false, Ordering::SeqCst);
        }
    }
    fn launch_installer(&self, installer: &Path, relaunch: bool) -> Result<()> {
        let shared = self.0.get().ok_or("Not ready.")?;
        #[cfg(feature = "test-hooks")]
        if let Ok(log) = std::env::var("STILL_TEST_INSTALL_LOG") {
            let core = shared.core.lock().unwrap();
            let note = std::fs::read_to_string(Path::new(&core.root).join("Test.md")).unwrap_or_default();
            let record = json!({"installer": installer, "relaunch": relaunch, "settings": Value::Object(core.settings.clone()), "note": note});
            std::fs::write(log, record.to_string()).map_err(|e| e.to_string())?;
            drop(core);
            shared.finish_close();
            shared.app.exit(0);
            return Ok(());
        }
        let mut command = std::process::Command::new(installer);
        // Silent NSIS install into the existing folder; /R starts the app afterwards.
        command.arg("/S").arg("/UPDATE");
        if relaunch {
            command.arg("/R");
        }
        command.spawn().map_err(|e| e.to_string())?;
        shared.finish_close();
        shared.app.exit(0);
        Ok(())
    }
}

fn arg(args: &[Value], index: usize) -> &Value {
    args.get(index).unwrap_or(&Value::Null)
}

fn arg_str(args: &[Value], index: usize) -> Result<String> {
    match arg(args, index) {
        Value::String(s) => Ok(s.clone()),
        Value::Null => Ok(String::new()),
        _ => Err("Invalid request.".into()),
    }
}

fn icon_catalog() -> Vec<String> {
    serde_json::from_str(ICON_CATALOG).unwrap_or_default()
}

fn dispatch(shared: &Arc<Shared>, name: &str, args: &[Value]) -> Result<Value> {
    match name {
        "update-state" => return Ok(json!(shared.updates().snapshot())),
        "resume-updates" => {
            shared.updates().resume();
            return Ok(Value::Null);
        }
        "update-preference" => {
            let enabled = arg(args, 1).as_bool().ok_or("Invalid update preference.")?;
            return shared.updates().set_preference(&arg_str(args, 0)?, enabled).map(|s| json!(s));
        }
        "install-update" => return shared.updates().install(true).map(|s| json!(s)),
        "window-state" => return Ok(json!({"maximized": shared.window().is_some_and(|w| is_zoomed(&w))})),
        "window" => {
            let win = shared.window().ok_or("No window.")?;
            match arg(args, 0).as_str() {
                Some("minimize") => win.minimize().map_err(|e| e.to_string())?,
                Some("maximize") => {
                    if win.is_maximized().unwrap_or(false) {
                        win.unmaximize().map_err(|e| e.to_string())?
                    } else {
                        win.maximize().map_err(|e| e.to_string())?
                    }
                }
                Some("close") => win.close().map_err(|e| e.to_string())?,
                _ => {}
            }
            return Ok(Value::Null);
        }
        "external" => {
            if let Some(url) = arg(args, 0).as_str().filter(|u| {
                u.len() > 8 && u.split_once("://").is_some_and(|(scheme, _)| scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https"))
            }) {
                open::that_detached(url).map_err(|e| e.to_string())?;
            }
            return Ok(Value::Null);
        }
        "ready-close" => {
            if !shared.updates().install(false)? {
                // Notes are saved by now. Losing the window position is better than
                // a window that cannot be closed.
                if let Err(error) = shared.persist_window_state() {
                    eprintln!("{error}");
                }
                shared.finish_close();
            }
            return Ok(Value::Null);
        }
        "image" => {
            let rel = arg_str(args, 0)?;
            let kind = match rel.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
                "png" => "png",
                "jpg" | "jpeg" => "jpeg",
                "gif" => "gif",
                "webp" => "webp",
                "avif" => "avif",
                "bmp" => "bmp",
                // Loaded through <img>, where an SVG cannot run scripts.
                "svg" => "svg+xml",
                _ => return Err("This image type is not supported.".into()),
            };
            let file = shared.core.lock().unwrap().safe(&rel, true)?;
            if std::fs::metadata(&file).map_err(io_error)?.len() > MAX_IMAGE {
                return Err("This image is larger than 20 MB.".into());
            }
            use base64::Engine;
            let data = base64::engine::general_purpose::STANDARD.encode(std::fs::read(&file).map_err(io_error)?);
            return Ok(Value::String(format!("data:image/{kind};base64,{data}")));
        }
        // The note as it is on disk now. Unlike "read", this doesn't make that version
        // the one a save may replace, so comparing can't lead to an overwrite.
        "peek" => {
            let rel = arg_str(args, 0)?;
            if !ends_with_md(&rel) {
                return Err("Only Markdown notes can be opened.".into());
            }
            let file = shared.core.lock().unwrap().safe(&rel, true)?;
            if std::fs::metadata(&file).map_err(io_error)?.len() > MAX_NOTE {
                return Err("This note is larger than the 8 MB editing limit.".into());
            }
            return storage::read_text(&RealIo, &file).map(Value::String).map_err(io_error);
        }
        "home-notes" => {
            // Home uses only the open notebook, with its own reading budget.
            let root = shared.core.lock().unwrap().root_path();
            if root.as_os_str().is_empty() {
                return Ok(json!([]));
            }
            return Ok(Value::Array(search::collect_home(&root, arg(args, 0))));
        }
        "search-index" => {
            // Read the list under the lock, then the files without it.
            let notebooks: Vec<(String, bool, Value)> = {
                let core = shared.core.lock().unwrap();
                let root = core.root.to_lowercase();
                let workspaces = core.settings.get("workspaces").unwrap_or(&Value::Null);
                let mut folders = core.repositories();
                if !root.is_empty() && !folders.iter().any(|f| f.to_lowercase() == root) {
                    folders.push(core.root.clone());
                }
                folders
                    .into_iter()
                    .map(|folder| {
                        let icons: Map<String, Value> = workspaces[hash(&folder.to_lowercase())]["icons"]
                            .as_array()
                            .map(|pairs| pairs.iter().filter_map(|p| Some((p.get(0)?.as_str()?.to_string(), p.get(1)?.clone()))).collect())
                            .unwrap_or_default();
                        let current = !root.is_empty() && folder.to_lowercase() == root;
                        (folder, current, Value::Object(icons))
                    })
                    .collect()
            };
            let mut budget = search::Budget::default();
            let mut result = Vec::new();
            for (folder, current, icons) in notebooks {
                let path = Path::new(&folder);
                let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| folder.clone());
                let notes = search::collect(path, &mut budget);
                let mut book = json!({"root": folder, "name": name, "current": current, "available": path.is_dir()});
                book["icons"] = icons;
                book["notes"] = Value::Array(notes);
                result.push(book);
            }
            return Ok(Value::Array(result));
        }
        "choose" => {
            let mut dialog = shared.app.dialog().file().set_title("Open a notes folder");
            if let Some(win) = shared.window() {
                dialog = dialog.set_parent(&win);
            }
            let Some(folder) = dialog.blocking_pick_folder() else { return Ok(Value::Null) };
            let folder = folder.into_path().map_err(|e| e.to_string())?;
            return shared.core.lock().unwrap().activate_root(&folder);
        }
        _ => {}
    }

    let mut core = shared.core.lock().unwrap();
    match name {
        "init" => {
            let snapshot = core.snapshot();
            drop(core);
            shared.show_window();
            snapshot
        }
        "switch-repository" => {
            let next = arg_str(args, 0)?;
            if !core.repositories().contains(&next) {
                return Err("Choose a saved notes folder.".into());
            }
            core.activate_root(Path::new(&next))
        }
        "remove-repository" => {
            let folder = arg_str(args, 0)?;
            if !core.repositories().contains(&folder) {
                return Err("Choose a saved notes folder.".into());
            }
            let active = if core.root.is_empty() { core.str_setting("root") } else { core.root.clone() };
            let closed = active.to_lowercase() == folder.to_lowercase();
            let previous = core.settings.clone();
            let previous_root = core.root.clone();
            if closed {
                if !core.root.is_empty() {
                    let last = core.str_setting("last");
                    core.meta().insert("last".into(), json!(last));
                }
                core.root.clear();
                core.settings.insert("root".into(), json!(""));
                core.settings.insert("last".into(), json!(""));
            }
            let repositories: Vec<String> = core.repositories().into_iter().filter(|r| *r != folder).collect();
            core.settings.insert("repositories".into(), json!(repositories));
            if let Err(error) = core.save() {
                core.settings = previous;
                core.root = previous_root;
                return Err(error);
            }
            if closed {
                core.revisions.clear();
            }
            Ok(json!({"repositories": core.repositories(), "closed": closed}))
        }
        "read" => {
            let rel = arg_str(args, 0)?;
            if !ends_with_md(&rel) {
                return Err("Only Markdown notes can be opened.".into());
            }
            let file = core.safe(&rel, true)?;
            if std::fs::metadata(&file).map_err(io_error)?.len() > MAX_NOTE {
                return Err("This note is larger than the 8 MB editing limit.".into());
            }
            let content = storage::read_text(&RealIo, &file).map_err(io_error)?;
            core.revisions.insert(rel.clone(), hash(&content));
            core.settings.insert("last".into(), json!(rel));
            core.save_quietly();
            Ok(Value::String(content))
        }
        "write" => {
            let rel = arg_str(args, 0)?;
            let content = arg(args, 1).as_str().ok_or("Open this note before saving it.")?;
            let Some(revision) = core.revisions.get(&rel).cloned().filter(|_| content.len() as u64 <= MAX_NOTE) else {
                return Err("Open this note before saving it.".into());
            };
            let file = core.safe(&rel, true)?;
            storage::save_note(&file, content, &revision, &RealIo)?;
            core.revisions.insert(rel, hash(content));
            Ok(json!(true))
        }
        "create" => {
            let parent = arg_str(args, 0)?;
            let kind = arg_str(args, 2)?;
            if kind != "note" && kind != "folder" {
                return Err("Invalid item type.".into());
            }
            let mut name = valid_name(&arg_str(args, 1)?)?;
            if kind == "note" && !ends_with_md(&name) {
                name.push_str(".md");
            }
            let rel = join(&[&parent, &name]);
            let file = core.safe(&rel, false)?;
            let created = if kind == "folder" { std::fs::create_dir(&file) } else { std::fs::OpenOptions::new().write(true).create_new(true).open(&file).map(|_| ()) };
            if let Err(error) = created {
                return Err(match error.kind() {
                    ErrorKind::AlreadyExists => "That name is already used in this folder. Choose a different name.".into(),
                    ErrorKind::PermissionDenied => "This folder is read-only. Open a folder you can write to.".into(),
                    _ => io_error(error),
                });
            }
            Ok(json!({"path": rel, "tree": core.scan("")?}))
        }
        "rename" => {
            let rel = arg_str(args, 0)?;
            let old = core.safe(&rel, true)?;
            let is_file = std::fs::metadata(&old).map_err(io_error)?.is_file();
            let mut name = valid_name(&arg_str(args, 1)?)?;
            if is_file && !ends_with_md(&name) {
                name.push_str(".md");
            }
            let next = join(&[&dirname(&rel), &name]);
            if next == rel {
                return Ok(json!(next));
            }
            let dest = core.safe(&next, false)?;
            if old.to_string_lossy().to_lowercase() == dest.to_string_lossy().to_lowercase() {
                // A case-only rename on a case-insensitive drive goes through a temporary name.
                let temp = PathBuf::from(format!("{}.still-{}.tmp", old.display(), uuid::Uuid::new_v4()));
                std::fs::rename(&old, &temp).map_err(io_error)?;
                if let Err(error) = std::fs::rename(&temp, &dest) {
                    let _ = std::fs::rename(&temp, &old);
                    return Err(io_error(error));
                }
            } else {
                if std::fs::symlink_metadata(&dest).is_ok() {
                    return Err("An item with that name already exists.".into());
                }
                std::fs::rename(&old, &dest).map_err(io_error)?;
            }
            core.migrate_meta(&rel, &next);
            core.migrate_revisions(&rel, &next);
            core.save_quietly();
            Ok(json!(next))
        }
        "move" => {
            let (rel, parent) = (arg_str(args, 0)?, arg_str(args, 1)?);
            core.move_item(&rel, &parent).map(Value::from)
        }
        "place" => {
            let (rel, parent, anchor) = (arg_str(args, 0)?, arg_str(args, 1)?, arg_str(args, 2)?);
            let position = match arg(args, 3) {
                Value::Null => "after".to_string(),
                Value::String(s) if s == "before" || s == "after" => s.clone(),
                _ => return Err("Invalid drop position.".into()),
            };
            core.safe(&parent, true)?;
            let parent_dir = if parent.is_empty() { ".".to_string() } else { parent.clone() };
            if !anchor.is_empty() && dirname(&anchor) != parent_dir {
                return Err("Invalid drop target.".into());
            }
            let initial: Vec<String> = core.scan(&parent)?.iter().map(|n| n["path"].as_str().unwrap().to_string()).collect();
            if !anchor.is_empty() && !initial.contains(&anchor) {
                return Err("The drop target no longer exists.".into());
            }
            if anchor == rel && dirname(&rel) == parent_dir {
                return Ok(json!({"path": rel, "tree": core.scan("")?}));
            }
            let next = core.move_item(&rel, &parent)?;
            let mut items: Vec<String> = initial.into_iter().filter(|p| *p != rel && *p != next).collect();
            let at = if anchor.is_empty() { None } else { items.iter().position(|p| *p == anchor) };
            let index = match at {
                Some(i) => i + usize::from(position == "after"),
                None => items.len(),
            };
            items.insert(index, next.clone());
            let mut orders: Vec<(String, Value)> = core.pairs("orders").into_iter().filter(|(p, _)| *p != parent).collect();
            let existing = core.pairs("orders").iter().position(|(p, _)| *p == parent);
            match existing {
                Some(i) => orders.insert(i.min(orders.len()), (parent.clone(), json!(items))),
                None => orders.push((parent.clone(), json!(items))),
            }
            core.set_pairs("orders", orders);
            core.save_quietly();
            Ok(json!({"path": next, "tree": core.scan("")?}))
        }
        "set-icon" => {
            let rel = arg_str(args, 0)?;
            let file = core.safe(&rel, true)?;
            if !std::fs::metadata(&file).map_err(io_error)?.is_file() || !ends_with_md(&rel) {
                return Err("Only note icons can be changed.".into());
            }
            let id = match arg(args, 1) {
                Value::Null => None,
                Value::String(id) if icon_catalog().contains(id) => Some(id.clone()),
                _ => return Err("Unknown icon.".into()),
            };
            let mut icons = core.pairs("icons");
            match id {
                None => icons.retain(|(p, _)| *p != rel),
                Some(id) => match icons.iter_mut().find(|(p, _)| *p == rel) {
                    Some(entry) => entry.1 = json!(id),
                    None => icons.push((rel, json!(id))),
                },
            }
            core.set_pairs("icons", icons.clone());
            core.save()?;
            Ok(Value::Object(icons.into_iter().collect()))
        }
        "set-pins" => {
            let items = arg(args, 0).as_array().ok_or("Invalid request.")?;
            let existing = core.pins();
            let mut pins: Vec<String> = Vec::new();
            for item in items.iter().take(24) {
                let rel = item.as_str().ok_or("Invalid request.")?.to_string();
                // Another program can delete a pinned note. Drop that pin; it must
                // not block every later change to the list.
                if existing.contains(&rel) && matches!(core.root_path().join(&rel).try_exists(), Ok(false)) {
                    continue;
                }
                let file = core.safe(&rel, true)?;
                if !ends_with_md(&rel) || !std::fs::metadata(&file).map_err(io_error)?.is_file() {
                    return Err("Only notes can be pinned.".into());
                }
                if !pins.contains(&rel) {
                    pins.push(rel);
                }
            }
            core.meta().insert("pins".into(), json!(pins));
            core.save()?;
            Ok(json!(pins))
        }
        "import" => {
            let parent = arg_str(args, 1)?;
            let files = arg(args, 0).as_array().ok_or("Drop up to 100 Markdown files at a time.")?;
            if files.len() > 100 {
                return Err("Drop up to 100 Markdown files at a time.".into());
            }
            core.safe(&parent, true)?;
            let mut decoded = Vec::new();
            for file in files {
                let name = file["name"].as_str().filter(|n| ends_with_md(n) && !n.contains(['\\', '/'])).ok_or("Only Markdown (.md) files can be imported.")?;
                valid_name(name)?;
                use base64::Engine;
                let bytes = file["data"].as_str().and_then(|d| base64::engine::general_purpose::STANDARD.decode(d).ok()).ok_or("Each note must be a file under 8 MB.")?;
                if bytes.len() as u64 > MAX_NOTE {
                    return Err("Each note must be a file under 8 MB.".into());
                }
                decoded.push((name.to_string(), bytes));
            }
            let mut imported = Vec::new();
            for (original, bytes) in decoded {
                let stem = original[..original.len() - 3].to_string();
                let mut name = original.clone();
                let mut index = 2;
                loop {
                    let rel = join(&[&parent, &name]);
                    let target = core.safe(&rel, false)?;
                    match std::fs::OpenOptions::new().write(true).create_new(true).open(&target) {
                        Ok(mut out) => {
                            std::io::Write::write_all(&mut out, &bytes).map_err(io_error)?;
                            imported.push(rel);
                            break;
                        }
                        Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                            name = format!("{stem} ({index}).md");
                            index += 1;
                        }
                        Err(error) => return Err(io_error(error)),
                    }
                }
            }
            Ok(json!({"paths": imported, "tree": core.scan("")?}))
        }
        "preferences" => {
            let values = arg(args, 0);
            if let Some(mode @ ("edit" | "preview")) = values["mode"].as_str() {
                core.settings.insert("mode".into(), json!(mode));
            }
            if let Some(width) = values["sidebarWidth"].as_f64().filter(|w| w.is_finite()) {
                core.settings.insert("sidebarWidth".into(), json!(width.clamp(220.0, 480.0).round() as i64));
            }
            if let Some(open) = values["browseOpen"].as_bool() {
                core.settings.insert("browseOpen".into(), json!(open));
            }
            if !core.root.is_empty() && values["workspaceRoot"].as_str() == Some(core.root.as_str()) {
                if let Some(state) = session::normalize_workspace_state(&values["session"]) {
                    core.meta().insert("session".into(), state);
                }
            }
            if values["appearance"].is_object() {
                let appearance = normalize_appearance(Some(&values["appearance"]));
                if let Some(win) = shared.window() {
                    let _ = win.set_theme(theme_for(appearance["mode"].as_str().unwrap()));
                }
                core.settings.insert("appearance".into(), appearance);
            }
            core.settings.remove("theme");
            core.save()?;
            Ok(json!(true))
        }
        "trash" => {
            let rel = arg_str(args, 0)?;
            let file = core.safe(&rel, true)?;
            let root = core.root_path();
            if file == root || paths::realpath(&file).map(|r| r == root).unwrap_or(false) {
                return Err("Cannot remove the notes folder.".into());
            }
            trash::delete(&file).map_err(|e| format!("Could not move this item to the Recycle Bin: {e}"))?;
            core.prune(&rel);
            core.revisions.retain(|p, _| !within_prefix(p, &rel));
            core.save_quietly();
            Ok(json!(true))
        }
        _ => Err("Invalid request.".into()),
    }
}

#[tauri::command]
async fn call(window: WebviewWindow, shared: tauri::State<'_, Arc<Shared>>, name: String, args: Vec<Value>) -> std::result::Result<Value, ()> {
    if window.label() != "main" {
        return Ok(json!({"ok": false, "error": "Invalid request."}));
    }
    let shared = shared.inner().clone();
    let result = if matches!(name.as_str(), "check-updates" | "download-update") {
        let action = if name == "check-updates" { Action::Check } else { Action::Download };
        Ok(json!(shared.updates().run(action).await))
    } else {
        tauri::async_runtime::spawn_blocking(move || dispatch(&shared, &name, &args)).await.unwrap_or_else(|_| Err("Still Notes could not finish this request.".into()))
    };
    Ok(match result {
        Ok(value) => Value::Object(Map::from_iter([("ok".into(), Value::Bool(true)), ("value".into(), value)])),
        Err(error) => json!({"ok": false, "error": error}),
    })
}

fn data_directory(app: &AppHandle) -> PathBuf {
    if let Ok(test) = std::env::var("STILL_TEST_DATA") {
        return PathBuf::from(test);
    }
    // Keep the Electron-era profile so upgrades retain every notebook and setting.
    #[cfg(feature = "test-hooks")]
    if let Ok(appdata) = std::env::var("STILL_TEST_APPDATA") {
        return PathBuf::from(appdata).join("Still");
    }
    app.path().data_dir().map(|d| d.join("Still")).unwrap_or_else(|_| PathBuf::from("Still"))
}

/// Reads the saved settings. A file that exists but can't be used is set aside,
/// because starting fresh would otherwise overwrite every pin, icon and notebook in it.
fn load_settings(data: &Path) -> Map<String, Value> {
    let file = data.join("settings.json");
    for attempt in 0..5 {
        match std::fs::read(&file) {
            Ok(bytes) => {
                if let Ok(Value::Object(settings)) = serde_json::from_slice(&bytes) {
                    return settings;
                }
                break;
            }
            Err(error) if error.kind() == ErrorKind::NotFound => return Map::new(),
            // Backup and antivirus tools can hold the file for a moment.
            Err(_) if attempt < 4 => std::thread::sleep(Duration::from_millis(100)),
            Err(_) => {}
        }
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    if let Err(error) = std::fs::rename(&file, data.join(format!("settings.damaged-{stamp}.json"))) {
        eprintln!("Could not set damaged settings aside: {error}");
    }
    Map::new()
}

fn load_core(app: &AppHandle) -> Core {
    let data = data_directory(app);
    let settings = load_settings(&data);
    let mut core = Core { data, settings, root: String::new(), revisions: HashMap::new(), written: RefCell::default() };
    // An explicit empty root means the user removed the active saved folder.
    if !core.settings.get("root").is_some_and(Value::is_string) {
        let initial = std::env::var("STILL_TEST_NOTES").map(PathBuf::from).unwrap_or_else(|_| app.path().document_dir().unwrap_or_default().join("Still Notes"));
        let _ = std::fs::create_dir_all(&initial);
        let root = paths::realpath(&initial).unwrap_or(initial);
        core.settings.insert("root".into(), json!(root.to_string_lossy()));
    }
    let saved = core.str_setting("root");
    core.root = if saved.is_empty() { String::new() } else { paths::realpath(Path::new(&saved)).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default() };
    core.remember_root();
    if let Err(error) = core.save() {
        eprintln!("{error}");
    }
    core
}

fn disabled_reason() -> &'static str {
    if cfg!(debug_assertions) || std::env::var_os("STILL_TEST_DATA").is_some() {
        #[cfg(feature = "test-hooks")]
        if std::env::var_os("STILL_TEST_UPDATE_FEED").is_some() {
            return "";
        }
        return "development";
    }
    #[cfg(windows)]
    { installation::disabled_reason(env!("CARGO_PKG_VERSION")) }
    #[cfg(not(windows))]
    { "portable" }
}

fn feed() -> Feed {
    #[cfg(feature = "test-hooks")]
    if let (Ok(base), Ok(key)) = (std::env::var("STILL_TEST_UPDATE_FEED"), std::env::var("STILL_TEST_UPDATE_KEY")) {
        use ed25519_dalek::pkcs8::DecodePublicKey;
        return Feed { latest: format!("{base}/latest.yml"), download_base: base, key: ed25519_dalek::VerifyingKey::from_public_key_pem(&key).expect("test key"), trusted_hosts: false };
    }
    Feed::github()
}

fn work_areas(win: &WebviewWindow) -> (Vec<(session::Rect, f64)>, usize) {
    let monitors = win.available_monitors().unwrap_or_default();
    let primary = win.primary_monitor().ok().flatten();
    let mut areas = Vec::new();
    let mut primary_index = 0;
    for (index, monitor) in monitors.iter().enumerate() {
        let scale = monitor.scale_factor();
        let work = monitor.work_area();
        areas.push((session::Rect { x: work.position.x as f64 / scale, y: work.position.y as f64 / scale, width: work.size.width as f64 / scale, height: work.size.height as f64 / scale }, scale));
        if primary.as_ref().is_some_and(|p| p.position() == monitor.position()) {
            primary_index = index;
        }
    }
    if areas.is_empty() {
        areas.push((session::Rect { x: 0.0, y: 0.0, width: 1280.0, height: 800.0 }, 1.0));
    }
    (areas, primary_index)
}

fn restore_window(win: &WebviewWindow, shared: &Shared) {
    let (areas, primary) = work_areas(win);
    let rects: Vec<session::Rect> = areas.iter().map(|(r, _)| *r).collect();
    let saved = shared.core.lock().unwrap().settings.get("window").cloned().unwrap_or(Value::Null);
    let (rect, maximized, index) = session::restore_window_state(&saved, &rects, primary);
    let scale = areas[index].1;
    let _ = win.set_min_size(Some(tauri::LogicalSize::new(rect.width.min(680.0), rect.height.min(480.0))));
    let _ = win.set_size(tauri::PhysicalSize::new((rect.width * scale).round() as u32, (rect.height * scale).round() as u32));
    let _ = win.set_position(tauri::PhysicalPosition::new((rect.x * scale).round() as i32, (rect.y * scale).round() as i32));
    let bounds = json!({"x": rect.x as i64, "y": rect.y as i64, "width": rect.width as i64, "height": rect.height as i64});
    *shared.normal_bounds.lock().unwrap() = Some(bounds.clone());
    let mut core = shared.core.lock().unwrap();
    core.settings.insert("window".into(), json!({"bounds": bounds, "maximized": maximized}));
}

fn system_dark() -> bool {
    #[cfg(windows)]
    {
        windows_accent::system_dark()
    }
    #[cfg(not(windows))]
    {
        true
    }
}

/// A test profile gets its own identifier, so its single-instance lock and
/// WebView2 data never meet an installed copy that is open at the same time.
fn context() -> tauri::Context<tauri::Wry> {
    let mut context = tauri::generate_context!();
    if let Ok(test) = std::env::var("STILL_TEST_DATA") {
        let suffix = &hash(&test.to_lowercase())[..12];
        context.config_mut().identifier = format!("com.still.notes.test{suffix}");
    }
    context
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![call])
        .setup(|app| {
            let handle = app.handle().clone();
            let core = load_core(&handle);
            let preferences = core.settings.get("updatePreferences").cloned().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default();
            let mode = normalize_appearance(core.settings.get("appearance"))["mode"].as_str().unwrap().to_string();
            let dark = match mode.as_str() {
                "light" => false,
                "dark" => true,
                _ => system_dark(),
            };
            let slot: Arc<OnceLock<Arc<Shared>>> = Arc::new(OnceLock::new());
            let shared = Arc::new(Shared {
                app: handle.clone(),
                core: Mutex::new(core),
                updates: OnceLock::new(),
                closing: AtomicBool::new(false),
                shown: AtomicBool::new(false),
                window_saves: AtomicU64::new(0),
                window_save_waiting: AtomicBool::new(false),
                maximized: AtomicBool::new(false),
                normal_bounds: Mutex::new(None),
            });
            let downloads = match std::env::var("STILL_TEST_DATA") {
                Ok(test) => PathBuf::from(test).join("updates"),
                Err(_) => handle.path().app_local_data_dir().map(|d| d.join("updates")).unwrap_or_else(|_| std::env::temp_dir().join("still-notes-updates")),
            };
            let updates = Updates::new(&handle.package_info().version.to_string(), disabled_reason(), feed(), downloads, Arc::new(AppHost(slot.clone())), preferences);
            let _ = shared.updates.set(updates);
            let _ = slot.set(shared.clone());
            app.manage(shared.clone());

            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("src/index.html".into()))
                .title("Still Notes")
                .decorations(false)
                .visible(false)
                .theme(theme_for(&mode))
                .background_color(if dark { tauri::window::Color(0x17, 0x1c, 0x1e, 0xff) } else { tauri::window::Color(0xf5, 0xfa, 0xfc, 0xff) })
                .disable_drag_drop_handler()
                .inner_size(1220.0, 820.0)
                .on_navigation(|url| url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost"));
            // Integration tests attach over the DevTools protocol. WebView2 doesn't
            // always honor WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS once the app passes
            // its own arguments, so test builds pass the port here, keeping wry's defaults.
            #[cfg(feature = "test-hooks")]
            let win = match std::env::var("STILL_TEST_DEBUG_PORT") {
                Ok(port) if port.parse::<u16>().is_ok() => win.additional_browser_args(&format!(
                    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
                )),
                _ => win,
            };
            let win = win.build()?;
            restore_window(&win, &shared);
            shared.maximized.store(false, Ordering::SeqCst);

            let events = shared.clone();
            win.on_window_event(move |event| match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if !events.closing.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = events.app.emit_to("main", "before-close", ());
                    }
                }
                WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                    if let Some(win) = events.window().filter(|w| !w.is_minimized().unwrap_or(true)) {
                        let maximized = is_zoomed(&win);
                        if !maximized {
                            events.record_normal_bounds(&win);
                        }
                        if events.maximized.swap(maximized, Ordering::SeqCst) != maximized {
                            let _ = events.app.emit_to("main", "window-state", json!({"maximized": maximized}));
                        }
                    }
                    events.queue_window_save();
                }
                WindowEvent::Focused(true) => events.updates().resume(),
                WindowEvent::Destroyed => {
                    events.updates().stop();
                    events.app.exit(0);
                }
                _ => {}
            });

            #[cfg(windows)]
            {
                let accent = shared.clone();
                windows_accent::watch(move |color| {
                    let _ = accent.app.emit_to("main", "accent-color", color);
                });
            }

            // Show the window even if the page never asks for its first snapshot.
            let fallback = shared.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(4));
                fallback.show_window();
            });
            shared.updates().start();
            Ok(())
        })
        .run(context())
        .expect("error while running Still Notes");
}
