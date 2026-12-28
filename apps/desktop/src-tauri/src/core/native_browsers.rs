//! Reading browser tabs without the extension (macOS): Safari and Chromium browsers answer Apple
//! Events with every window's tabs. TabKeeper asks them through `osascript` (JavaScript for
//! Automation) with a fixed script; the browser's bundle id is passed as an argument, never
//! spliced into the script. macOS asks the user once per browser ("TabKeeper wants to control
//! Safari"). Firefox has no scripting support for tabs.
//!
//! On Windows the same browsers, and Firefox, are read from their session files instead
//! (`core::session_files`, D52).
//!
//! This module is the pure part: the browser list, the script, parsing its answer and building a
//! snapshot. Running the script is `platform::macos`; the sampling loop is `server::native`.

use serde::Deserialize;

use super::session_files::{Format, WindowsSource};
use crate::protocol::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    /// Safari: `tabs[].name`, `currentTab`.
    Safari,
    /// Chrome and its relatives: `tabs[].title`, `activeTabIndex`, `mode` ("incognito").
    Chromium,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NativeBrowser {
    /// Settings key and source app id, e.g. "safari".
    pub id: &'static str,
    pub name: &'static str,
    /// macOS bundle id; empty when the browser can't be read on macOS (Firefox, Opera).
    pub bundle_id: &'static str,
    pub browser: Browser,
    /// macOS only.
    pub dialect: Dialect,
    /// Where its session files are on Windows; None when it isn't read there (Safari, Arc).
    pub windows: Option<WindowsSource>,
}

const fn chromium(exe: &'static str, dir: &'static str) -> Option<WindowsSource> {
    Some(WindowsSource {
        format: Format::Chromium,
        exe,
        roaming: false,
        dir,
    })
}

pub const BROWSERS: &[NativeBrowser] = &[
    NativeBrowser {
        id: "safari",
        name: "Safari",
        bundle_id: "com.apple.Safari",
        browser: Browser::Safari,
        dialect: Dialect::Safari,
        windows: None,
    },
    NativeBrowser {
        id: "chrome",
        name: "Chrome",
        bundle_id: "com.google.Chrome",
        browser: Browser::Chrome,
        dialect: Dialect::Chromium,
        windows: chromium("chrome.exe", "Google\\Chrome\\User Data"),
    },
    NativeBrowser {
        id: "edge",
        name: "Edge",
        bundle_id: "com.microsoft.edgemac",
        browser: Browser::Edge,
        dialect: Dialect::Chromium,
        windows: chromium("msedge.exe", "Microsoft\\Edge\\User Data"),
    },
    NativeBrowser {
        id: "brave",
        name: "Brave",
        bundle_id: "com.brave.Browser",
        browser: Browser::Brave,
        dialect: Dialect::Chromium,
        windows: chromium("brave.exe", "BraveSoftware\\Brave-Browser\\User Data"),
    },
    NativeBrowser {
        id: "arc",
        name: "Arc",
        bundle_id: "company.thebrowser.Browser",
        browser: Browser::Arc,
        dialect: Dialect::Chromium,
        windows: None,
    },
    NativeBrowser {
        id: "vivaldi",
        name: "Vivaldi",
        bundle_id: "com.vivaldi.Vivaldi",
        browser: Browser::Unknown,
        dialect: Dialect::Chromium,
        windows: chromium("vivaldi.exe", "Vivaldi\\User Data"),
    },
    NativeBrowser {
        id: "opera",
        name: "Opera",
        bundle_id: "",
        browser: Browser::Opera,
        dialect: Dialect::Chromium,
        // Opera keeps a single profile in Roaming.
        windows: Some(WindowsSource {
            format: Format::Chromium,
            exe: "opera.exe",
            roaming: true,
            dir: "Opera Software\\Opera Stable",
        }),
    },
    NativeBrowser {
        id: "firefox",
        name: "Firefox",
        bundle_id: "",
        browser: Browser::Firefox,
        dialect: Dialect::Chromium,
        windows: Some(WindowsSource {
            format: Format::Firefox,
            exe: "firefox.exe",
            roaming: true,
            dir: "Mozilla\\Firefox",
        }),
    },
];

