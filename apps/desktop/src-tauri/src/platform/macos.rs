//! macOS: browsers open with `open -a <App>`; running apps come from NSWorkspace (regular
//! activation policy = apps with a Dock icon and menu bar); apps relaunch with `open -b <bundle id>`
//! (or `open <bundle path>`). `open` is spawned directly, without a shell.

use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use objc2_app_kit::{NSApplicationActivationPolicy, NSWorkspace};

use super::{is_safe_id, Platform, RunningApp};
use crate::core::apps::dedupe;
use crate::core::native_browsers::{self, Dialect, NativeBrowser, NativeRead};
use crate::protocol::{Browser, ReopenTab};

pub struct MacOs;

/// Waits for `open`, which fails when the app or file is gone.
fn open(args: &[String]) -> Result<(), String> {
    let status = Command::new("open").args(args).status().map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("macOS couldn't open it. The app or file may be gone.".into())
    }
}

/// What the program prints, or an error if it takes longer than `limit`.
fn output_within(cmd: &mut Command, limit: Duration) -> Result<String, String> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    // Read while waiting: a program that prints more than the pipe holds (64 KB) only ends once it is read.
    let mut stdout = child.stdout.take().expect("piped above");
    let reader = std::thread::spawn(move || {
        let mut out = String::new();
        let _ = stdout.read_to_string(&mut out);
        out
    });
    let deadline = Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return reader.join().map_err(|_| "could not read the answer".into()),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("the browser didn't answer in time".into());
            }
        }
    }
}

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

fn dialect(b: &NativeBrowser) -> &'static str {
    match b.dialect {
        Dialect::Safari => "safari",
        Dialect::Chromium => "chromium",
    }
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
        // If the named browser is not installed, use the default browser.
        open(&args).or_else(|_| open(urls))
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

    fn open_documents(&self) -> Vec<crate::core::documents::OpenDocument> {
        super::macos_ax::open_documents()
    }

    fn documents_access(&self) -> super::DocumentsAccess {
        if super::macos_ax::is_trusted() {
            super::DocumentsAccess::Granted
        } else {
            super::DocumentsAccess::NeedsPermission
        }
    }

    fn request_documents_access(&self) {
        super::macos_ax::request_trust();
    }

    fn open_documents_in(&self, app: &RunningApp, paths: &[String]) -> Result<(), String> {
        let paths = super::vet_documents(app, paths)?;
        let mut args: Vec<String> = match app.app_id.as_deref().filter(|id| is_safe_id(id)) {
            Some(id) => vec!["-b".into(), id.into()],
            None if app.exe_path.starts_with('/') && app.exe_path.ends_with(".app") => {
                vec!["-a".into(), app.exe_path.clone()]
            }
            None => return Err(format!("{} can't be found any more", app.display_name)),
        };
        // Paths are absolute (start with '/'), so none can be read as an option to `open`.
        args.extend(paths);
        open(&args)
    }

    fn open_in_editor(&self, editor_app: &str, paths: &[String]) -> Result<(), String> {
        let ed = crate::core::documents::editor(editor_app).ok_or("unknown editor")?;
        let paths = super::vet_editor_paths(paths);
        if paths.is_empty() {
            return Err("The files are no longer there.".into());
        }
        let mut args = vec!["-b".to_string(), ed.mac_bundle_id.to_string()];
        args.extend(paths);
        open(&args)
    }

    fn native_browsers_supported(&self) -> bool {
        true
    }

    fn can_read_browser(&self, b: &NativeBrowser) -> bool {
        !b.bundle_id.is_empty()
    }

    fn read_browser(&self, b: &NativeBrowser) -> NativeRead {
        // Find the browser's process first: no process, no Apple Event, so it is never launched
        // (the script checks again, in case it quit in between).
        let pid = NSWorkspace::sharedWorkspace()
            .runningApplications()
            .iter()
            .find(|a| a.bundleIdentifier().is_some_and(|id| id.to_string() == b.bundle_id))
            .map(|a| a.processIdentifier());
        let Some(pid) = pid else { return NativeRead::NotRunning };
        // Fixed script; the bundle id is an argument, never part of the script text.
        let mut script = Command::new("/usr/bin/osascript");
        script.args([
            "-l",
            "JavaScript",
            "-e",
            native_browsers::SCRIPT,
            b.bundle_id,
            dialect(b),
        ]);
        // A browser busy with a modal dialog may not answer; don't hold up the loop.
        match output_within(&mut script, Duration::from_secs(10)) {
            Ok(out) => native_browsers::parse(&out, pid),
            Err(e) => NativeRead::Failed(e),
        }
    }

    fn reopen_in_native_browser(&self, b: &NativeBrowser, tabs: &[ReopenTab]) -> Option<Vec<bool>> {
        // Fixed script; the tabs are data in one JSON argument, never part of the script text.
        let mut script = Command::new("/usr/bin/osascript");
        script.args(["-l", "JavaScript", "-e", native_browsers::REOPEN_SCRIPT]);
        script.args([b.bundle_id, dialect(b), &serde_json::to_string(tabs).ok()?]);
        match output_within(&mut script, Duration::from_secs(20 + tabs.len() as u64)) {
            Ok(out) => serde_json::from_str(out.trim()).unwrap_or(Some(vec![])),
            Err(_) => Some(vec![]),
        }
    }

    fn open_urls_in_bundle(&self, bundle_id: &str, urls: &[String]) -> Result<(), String> {
        if !is_safe_id(bundle_id) {
            return Err("bad bundle id".into());
        }
        let mut args = vec!["-b".to_string(), bundle_id.to_string()];
        // Only http(s) URLs (checked by the caller), so none starts with '-'.
        args.extend(urls.iter().filter(|u| super::is_launchable(u)).cloned());
        open(&args)
    }

    fn boot_id(&self) -> Option<String> {
        // "{ sec = 1764800000, usec = 123 } Fri Dec  5 ..." -> boot-1764800000
        let out = Command::new("sysctl").args(["-n", "kern.boottime"]).output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let secs: String = text
            .split("sec = ")
            .nth(1)?
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        (!secs.is_empty()).then(|| format!("boot-{secs}"))
    }

    fn launch_app(&self, app: &RunningApp) -> Result<(), String> {
        if let Some(id) = app.app_id.as_deref().filter(|id| is_safe_id(id)) {
            return open(&["-b".into(), id.into()]);
        }
        if app.exe_path.starts_with('/')
            && app.exe_path.ends_with(".app")
            && std::path::Path::new(&app.exe_path).exists()
        {
            return open(std::slice::from_ref(&app.exe_path));
        }
        Err(format!("{} can't be found any more", app.display_name))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_answers_larger_than_a_pipe_and_gives_up_on_silence() {
        let mut big = Command::new("/bin/sh");
        big.args(["-c", "head -c 300000 /dev/zero | tr '\\0' x"]);
        assert_eq!(output_within(&mut big, Duration::from_secs(10)).unwrap().len(), 300_000);
        let mut silent = Command::new("/bin/sleep");
        assert!(output_within(silent.arg("5"), Duration::from_millis(100)).is_err());
    }

    #[test]
    fn opening_with_a_missing_app_is_an_error() {
        assert!(open(&["-b".into(), "dev.tabkeeper.not-installed".into()]).is_err());
    }
}
