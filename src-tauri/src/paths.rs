//! Relative note paths use Windows separators (`folder\note.md`), exactly as the
//! renderer and the saved settings have always stored them.

use std::path::{Path, PathBuf};

pub const SEP: char = '\\';

/// Mirrors Node's `path.join` for relative notebook paths: `/` becomes `\`,
/// empty and `.` segments disappear, and `..` pops a segment (or stays when it
/// would climb above the start, so callers can reject it).
pub fn join(parts: &[&str]) -> String {
    let mut out: Vec<&str> = Vec::new();
    for part in parts {
        for segment in part.split(['\\', '/']) {
            match segment {
                "" | "." => {}
                ".." => {
                    if matches!(out.last(), Some(last) if *last != "..") {
                        out.pop();
                    } else {
                        out.push("..");
                    }
                }
                other => out.push(other),
            }
        }
    }
    out.join("\\")
}

/// Node's `path.dirname` for a relative path: `.` at the top level.
pub fn dirname(rel: &str) -> String {
    match rel.rfind(['\\', '/']) {
        Some(index) => rel[..index].to_string(),
        None => ".".to_string(),
    }
}

pub fn basename(rel: &str) -> String {
    rel.rsplit(['\\', '/']).next().unwrap_or("").to_string()
}

pub fn is_absolute(rel: &str) -> bool {
    let bytes = rel.as_bytes();
    rel.starts_with('\\')
        || rel.starts_with('/')
        || (bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic())
}

pub fn ends_with_md(name: &str) -> bool {
    name.len() >= 3 && name[name.len() - 3..].eq_ignore_ascii_case(".md")
}

/// `p` equals `prefix` or lies inside it.
pub fn within_prefix(p: &str, prefix: &str) -> bool {
    p == prefix || p.starts_with(&format!("{prefix}{SEP}"))
}

/// Rewrites `p` when it is `old` or sits under it.
pub fn remap(p: &str, old: &str, next: &str) -> String {
    if p == old {
        next.to_string()
    } else if p.starts_with(&format!("{old}{SEP}")) {
        format!("{next}{}", &p[old.len()..])
    } else {
        p.to_string()
    }
}

/// `realpath` without the `\\?\` prefix, so saved folders keep their familiar form.
pub fn realpath(path: &Path) -> std::io::Result<PathBuf> {
    dunce::canonicalize(path)
}

/// Lexical containment check on resolved absolute paths, case-insensitive like NTFS.
pub fn is_within(root: &Path, candidate: &Path) -> bool {
    let root = root.to_string_lossy().to_lowercase();
    let candidate = candidate.to_string_lossy().to_lowercase();
    let root = root.trim_end_matches('\\');
    candidate == root || candidate.starts_with(&format!("{root}\\"))
}

pub fn valid_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.starts_with('.') {
        return Err("Names cannot start with a dot. Hidden items are not shown in the sidebar.".into());
    }
    let invalid = "Use a valid file name without slashes or special characters.";
    if name.is_empty()
        || name.chars().any(|c| "<>:\"/\\|?*".contains(c) || (c as u32) < 0x20)
        || name.ends_with('.')
        || name.ends_with(' ')
        || reserved(name)
        || name.encode_utf16().count() > 160
    {
        return Err(invalid.into());
    }
    Ok(name.to_string())
}

fn reserved(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let stem = lower.split('.').next().unwrap_or("");
    matches!(stem, "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn join_matches_node() {
        assert_eq!(join(&["", "Note.md"]), "Note.md");
        assert_eq!(join(&["a", "b/c.md"]), "a\\b\\c.md");
        assert_eq!(join(&["a\\b", "..", "c"]), "a\\c");
        assert_eq!(join(&["", ".."]), "..");
        assert_eq!(dirname("Note.md"), ".");
        assert_eq!(dirname("a\\b.md"), "a");
    }

    #[test]
    fn names() {
        assert!(valid_name(".hidden").is_err());
        assert!(valid_name("con").is_err());
        assert!(valid_name("COM1.md").is_err());
        assert!(valid_name("com0").is_ok());
        assert!(valid_name("a/b").is_err());
        assert!(valid_name("trailing.").is_err());
        assert_eq!(valid_name("  Garden  ").unwrap(), "Garden");
    }

    #[test]
    fn remapping() {
        assert_eq!(remap("a\\b.md", "a", "z"), "z\\b.md");
        assert_eq!(remap("ab\\b.md", "a", "z"), "ab\\b.md");
        assert!(within_prefix("a\\b", "a"));
        assert!(!within_prefix("ab", "a"));
    }
}
