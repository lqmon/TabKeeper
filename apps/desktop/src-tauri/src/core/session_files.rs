//! Reading browser tabs from the browser's own session files (Windows, D52). Browsers write their
//! open windows and tabs to disk so they can restore them after a crash; TabKeeper reads those
//! files. Read-only: the browser is never touched, and no permission prompt is involved.
//!
//! - Firefox: `<profile>/sessionstore-backups/recovery.jsonlz4`, JSON compressed with Mozilla's
//!   LZ4 variant ("mozLz40\0", the decompressed size, one LZ4 block). Rewritten at most every 15 s
//!   while tabs change.
//! - Chromium browsers: `<profile>/Sessions/Session_<time>`, the SNSS format: a log of commands
//!   (tab moved to window, tab navigated, tab closed…) replayed here to get the current state. A
//!   new file is started at each launch.
//!
//! Everything here is plain file reading and parsing, so it is tested on every OS; finding the
//! browser's process (for the session id and the freshness check) is `platform::windows`.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde::Deserialize;

use super::native_browsers::{NativeRead, NativeWindow};

/// Larger session files are refused rather than read (a normal one is well under 10 MB).
const MAX_FILE: u64 = 64 * 1024 * 1024;
const MAX_DECOMPRESSED: usize = 128 * 1024 * 1024;
/// A file last written this long before the browser started belongs to its previous run.
const START_SLACK: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Firefox,
    Chromium,
}

/// Where a browser keeps its session files on Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowsSource {
    pub format: Format,
    /// File name of the browser's executable, e.g. "chrome.exe".
    pub exe: &'static str,
    /// `true`: under %APPDATA% (Roaming); `false`: under %LOCALAPPDATA%.
    pub roaming: bool,
    /// Firefox: the folder holding `profiles.ini`. Chromium: the "User Data" folder, or the profile
    /// itself (Opera).
    pub dir: &'static str,
}

// ---------------------------------------------------------------------------------------------
// Firefox

/// Decompresses one raw LZ4 block, refusing anything malformed or larger than `limit`.
pub fn lz4_block(src: &[u8], limit: usize) -> Result<Vec<u8>, &'static str> {
    let mut out: Vec<u8> = Vec::with_capacity(limit.min(src.len() * 4));
    let mut i = 0;
    let len = |i: &mut usize, mut n: usize| -> Result<usize, &'static str> {
        if n == 15 {
            loop {
                let b = *src.get(*i).ok_or("truncated length")?;
                *i += 1;
                n += b as usize;
                if b != 255 {
                    break;
                }
            }
        }
        Ok(n)
    };
    while i < src.len() {
        let token = src[i];
        i += 1;
        let lit = len(&mut i, (token >> 4) as usize)?;
        let end = i
            .checked_add(lit)
            .filter(|&e| e <= src.len())
            .ok_or("truncated literals")?;
        if out.len() + lit > limit {
            return Err("too large");
        }
        out.extend_from_slice(&src[i..end]);
        i = end;
        if i == src.len() {
            break; // the last sequence has literals only
        }
        let off = u16::from_le_bytes([*src.get(i).ok_or("truncated")?, *src.get(i + 1).ok_or("truncated")?]) as usize;
        i += 2;
        if off == 0 || off > out.len() {
            return Err("bad offset");
        }
        let m = len(&mut i, (token & 15) as usize)? + 4;
        if out.len() + m > limit {
            return Err("too large");
        }
        let start = out.len() - off;
        for k in 0..m {
            out.push(out[start + k]); // byte by byte: the match may overlap what it writes
        }
    }
    Ok(out)
}

