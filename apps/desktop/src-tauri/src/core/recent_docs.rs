//! Which documents apps have open, on Windows, without accessibility (D53). Two things Windows
//! gives any program of the same user:
//!
//! - Window titles. Most apps put the document's name in them ("Budget.xlsx - Excel",
//!   "*notes.txt - Notepad", "Report - Word").
//! - The Recent folder (`%APPDATA%\Microsoft\Windows\Recent`): a shortcut (`.lnk`) to every file
//!   the user opened lately, with its full path. Explorer and the common file dialogs add to it.
//!
//! A title that names a recently opened file means that app has that file open. The title gives
//! only a name, the shortcut gives the path; together they give the document. Pure; reading the
//! titles and the folder is `platform::windows`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use super::apps::RunningApp;
use super::documents::OpenDocument;

/// Shortcuts read per pass: the most recently written ones.
const MAX_SHORTCUTS: usize = 300;
/// A shortcut is a few hundred bytes; anything far larger isn't one.
const MAX_SHORTCUT_SIZE: u64 = 64 * 1024;

/// A file from the Recent folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecentFile {
    pub path: String,
    /// When the shortcut was last written (opened), ms since the epoch.
    pub opened: i64,
}

// ---------------------------------------------------------------------------------------------
// Shell links (.lnk), [MS-SHLLINK]

const LINK_CLSID: [u8; 16] = [
    0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
];
const HAS_ID_LIST: u32 = 0x1;
const HAS_LINK_INFO: u32 = 0x2;
const VOLUME_ID_AND_LOCAL_BASE_PATH: u32 = 0x1;

fn u16_at(d: &[u8], i: usize) -> Option<usize> {
    Some(u16::from_le_bytes(d.get(i..i + 2)?.try_into().ok()?) as usize)
}
fn u32_at(d: &[u8], i: usize) -> Option<usize> {
    Some(u32::from_le_bytes(d.get(i..i + 4)?.try_into().ok()?) as usize)
}

/// A NUL-terminated string of 8-bit characters (the system code page; read as Latin-1, which is
/// right for ASCII and Western paths, and the Unicode copy is preferred when present).
fn cstr(d: &[u8], i: usize) -> Option<String> {
    let s = d.get(i..)?;
    let end = s.iter().position(|&b| b == 0)?;
    Some(s[..end].iter().map(|&b| b as char).collect())
}

fn wstr(d: &[u8], i: usize) -> Option<String> {
    let s = d.get(i..)?;
    let units: Vec<u16> = s
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|&u| u != 0)
        .collect();
    if units.len() * 2 >= s.len() {
        return None; // no terminator
    }
    String::from_utf16(&units).ok()
}

/// The local file a shortcut points to: LinkInfo's base path plus its suffix. None for network
/// targets, shortcuts without LinkInfo, or anything malformed.
pub fn lnk_target(d: &[u8]) -> Option<String> {
    if u32_at(d, 0)? != 0x4C || d.get(4..20)? != LINK_CLSID {
        return None;
    }
    let flags = u32_at(d, 0x14)? as u32;
    let mut i = 0x4C;
    if flags & HAS_ID_LIST != 0 {
        i += 2 + u16_at(d, i)?;
    }
    if flags & HAS_LINK_INFO == 0 {
        return None;
    }
    let info = d.get(i..i + u32_at(d, i)?)?;
    let header = u32_at(info, 4)?;
    if u32_at(info, 8)? as u32 & VOLUME_ID_AND_LOCAL_BASE_PATH == 0 {
        return None;
    }
    let (base, suffix) = if header >= 0x24 {
        (
            wstr(info, u32_at(info, 0x1C)?)?,
            wstr(info, u32_at(info, 0x20)?).unwrap_or_default(),
        )
    } else {
        (
            cstr(info, u32_at(info, 0x10)?)?,
            cstr(info, u32_at(info, 0x18)?).unwrap_or_default(),
        )
    };
    let path = if suffix.is_empty() || base.ends_with('\\') {
        format!("{base}{suffix}")
    } else {
        format!("{base}\\{suffix}")
    };
    (!path.is_empty()).then_some(path)
}

