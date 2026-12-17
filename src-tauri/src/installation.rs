//! Only update the Windows copy that owns the per-user NSIS registration.
//! Another copy (including one under a package's LocalCache) must not change it.

use std::path::{Path, PathBuf};

struct Registration {
    directory: String,
    location: String,
    version: String,
    binary: String,
    uninstall: String,
}

fn registered_path(value: &str) -> Option<PathBuf> {
    let path = Path::new(value.trim_matches('"'));
    path.is_absolute().then(|| dunce::canonicalize(path).ok()).flatten()
}

fn matches_install(exe: &Path, version: &str, reg: &Registration) -> bool {
    let Some(root) = exe.parent() else { return false };
    let uninstaller = root.join("uninstall.exe");
    exe.file_name().is_some_and(|n| n == "Still Notes.exe")
        && exe.is_file()
        && uninstaller.is_file()
        && reg.version == version
        && reg.binary == "Still Notes.exe"
        && registered_path(&reg.directory).as_deref() == Some(root)
        && registered_path(&reg.location).as_deref() == Some(root)
        && registered_path(&reg.uninstall).as_deref() == Some(uninstaller.as_path())
}

fn registration() -> std::io::Result<Registration> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WOW64_64KEY},
        RegKey,
    };
    let user = RegKey::predef(HKEY_CURRENT_USER);
    let flags = KEY_READ | KEY_WOW64_64KEY;
    let product = user.open_subkey_with_flags(r"Software\Still Notes\Still Notes", flags)?;
    let app = user.open_subkey_with_flags(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Still Notes", flags)?;
    Ok(Registration {
        directory: product.get_value("")?,
        location: app.get_value("InstallLocation")?,
        version: app.get_value("DisplayVersion")?,
        binary: app.get_value("MainBinaryName")?,
        uninstall: app.get_value("UninstallString")?,
    })
}

pub fn disabled_reason(version: &str) -> &'static str {
    let Ok(exe) = std::env::current_exe().and_then(dunce::canonicalize) else { return "mismatch" };
    if !exe.parent().is_some_and(|dir| dir.join("uninstall.exe").is_file()) {
        return "portable";
    }
    if registration().is_ok_and(|reg| matches_install(&exe, version, &reg)) {
        ""
    } else {
        "mismatch"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_registered_copy_and_version_can_update() {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let installed = root.join("Custom folder");
        let cached = root.join("LocalCache");
        for dir in [&installed, &cached] {
            std::fs::create_dir(dir).unwrap();
            for name in ["Still Notes.exe", "uninstall.exe"] {
                std::fs::write(dir.join(name), "").unwrap();
            }
        }
        let exe = installed.join("Still Notes.exe");
        let mut reg = Registration {
            directory: installed.display().to_string(),
            location: format!("\"{}\"", installed.display()),
            version: "2.2.1".into(),
            binary: "Still Notes.exe".into(),
            uninstall: format!("\"{}\"", installed.join("uninstall.exe").display()),
        };
        assert!(matches_install(&exe, "2.2.1", &reg));
        assert!(!matches_install(&cached.join("Still Notes.exe"), "2.2.1", &reg));
        assert!(!matches_install(&exe, "2.1.0", &reg));
        reg.directory = cached.display().to_string();
        assert!(!matches_install(&exe, "2.2.1", &reg));
        reg.directory = installed.display().to_string();
        reg.uninstall = cached.join("uninstall.exe").display().to_string();
        assert!(!matches_install(&exe, "2.2.1", &reg));
    }
}
