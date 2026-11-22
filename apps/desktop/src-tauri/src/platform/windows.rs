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
            out.push(RunningApp {
                exe_path: exe.to_string_lossy().to_string(),
                display_name: name,
                app_id: None,
                foreground: pid == fg_pid,
            });
        }
        dedupe(out)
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
