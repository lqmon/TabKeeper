//! Documents open in other apps ("this computer" source) and editors' files: what may be reopened,
//! and with which program. Pure; the OS calls are in `platform/`.
//!
//! Reopening hands a path to an app. Some apps run what they are given (a terminal runs a
//! `.command`, Script Editor and Automator run scripts, an installer installs), and some file types
//! are programs in themselves. Those are never reopened this way, whatever the history says.

use serde::Serialize;

use super::apps::RunningApp;

/// A document an app has open now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenDocument {
    pub app: RunningApp,
    /// Absolute file path.
    pub path: String,
    /// Window title, if the app gave one.
    pub title: Option<String>,
}

/// File types that are programs, scripts or installers.
const EXECUTABLE_EXTENSIONS: &[&str] = &[
    "app",
    "command",
    "tool",
    "sh",
    "bash",
    "zsh",
    "fish",
    "csh",
    "ksh",
    "terminal",
    "scpt",
    "scptd",
    "applescript",
    "workflow",
    "action",
    "pkg",
    "mpkg",
    "dmg",
    "exe",
    "com",
    "bat",
    "cmd",
    "ps1",
    "psm1",
    "vbs",
    "vbe",
    "js",
    "jse",
    "wsf",
    "wsh",
    "msi",
    "msix",
    "appx",
    "scr",
    "lnk",
    "url",
    "reg",
    "cpl",
    "desktop",
    "appimage",
    "run",
    "bin",
    "deb",
    "rpm",
    "jar",
    "py",
    "pyw",
    "rb",
    "pl",
    "php",
    "service",
    "plist",
];

/// Apps that execute or install what they open.
const BLOCKED_OPENERS: &[&str] = &[
    "com.apple.terminal",
    "com.googlecode.iterm2",
    "com.apple.scripteditor2",
    "com.apple.automator",
    "com.apple.installer",
    "com.apple.archiveutility",
    "dev.warp.warp-stable",
    "com.github.wez.wezterm",
    "net.kovidgoyal.kitty",
    "io.alacritty",
    "com.mitchellh.ghostty",
    "co.zeit.hyper",
    "org.tabby",
    "com.apple.shortcuts",
];
const BLOCKED_OPENER_NAMES: &[&str] = &[
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "wt.exe",
    "windowsterminal.exe",
    "conhost.exe",
    "msiexec.exe",
    "wscript.exe",
    "cscript.exe",
    "mshta.exe",
    "rundll32.exe",
    "regedit.exe",
    "gnome-terminal",
    "konsole",
    "xterm",
    "kitty",
    "alacritty",
    "wezterm",
    "tilix",
    "terminator",
    "xfce4-terminal",
    "bash",
    "sh",
    "zsh",
];

/// Files an app was started with: arguments after the program that are absolute paths to existing
/// files (flags and relative paths are skipped). Windows and Linux have no general way to ask an
/// app what it has open, so this is the best available there.
pub fn files_from_args(args: &[String]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for a in args.iter().skip(1).take(64) {
        let a = a.trim_matches('"');
        let p = std::path::Path::new(a);
        if p.is_absolute() && !a.starts_with("\\") && p.is_file() && !out.iter().any(|o| o == a) {
            out.push(a.to_string());
        }
        if out.len() >= 20 {
            break;
        }
    }
    out
}

/// A path that may be handed to an app: absolute, a regular file that exists, not a program.
pub fn is_safe_document_path(path: &str) -> bool {
    let p = std::path::Path::new(path);
    if !p.is_absolute() || path.starts_with("\\\\") || path.starts_with("//") {
        return false;
    }
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if EXECUTABLE_EXTENSIONS.contains(&ext.as_str()) {
        return false;
    }
    std::fs::metadata(p).map(|m| m.is_file()).unwrap_or(false)
}

/// Whether TabKeeper will reopen documents in this app at all.
pub fn is_allowed_opener(app: &RunningApp) -> bool {
    let id = app.app_id.as_deref().unwrap_or("").to_lowercase();
    if BLOCKED_OPENERS.contains(&id.as_str()) {
        return false;
    }
    let exe = app
        .exe_path
        .replace('\\', "/")
        .rsplit('/')
        .next()
        .unwrap_or("")
        .to_lowercase();
    let exe = exe.trim_end_matches(".app");
    !BLOCKED_OPENER_NAMES.contains(&exe)
        && !matches!(exe, "terminal" | "iterm" | "script editor" | "automator" | "installer")
}

/// `file:///x/y` to `/x/y` (or `C:\x\y` on Windows), for file URLs only.
pub fn file_url_to_path(url: &str) -> Option<String> {
    let u = url::Url::parse(url).ok()?;
    if u.scheme() != "file" || u.host_str().is_some_and(|h| !h.is_empty() && h != "localhost") {
        return None;
    }
    u.to_file_path().ok().map(|p| p.to_string_lossy().to_string())
}

pub fn path_to_file_url(path: &str) -> Option<String> {
    url::Url::from_file_path(path).ok().map(|u| u.to_string())
}

/// Editors that the VS Code extension runs in, by the `app` id it reports.
pub struct Editor {
    pub app: &'static str,
    pub name: &'static str,
    pub mac_bundle_id: &'static str,
    /// Relative to %LOCALAPPDATA% or %ProgramFiles%.
    pub windows_exe: &'static [&'static str],
    pub linux_bin: &'static [&'static str],
}

