//! Linux. Browsers: the browser binary on PATH with the URLs as arguments, else `xdg-open` per URL.
//! Running apps: processes whose executable matches an installed `.desktop` entry. This works the
//! same on X11 and Wayland but is best effort: Wayland does not let other programs list windows, so
//! there is no "which window is in front" and apps without a `.desktop` file are not listed.
//! Apps relaunch with `gtk-launch <desktop id>`, else by running the executable.
//! Not verified on real hardware yet (README manual checklist).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use sysinfo::{ProcessesToUpdate, System};

use super::{is_safe_id, spawn, Platform, RunningApp};
use crate::core::apps::{dedupe, parse_desktop_entry, DesktopEntry};
use crate::protocol::Browser;

pub struct Linux {
    /// None if sysinfo cannot read processes here; then no apps are reported.
    sys: Mutex<Option<System>>,
}

impl Default for Linux {
    fn default() -> Self {
        Linux {
            sys: Mutex::new(System::new().ok()),
        }
    }
}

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

fn application_dirs() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let data_home = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| home.map(|h| h.join(".local/share")));
    let data_dirs = std::env::var("XDG_DATA_DIRS").unwrap_or_else(|_| "/usr/local/share:/usr/share".into());
    data_home
        .into_iter()
        .chain(data_dirs.split(':').map(PathBuf::from))
        .chain([PathBuf::from("/var/lib/flatpak/exports/share")])
        .map(|d| d.join("applications"))
        .collect()
}

/// exec basename -> entry. Earlier directories win, as in the XDG spec.
fn desktop_entries() -> HashMap<String, DesktopEntry> {
    let mut by_exec = HashMap::new();
    for dir in application_dirs() {
        let Ok(read) = std::fs::read_dir(&dir) else { continue };
        for f in read.flatten() {
            let path = f.path();
            if path.extension() != Some(std::ffi::OsStr::new("desktop")) {
                continue;
            }
            let id = path.file_name().unwrap().to_string_lossy().to_string();
            if let Some(e) = std::fs::read_to_string(&path)
                .ok()
                .and_then(|t| parse_desktop_entry(&id, &t))
            {
                by_exec.entry(e.exec_name.clone()).or_insert(e);
            }
        }
    }
    by_exec
}

impl Linux {
    /// Processes that match an installed `.desktop` entry, with their launch arguments.
    fn apps_with_args(&self) -> Vec<(RunningApp, Vec<String>)> {
        let entries = desktop_entries();
        let own = std::process::id();
        let mut guard = self.sys.lock().unwrap();
        let Some(sys) = guard.as_mut() else { return vec![] };
        sys.refresh_processes(ProcessesToUpdate::All, true);
        let mut out = vec![];
        for (pid, p) in sys.processes() {
            if pid.as_u32() == own {
                continue;
            }
            let exe_name = p
                .exe()
                .and_then(|e| e.file_name())
                .map(|n| n.to_string_lossy().to_string());
            let name = p.name().to_string_lossy().to_string();
            let Some(e) = exe_name
                .as_ref()
                .and_then(|n| entries.get(n))
                .or_else(|| entries.get(&name))
            else {
                continue;
            };
            let args = p.cmd().iter().map(|a| a.to_string_lossy().to_string()).collect();
            out.push((
                RunningApp {
                    exe_path: p.exe().map(|e| e.to_string_lossy().to_string()).unwrap_or_default(),
                    display_name: e.name.clone(),
                    app_id: Some(e.id.clone()),
                    foreground: false,
                },
                args,
            ));
        }
        out
    }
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

    fn running_apps(&self) -> Vec<RunningApp> {
        dedupe(self.apps_with_args().into_iter().map(|(app, _)| app).collect())
    }

    fn open_documents(&self) -> Vec<crate::core::documents::OpenDocument> {
        let mut out = vec![];
        for (app, args) in self.apps_with_args() {
            for path in crate::core::documents::files_from_args(&args) {
                if !out
                    .iter()
                    .any(|d: &crate::core::documents::OpenDocument| d.path == path && d.app.key() == app.key())
                {
                    out.push(crate::core::documents::OpenDocument {
                        app: app.clone(),
                        path,
                        title: None,
                    });
                }
            }
        }
        out
    }

    fn open_documents_in(&self, app: &RunningApp, paths: &[String]) -> Result<(), String> {
        let paths = super::vet_documents(app, paths)?;
        if let Some(id) = app.app_id.as_deref().filter(|id| is_safe_id(id)) {
            if on_path("gtk-launch") {
                let mut args = vec![id.trim_end_matches(".desktop").to_string()];
                args.extend(paths);
                return spawn("gtk-launch", &args);
            }
        }
        let exe = std::path::Path::new(&app.exe_path);
        if exe.is_absolute() && exe.is_file() {
            return spawn(&app.exe_path, &paths);
        }
        Err(format!("{} can't be found any more", app.display_name))
    }

    fn open_in_editor(&self, editor_app: &str, paths: &[String]) -> Result<(), String> {
        let ed = crate::core::documents::editor(editor_app).ok_or("unknown editor")?;
        let paths = super::vet_editor_paths(paths);
        if paths.is_empty() {
            return Err("The files are no longer there.".into());
        }
        match ed.linux_bin.iter().find(|b| on_path(b)) {
            Some(bin) => spawn(bin, &paths),
            None => Err(format!("{} is not on the PATH", ed.name)),
        }
    }

    fn boot_id(&self) -> Option<String> {
        System::boot_time().ok().map(|t| format!("boot-{t}"))
    }

    fn launch_app(&self, app: &RunningApp) -> Result<(), String> {
        if let Some(id) = app.app_id.as_deref().filter(|id| is_safe_id(id)) {
            if on_path("gtk-launch") {
                return spawn("gtk-launch", &[id.trim_end_matches(".desktop").to_string()]);
            }
        }
        let path = std::path::Path::new(&app.exe_path);
        if path.is_absolute() && path.is_file() {
            return spawn(&app.exe_path, &[]);
        }
        Err(format!("{} can't be found any more", app.display_name))
    }
}