/// Unpacks a `.jsonlz4` / `.baklz4` file.
pub fn mozlz4(data: &[u8]) -> Result<Vec<u8>, &'static str> {
    let body = data.strip_prefix(b"mozLz40\0").ok_or("not a mozLz4 file")?;
    let size = u32::from_le_bytes(body.get(..4).ok_or("truncated")?.try_into().unwrap()) as usize;
    if size > MAX_DECOMPRESSED {
        return Err("too large");
    }
    let out = lz4_block(&body[4..], size)?;
    if out.len() != size {
        return Err("wrong size");
    }
    Ok(out)
}

#[derive(Deserialize)]
struct FfSession {
    #[serde(default)]
    windows: Vec<FfWindow>,
    /// 1-based.
    #[serde(default, rename = "selectedWindow")]
    selected_window: usize,
}

#[derive(Deserialize)]
struct FfWindow {
    #[serde(default)]
    tabs: Vec<FfTab>,
    /// 1-based index of the selected tab.
    #[serde(default)]
    selected: usize,
    #[serde(default, rename = "isPrivate")]
    is_private: bool,
}

#[derive(Deserialize)]
struct FfTab {
    #[serde(default)]
    entries: Vec<FfEntry>,
    /// 1-based index into `entries` of the page shown; 0 or missing means the last.
    #[serde(default)]
    index: usize,
    #[serde(default)]
    pinned: bool,
}

#[derive(Deserialize)]
struct FfEntry {
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    title: Option<String>,
}

/// Windows of a Firefox session file, the selected window first. Closed windows are left out.
pub fn parse_firefox(json: &[u8]) -> Result<Vec<NativeWindow>, String> {
    let s: FfSession = serde_json::from_slice(json).map_err(|e| format!("session file: {e}"))?;
    let mut out: Vec<NativeWindow> = s
        .windows
        .into_iter()
        .map(|w| {
            let mut nw = NativeWindow {
                urls: vec![],
                titles: vec![],
                active: w.selected as u32,
                incognito: w.is_private,
                pinned: vec![],
                id: None,
                bounds: None,
            };
            for t in w.tabs {
                let n = t.entries.len();
                let at = if t.index >= 1 && t.index <= n {
                    t.index - 1
                } else {
                    n.saturating_sub(1)
                };
                let e = t.entries.into_iter().nth(at);
                let (url, title) = e.map(|e| (e.url, e.title)).unwrap_or((None, None));
                nw.urls.push(url);
                nw.titles.push(title);
                nw.pinned.push(t.pinned);
            }
            nw
        })
        .collect();
    if s.selected_window >= 2 && s.selected_window <= out.len() {
        let w = out.remove(s.selected_window - 1);
        out.insert(0, w);
    }
    Ok(out)
}

/// Profile folders listed in `profiles.ini`: `[Profile*] Path=` and `[Install*] Default=`.
pub fn firefox_profiles(ini: &str, base: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = vec![];
    let (mut section, mut path, mut relative) = (String::new(), None::<String>, true);
    let mut flush = |section: &str, path: &mut Option<String>, relative: bool| {
        if let Some(p) = path.take() {
            if section.starts_with("Profile") || section.starts_with("Install") {
                let p = if relative || section.starts_with("Install") {
                    p.split(['/', '\\'])
                        .fold(base.to_path_buf(), |acc, part| acc.join(part))
                } else {
                    PathBuf::from(p)
                };
                if !out.contains(&p) {
                    out.push(p);
                }
            }
        }
    };
    for line in ini.lines().map(str::trim) {
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            flush(&section, &mut path, relative);
            section = name.to_string();
            relative = true;
        } else if let Some((k, v)) = line.split_once('=') {
            match (k.trim(), section.starts_with("Install")) {
                ("Path", false) | ("Default", true) => path = Some(v.trim().to_string()),
                ("IsRelative", false) => relative = v.trim() != "0",
                _ => {}
            }
        }
    }
    flush(&section, &mut path, relative);
    out
}

// ---------------------------------------------------------------------------------------------
// Chromium (SNSS)

/// Reads a `base::Pickle`: a u32 payload size, then 4-byte aligned fields.
struct Pickle<'a> {
    d: &'a [u8],
    i: usize,
}

