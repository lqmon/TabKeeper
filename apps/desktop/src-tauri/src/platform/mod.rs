//! OS-specific adapters behind one trait, one implementation per OS: opening URLs in a browser
//! (the fallback when the extension cannot reopen tabs), listing user-facing running apps, and
//! launching an app again. Autostart, tray and shortcuts use Tauri plugins instead.
//!
//! Nothing here goes through a shell: programs are spawned directly with the URLs as separate
//! arguments, and only http(s) and file URLs are accepted, so a URL can never become a flag or a
//! command.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod macos_ax;
#[cfg(target_os = "macos")]
pub mod macos_screen;
#[cfg(windows)]
mod windows;

use std::process::Command;

use url::Url;

use crate::protocol::Browser;

pub use crate::core::apps::RunningApp;
pub use crate::core::documents::OpenDocument;
use crate::core::documents::{is_allowed_opener, is_safe_document_path, is_safe_editor_path};

/// Whether TabKeeper can see which documents other apps have open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DocumentsAccess {
    /// Works now.
    Granted,
    /// macOS: needs the Accessibility permission.
    NeedsPermission,
    /// Linux: only files given to apps when they started are visible.
    Limited,
    /// Windows: files given at start, plus window titles matched to the Recent folder (D53).
    RecentFiles,
}

/// Checks shared by every OS before handing paths to an app. Returns the paths that pass.
pub fn vet_documents(app: &RunningApp, paths: &[String]) -> Result<Vec<String>, String> {
    if !is_allowed_opener(app) {
        return Err(format!(
            "{} is not used to reopen documents, for safety.",
            app.display_name
        ));
    }
    let ok: Vec<String> = paths.iter().filter(|p| is_safe_document_path(p)).cloned().collect();
    if ok.is_empty() {
        return Err("The file is missing, or is a kind TabKeeper doesn't reopen.".into());
    }
    Ok(ok)
}

pub fn vet_editor_paths(paths: &[String]) -> Vec<String> {
    paths.iter().filter(|p| is_safe_editor_path(p)).cloned().collect()
}

pub trait Platform: Send + Sync {
    /// Opens `urls` in `browser` (or the default browser when it cannot be found).
    fn open_urls(&self, browser: Browser, urls: &[String]) -> Result<(), String>;

    /// User-facing apps that are running now (not background services), deduped.
    fn running_apps(&self) -> Vec<RunningApp> {
        vec![]
    }

    /// Starts the app again. Only the app: its documents and windows are not restored.
    fn launch_app(&self, _app: &RunningApp) -> Result<(), String> {
        Err("launching apps is not supported on this OS".into())
    }

    /// Documents other apps have open now (best effort; see `documents_access`).
    fn open_documents(&self) -> Vec<OpenDocument> {
        vec![]
    }

    fn documents_access(&self) -> DocumentsAccess {
        DocumentsAccess::Limited
    }

    /// macOS: shows the system prompt for the Accessibility permission. Elsewhere a no-op.
    fn request_documents_access(&self) {}

    /// Opens files in the given app. Callers pass paths already checked with `vet_documents`.
    fn open_documents_in(&self, _app: &RunningApp, _paths: &[String]) -> Result<(), String> {
        Err("reopening documents is not supported on this OS".into())
    }

    /// Opens files or folders in an editor (VS Code and forks) when its extension isn't connected.
    fn open_in_editor(&self, _editor_app: &str, _paths: &[String]) -> Result<(), String> {
        Err("opening files in an editor is not supported on this OS".into())
    }

    /// Identifies this boot of the machine, so a reboot reads as a new session.
    fn boot_id(&self) -> Option<String> {
        None
    }

    /// Whether browsers can be read without the extension here (macOS and Windows).
    fn native_browsers_supported(&self) -> bool {
        false
    }

    /// Whether this browser can be read here (macOS: Apple Events; Windows: session files).
    fn can_read_browser(&self, _b: &crate::core::native_browsers::NativeBrowser) -> bool {
        false
    }

