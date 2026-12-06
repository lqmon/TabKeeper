//! Windows. Browsers: start the browser's executable directly with the URLs as arguments
//! (CreateProcess quoting, no `cmd.exe`, so `&` in a URL stays a character); if it is not in its
//! usual place, each URL goes to the default browser through `rundll32 url.dll,FileProtocolHandler`.
//! Running apps: processes that own a visible, unowned, titled top-level window (EnumWindows),
//! named from sysinfo. Apps relaunch by starting their executable.
//! Open documents: files an app was started with, plus window titles matched to the Recent
//! folder's shortcuts (`core::recent_docs`, D53).
//! Browsers without the extension: the main process is found here, its session files are read by
//! `core::session_files` (D52).
//! Not verified on real hardware yet (README manual checklist); compiled with
//! `cargo check --target x86_64-pc-windows-msvc`.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use sysinfo::{Pid, ProcessesToUpdate, System};
use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::{HWND, LPARAM, TRUE};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetWindow, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
    IsWindowVisible, GW_OWNER,
};

use super::{spawn, Platform, RunningApp};
use crate::core::apps::dedupe;
use crate::core::native_browsers::{NativeBrowser, NativeRead};
use crate::core::recent_docs::{match_titles, RecentReader};
use crate::core::session_files::{main_process, Proc, SessionReader};
use crate::protocol::Browser;

pub struct Windows {
    /// None if sysinfo cannot read processes here; then no apps are reported.
    sys: Mutex<Option<System>>,
    sessions: SessionReader,
    recent: RecentReader,
}

impl Default for Windows {
    fn default() -> Self {
        Windows {
            sys: Mutex::new(System::new().ok()),
            sessions: SessionReader::default(),
            recent: RecentReader::default(),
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

/// Window titles by process id.
type Titles = HashMap<u32, Vec<String>>;

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
    // SAFETY: lparam is the &mut Titles passed to EnumWindows below, alive for the call.
    let titles = &mut *(lparam as *mut Titles);
    let len = GetWindowTextLengthW(hwnd);
    if IsWindowVisible(hwnd) != 0 && GetWindow(hwnd, GW_OWNER).is_null() && len > 0 {
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut buf = vec![0u16; len.min(1024) as usize + 1];
        let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        let title = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
        titles.entry(pid).or_default().push(title);
    }
    TRUE
}

/// A program on this machine (not a network path) that is an .exe with the expected file name.
fn is_local_exe(path: &std::path::Path, name: &str) -> bool {
    let s = path.to_string_lossy();
    !(s.starts_with("\\\\") || s.starts_with("//"))
        && path.is_absolute()
        && path
            .file_name()
            .is_some_and(|f| f.to_string_lossy().eq_ignore_ascii_case(name))
        && path.is_file()
}

impl Windows {
    /// The browser's main process: pid, start time, executable.
    fn browser_process(&self, exe: &str) -> Option<(u32, u64, Option<PathBuf>)> {
        let mut guard = self.sys.lock().unwrap();
        let sys = guard.as_mut()?;
        sys.refresh_processes(ProcessesToUpdate::All, true);
        let procs: Vec<Proc> = sys
            .processes()
            .values()
            .map(|p| Proc {
                pid: p.pid().as_u32(),
                parent: p.parent().map(|pp| pp.as_u32()),
                name: p.name().to_string_lossy().to_string(),
                started: p.start_time(),
            })
            .collect();
        let main = main_process(&procs, exe)?;
        let path = sys
            .process(Pid::from_u32(main.pid))
            .and_then(|p| p.exe())
            .map(PathBuf::from);
        Some((main.pid, main.started, path))
    }

    /// User-facing apps (a visible, unowned, titled top-level window) with their launch arguments
    /// and window titles.
    fn apps_with_args(&self) -> Vec<(RunningApp, Vec<String>, Vec<String>)> {
        let mut pids: Titles = HashMap::new();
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
        for (pid, titles) in pids.into_iter().filter(|(p, _)| *p != own) {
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
                titles,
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
        dedupe(self.apps_with_args().into_iter().map(|(app, _, _)| app).collect())
    }

    fn open_documents(&self) -> Vec<crate::core::documents::OpenDocument> {
        use crate::core::documents::{files_from_args, is_safe_document_path, OpenDocument};
        let apps = self.apps_with_args();
        // Files the app was started with.
        let mut out: Vec<OpenDocument> = vec![];
        for (app, args, _) in &apps {
            for path in files_from_args(args) {
                out.push(OpenDocument {
                    app: app.clone(),
                    path,
                    title: None,
                });
            }
        }
        // Files opened later: a window title naming a file from the Recent folder.
        let recent = std::env::var_os("APPDATA")
            .map(|d| self.recent.read(&PathBuf::from(d).join("Microsoft\\Windows\\Recent")))
            .unwrap_or_default();
        let windows: Vec<(RunningApp, String)> = apps
            .iter()
            .flat_map(|(app, _, titles)| titles.iter().map(move |t| (app.clone(), t.clone())))
            .collect();
        for d in match_titles(&windows, &recent) {
            let known = out
                .iter()
                .any(|o| o.app.key() == d.app.key() && o.path.eq_ignore_ascii_case(&d.path));
            if !known && is_safe_document_path(&d.path) {
                out.push(d);
            }
        }
        out
    }

    fn documents_access(&self) -> super::DocumentsAccess {
        super::DocumentsAccess::RecentFiles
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

    fn native_browsers_supported(&self) -> bool {
        true
    }

    fn can_read_browser(&self, b: &NativeBrowser) -> bool {
        b.windows.is_some()
    }

    fn read_browser(&self, b: &NativeBrowser) -> NativeRead {
        let Some(src) = b.windows else {
            return NativeRead::Failed("not read on Windows".into());
        };
        let Some((pid, started, _)) = self.browser_process(src.exe) else {
            return NativeRead::NotRunning;
        };
        let Some(root) = std::env::var_os(if src.roaming { "APPDATA" } else { "LOCALAPPDATA" }) else {
            return NativeRead::Failed("no profile folder".into());
        };
        let started = std::time::UNIX_EPOCH + std::time::Duration::from_secs(started);
        self.sessions
            .read(src.format, &PathBuf::from(root).join(src.dir), pid as i32, started)
    }

    fn open_in_native_browser(&self, b: &NativeBrowser, urls: &[String]) -> Result<(), String> {
        // The running browser's own executable first (opens the pages in its front window), then
        // its usual install folder, then the default browser.
        let exe = b.windows.and_then(|src| {
            self.browser_process(src.exe)
                .and_then(|(_, _, path)| path)
                .filter(|p| is_local_exe(p, src.exe))
        });
        match exe {
            Some(exe) => spawn(&exe.to_string_lossy(), urls),
            None => self.open_urls(b.browser, urls),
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
