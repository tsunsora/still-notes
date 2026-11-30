//! Crash-safe note saves. A save writes the new text beside the note, checks the
//! disk revision, moves the old revision into `.still-recovery`, and hard-links
//! the new text into place. A journal lets the next scan restore a note that a
//! crash left missing. Completed saves keep the replaced revision as a backup.

use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub const RECOVERY: &str = ".still-recovery";

pub fn hash(content: &str) -> String {
    hex::encode(Sha256::digest(content.as_bytes()))
}

/// Notes are read as UTF-8, replacing invalid bytes just as Node's `utf8` decoding did,
/// so revision hashes stay identical across the Electron and Tauri versions.
pub fn read_text(io: &dyn Io, path: &Path) -> io::Result<String> {
    Ok(String::from_utf8_lossy(&io.read(path)?).into_owned())
}

fn conflict() -> String {
    "This note changed in another app. Your edits are kept here. Copy them, then reopen the note to load the latest version. Previous disk revisions are preserved in the note folder’s .still-recovery directory.".into()
}

/// Filesystem operations, overridable in tests to simulate races.
pub trait Io: Sync {
    fn write_new(&self, path: &Path, content: &[u8]) -> io::Result<()> {
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(path)?;
        file.write_all(content)?;
        file.sync_all()
    }
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        std::fs::read(path)
    }
    fn link(&self, from: &Path, to: &Path) -> io::Result<()> {
        std::fs::hard_link(from, to)
    }
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        std::fs::rename(from, to)
    }
    fn unlink(&self, path: &Path) -> io::Result<()> {
        std::fs::remove_file(path)
    }
    fn mkdir_all(&self, path: &Path) -> io::Result<()> {
        std::fs::create_dir_all(path)
    }
    fn realpath(&self, path: &Path) -> io::Result<PathBuf> {
        dunce::canonicalize(path)
    }
    fn read_dir(&self, path: &Path) -> io::Result<Vec<String>> {
        std::fs::read_dir(path)?
            .map(|entry| entry.map(|e| e.file_name().to_string_lossy().into_owned()))
            .collect()
    }
    fn exists(&self, path: &Path) -> bool {
        std::fs::symlink_metadata(path).is_ok()
    }
}

pub struct RealIo;
impl Io for RealIo {}

static ACTIVE_SAVES: LazyLock<Mutex<HashSet<PathBuf>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

fn recovery_directory(folder: &Path, io: &dyn Io, create: bool) -> Result<PathBuf, io::Error> {
    let directory = folder.join(RECOVERY);
    if create {
        io.mkdir_all(&directory)?;
    }
    let real_directory = io.realpath(&directory)?;
    let parent = io.realpath(folder)?;
    if real_directory.parent() != Some(parent.as_path())
        || real_directory.file_name().map(|n| n.to_string_lossy().to_lowercase()) != Some(RECOVERY.into())
    {
        return Err(io::Error::other("The recovery directory cannot be a link outside the note folder."));
    }
    Ok(directory)
}

fn is_uuid(id: &str) -> bool {
    uuid::Uuid::try_parse(id).is_ok() && id.len() == 36
}

fn valid_journal_name(name: &str) -> bool {
    !name.starts_with('.')
        && !name.chars().any(|c| "<>:\"/\\|?*".contains(c) || (c as u32) < 0x20)
        && crate::paths::ends_with_md(name)
}

fn restore_if_missing(file: &Path, backup: &Path, io: &dyn Io) -> io::Result<()> {
    match io.link(backup, file) {
        Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(()),
        other => other,
    }
}