/// Reads the Recent folder, remembering each shortcut's target so an unchanged one isn't parsed
/// again on the next pass.
#[derive(Default)]
pub struct RecentReader {
    cache: Mutex<HashMap<PathBuf, (SystemTime, Option<String>)>>,
}

impl RecentReader {
    /// Files the shortcuts in `dir` point to, newest first. Targets that no longer exist are kept
    /// here; `is_safe_document_path` checks them before anything is recorded.
    pub fn read(&self, dir: &Path) -> Vec<RecentFile> {
        let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
        let mut links: Vec<(PathBuf, SystemTime)> = rd
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk")))
            .filter_map(|e| {
                let m = e
                    .metadata()
                    .ok()
                    .filter(|m| m.is_file() && m.len() <= MAX_SHORTCUT_SIZE)?;
                Some((e.path(), m.modified().ok()?))
            })
            .collect();
        links.sort_by_key(|(_, m)| std::cmp::Reverse(*m));
        links.truncate(MAX_SHORTCUTS);
        let mut cache = self.cache.lock().unwrap();
        cache.retain(|p, _| links.iter().any(|(l, _)| l == p));
        links
            .into_iter()
            .filter_map(|(link, mtime)| {
                let target = match cache.get(&link) {
                    Some((m, t)) if *m == mtime => t.clone(),
                    _ => {
                        let t = std::fs::read(&link).ok().and_then(|d| lnk_target(&d));
                        cache.insert(link, (mtime, t.clone()));
                        t
                    }
                };
                let opened = mtime
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                target.map(|path| RecentFile { path, opened })
            })
            .collect()
    }
}

// ---------------------------------------------------------------------------------------------
// Matching titles to files

/// Apps whose window titles name web pages or their own files, not documents in the Recent folder.
const TITLE_APPS_SKIPPED: &[&str] = &[
    "chrome.exe",
    "msedge.exe",
    "firefox.exe",
    "brave.exe",
    "opera.exe",
    "vivaldi.exe",
    "arc.exe",
    "iexplore.exe",
    "code.exe",
    "cursor.exe",
    "windsurf.exe",
    "vscodium.exe",
    "explorer.exe",
];

/// Document types whose apps often leave the extension out of the title ("Report - Word").
const EXTENSION_HIDDEN: &[&str] = &[
    "doc", "docx", "docm", "dot", "dotx", "rtf", "xls", "xlsx", "xlsm", "xlsb", "csv", "ppt", "pptx", "pptm", "pps",
    "ppsx", "vsd", "vsdx", "pub", "one", "odt", "ods", "odp", "odg", "pdf", "epub", "xps",
];

/// The parts of a title that could be a file name: split on the usual separators, with unsaved
/// markers and trailing notes like "[Read-Only]" or "(Protected View)" removed.
fn title_parts(title: &str) -> Vec<String> {
    let t = title.trim_start_matches(['*', '●', '•', ' ']);
    let mut parts: Vec<String> = vec![t.to_string()];
    for sep in [" - ", " — ", " – ", " | "] {
        parts = parts.iter().flat_map(|p| p.split(sep).map(str::to_string)).collect();
    }
    let mut out = vec![];
    for p in parts {
        let mut p = p.trim().trim_start_matches(['*', '●', '•']).trim().to_string();
        if p.is_empty() {
            continue;
        }
        out.push(p.clone());
        // The same part without trailing notes, in case the name itself doesn't end in brackets.
        loop {
            let open = match p.chars().last() {
                Some(']') => p.rfind('['),
                Some(')') => p.rfind('('),
                _ => None,
            };
            match open {
                Some(i) if i > 0 && p[..i].ends_with(' ') => p = p[..i].trim_end().to_string(),
                _ => break,
            }
        }
        if !p.is_empty() && out.last() != Some(&p) {
            out.push(p);
        }
    }
    out
}

fn file_name(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or(path)
}

fn exe_name(app: &RunningApp) -> String {
    file_name(&app.exe_path).to_lowercase()
}

