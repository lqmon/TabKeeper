//! Windows. Browsers: start the browser's executable directly with the URLs as arguments
//! (CreateProcess quoting, no `cmd.exe`, so `&` in a URL stays a character); if it is not in its
//! usual place, each URL goes to the default browser through `rundll32 url.dll,FileProtocolHandler`.
//! Running apps: processes that own a visible, unowned, titled top-level window (EnumWindows),
//! named from sysinfo. Apps relaunch by starting their executable.
//! Not verified on real hardware yet (README manual checklist); compiled with
//! `cargo check --target x86_64-pc-windows-msvc`.

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;

use sysinfo::{Pid, ProcessesToUpdate, System};
use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::{HWND, LPARAM, TRUE};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible,
    GW_OWNER,
};

use super::{spawn, Platform, RunningApp};
use crate::core::apps::dedupe;
use crate::protocol::Browser;

pub struct Windows {
    /// None if sysinfo cannot read processes here; then no apps are reported.
    sys: Mutex<Option<System>>,
}

impl Default for Windows {
    fn default() -> Self {
        Windows {
            sys: Mutex::new(System::new().ok()),
        }
    }
}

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

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
    // SAFETY: lparam is the &mut HashSet<u32> passed to EnumWindows below, alive for the call.
    let pids = &mut *(lparam as *mut HashSet<u32>);
    if IsWindowVisible(hwnd) != 0 && GetWindow(hwnd, GW_OWNER).is_null() && GetWindowTextLengthW(hwnd) > 0 {
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        pids.insert(pid);
    }
    TRUE
}

impl Windows {
    /// User-facing apps (a visible, unowned, titled top-level window) with their launch arguments.
    fn apps_with_args(&self) -> Vec<(RunningApp, Vec<String>)> {
        let mut pids: HashSet<u32> = HashSet::new();
        let fg_pid = unsafe {
            EnumWindows(Some(collect), &mut pids as *mut _ as LPARAM);
            let mut pid = 0u32;
            GetWindowThreadProcessId(GetForegroundWindow(), &mut pid);
            pid
        };
        let own = std::process::id();
        let mut guard = self.sys.lock().unwrap();
        let Some(sys) = guard.as_mut() else { return vec![] };
        sys.refresh_processes(ProcessesToUpdate::All, true);
        let mut out = vec![];
        for pid in pids.into_iter().filter(|p| *p != own) {
            let Some(p) = sys.process(Pid::from_u32(pid)) else {
                continue;
            };
            let Some(exe) = p.exe() else { continue };
            // Shell and system windows are not "apps I had open".
            let name = exe
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();
            if [
                "explorer",
                "ApplicationFrameHost",
                "TextInputHost",
                "SystemSettings",
                "ShellExperienceHost",
            ]
            .contains(&name.as_str())
            {
                continue;
            }
            let args = p.cmd().iter().map(|a| a.to_string_lossy().to_string()).collect();
            out.push((
                RunningApp {
                    exe_path: exe.to_string_lossy().to_string(),
                    display_name: name,
                    app_id: None,
                    foreground: pid == fg_pid,
                },
                args,
            ));
        }
        out
    }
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

    fn running_apps(&self) -> Vec<RunningApp> {
        dedupe(self.apps_with_args().into_iter().map(|(app, _)| app).collect())
    }

    fn open_documents(&self) -> Vec<crate::core::documents::OpenDocument> {
        let mut out = vec![];
        for (app, args) in self.apps_with_args() {
            for path in crate::core::documents::files_from_args(&args) {
                out.push(crate::core::documents::OpenDocument {
                    app: app.clone(),
                    path,
                    title: None,
                });
            }
        }
        out
    }

    fn open_documents_in(&self, app: &RunningApp, paths: &[String]) -> Result<(), String> {
        let paths = super::vet_documents(app, paths)?;
        let exe = std::path::Path::new(&app.exe_path);
        let unc = app.exe_path.starts_with("\\\\") || app.exe_path.starts_with("//");
        if unc
            || !exe.is_absolute()
            || !exe.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe"))
            || !exe.is_file()
        {
            return Err(format!("{} can't be found any more", app.display_name));
        }
        spawn(&app.exe_path, &paths)
    }

    fn open_in_editor(&self, editor_app: &str, paths: &[String]) -> Result<(), String> {
        let ed = crate::core::documents::editor(editor_app).ok_or("unknown editor")?;
        let paths = super::vet_editor_paths(paths);
        if paths.is_empty() {
            return Err("The files are no longer there.".into());
        }
        let roots: Vec<PathBuf> = ["LOCALAPPDATA", "ProgramFiles"]
            .iter()
            .filter_map(|k| std::env::var_os(k).map(PathBuf::from))
            .collect();
        let exe = roots
            .iter()
            .flat_map(|r| ed.windows_exe.iter().map(move |p| r.join(p)))
            .find(|p| p.is_file());
        match exe {
            Some(exe) => spawn(&exe.to_string_lossy(), &paths),
            None => Err(format!("{} is not installed where TabKeeper looks for it", ed.name)),
        }
    }

    fn boot_id(&self) -> Option<String> {
        System::boot_time().ok().map(|t| format!("boot-{t}"))
    }

    fn launch_app(&self, app: &RunningApp) -> Result<(), String> {
        let path = std::path::Path::new(&app.exe_path);
        // Never a network path (\\server\share\x.exe): only programs on this machine.
        let unc = app.exe_path.starts_with("\\\\") || app.exe_path.starts_with("//");
        if !unc
            && path.is_absolute()
            && path.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe"))
            && path.is_file()
        {
            return spawn(&app.exe_path, &[]);
        }
        Err(format!("{} can't be found any more", app.display_name))
    }
}
