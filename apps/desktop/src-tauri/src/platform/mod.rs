//! OS-specific adapters behind one trait, one implementation per OS. Phase 3 needs only
//! "open these URLs in this browser" (the fallback when the extension cannot reopen tabs);
//! running apps, app launching and autostart are added in Phase 5.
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

pub trait Platform: Send + Sync {
    /// Opens `urls` in `browser` (or the default browser when it cannot be found).
    fn open_urls(&self, browser: Browser, urls: &[String]) -> Result<(), String>;
}

/// Only web pages and local files are handed to the OS. Anything else (javascript:, custom
/// protocol handlers, chrome://) is refused: the extension can still reopen those it is allowed to.
pub fn is_launchable(url: &str) -> bool {
    matches!(
        Url::parse(url).map(|u| u.scheme().to_string()).as_deref(),
        Ok("http" | "https" | "file")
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
    return Box::new(windows::Windows);
    #[cfg(target_os = "linux")]
    return Box::new(linux::Linux);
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
    fn only_web_and_file_urls_are_launchable() {
        for ok in ["https://a.com", "http://localhost:3000/x?y=1&z=2", "file:///tmp/a.pdf"] {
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
            "",
        ] {
            assert!(!is_launchable(bad), "{bad}");
        }
    }
}