impl<'a> Pickle<'a> {
    fn new(d: &'a [u8]) -> Self {
        Pickle { d, i: 4 }
    }
    fn bytes(&mut self, n: usize) -> Option<&'a [u8]> {
        let b = self.d.get(self.i..self.i.checked_add(n)?)?;
        self.i += n.div_ceil(4) * 4;
        Some(b)
    }
    fn int(&mut self) -> Option<i32> {
        self.bytes(4).map(|b| i32::from_le_bytes(b.try_into().unwrap()))
    }
    fn string(&mut self) -> Option<String> {
        let n = usize::try_from(self.int()?).ok()?;
        Some(String::from_utf8_lossy(self.bytes(n)?).into_owned())
    }
    fn string16(&mut self) -> Option<String> {
        let n = usize::try_from(self.int()?).ok()?;
        let b = self.bytes(n.checked_mul(2)?)?;
        let units: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        Some(String::from_utf16_lossy(&units))
    }
}

#[derive(Default)]
struct CrTab {
    window: i32,
    index: i32,
    /// Navigation index -> (url, title).
    navs: BTreeMap<i32, (String, String)>,
    selected: Option<i32>,
    pinned: bool,
}

#[derive(Default)]
struct CrWindow {
    selected: i32,
    normal: bool,
}

// Command ids from Chromium's components/sessions/core/session_service_commands.cc.
const SET_TAB_WINDOW: u8 = 0;
const SET_TAB_INDEX_IN_WINDOW: u8 = 2;
const PRUNED_FROM_BACK: u8 = 5;
const UPDATE_TAB_NAVIGATION: u8 = 6;
const SET_SELECTED_NAVIGATION_INDEX: u8 = 7;
const SET_SELECTED_TAB_IN_INDEX: u8 = 8;
const SET_WINDOW_TYPE: u8 = 9;
const PRUNED_FROM_FRONT: u8 = 11;
const SET_PINNED_STATE: u8 = 12;
const TAB_CLOSED: u8 = 16;
const WINDOW_CLOSED: u8 = 17;
const SET_ACTIVE_WINDOW: u8 = 20;
const PRUNED: u8 = 24;

fn ints(p: &[u8]) -> impl Iterator<Item = i32> + '_ {
    p.chunks_exact(4).map(|c| i32::from_le_bytes(c.try_into().unwrap()))
}