pub fn by_id(id: &str) -> Option<&'static NativeBrowser> {
    BROWSERS.iter().find(|b| b.id == id)
}

/// Client id of a browser read this way. Never sent by an extension (`native-` ids are refused
/// from the network, see `server::is_own_client`).
pub fn client_id(b: &NativeBrowser) -> String {
    format!("native-{}", b.id)
}

pub fn from_client_id(client_id: &str) -> Option<&'static NativeBrowser> {
    client_id.strip_prefix("native-").and_then(by_id)
}

/// Runs as `osascript -l JavaScript -e SCRIPT <bundle id> <safari|chromium>`. Prints JSON:
/// `null` when the browser isn't running (checked without sending it an event, so it is never
/// launched), `{"error":"denied"}` without permission, else `{"windows":[…]}`. Each window is read
/// separately so a settings or download window without tabs doesn't fail the rest.
pub const SCRIPT: &str = r#"
function run(argv) {
  var id = argv[0], safari = argv[1] === "safari";
  var app;
  try { app = Application(id); } catch (e) { return "null"; }
  if (!app.running()) return "null";
  var out = [];
  try {
    var wins = app.windows();
    for (var i = 0; i < wins.length; i++) {
      var w = wins[i];
      try {
        var urls = w.tabs.url();
        var titles = safari ? w.tabs.name() : w.tabs.title();
        var active = 0, incognito = false;
        try { active = safari ? w.currentTab.index() : w.activeTabIndex(); } catch (e) {}
        try { incognito = !safari && w.mode() === "incognito"; } catch (e) {}
        var wid = null, bounds = null;
        try { wid = Number(w.id()); } catch (e) {}
        try {
          var r = w.bounds();
          bounds = { left: Math.round(r.x), top: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
        } catch (e) {}
        out.push({ urls: urls, titles: titles, active: active, incognito: incognito, id: wid, bounds: bounds });
      } catch (e) {}
    }
  } catch (e) {
    return JSON.stringify({ error: e.errorNumber === -1743 ? "denied" : "failed" });
  }
  return JSON.stringify({ windows: out });
}
"#;

/// Runs as `osascript -l JavaScript -e REOPEN_SCRIPT <bundle id> <safari|chromium> <JSON list of
/// ReopenTab>`. Puts each tab in its open window (`windowId`), or in a new window at `bounds` shared
/// by the tabs with the same `windowKey`; the front window is the fallback. Prints a JSON list with
/// true for each tab that opened, or `null` when nothing was tried (not running, no permission).
pub const REOPEN_SCRIPT: &str = r#"
function run(argv) {
  var safari = argv[1] === "safari", tabs = JSON.parse(argv[2]);
  var app;
  try {
    app = Application(argv[0]);
    if (!app.running()) return "null";
    app.windows.length;
  } catch (e) { return "null"; }
  function byId(id) {
    try {
      var w = app.windows.byId(safari ? Number(id) : String(id));
      w.tabs.length;
      return w;
    } catch (e) { return null; }
  }
  function front() { return app.windows.length ? byId(app.windows[0].id()) : null; }
  function ids() { return app.windows().map(function (w) { return String(w.id()); }); }
  function newWindow(t) {
    var w;
    try {
      var before = ids();
      if (safari) app.Document({ url: t.url }).make();
      else app.Window().make();
      // Found by its id: a mix-up would move one of the user's own windows.
      w = byId(ids().filter(function (i) { return before.indexOf(i) < 0; })[0]);
      if (!safari) w.tabs[0].url = t.url;
    } catch (e) { return null; }
    var b = t.bounds;
    try { if (b) w.bounds = { x: b.left, y: b.top, width: b.width, height: b.height }; } catch (e) {}
    return w;
  }
  var windows = {}, active = [];
  var done = tabs.map(function (t) {
    try {
      var w = windows[t.windowKey] || (t.windowId ? byId(t.windowId) || front() : null);
      var made = !w && (w = newWindow(t));
      w = w || front();
      windows[t.windowKey] = w;
      if (!made) w.tabs.push(app.Tab({ url: t.url }));
      if (t.active) active.push([w, w.tabs.length]);
      return true;
    } catch (e) { return false; }
  });
  active.forEach(function (a) {
    try {
      if (safari) a[0].currentTab = a[0].tabs[a[1] - 1];
      else a[0].activeTabIndex = a[1];
    } catch (e) {}
  });
  try { app.activate(); } catch (e) {}
  return JSON.stringify(done);
}
"#;

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct NativeWindow {
    pub urls: Vec<Option<String>>,
    pub titles: Vec<Option<String>>,
    /// 1-based index of the active tab; 0 when unknown.
    #[serde(default)]
    pub active: u32,
    #[serde(default)]
    pub incognito: bool,
    /// Per tab, when known (session files); empty from Apple Events.
    #[serde(default)]
    pub pinned: Vec<bool>,
    /// The browser's own window id and place, from Apple Events.
    #[serde(default)]
    pub id: Option<i64>,
    #[serde(default)]
    pub bounds: Option<Bounds>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum NativeRead {
    NotRunning,
    /// The user hasn't allowed TabKeeper to control this browser (System Settings › Privacy &
    /// Security › Automation).
    Denied,
    Failed(String),
    /// Running, but it hasn't written its tabs since it started (session files).
    Pending,
    Tabs {
        pid: i32,
        windows: Vec<NativeWindow>,
    },
}

#[derive(Deserialize)]
struct Output {
    windows: Option<Vec<NativeWindow>>,
    error: Option<String>,
}

/// Parses the script's output. `pid` identifies this run of the browser.
pub fn parse(stdout: &str, pid: i32) -> NativeRead {
    let s = stdout.trim();
    if s.is_empty() || s == "null" {
        return NativeRead::NotRunning;
    }
    match serde_json::from_str::<Output>(s) {
        Ok(Output { error: Some(e), .. }) if e == "denied" => NativeRead::Denied,
        Ok(Output { error: Some(e), .. }) => NativeRead::Failed(e),
        Ok(Output {
            windows: Some(windows), ..
        }) => NativeRead::Tabs { pid, windows },
        _ => NativeRead::Failed("unexpected answer from the browser".into()),
    }
}

/// Start and new-tab pages are not history.
fn is_blank(url: &str) -> bool {
    url.is_empty()
        || matches!(url, "about:blank" | "favorites://" | "topsites://" | "bookmarks://")
        || url.starts_with("chrome://newtab")
        || url.starts_with("edge://newtab")
        || url.starts_with("brave://newtab")
        || url.starts_with("vivaldi://startpage")
        || url.starts_with("arc://newtab")
}

/// The session is this run of the browser: a quit and relaunch (new pid) is a restart, which is
/// what starts the recovery comparison.
pub fn session_id(boot_id: &str, pid: i32) -> String {
    let boot: String = boot_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(40)
        .collect();
    format!("{boot}-pid{pid}")
}

pub fn build_push(b: &NativeBrowser, windows: &[NativeWindow], session: &str, now: i64) -> SnapshotPush {
    let mut wins = vec![];
    let mut tabs = vec![];
    for (wi, w) in windows.iter().enumerate() {
        let id = w.id.unwrap_or(wi as i64 + 1);
        wins.push(WindowInfo {
            id,
            order: wi as u32,
            focused: wi == 0,
            incognito: w.incognito,
            bounds: w.bounds,
        });
        let mut index = 0;
        for (ti, url) in w.urls.iter().enumerate() {
            let Some(url) = url.as_deref() else { continue };
            if is_blank(url) || url.len() > MAX_URL_LENGTH {
                continue;
            }
            let title = w.titles.get(ti).cloned().flatten().unwrap_or_default();
            tabs.push(TabInfo {
                window_id: id,
                index,
                url: url.to_string(),
                title: title.chars().take(MAX_TITLE_LENGTH).collect(),
                active: w.active as usize == ti + 1,
                pinned: w.pinned.get(ti).copied().unwrap_or(false),
                group_id: None,
                group_title: None,
                group_color: None,
                discarded: false,
                status: TabStatus::Complete,
                broken: false,
                app_id: None,
                position: None,
            });
            index += 1;
        }
    }
    SnapshotPush {
        protocol: PROTOCOL_VERSION,
        client_id: client_id(b),
        browser: b.browser,
        browser_session_id: session.into(),
        trigger: Trigger::Heartbeat,
        captured_at: now,
        buffered: false,
        closing: false,
        windows: wins,
        tabs,
        source: Some(Source {
            kind: SourceKind::Browser,
            app: b.id.into(),
            name: b.name.into(),
            project: None,
        }),
        favicons: vec![],
        recently_closed: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_every_answer_the_script_gives() {
        assert_eq!(parse("null\n", 1), NativeRead::NotRunning);
        assert_eq!(parse(r#"{"error":"denied"}"#, 1), NativeRead::Denied);
        assert!(matches!(parse(r#"{"error":"failed"}"#, 1), NativeRead::Failed(_)));
        assert!(matches!(parse("garbage", 1), NativeRead::Failed(_)));
        let r = parse(
            r#"{"windows":[{"urls":["https://a.com",null],"titles":["A",null],"active":1,"incognito":false}]}"#,
            42,
        );
        let NativeRead::Tabs { pid, windows } = r else { panic!() };
        assert_eq!((pid, windows.len(), windows[0].urls.len()), (42, 1, 2));
    }

    #[test]
    fn builds_a_valid_snapshot_and_drops_start_pages() {
        let chrome = by_id("chrome").unwrap();
        let w = |urls: &[&str], active: u32, incognito: bool| NativeWindow {
            urls: urls.iter().map(|u| Some(u.to_string())).collect(),
            titles: urls.iter().map(|u| Some(format!("T {u}"))).collect(),
            active,
            incognito,
            pinned: vec![],
            id: None,
            bounds: None,
        };
        let p = build_push(
            chrome,
            &[
                w(&["https://a.com/", "chrome://newtab/", "https://b.com/"], 3, false),
                w(&["https://secret.com/"], 1, true),
            ],
            &session_id("boot-1796115371", 812),
            1000,
        );
        assert!(p.validate().is_ok(), "{:?}", p.validate());
        assert_eq!(p.client_id, "native-chrome");
        assert_eq!(p.browser_session_id, "boot-1796115371-pid812");
        let tabs: Vec<(i64, u32, &str, bool)> = p
            .tabs
            .iter()
            .map(|t| (t.window_id, t.index, t.url.as_str(), t.active))
            .collect();
        assert_eq!(
            tabs,
            [
                (1, 0, "https://a.com/", false),
                (1, 1, "https://b.com/", true),
                (2, 0, "https://secret.com/", true)
            ]
        );
        // Incognito windows are marked so the ingest policy drops them unless allowed.
        assert!(p.windows[1].incognito);
        assert_eq!(p.source.as_ref().unwrap().name, "Chrome");
    }

    #[test]
    fn client_ids_round_trip_and_ids_are_safe() {
        for b in BROWSERS {
            assert_eq!(from_client_id(&client_id(b)), Some(b));
            assert!(b.bundle_id.is_empty() || crate::platform::is_safe_id(b.bundle_id));
            assert!(
                !b.bundle_id.is_empty() || b.windows.is_some(),
                "{} is read nowhere",
                b.id
            );
            assert!(Source {
                kind: SourceKind::Browser,
                app: b.id.into(),
                name: b.name.into(),
                project: None,
            }
            .validate()
            .is_ok());
        }
        assert_eq!(from_client_id("native-netscape"), None);
    }
}
