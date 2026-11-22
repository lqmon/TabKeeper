//! Windows: start the browser's executable directly with the URLs as arguments (CreateProcess
//! quoting, no `cmd.exe`, so `&` in a URL stays a character). If the executable is not in its usual
//! place, each URL goes to the default browser through `rundll32 url.dll,FileProtocolHandler`,
//! which is ShellExecute without a shell.
//! Not verified on real hardware yet (README manual checklist).

use std::path::PathBuf;

use super::{spawn, Platform};
use crate::protocol::Browser;

pub struct Windows;

fn candidates(b: Browser) -> Vec<PathBuf> {
    let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let roots: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
        .iter()
        .filter_map(|k| env(k))
        .collect();
    let rel: &[&str] = match b {
        Browser::Chrome => &["Google\\Chrome\\Application\\chrome.exe"],
        Browser::Edge => &["Microsoft\\Edge\\Application\\msedge.exe"],
        Browser::Brave => &["BraveSoftware\\Brave-Browser\\Application\\brave.exe"],
        Browser::Firefox => &["Mozilla Firefox\\firefox.exe"],
        Browser::Opera => &["Programs\\Opera\\opera.exe", "Opera\\opera.exe"],
        Browser::Arc => {
            &["Packages\\TheBrowserCompany.Arc_ttt1ap7aakyb4\\LocalCache\\Local\\Microsoft\\WindowsApps\\Arc.exe"]
        }
        Browser::Safari | Browser::Unknown => &[],
    };
    roots.iter().flat_map(|r| rel.iter().map(move |p| r.join(p))).collect()
}

impl Platform for Windows {
    fn open_urls(&self, browser: Browser, urls: &[String]) -> Result<(), String> {
        if let Some(exe) = candidates(browser).into_iter().find(|p| p.is_file()) {
            return spawn(&exe.to_string_lossy(), urls);
        }
        for u in urls {
            spawn("rundll32", &["url.dll,FileProtocolHandler".to_string(), u.clone()])?;
        }
        Ok(())
    }
}