/// Replays a `Session_*` file. Windows other than normal browser windows (apps, popups, devtools)
/// are left out; Chromium never writes incognito windows to it. The active window comes first.
pub fn parse_snss(data: &[u8]) -> Result<Vec<NativeWindow>, String> {
    if data.get(..4) != Some(b"SNSS") {
        return Err("not a session file".into());
    }
    let mut tabs: HashMap<i32, CrTab> = HashMap::new();
    let mut windows: HashMap<i32, CrWindow> = HashMap::new();
    let mut active_window = None;
    let window = |windows: &mut HashMap<i32, CrWindow>, id: i32| {
        windows.entry(id).or_insert(CrWindow {
            selected: 0,
            normal: true,
        });
    };
    let mut i = 8;
    while i + 2 <= data.len() {
        let size = u16::from_le_bytes([data[i], data[i + 1]]) as usize;
        i += 2;
        if size == 0 || i + size > data.len() {
            break; // a command cut off by a write in progress: the rest isn't there yet
        }
        let (id, p) = (data[i], &data[i + 1..i + size]);
        i += size;
        let v: Vec<i32> = ints(p).take(3).collect();
        let a = |k: usize| v.get(k).copied();
        match id {
            SET_TAB_WINDOW => {
                if let (Some(w), Some(t)) = (a(0), a(1)) {
                    window(&mut windows, w);
                    tabs.entry(t).or_default().window = w;
                }
            }
            SET_TAB_INDEX_IN_WINDOW => {
                if let (Some(t), Some(x)) = (a(0), a(1)) {
                    tabs.entry(t).or_default().index = x;
                }
            }
            SET_SELECTED_NAVIGATION_INDEX => {
                if let (Some(t), Some(x)) = (a(0), a(1)) {
                    tabs.entry(t).or_default().selected = Some(x);
                }
            }
            SET_PINNED_STATE => {
                if let (Some(t), Some(x)) = (a(0), a(1)) {
                    tabs.entry(t).or_default().pinned = x & 0xff != 0;
                }
            }
            SET_SELECTED_TAB_IN_INDEX => {
                if let (Some(w), Some(x)) = (a(0), a(1)) {
                    window(&mut windows, w);
                    windows.get_mut(&w).unwrap().selected = x;
                }
            }
            SET_WINDOW_TYPE => {
                if let (Some(w), Some(x)) = (a(0), a(1)) {
                    window(&mut windows, w);
                    windows.get_mut(&w).unwrap().normal = x == 0;
                }
            }
            SET_ACTIVE_WINDOW => active_window = a(0),
            TAB_CLOSED => {
                if let Some(t) = a(0) {
                    tabs.remove(&t);
                }
            }
            WINDOW_CLOSED => {
                if let Some(w) = a(0) {
                    windows.remove(&w);
                    tabs.retain(|_, t| t.window != w);
                }
            }
            UPDATE_TAB_NAVIGATION => {
                let mut pk = Pickle::new(p);
                let (Some(t), Some(nav), Some(url)) = (pk.int(), pk.int(), pk.string()) else {
                    continue;
                };
                let title = pk.string16().unwrap_or_default();
                tabs.entry(t).or_default().navs.insert(nav, (url, title));
            }
            PRUNED_FROM_BACK => {
                if let (Some(t), Some(x)) = (a(0), a(1)) {
                    if let Some(tab) = tabs.get_mut(&t) {
                        tab.navs.retain(|&k, _| k < x);
                    }
                }
            }
            PRUNED_FROM_FRONT | PRUNED => {
                let (t, at, n) = match id {
                    PRUNED => (a(0), a(1), a(2)),
                    _ => (a(0), Some(0), a(1)),
                };
                if let (Some(t), Some(at), Some(n)) = (t, at, n) {
                    if let Some(tab) = tabs.get_mut(&t) {
                        let navs = std::mem::take(&mut tab.navs);
                        tab.navs = navs
                            .into_iter()
                            .filter(|&(k, _)| k < at || k >= at.saturating_add(n))
                            .map(|(k, v)| (if k >= at { k - n } else { k }, v))
                            .collect();
                        if let Some(s) = tab.selected.filter(|&s| s >= at) {
                            tab.selected = Some((s - n).max(at.min(s)));
                        }
                    }
                }
            }
            _ => {}
        }
    }

    let mut ids: Vec<i32> = windows.iter().filter(|(_, w)| w.normal).map(|(&id, _)| id).collect();
    ids.sort_by_key(|&id| (Some(id) != active_window, id));
    let mut out = vec![];
    for wid in ids {
        let mut ts: Vec<(&i32, &CrTab)> = tabs.iter().filter(|(_, t)| t.window == wid).collect();
        if ts.is_empty() {
            continue;
        }
        ts.sort_by_key(|(&id, t)| (t.index, id));
        let selected = windows[&wid].selected;
        let mut w = NativeWindow {
            urls: vec![],
            titles: vec![],
            active: 0,
            incognito: false,
            pinned: vec![],
            id: None,
            bounds: None,
        };
        for (pos, (_, t)) in ts.iter().enumerate() {
            let nav = t
                .selected
                .and_then(|s| t.navs.get(&s))
                .or_else(|| t.navs.values().next_back());
            w.urls.push(nav.map(|n| n.0.clone()));
            w.titles.push(nav.map(|n| n.1.clone()));
            w.pinned.push(t.pinned);
            if t.index == selected {
                w.active = pos as u32 + 1;
            }
        }
        out.push(w);
    }
    Ok(out)
}

