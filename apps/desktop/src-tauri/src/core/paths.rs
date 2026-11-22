//! Data directory location (decisions.md D18) and user-only permissions.

use std::path::{Path, PathBuf};

/// macOS `~/Library/Application Support/TabKeeper`, Windows `%APPDATA%\TabKeeper`,
/// Linux `$XDG_DATA_HOME/tabkeeper` (default `~/.local/share/tabkeeper`).
/// `TABKEEPER_DATA_DIR` overrides it (tests, portable installs).
pub fn data_dir() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("TABKEEPER_DATA_DIR") {
        return Some(PathBuf::from(p));
    }
    let env = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    if cfg!(target_os = "macos") {
        env("HOME").map(|h| h.join("Library/Application Support/TabKeeper"))
    } else if cfg!(windows) {
        env("APPDATA").map(|a| a.join("TabKeeper"))
    } else {
        env("XDG_DATA_HOME")
            .or_else(|| env("HOME").map(|h| h.join(".local/share")))
            .map(|d| d.join("tabkeeper"))
    }
}

/// Creates the directory if needed and restricts it to the current user.
/// On Windows, `%APPDATA%` is already per-user via inherited ACLs, so nothing extra is done.
pub fn ensure_private_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

pub fn restrict_file(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if path.exists() {
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        }
    }
    let _ = path;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn private_dir_is_user_only() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path().join("x/y");
        ensure_private_dir(&d).unwrap();
        let mode = std::fs::metadata(&d).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
    }
}