pub const EDITORS: &[Editor] = &[
    Editor {
        app: "vscode",
        name: "Visual Studio Code",
        mac_bundle_id: "com.microsoft.VSCode",
        windows_exe: &["Programs\\Microsoft VS Code\\Code.exe", "Microsoft VS Code\\Code.exe"],
        linux_bin: &["code"],
    },
    Editor {
        app: "vscode-insiders",
        name: "Visual Studio Code - Insiders",
        mac_bundle_id: "com.microsoft.VSCodeInsiders",
        windows_exe: &["Programs\\Microsoft VS Code Insiders\\Code - Insiders.exe"],
        linux_bin: &["code-insiders"],
    },
    Editor {
        app: "cursor",
        name: "Cursor",
        mac_bundle_id: "com.todesktop.230313mzl4w4u92",
        windows_exe: &["Programs\\cursor\\Cursor.exe"],
        linux_bin: &["cursor"],
    },
    Editor {
        app: "windsurf",
        name: "Windsurf",
        mac_bundle_id: "com.exafunction.windsurf",
        windows_exe: &["Programs\\Windsurf\\Windsurf.exe"],
        linux_bin: &["windsurf"],
    },
    Editor {
        app: "vscodium",
        name: "VSCodium",
        mac_bundle_id: "com.vscodium",
        windows_exe: &["Programs\\VSCodium\\VSCodium.exe", "VSCodium\\VSCodium.exe"],
        linux_bin: &["codium"],
    },
];

pub fn editor(app: &str) -> Option<&'static Editor> {
    EDITORS.iter().find(|e| e.app == app)
}

/// Paths an editor may be asked to open: existing absolute files or folders. Editors open, never
/// run, what they are given, so scripts are fine here (unlike `is_safe_document_path`).
pub fn is_safe_editor_path(path: &str) -> bool {
    let p = std::path::Path::new(path);
    p.is_absolute() && !path.starts_with("\\\\") && !path.starts_with("//") && p.exists()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(id: Option<&str>, exe: &str) -> RunningApp {
        RunningApp {
            exe_path: exe.into(),
            display_name: "x".into(),
            app_id: id.map(Into::into),
            foreground: false,
        }
    }

    #[test]
    fn documents_must_exist_and_not_be_programs() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("notes.txt");
        std::fs::write(&doc, "x").unwrap();
        let script = dir.path().join("run.command");
        std::fs::write(&script, "x").unwrap();
        assert!(is_safe_document_path(doc.to_str().unwrap()));
        assert!(!is_safe_document_path(script.to_str().unwrap()));
        assert!(
            !is_safe_document_path(dir.path().to_str().unwrap()),
            "folders are not documents"
        );
        assert!(!is_safe_document_path("relative.txt"));
        assert!(!is_safe_document_path("/does/not/exist.txt"));
        assert!(!is_safe_document_path("\\\\server\\share\\a.docx"));
    }

    #[test]
    fn terminals_and_script_runners_never_open_documents() {
        assert!(!is_allowed_opener(&app(
            Some("com.apple.Terminal"),
            "/System/Applications/Utilities/Terminal.app"
        )));
        assert!(!is_allowed_opener(&app(
            Some("com.googlecode.iterm2"),
            "/Applications/iTerm.app"
        )));
        assert!(!is_allowed_opener(&app(None, "C:\\Windows\\System32\\cmd.exe")));
        assert!(!is_allowed_opener(&app(None, "/usr/bin/gnome-terminal")));
        assert!(is_allowed_opener(&app(
            Some("com.apple.Preview"),
            "/System/Applications/Preview.app"
        )));
        assert!(is_allowed_opener(&app(
            None,
            "C:\\Program Files\\Notepad++\\notepad++.exe"
        )));
    }

    #[test]
    fn file_urls() {
        let (path, url) = if cfg!(windows) {
            ("C:\\Users\\me\\a b.txt", "file:///C:/Users/me/a%20b.txt")
        } else {
            ("/Users/me/a b.txt", "file:///Users/me/a%20b.txt")
        };
        assert_eq!(file_url_to_path(url).as_deref(), Some(path));
        assert_eq!(file_url_to_path("https://a.com/x"), None);
        assert_eq!(file_url_to_path("file://server/share/x"), None, "no network shares");
        assert_eq!(path_to_file_url(path).as_deref(), Some(url));
    }

    #[test]
    fn files_from_launch_arguments() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("report.txt");
        std::fs::write(&f, "x").unwrap();
        let f = f.to_str().unwrap().to_string();
        let args = vec![
            "/usr/bin/editor".to_string(),
            "--new-window".into(),
            "relative.txt".into(),
            f.clone(),
            f.clone(),
            "/nope/x".into(),
            dir.path().to_str().unwrap().into(),
        ];
        assert_eq!(files_from_args(&args), vec![f]);
    }

    #[test]
    fn editors_known() {
        assert_eq!(editor("cursor").unwrap().mac_bundle_id, "com.todesktop.230313mzl4w4u92");
        assert!(editor("notepad").is_none());
    }
}