// ---------------------------------------------------------------------------------------------
// Finding the browser and reading the files

/// A running process, as the OS reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Proc {
    pub pid: u32,
    pub parent: Option<u32>,
    /// Executable file name, e.g. "chrome.exe".
    pub name: String,
    /// Seconds since the Unix epoch.
    pub started: u64,
}

/// The browser's main process: named `exe`, with a parent that isn't the browser too (its tab and
/// helper processes are children of the main one). The oldest, if several profiles run apart.
pub fn main_process<'a>(procs: &'a [Proc], exe: &str) -> Option<&'a Proc> {
    let is = |p: &Proc| p.name.eq_ignore_ascii_case(exe);
    procs
        .iter()
        .filter(|p| is(p))
        .filter(|p| {
            !p.parent
                .and_then(|pp| procs.iter().find(|q| q.pid == pp))
                .is_some_and(is)
        })
        .min_by_key(|p| (p.started, p.pid))
}

fn modified(p: &Path) -> Option<SystemTime> {
    std::fs::metadata(p)
        .ok()
        .filter(|m| m.is_file())
        .and_then(|m| m.modified().ok())
}

fn read_capped(p: &Path) -> Result<Vec<u8>, String> {
    let len = std::fs::metadata(p).map_err(|e| e.to_string())?.len();
    if len > MAX_FILE {
        return Err("session file too large".into());
    }
    std::fs::read(p).map_err(|e| e.to_string())
}

/// Firefox: the session file of the profile written to most recently.
fn firefox_file(dir: &Path) -> Option<(PathBuf, SystemTime)> {
    let ini = std::fs::read_to_string(dir.join("profiles.ini")).ok()?;
    firefox_profiles(&ini, dir)
        .into_iter()
        .map(|p| p.join("sessionstore-backups").join("recovery.jsonlz4"))
        .filter_map(|f| modified(&f).map(|m| (f, m)))
        .max_by_key(|(_, m)| *m)
}

/// Chromium: the newest `Session_*` file of each profile under `dir` (or of `dir` itself).
fn chromium_files(dir: &Path) -> Vec<(PathBuf, SystemTime)> {
    let mut profiles = vec![dir.to_path_buf()];
    if let Ok(rd) = std::fs::read_dir(dir) {
        profiles.extend(rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()));
    }
    profiles
        .into_iter()
        .filter_map(|p| {
            std::fs::read_dir(p.join("Sessions"))
                .ok()?
                .flatten()
                .filter(|e| e.file_name().to_string_lossy().starts_with("Session_"))
                .filter_map(|e| modified(&e.path()).map(|m| (e.path(), m)))
                .max_by_key(|(_, m)| *m)
        })
        .collect()
}

/// Reads the session files, keeping the last answer per file so an unchanged file isn't parsed
/// again every 15 seconds.
#[derive(Default)]
pub struct SessionReader {
    cache: Mutex<HashMap<PathBuf, (SystemTime, Vec<NativeWindow>)>>,
}

impl SessionReader {
    fn parse(&self, path: &Path, mtime: SystemTime, format: Format) -> Result<Vec<NativeWindow>, String> {
        if let Some((m, w)) = self.cache.lock().unwrap().get(path) {
            if *m == mtime {
                return Ok(w.clone());
            }
        }
        let data = read_capped(path)?;
        let windows = match format {
            Format::Firefox => match mozlz4(&data) {
                Ok(json) => parse_firefox(&json),
                Err(e) => Err(e.to_string()),
            }
            // Firefox writes the previous version next to it; use that if this one is unreadable.
            .or_else(|e| {
                let bak = read_capped(&path.with_extension("baklz4")).map_err(|_| e.clone())?;
                parse_firefox(&mozlz4(&bak).map_err(|_| e)?)
            })?,
            Format::Chromium => parse_snss(&data)?,
        };
        self.cache
            .lock()
            .unwrap()
            .insert(path.to_path_buf(), (mtime, windows.clone()));
        Ok(windows)
    }