    /// Reads a browser's windows and tabs (macOS over Apple Events, Windows from its session
    /// files). Never launches the browser.
    fn read_browser(
        &self,
        _b: &crate::core::native_browsers::NativeBrowser,
    ) -> crate::core::native_browsers::NativeRead {
        crate::core::native_browsers::NativeRead::Failed("only available on macOS".into())
    }

    /// Opens web pages in the browser with this bundle id. Callers pass URLs checked with `is_launchable`.
    fn open_urls_in_bundle(&self, _bundle_id: &str, _urls: &[String]) -> Result<(), String> {
        Err("only available on macOS".into())
    }

    /// Opens web pages in a browser read without the extension. Callers pass URLs checked with
    /// `is_launchable`.
    fn open_in_native_browser(
        &self,
        b: &crate::core::native_browsers::NativeBrowser,
        urls: &[String],
    ) -> Result<(), String> {
        self.open_urls_in_bundle(b.bundle_id, urls)
    }

    /// Reopens tabs in their own windows in a browser read over Apple Events: whether each one
    /// opened, in order (empty when the browser didn't answer). None when it can't be asked, so
    /// nothing was opened. Callers pass URLs checked with `is_launchable`.
    fn reopen_in_native_browser(
        &self,
        _b: &crate::core::native_browsers::NativeBrowser,
        _tabs: &[crate::protocol::ReopenTab],
    ) -> Option<Vec<bool>> {
        None
    }
}

/// Bundle ids, desktop ids: letters, digits and . - _ only, so they can never be read as options.
pub fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && !id.starts_with('-')
        && id.len() < 256
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

/// Only web pages are handed to the OS. `file:` is refused too: without `-a`, macOS `open` launches
/// a `.app` or `.command` it points at, and Windows' `FileProtocolHandler` runs an `.exe`, so a
/// stored or imported `file:` URL could start a program (SECURITY.md, finding H1). Everything else
/// (javascript:, custom protocol handlers, chrome://) is refused as well; the extension can still
/// reopen those it is allowed to.
pub fn is_launchable(url: &str) -> bool {
    matches!(
        Url::parse(url).map(|u| u.scheme().to_string()).as_deref(),
        Ok("http" | "https")
    )
}

pub fn spawn(program: &str, args: &[String]) -> Result<(), String> {
    Command::new(program)
        .args(args)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("could not start {program}: {e}"))
}

pub fn current() -> Box<dyn Platform> {
    #[cfg(target_os = "macos")]
    return Box::new(macos::MacOs);
    #[cfg(windows)]
    return Box::new(windows::Windows::default());
    #[cfg(target_os = "linux")]
    return Box::new(linux::Linux::default());
    #[allow(unreachable_code)]
    Box::new(Unsupported)
}

pub struct Unsupported;
impl Platform for Unsupported {
    fn open_urls(&self, _: Browser, _: &[String]) -> Result<(), String> {
        Err("opening URLs is not supported on this OS".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_ids() {
        assert!(is_safe_id("com.google.Chrome"));
        assert!(is_safe_id("org.gnome.Nautilus.desktop"));
        assert!(!is_safe_id("-a"));
        assert!(!is_safe_id("a b"));
        assert!(!is_safe_id("a;rm"));
    }

    #[test]
    fn this_os_lists_apps_without_panicking() {
        // Real call against the machine running the tests. On macOS and Windows a desktop session
        // has at least one app; CI may run headless, so only the shape is checked.
        let apps = current().running_apps();
        for a in &apps {
            assert!(!a.display_name.is_empty());
        }
    }

    #[test]
    fn only_web_and_file_urls_are_launchable() {
        for ok in ["https://a.com", "http://localhost:3000/x?y=1&z=2"] {
            assert!(is_launchable(ok), "{ok}");
        }
        for bad in [
            "javascript:alert(1)",
            "--incognito",
            "-a Calculator",
            "chrome://settings",
            "ms-settings:",
            "vscode://x",
            "about:blank",
            "file:///tmp/a.pdf",
            "file:///Applications/Calculator.app",
            "file:///C:/Windows/System32/calc.exe",
            "file://attacker/share/evil.exe",
            "",
        ] {
            assert!(!is_launchable(bad), "{bad}");
        }
    }
}