pub fn recover_interrupted_saves(folder: &Path, io: &dyn Io) -> Result<(), String> {
    let directory = match recovery_directory(folder, io, false) {
        Ok(directory) => directory,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    for entry in io.read_dir(&directory).map_err(|e| e.to_string())? {
        let Some(id) = entry.strip_suffix(".pending") else { continue };
        if !is_uuid(id) {
            continue;
        }
        let journal = directory.join(&entry);
        if ACTIVE_SAVES.lock().unwrap().contains(&journal) {
            continue;
        }
        let Ok(bytes) = io.read(&journal) else { continue };
        let Ok(record) = serde_json::from_slice::<serde_json::Value>(&bytes) else { continue };
        let (Some(name), Some(backup)) = (record["file"].as_str(), record["backup"].as_str()) else { continue };
        if !valid_journal_name(name)
            || !backup.starts_with(&format!("{name}."))
            || !backup.ends_with(&format!(".{id}.bak"))
            || backup.contains(['\\', '/'])
        {
            continue;
        }
        let file = folder.join(name);
        let backup = directory.join(backup);
        if let Err(error) = restore_if_missing(&file, &backup, io) {
            // A crash before displacement leaves the original intact and no backup.
            if error.kind() != ErrorKind::NotFound || !io.exists(&file) {
                return Err(error.to_string());
            }
        }
        let _ = io.unlink(&directory.join(format!("{id}.tmp")));
        io.unlink(&journal).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Hard links are unavailable on FAT/exFAT and some network shares.
fn unsupported_link(error: &io::Error) -> bool {
    error.kind() == ErrorKind::Unsupported
        || error.kind() == ErrorKind::PermissionDenied
        || matches!(error.raw_os_error(), Some(1 | 5 | 17 | 50 | 120))
}

pub fn save_note(file: &Path, content: &str, revision: &str, io: &dyn Io) -> Result<(), String> {
    let folder = file.parent().ok_or("Invalid note path.")?;
    let directory = recovery_directory(folder, io, true).map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    let temp = directory.join(format!("{id}.tmp"));
    let probe = directory.join(format!("{id}.probe"));
    let name = file.file_name().ok_or("Invalid note path.")?.to_string_lossy().into_owned();
    let millis = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let backup = directory.join(format!("{name}.{millis}.{id}.bak"));
    let journal = directory.join(format!("{id}.pending"));
    let mut displaced = false;
    ACTIVE_SAVES.lock().unwrap().insert(journal.clone());

    let result = (|| -> Result<(), String> {
        io.write_new(&temp, content.as_bytes()).map_err(|e| e.to_string())?;
        if hash(&read_text(io, file).map_err(|e| e.to_string())?) != revision {
            return Err(conflict());
        }
        // Check support before displacing the note (FAT/exFAT cannot hard-link).
        if let Err(error) = io.link(&temp, &probe) {
            if unsupported_link(&error) {
                return Err("This notebook filesystem does not support safe saves. Choose a folder on an NTFS drive. Your edits are kept here.".into());
            }
            return Err(error.to_string());
        }
        io.unlink(&probe).map_err(|e| e.to_string())?;
        let record = serde_json::json!({"file": name, "backup": backup.file_name().unwrap().to_string_lossy()});
        io.write_new(&journal, record.to_string().as_bytes()).map_err(|e| e.to_string())?;
        // Capture the actual disk revision at replacement time. Keep it even after
        // success: another editor may still write through an already-open handle.
        io.rename(file, &backup).map_err(|e| e.to_string())?;
        displaced = true;
        if hash(&read_text(io, &backup).map_err(|e| e.to_string())?) != revision {
            return Err(conflict());
        }
        // Never overwrite a note another editor recreated during replacement.
        match io.link(&temp, file) {
            Err(error) if error.kind() == ErrorKind::AlreadyExists => return Err(conflict()),
            Err(error) => return Err(error.to_string()),
            Ok(()) => {}
        }
        Ok(())
    })();

    let result = match result {
        Ok(()) => Ok(()),
        Err(error) => {
            if displaced && restore_if_missing(file, &backup, io).is_err() {
                Err(format!("Could not restore the note after a failed save. The previous disk revision is preserved at {}. Your edits are kept here.", backup.display()))
            } else {
                Err(error)
            }
        }
    };
    ACTIVE_SAVES.lock().unwrap().remove(&journal);
    let _ = io.unlink(&temp);
    let _ = io.unlink(&probe);
    let _ = io.unlink(&journal);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Fixture {
        _dir: tempfile::TempDir,
        folder: PathBuf,
        file: PathBuf,
        recovery: PathBuf,
    }
    impl Fixture {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let folder = dunce::canonicalize(dir.path()).unwrap();
            let file = folder.join("Note.md");
            fs::write(&file, "Original").unwrap();
            let recovery = folder.join(RECOVERY);
            Fixture { _dir: dir, folder, file, recovery }
        }
        fn entries(&self) -> Vec<String> {
            let mut names: Vec<String> = fs::read_dir(&self.recovery).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            names.sort();
            names
        }
        fn backups(&self) -> Vec<String> {
            self.entries().into_iter().filter(|n| n.ends_with(".bak")).collect()
        }
        fn read(&self, path: &Path) -> String {
            fs::read_to_string(path).unwrap()
        }
    }

    /// Runs a hook before selected operations to simulate another editor.
    struct Hooked<F: Fn(&str, &Path, &Path) -> Option<io::Error> + Sync>(F);
    impl<F: Fn(&str, &Path, &Path) -> Option<io::Error> + Sync> Io for Hooked<F> {
        fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
            if let Some(e) = (self.0)("rename", from, to) {
                return Err(e);
            }
            std::fs::rename(from, to)
        }
        fn link(&self, from: &Path, to: &Path) -> io::Result<()> {
            if let Some(e) = (self.0)("link", from, to) {
                return Err(e);
            }
            std::fs::hard_link(from, to)
        }
    }

    #[test]
    fn saves_new_content_and_preserves_the_replaced_revision() {
        let f = Fixture::new();
        save_note(&f.file, "New content", &hash("Original"), &RealIo).unwrap();
        assert_eq!(f.read(&f.file), "New content");
        let backups = f.backups();
        assert_eq!(backups.len(), 1);
        assert_eq!(f.read(&f.recovery.join(&backups[0])), "Original");
        assert_eq!(f.entries(), backups);
    }

    #[test]
    fn rejects_an_existing_conflict_without_modifying_either_version() {
        let f = Fixture::new();
        fs::write(&f.file, "Foreign").unwrap();
        let error = save_note(&f.file, "My edit", &hash("Original"), &RealIo).unwrap_err();
        assert!(error.contains("changed in another app"));
        assert_eq!(f.read(&f.file), "Foreign");
        assert!(f.entries().is_empty());
    }

    #[test]
    fn preserves_an_external_edit_between_check_and_replacement() {
        let f = Fixture::new();
        let file = f.file.clone();
        let io = Hooked(move |op, _, _| {
            if op == "rename" {
                fs::write(&file, "Late external edit").unwrap();
            }
            None
        });
        assert!(save_note(&f.file, "My edit", &hash("Original"), &io).unwrap_err().contains("changed in another app"));
        assert_eq!(f.read(&f.file), "Late external edit");
        assert_eq!(f.read(&f.recovery.join(&f.backups()[0])), "Late external edit");
    }

    #[test]
    fn does_not_overwrite_a_file_recreated_during_replacement() {
        let f = Fixture::new();
        let file = f.file.clone();
        let io = Hooked(move |op, from, to| {
            if op == "link" && from.extension().is_some_and(|e| e == "tmp") && to == file {
                fs::write(&file, "New external revision").unwrap();
            }
            None
        });
        assert!(save_note(&f.file, "My edit", &hash("Original"), &io).unwrap_err().contains("changed in another app"));
        assert_eq!(f.read(&f.file), "New external revision");
        assert_eq!(f.read(&f.recovery.join(&f.backups()[0])), "Original");
    }

    #[test]
    fn restores_a_missing_note_after_an_interrupted_replacement() {
        let f = Fixture::new();
        let id = uuid::Uuid::new_v4().to_string();
        fs::create_dir(&f.recovery).unwrap();
        let backup = format!("Note.md.123.{id}.bak");
        fs::rename(&f.file, f.recovery.join(&backup)).unwrap();
        fs::write(f.recovery.join(format!("{id}.pending")), serde_json::json!({"file":"Note.md","backup":backup}).to_string()).unwrap();
        fs::write(f.recovery.join(format!("{id}.tmp")), "Incomplete new version").unwrap();
        recover_interrupted_saves(&f.folder, &RealIo).unwrap();
        assert_eq!(f.read(&f.file), "Original");
        assert_eq!(f.entries(), vec![backup]);
    }

    #[test]
    fn recovery_never_overwrites_a_newer_note_or_resurrects_a_deleted_one() {
        let f = Fixture::new();
        save_note(&f.file, "New revision", &hash("Original"), &RealIo).unwrap();
        let backup = f.entries()[0].clone();
        fs::remove_file(&f.file).unwrap();
        recover_interrupted_saves(&f.folder, &RealIo).unwrap();
        assert!(!f.file.exists());
        let id = uuid::Uuid::new_v4().to_string();
        let interrupted = format!("Note.md.123.{id}.bak");
        fs::copy(f.recovery.join(&backup), f.recovery.join(&interrupted)).unwrap();
        fs::write(f.recovery.join(format!("{id}.pending")), serde_json::json!({"file":"Note.md","backup":interrupted}).to_string()).unwrap();
        fs::write(&f.file, "External newer note").unwrap();
        recover_interrupted_saves(&f.folder, &RealIo).unwrap();
        assert_eq!(f.read(&f.file), "External newer note");
    }

    #[test]
    fn unsupported_filesystems_leave_the_note_untouched() {
        let f = Fixture::new();
        let io = Hooked(|op, _, _| (op == "link").then(|| io::Error::from(ErrorKind::Unsupported)));
        assert!(save_note(&f.file, "New content", &hash("Original"), &io).unwrap_err().contains("filesystem does not support"));
        assert_eq!(f.read(&f.file), "Original");
        assert!(f.entries().is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_recovery_links_outside_the_note_folder() {
        let f = Fixture::new();
        let outside = f.folder.join("Elsewhere");
        fs::create_dir(&outside).unwrap();
        let status = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&f.recovery).arg(&outside).output().unwrap();
        assert!(status.status.success());
        assert!(save_note(&f.file, "New revision", &hash("Original"), &RealIo).unwrap_err().contains("cannot be a link"));
        assert_eq!(f.read(&f.file), "Original");
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    }
}