    /// Reads the browser whose main process is `pid`, started at `started`. Files last written
    /// before it started belong to its previous run and are ignored (`Pending` until it writes).
    pub fn read(&self, format: Format, dir: &Path, pid: i32, started: SystemTime) -> NativeRead {
        let fresh = |m: &SystemTime| *m + START_SLACK >= started;
        let files: Vec<(PathBuf, SystemTime)> = match format {
            Format::Firefox => firefox_file(dir).into_iter().collect(),
            Format::Chromium => chromium_files(dir),
        };
        if files.is_empty() {
            return NativeRead::Failed("no session file found".into());
        }
        let files: Vec<_> = files.into_iter().filter(|(_, m)| fresh(m)).collect();
        if files.is_empty() {
            return NativeRead::Pending;
        }
        let mut windows = vec![];
        for (path, mtime) in files {
            match self.parse(&path, mtime, format) {
                Ok(w) => windows.extend(w),
                Err(e) => return NativeRead::Failed(e),
            }
        }
        NativeRead::Tabs { pid, windows }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures/sessions")
                .join(name),
        )
        .unwrap()
    }

    #[test]
    fn lz4_decodes_literals_overlapping_matches_and_refuses_bad_input() {
        // "abc" then a match of 9 at offset 3 ("abcabcabc"), then the literal "!".
        let block = [0x35, b'a', b'b', b'c', 3, 0, 0x10, b'!'];
        assert_eq!(lz4_block(&block, 100).unwrap(), b"abcabcabcabc!");
        assert_eq!(lz4_block(&block, 5), Err("too large"));
        assert_eq!(lz4_block(&[0x10, b'a', 9, 0], 100), Err("bad offset"));
        assert_eq!(lz4_block(&[0x50, b'a'], 100), Err("truncated literals"));
        assert!(mozlz4(b"notmozlz4").is_err());
    }

    /// Compressed with the real `lz4` tool (tests/fixtures/sessions/README.md).
    #[test]
    fn reads_a_firefox_session_file() {
        let json = mozlz4(&fixture("firefox-recovery.jsonlz4")).unwrap();
        let w = parse_firefox(&json).unwrap();
        // selectedWindow is 2, so it comes first. Closed windows are not included.
        assert_eq!(w.len(), 2);
        assert_eq!(w[0].urls, [Some("https://example.org/three".into()), None]);
        assert_eq!(
            w[1].urls,
            [
                Some("https://example.com/one".into()),
                Some("https://example.com/two".into()), // index 2 of 3: the back/forward position
                Some("about:newtab".into())
            ]
        );
        assert_eq!(w[1].titles[1].as_deref(), Some("Two"));
        assert_eq!((w[1].active, w[1].pinned.as_slice()), (2, &[true, false, false][..]));
    }

    #[test]
    fn reads_profiles_ini() {
        let ini = "[Install308046B0AF4A39CB]\nDefault=Profiles/abc.default-release\nLocked=1\n\n\
                   [Profile1]\nName=default\nIsRelative=1\nPath=Profiles/xyz.default\n\n\
                   [Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/abc.default-release\n\n\
                   [Profile2]\nIsRelative=0\nPath=D:\\Firefox\\work\n\n[General]\nVersion=2\n";
        let base = Path::new("base");
        assert_eq!(
            firefox_profiles(ini, base),
            [
                base.join("Profiles").join("abc.default-release"),
                base.join("Profiles").join("xyz.default"),
                PathBuf::from("D:\\Firefox\\work"),
            ]
        );
    }

    /// A real file from Chromium 147 with three local pages open (tests/fixtures/sessions/README.md).
    #[test]
    fn reads_a_real_chromium_session_file() {
        let w = parse_snss(&fixture("chromium-Session_13440977194240920")).unwrap();
        assert_eq!(w.len(), 1);
        let urls: Vec<_> = w[0].urls.iter().map(|u| u.as_deref().unwrap()).collect();
        assert_eq!(
            urls,
            [
                "http://127.0.0.1:4199/alpha.html",
                "http://127.0.0.1:4199/beta.html",
                "http://127.0.0.1:4199/gamma.html"
            ]
        );
        // Chromium wrote these entries before the pages' titles had loaded.
        assert_eq!(w[0].titles[1].as_deref(), Some(""));
        assert_eq!(w[0].active, 3);
    }

    // Builds SNSS commands by hand for what the real file doesn't show.
    fn cmd(out: &mut Vec<u8>, id: u8, payload: &[u8]) {
        out.extend(((payload.len() + 1) as u16).to_le_bytes());
        out.push(id);
        out.extend(payload);
    }
    fn le(v: &[i32]) -> Vec<u8> {
        v.iter().flat_map(|x| x.to_le_bytes()).collect()
    }
    fn nav(tab: i32, index: i32, url: &str, title: &str) -> Vec<u8> {
        let pad = |b: &mut Vec<u8>| b.resize(b.len().div_ceil(4) * 4, 0);
        let mut b = le(&[0, tab, index, url.len() as i32]);
        b.extend(url.as_bytes());
        pad(&mut b);
        b.extend((title.encode_utf16().count() as i32).to_le_bytes());
        b.extend(title.encode_utf16().flat_map(|u| u.to_le_bytes()));
        pad(&mut b);
        b
    }

    #[test]
    fn replays_closes_moves_back_navigation_and_window_types() {
        let mut f = b"SNSS".to_vec();
        f.extend(3i32.to_le_bytes());
        // Window 1 (normal) with tabs 10, 11, 12; window 2 is an app window; window 3 gets closed.
        for (t, x) in [(10, 0), (11, 1), (12, 2)] {
            cmd(&mut f, SET_TAB_WINDOW, &le(&[1, t]));
            cmd(&mut f, SET_TAB_INDEX_IN_WINDOW, &le(&[t, x]));
        }
        cmd(&mut f, SET_WINDOW_TYPE, &le(&[2, 2]));
        cmd(&mut f, SET_TAB_WINDOW, &le(&[2, 20]));
        cmd(
            &mut f,
            UPDATE_TAB_NAVIGATION,
            &nav(20, 0, "https://app.example/", "App"),
        );
        cmd(&mut f, SET_TAB_WINDOW, &le(&[3, 30]));
        cmd(&mut f, UPDATE_TAB_NAVIGATION, &nav(30, 0, "https://gone.example/", ""));
        cmd(&mut f, WINDOW_CLOSED, &le(&[3, 0, 0, 0]));
        // Tab 10 went a → b, then back to a.
        cmd(&mut f, UPDATE_TAB_NAVIGATION, &nav(10, 0, "https://a.example/", "A"));
        cmd(&mut f, UPDATE_TAB_NAVIGATION, &nav(10, 1, "https://b.example/", "B"));
        cmd(&mut f, SET_SELECTED_NAVIGATION_INDEX, &le(&[10, 0]));
        // Tab 11 is pinned; tab 12 is closed; tab 11 then moves to the end.
        cmd(&mut f, UPDATE_TAB_NAVIGATION, &nav(11, 0, "https://c.example/", "Ç"));
        cmd(&mut f, SET_PINNED_STATE, &le(&[11, 1]));
        cmd(
            &mut f,
            UPDATE_TAB_NAVIGATION,
            &nav(12, 0, "https://closed.example/", ""),
        );
        cmd(&mut f, TAB_CLOSED, &le(&[12, 0, 0, 0]));
        cmd(&mut f, SET_TAB_INDEX_IN_WINDOW, &le(&[11, 5]));
        cmd(&mut f, SET_SELECTED_TAB_IN_INDEX, &le(&[1, 5]));
        // History pruned from the front of tab 10: entry 0 removed, entry 1 becomes 0.
        cmd(&mut f, PRUNED, &le(&[10, 0, 1]));
        cmd(&mut f, SET_SELECTED_NAVIGATION_INDEX, &le(&[10, 0]));
        // A command cut off mid-write is ignored.
        f.extend([40, 0, UPDATE_TAB_NAVIGATION, 1]);

        let w = parse_snss(&f).unwrap();
        assert_eq!(w.len(), 1, "app and closed windows are left out");
        let urls: Vec<_> = w[0].urls.iter().map(|u| u.as_deref().unwrap()).collect();
        assert_eq!(urls, ["https://b.example/", "https://c.example/"]);
        assert_eq!(w[0].titles[1].as_deref(), Some("Ç"));
        assert_eq!((w[0].active, w[0].pinned.as_slice()), (2, &[false, true][..]));
        assert!(parse_snss(b"NOPE").is_err());
    }

    #[test]
    fn finds_the_main_process() {
        let p = |pid, parent, name: &str, started| Proc {
            pid,
            parent,
            name: name.into(),
            started,
        };
        let procs = [
            p(4, None, "explorer.exe", 1),
            p(10, Some(4), "chrome.exe", 50),
            p(11, Some(10), "chrome.exe", 51),
            p(12, Some(10), "Chrome.exe", 40),
            p(20, Some(4), "firefox.exe", 60),
        ];
        assert_eq!(main_process(&procs, "chrome.exe").map(|p| p.pid), Some(10));
        assert_eq!(main_process(&procs, "FIREFOX.EXE").map(|p| p.pid), Some(20));
        assert_eq!(main_process(&procs, "msedge.exe"), None);
    }

    #[test]
    fn ignores_files_from_before_the_browser_started_and_caches_reads() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join("Default").join("Sessions");
        std::fs::create_dir_all(&sessions).unwrap();
        let reader = SessionReader::default();
        assert!(matches!(
            reader.read(Format::Chromium, dir.path(), 1, SystemTime::now()),
            NativeRead::Failed(_)
        ));
        std::fs::write(
            sessions.join("Session_1"),
            fixture("chromium-Session_13440977194240920"),
        )
        .unwrap();
        let later = SystemTime::now() + Duration::from_secs(60);
        assert_eq!(reader.read(Format::Chromium, dir.path(), 1, later), NativeRead::Pending);
        let earlier = SystemTime::now() - Duration::from_secs(60);
        let NativeRead::Tabs { pid, windows } = reader.read(Format::Chromium, dir.path(), 9, earlier) else {
            panic!()
        };
        assert_eq!((pid, windows[0].urls.len()), (9, 3));
        assert_eq!(reader.cache.lock().unwrap().len(), 1);

        // Firefox: profiles.ini → profile → sessionstore-backups/recovery.jsonlz4.
        let ff = dir.path().join("Mozilla");
        let backups = ff.join("Profiles").join("p.default").join("sessionstore-backups");
        std::fs::create_dir_all(&backups).unwrap();
        std::fs::write(
            ff.join("profiles.ini"),
            "[Profile0]\nIsRelative=1\nPath=Profiles/p.default\n",
        )
        .unwrap();
        std::fs::write(backups.join("recovery.jsonlz4"), b"mozLz40\0broken").unwrap();
        std::fs::write(backups.join("recovery.baklz4"), fixture("firefox-recovery.jsonlz4")).unwrap();
        let NativeRead::Tabs { windows, .. } = reader.read(Format::Firefox, &ff, 4, earlier) else {
            panic!()
        };
        assert_eq!(windows.len(), 2, "falls back to the backup copy");
    }
}
