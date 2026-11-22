//! Running-app data shared by the OS adapters: the app record, dedupe and content hash, and the
//! Linux `.desktop` parser. Pure; the adapters in `platform/` do the OS calls.

use serde::{Deserialize, Serialize};

use super::hash::sha256_hex;

/// One user-facing app. On macOS `exe_path` is the `.app` bundle path and `app_id` the bundle id;
/// on Windows `exe_path` is the executable; on Linux `app_id` is the `.desktop` file id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningApp {
    pub exe_path: String,
    pub display_name: String,
    pub app_id: Option<String>,
    pub foreground: bool,
}

impl RunningApp {
    /// Identity for comparing "was running then" with "is running now".
    pub fn key(&self) -> String {
        self.app_id.clone().unwrap_or_else(|| self.exe_path.to_lowercase())
    }
}

/// Sorted by name, one entry per identity (an app with several processes or windows counts once;
/// foreground wins if any instance is in front).
pub fn dedupe(apps: Vec<RunningApp>) -> Vec<RunningApp> {
    let mut out: Vec<RunningApp> = vec![];
    for a in apps {
        if a.display_name.trim().is_empty() {
            continue;
        }
        match out.iter_mut().find(|o| o.key() == a.key()) {
            Some(o) => o.foreground |= a.foreground,
            None => out.push(a),
        }
    }
    out.sort_by(|a, b| {
        a.display_name
            .to_lowercase()
            .cmp(&b.display_name.to_lowercase())
            .then(a.key().cmp(&b.key()))
    });
    out
}

/// Content hash of the set of apps (not which one is in front, which changes constantly).
pub fn apps_hash(apps: &[RunningApp]) -> String {
    let mut keys: Vec<String> = apps.iter().map(RunningApp::key).collect();
    keys.sort();
    sha256_hex(keys.join("\n").as_bytes())
}

/// A parsed `.desktop` entry: what to call the app and which executable it starts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopEntry {
    pub id: String,
    pub name: String,
    /// Basename of the program in `Exec=` (after `env VAR=x` prefixes), for matching processes.
    pub exec_name: String,
}

/// Parses the `[Desktop Entry]` group. Returns None for hidden entries, non-applications and
/// entries without a usable Exec line.
pub fn parse_desktop_entry(id: &str, text: &str) -> Option<DesktopEntry> {
    let mut in_main = false;
    let (mut name, mut exec, mut kind) = (None, None, None);
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            in_main = line == "[Desktop Entry]";
            continue;
        }
        if !in_main {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        match k.trim() {
            "Name" => name = Some(v.trim().to_string()),
            "Exec" => exec = Some(v.trim().to_string()),
            "Type" => kind = Some(v.trim().to_string()),
            "NoDisplay" | "Hidden" if v.trim().eq_ignore_ascii_case("true") => return None,
            _ => {}
        }
    }
    if kind.as_deref().is_some_and(|k| k != "Application") {
        return None;
    }
    let exec = exec?;
    let mut words = exec.split_whitespace().map(|w| w.trim_matches('"'));
    let mut prog = words.next()?;
    if prog == "env" {
        prog = words.find(|w| !w.contains('='))?;
    }
    let exec_name = prog.rsplit('/').next()?.to_string();
    Some(DesktopEntry {
        id: id.to_string(),
        name: name?,
        exec_name,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str, path: &str, id: Option<&str>, fg: bool) -> RunningApp {
        RunningApp {
            exe_path: path.into(),
            display_name: name.into(),
            app_id: id.map(Into::into),
            foreground: fg,
        }
    }

    #[test]
    fn dedupe_merges_instances_and_sorts() {
        let out = dedupe(vec![
            app("Slack", "/a/slack", None, false),
            app("code", "/usr/bin/code", Some("code.desktop"), false),
            app("Slack", "/A/SLACK", None, true),
            app("", "/x", None, false),
        ]);
        assert_eq!(
            out.iter().map(|a| a.display_name.as_str()).collect::<Vec<_>>(),
            ["code", "Slack"]
        );
        assert!(out[1].foreground);
    }

    #[test]
    fn hash_ignores_order_and_foreground() {
        let a = [app("A", "/a", None, true), app("B", "/b", None, false)];
        let b = [app("B", "/b", None, true), app("A", "/a", None, false)];
        assert_eq!(apps_hash(&a), apps_hash(&b));
        assert_ne!(apps_hash(&a), apps_hash(&a[..1]));
    }

    #[test]
    fn desktop_entries() {
        let e = parse_desktop_entry("firefox.desktop", "[Desktop Entry]\nName=Firefox\nExec=/usr/lib/firefox/firefox %u\nType=Application\n[Desktop Action new]\nName=New Window\nExec=firefox --new-window").unwrap();
        assert_eq!((e.name.as_str(), e.exec_name.as_str()), ("Firefox", "firefox"));
        let e = parse_desktop_entry(
            "x.desktop",
            "[Desktop Entry]\nName=Thing\nExec=env GDK_BACKEND=x11 \"/opt/thing/bin/thing\" --flag\n",
        )
        .unwrap();
        assert_eq!(e.exec_name, "thing");
        assert!(parse_desktop_entry("h.desktop", "[Desktop Entry]\nName=H\nExec=h\nNoDisplay=true").is_none());
        assert!(parse_desktop_entry("l.desktop", "[Desktop Entry]\nName=L\nType=Link\nURL=x").is_none());
        assert!(parse_desktop_entry("n.desktop", "[Desktop Entry]\nName=N").is_none());
    }
}
