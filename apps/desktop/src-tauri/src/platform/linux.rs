//! Linux: run the browser binary found on PATH with the URLs as arguments, else `xdg-open` per URL.
//! Not verified on real hardware yet (README manual checklist).

use super::{spawn, Platform};
use crate::protocol::Browser;

pub struct Linux;

fn binaries(b: Browser) -> &'static [&'static str] {
    match b {
        Browser::Chrome => &["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"],
        Browser::Edge => &["microsoft-edge", "microsoft-edge-stable"],
        Browser::Brave => &["brave-browser", "brave"],
        Browser::Firefox => &["firefox", "firefox-esr"],
        Browser::Opera => &["opera"],
        Browser::Arc | Browser::Safari | Browser::Unknown => &[],
    }
}

fn on_path(bin: &str) -> bool {
    std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).any(|d| d.join(bin).is_file()))
        .unwrap_or(false)
}

impl Platform for Linux {
    fn open_urls(&self, browser: Browser, urls: &[String]) -> Result<(), String> {
        if let Some(bin) = binaries(browser).iter().find(|b| on_path(b)) {
            return spawn(bin, urls);
        }
        for u in urls {
            spawn("xdg-open", std::slice::from_ref(u))?;
        }
        Ok(())
    }
}