/// Documents shown by these windows: a title part equal to a recent file's name (or, for office
/// documents and PDFs, its name without the extension). Several files with that name: the one
/// opened last. Each (app, file) once.
pub fn match_titles(windows: &[(RunningApp, String)], recent: &[RecentFile]) -> Vec<OpenDocument> {
    let mut by_recent: Vec<&RecentFile> = recent.iter().collect();
    by_recent.sort_by_key(|r| std::cmp::Reverse(r.opened));
    let mut out: Vec<OpenDocument> = vec![];
    for (app, title) in windows {
        if TITLE_APPS_SKIPPED.contains(&exe_name(app).as_str()) {
            continue;
        }
        let parts = title_parts(title);
        let found = parts.iter().find_map(|part| {
            let part = part.to_lowercase();
            by_recent.iter().find(|r| {
                let name = file_name(&r.path).to_lowercase();
                if name == part {
                    return true;
                }
                match name.rsplit_once('.') {
                    Some((stem, ext)) => stem == part && stem.chars().count() >= 2 && EXTENSION_HIDDEN.contains(&ext),
                    None => false,
                }
            })
        });
        if let Some(r) = found {
            if !out.iter().any(|d| d.app.key() == app.key() && d.path == r.path) {
                out.push(OpenDocument {
                    app: app.clone(),
                    path: r.path.clone(),
                    title: Some(title.clone()),
                });
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds a shortcut the way Windows does: header, an ID list, then LinkInfo.
    fn lnk(base: &str, suffix: &str, unicode: bool, local: bool) -> Vec<u8> {
        let mut d = vec![0u8; 0x4C];
        d[0] = 0x4C;
        d[4..20].copy_from_slice(&LINK_CLSID);
        d[0x14..0x18].copy_from_slice(&(HAS_ID_LIST | HAS_LINK_INFO | 0x80).to_le_bytes());
        d.extend(4u16.to_le_bytes()); // ID list: 4 junk bytes
        d.extend([0xAA, 0xBB, 0, 0]);
        let header: u32 = if unicode { 0x24 } else { 0x1C };
        let mut info = vec![0u8; header as usize];
        let put = |info: &mut Vec<u8>, at: usize, v: usize| info[at..at + 4].copy_from_slice(&(v as u32).to_le_bytes());
        put(&mut info, 4, header as usize);
        put(&mut info, 8, if local { 1 } else { 2 });
        let at = info.len();
        put(&mut info, 0x0C, at);
        info.extend([0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10, 0, 0, 0]); // VolumeID stub
        let at = info.len();
        put(&mut info, 0x10, at);
        info.extend(base.bytes().map(|b| if b.is_ascii() { b } else { b'?' }));
        info.push(0);
        let at = info.len();
        put(&mut info, 0x18, at);
        info.extend(suffix.bytes());
        info.push(0);
        if unicode {
            let at = info.len();
            put(&mut info, 0x1C, at);
            info.extend(base.encode_utf16().chain([0]).flat_map(|u| u.to_le_bytes()));
            let at = info.len();
            put(&mut info, 0x20, at);
            info.extend(suffix.encode_utf16().chain([0]).flat_map(|u| u.to_le_bytes()));
        }
        let size = info.len();
        put(&mut info, 0, size);
        d.extend(info);
        d.extend([0, 0, 0, 0]); // terminal block
        d
    }

    #[test]
    fn reads_shortcut_targets() {
        assert_eq!(
            lnk_target(&lnk("C:\\Users\\ana\\Documents\\Budget.xlsx", "", false, true)).as_deref(),
            Some("C:\\Users\\ana\\Documents\\Budget.xlsx")
        );
        assert_eq!(
            lnk_target(&lnk("C:\\Users\\Zoë\\Désolé.docx", "", true, true)).as_deref(),
            Some("C:\\Users\\Zoë\\Désolé.docx"),
            "the Unicode copy is used when there is one"
        );
        assert_eq!(
            lnk_target(&lnk("D:\\", "notes.txt", false, true)).as_deref(),
            Some("D:\\notes.txt")
        );
        assert_eq!(
            lnk_target(&lnk("\\\\server\\share", "x.docx", false, false)),
            None,
            "network targets"
        );
        let mut bad = lnk("C:\\a.txt", "", false, true);
        bad.truncate(0x60);
        assert_eq!(lnk_target(&bad), None);
        assert_eq!(lnk_target(b"not a shortcut"), None);
    }

    fn app(exe: &str) -> RunningApp {
        RunningApp {
            exe_path: format!("C:\\Program Files\\X\\{exe}"),
            display_name: exe.split('.').next().unwrap().into(),
            app_id: None,
            foreground: false,
        }
    }

    fn recent(path: &str, opened: i64) -> RecentFile {
        RecentFile {
            path: path.into(),
            opened,
        }
    }

    #[test]
    fn matches_titles_to_recent_files() {
        let files = [
            recent("C:\\Docs\\Budget.xlsx", 10),
            recent("C:\\Docs\\Report.docx", 10),
            recent("C:\\Old\\notes.txt", 5),
            recent("C:\\New\\notes.txt", 20),
            recent("C:\\Docs\\Inbox.txt", 10),
            recent("C:\\Docs\\Paper.pdf", 10),
            recent("C:\\Docs\\Report (Final).docx", 1),
        ];
        let windows = [
            (app("EXCEL.EXE"), "Budget.xlsx [Read-Only] - Excel".to_string()),
            (app("WINWORD.EXE"), "Report - Word".to_string()),
            (app("notepad.exe"), "*notes.txt - Notepad".to_string()),
            (app("OUTLOOK.EXE"), "Inbox - ana@example.com - Outlook".to_string()),
            (
                app("Acrobat.exe"),
                "Paper.pdf (Protected View) - Adobe Acrobat".to_string(),
            ),
            (
                app("chrome.exe"),
                "Budget.xlsx - Google Sheets - Google Chrome".to_string(),
            ),
            (app("EXCEL.EXE"), "Budget.xlsx - Excel".to_string()),
            (app("mspaint.exe"), "Untitled - Paint".to_string()),
            (app("WINWORD.EXE"), "Report (Final) - Word".to_string()),
        ];
        let got: Vec<(String, String)> = match_titles(&windows, &files)
            .into_iter()
            .map(|d| (d.app.display_name, d.path))
            .collect();
        assert_eq!(
            got,
            [
                ("EXCEL".into(), "C:\\Docs\\Budget.xlsx".into()),
                ("WINWORD".into(), "C:\\Docs\\Report.docx".into()),
                ("notepad".into(), "C:\\New\\notes.txt".into()), // the one opened last
                ("Acrobat".into(), "C:\\Docs\\Paper.pdf".into()),
                ("WINWORD".into(), "C:\\Docs\\Report (Final).docx".into()),
            ]
        );
        // Not matched: "Inbox" needs the extension (a .txt shows it), browsers name web pages,
        // and the second Excel window repeats the first document.
    }

    #[test]
    fn reads_the_recent_folder_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt.lnk"), lnk("C:\\a.txt", "", false, true)).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.path().join("b.docx.lnk"), lnk("C:\\b.docx", "", true, true)).unwrap();
        std::fs::write(dir.path().join("junk.lnk"), b"junk").unwrap();
        std::fs::write(dir.path().join("readme.txt"), b"not a shortcut").unwrap();
        let r = RecentReader::default();
        let paths: Vec<String> = r.read(dir.path()).into_iter().map(|f| f.path).collect();
        assert_eq!(paths, ["C:\\b.docx", "C:\\a.txt"]);
        assert_eq!(
            r.cache.lock().unwrap().len(),
            3,
            "the junk shortcut is remembered as unreadable"
        );
        assert!(r.read(&dir.path().join("missing")).is_empty());
    }

    #[test]
    fn splits_titles() {
        assert_eq!(title_parts("● main.rs — tabkeeper"), ["main.rs", "tabkeeper"]);
        assert_eq!(
            title_parts("Plan.docx (Compatibility Mode) [Read-Only] - Word"),
            ["Plan.docx (Compatibility Mode) [Read-Only]", "Plan.docx", "Word"]
        );
        assert_eq!(title_parts("a (1).txt - Notepad"), ["a (1).txt", "Notepad"]);
    }
}
