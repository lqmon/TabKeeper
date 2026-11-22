//! macOS: `open -a <Application> <url>...`. `open` is spawned directly, without a shell.

use super::{spawn, Platform};
use crate::protocol::Browser;

pub struct MacOs;

fn app_name(b: Browser) -> Option<&'static str> {
    Some(match b {
        Browser::Chrome => "Google Chrome",
        Browser::Edge => "Microsoft Edge",
        Browser::Brave => "Brave Browser",
        Browser::Arc => "Arc",
        Browser::Opera => "Opera",
        Browser::Firefox => "Firefox",
        Browser::Safari => "Safari",
        Browser::Unknown => return None,
    })
}

impl Platform for MacOs {
    fn open_urls(&self, browser: Browser, urls: &[String]) -> Result<(), String> {
        let mut args: Vec<String> = vec![];
        if let Some(app) = app_name(browser) {
            args.extend(["-a".into(), app.into()]);
        }
        // URLs are checked by `is_launchable` first, so none starts with `-` and none can be read as
        // an option to `open`.
        args.extend(urls.iter().cloned());
        let status = std::process::Command::new("open")
            .args(&args)
            .status()
            .map_err(|e| e.to_string())?;
        if status.success() {
            return Ok(());
        }
        // The named browser is not installed: use the default browser.
        spawn("open", urls)
    }
}
