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

/// The bundle identifier was `dev.tabkeeper.app` until D54. macOS treats any folder
/// ending in `.app` as an app, so the folders Tauri and WebKit named after it showed
/// up as a broken TabKeeper component ("will not open in macOS 28").
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const OLD_IDENTIFIER: &str = "dev.tabkeeper.app";
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const IDENTIFIER: &str = "dev.tabkeeper.desktop";

/// Moves `~/Library/{Application Support,WebKit,Caches}/dev.tabkeeper.app` to the new
/// identifier, keeping window position and theme. If the new folder already exists the
/// old one is removed. Runs before Tauri or WebKit create anything.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn move_old_identifier_dirs(home: &Path) {
    for parent in ["Library/Application Support", "Library/WebKit", "Library/Caches"] {
        let parent = home.join(parent);
        let old = parent.join(OLD_IDENTIFIER);
        if !old.is_dir() {
            continue;
        }
        let new = parent.join(IDENTIFIER);
        let result = if new.exists() {
            std::fs::remove_dir_all(&old)
        } else {
            std::fs::rename(&old, &new)
        };
        if let Err(e) = result {
            tracing::warn!(error = %e, "could not move a folder named after the old identifier");
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn private_dir_is_user_only() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path().join("x/y");
        ensure_private_dir(&d).unwrap();
        let mode = std::fs::metadata(&d).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
    }

    #[test]
    fn old_identifier_dirs_move_or_go() {
        let home = tempfile::tempdir().unwrap();
        let lib = |p: &str| home.path().join("Library").join(p);
        std::fs::create_dir_all(lib("Application Support").join(OLD_IDENTIFIER)).unwrap();
        std::fs::write(
            lib("Application Support")
                .join(OLD_IDENTIFIER)
                .join(".window-state.json"),
            "{}",
        )
        .unwrap();
        std::fs::create_dir_all(lib("WebKit").join(OLD_IDENTIFIER)).unwrap();
        std::fs::create_dir_all(lib("WebKit").join(IDENTIFIER)).unwrap();

        move_old_identifier_dirs(home.path());

        assert!(lib("Application Support")
            .join(IDENTIFIER)
            .join(".window-state.json")
            .is_file());
        assert!(!lib("Application Support").join(OLD_IDENTIFIER).exists());
        assert!(!lib("WebKit").join(OLD_IDENTIFIER).exists());
        assert!(lib("WebKit").join(IDENTIFIER).is_dir());
        assert!(!lib("Caches").exists());
    }

    #[test]
    fn identifier_matches_tauri_conf() {
        let conf = include_str!("../../tauri.conf.json");
        assert!(conf.contains(&format!("\"identifier\": \"{IDENTIFIER}\"")));
        assert!(!IDENTIFIER.ends_with(".app"));
    }
}
