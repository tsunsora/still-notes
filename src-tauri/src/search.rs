//! Gathers the notes of every saved notebook for the search dialog, which
//! matches titles and text in the page. Notebooks are small, so reading them
//! whole when the dialog opens is simpler than keeping an index current, and
//! the limits below keep a very large folder from stalling it.

use crate::paths::{ends_with_md, join};
use crate::storage::{read_text, RealIo};
use serde_json::{json, Value};
use std::path::Path;
use std::time::UNIX_EPOCH;

/// Notes larger than this are found by title only.
pub const MAX_FILE: u64 = 1024 * 1024;

/// Limits for one search across all notebooks.
pub struct Budget {
    pub notes: usize,
    pub bytes: u64,
}

impl Default for Budget {
    fn default() -> Self {
        Budget { notes: 20_000, bytes: 32 * 1024 * 1024 }
    }
}

/// Lists the Markdown notes under `root`, with their text while the budget
/// allows. Follows the sidebar's rules: names starting with a dot and links
/// are skipped, so recovery copies and hidden settings folders never appear.
pub fn collect(root: &Path, budget: &mut Budget) -> Vec<Value> {
    let mut notes = Vec::new();
    walk(root, "", 0, budget, &mut notes, None);
    notes
}

/// Home keeps derived summaries in the window. Always enumerate current files,
/// but skip reading and transferring bodies whose summaries are still valid.
pub fn collect_home(root: &Path, known: &Value) -> Vec<Value> {
    let mut notes = Vec::new();
    walk(root, "", 0, &mut Budget::default(), &mut notes, Some(known));
    notes
}

fn walk(dir: &Path, rel: &str, depth: usize, budget: &mut Budget, notes: &mut Vec<Value>, known: Option<&Value>) {
    if depth > 32 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if budget.notes == 0 {
            return;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(kind) = entry.file_type() else { continue };
        if name.starts_with('.') || kind.is_symlink() {
            continue;
        }
        let path = join(&[rel, &name]);
        if kind.is_dir() {
            walk(&entry.path(), &path, depth + 1, budget, notes, known);
        } else if kind.is_file() && ends_with_md(&name) {
            let metadata = entry.metadata().ok();
            let size = metadata.as_ref().map_or(0, |m| m.len());
            let timestamp = metadata
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok());
            let modified = timestamp.map_or(0, |d| d.as_millis() as u64);
            let mut note = json!({"path": path, "name": &name[..name.len() - 3], "text": null, "modified": modified});
            if size <= MAX_FILE && size <= budget.bytes {
                // Keep sub-millisecond precision without passing a large integer through JS.
                let version = known.and(timestamp).map(|d| format!("{}-{size}", d.as_nanos()));
                let cached = version.is_some() && known.and_then(|v| v.get(&path)).and_then(Value::as_str) == version.as_deref();
                if cached {
                    note["unchanged"] = Value::Bool(true);
                } else if let Ok(text) = read_text(&RealIo, &entry.path()) {
                    note["text"] = Value::String(text);
                }
                if cached || !note["text"].is_null() {
                    budget.bytes -= size;
                    if let Some(version) = version {
                        note["version"] = Value::String(version);
                    }
                }
            }
            budget.notes -= 1;
            notes.push(note);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn lists_notes_with_text_and_skips_hidden_items() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("Games").join("Old")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::create_dir_all(root.join("Games").join(".still-recovery")).unwrap();
        fs::write(root.join("Top.md"), "hello").unwrap();
        fs::write(root.join("Games").join("Palworld.md"), "<https://paldb.cc/en/>").unwrap();
        fs::write(root.join("Games").join("Old").join("Deep.MD"), "").unwrap();
        fs::write(root.join("Games").join("notes.txt"), "not markdown").unwrap();
        fs::write(root.join(".obsidian").join("Hidden.md"), "x").unwrap();
        fs::write(root.join("Games").join(".still-recovery").join("Palworld.md.bak.md"), "x").unwrap();
        fs::write(root.join(".Dot.md"), "x").unwrap();

        let mut notes = collect(root, &mut Budget::default());
        notes.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
        let paths: Vec<&str> = notes.iter().map(|n| n["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["Games\\Old\\Deep.MD", "Games\\Palworld.md", "Top.md"]);
        assert_eq!(notes[1]["name"], "Palworld");
        assert_eq!(notes[1]["text"], "<https://paldb.cc/en/>");
        assert!(notes[1]["modified"].as_u64().unwrap() > 0);
    }

    #[test]
    fn large_notes_and_spent_budgets_are_listed_by_title_only() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("Big.md"), vec![b'a'; MAX_FILE as usize + 1]).unwrap();
        fs::write(root.join("Small.md"), "small").unwrap();
        let notes = collect(root, &mut Budget::default());
        let big = notes.iter().find(|n| n["name"] == "Big").unwrap();
        assert!(big["text"].is_null());
        assert_eq!(notes.iter().find(|n| n["name"] == "Small").unwrap()["text"], "small");

        let notes = collect(root, &mut Budget { notes: 20, bytes: 2 });
        assert!(notes.iter().all(|n| n["text"].is_null()));
        assert_eq!(collect(root, &mut Budget { notes: 1, bytes: 1000 }).len(), 1);
    }

    #[test]
    fn home_skips_only_unchanged_files_and_search_still_reads_them() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Test.md");
        fs::write(&path, "today").unwrap();
        let first = collect_home(dir.path(), &Value::Null);
        let known = json!({"Test.md": first[0]["version"]});
        let second = collect_home(dir.path(), &known);
        assert_eq!(second[0]["unchanged"], true);
        assert!(second[0]["text"].is_null());
        assert_eq!(collect(dir.path(), &mut Budget::default())[0]["text"], "today");
        fs::write(&path, "tomorrow").unwrap();
        assert_eq!(collect_home(dir.path(), &known)[0]["text"], "tomorrow");
        fs::remove_file(path).unwrap();
        assert!(collect_home(dir.path(), &known).is_empty());
    }

    #[test]
    fn a_missing_folder_has_no_notes() {
        let dir = tempfile::tempdir().unwrap();
        assert!(collect(&dir.path().join("gone"), &mut Budget::default()).is_empty());
    }
}
