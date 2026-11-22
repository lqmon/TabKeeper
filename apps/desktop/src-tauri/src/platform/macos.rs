//! macOS: browsers open with `open -a <App>`; running apps come from NSWorkspace (regular
//! activation policy = apps with a Dock icon and menu bar); apps relaunch with `open -b <bundle id>`
//! (or `open <bundle path>`). `open` is spawned directly, without a shell.

use objc2_app_kit::{NSApplicationActivationPolicy, NSWorkspace};

use super::{is_safe_id, spawn, Platform, RunningApp};
use crate::core::apps::dedupe;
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

    fn running_apps(&self) -> Vec<RunningApp> {
        let own_pid = std::process::id() as i32;
        let workspace = NSWorkspace::sharedWorkspace();
        let running = workspace.runningApplications();
        let mut out = vec![];
        for app in running.iter() {
            if app.activationPolicy() != NSApplicationActivationPolicy::Regular || app.processIdentifier() == own_pid {
                continue;
            }
            let name = app.localizedName().map(|n| n.to_string()).unwrap_or_default();
            let bundle_id = app.bundleIdentifier().map(|b| b.to_string());
            let path = app
                .bundleURL()
                .and_then(|u| u.path())
                .map(|p| p.to_string())
                .unwrap_or_default();
            out.push(RunningApp {
                exe_path: path,
                display_name: name,
                app_id: bundle_id,
                foreground: app.isActive(),
            });
        }
        dedupe(out)
    }

    fn launch_app(&self, app: &RunningApp) -> Result<(), String> {
        if let Some(id) = app.app_id.as_deref().filter(|id| is_safe_id(id)) {
            return spawn("open", &["-b".into(), id.into()]);
        }
        if app.exe_path.starts_with('/')
            && app.exe_path.ends_with(".app")
            && std::path::Path::new(&app.exe_path).exists()
        {
            return spawn("open", std::slice::from_ref(&app.exe_path));
        }
        Err(format!("{} can't be found any more", app.display_name))
    }
}
