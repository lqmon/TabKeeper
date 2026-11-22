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
#[cfg(windows)]
mod windows;

use std::process::Command;

use url::Url;

use crate::protocol::Browser;

pub use crate::core::apps::RunningApp;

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
