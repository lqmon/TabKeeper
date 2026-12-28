//! Reopening tabs: through the extension when it is connected (keeps windows, pinned state and
//! tab groups), otherwise by asking the OS to open the URLs in the right browser. Every tab's
//! outcome is logged in `restore_event`. Nothing here runs without a user click upstream.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::ws::{dispatch_reopen, DispatchError};
use super::{ServerEvent, ServerState};
use crate::core::native_browsers::{self, NativeBrowser};
use crate::core::now_ms;
use crate::db::recovery::{self as rec, RestoreKind};
use crate::db::snapshots::{self, TabRow};
use crate::platform::is_launchable;
use crate::protocol::{Bounds, Browser, GroupColor, OpenResult, Project, ReopenTab};

pub const SIMULATED_CLIENT_ID: &str = "simulated-client";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RestoreWhat {
    /// Missing tabs of a recovery (all, or `tab_ids`).
    Missing,
    /// Specific tabs of a snapshot.
    Tabs,
    /// A whole snapshot.
    Snapshot,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreRequest {
    pub what: RestoreWhat,
    pub recovery_id: Option<i64>,
    pub snapshot_id: Option<i64>,
    pub tab_ids: Option<Vec<i64>>,
    /// Whole-snapshot restore skips URLs that are already open unless this is set.
    #[serde(default)]
    pub open_anyway: bool,
    /// Open in new windows that mirror the original window grouping.
    #[serde(default)]
    pub new_window: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FailedTab {
    pub tab_id: i64,
    pub url: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RestoreOutcome {
    /// "extension", "system" or "simulated"
    pub via: String,
    pub opened: Vec<i64>,
    pub failed: Vec<FailedTab>,
    /// Already open, so not opened again (whole-snapshot restore).
    pub skipped: Vec<i64>,
}

struct Plan {
    client_id: String,
    browser: Browser,
    /// "browser", "editor" or "apps", and the source's app id ("vscode", "local", ...).
    source_kind: String,
    source_app: Option<String>,
    /// Editors: the project the snapshot's window had open.
    project: Option<Project>,
    /// The editor window is open now, with its extension connected.
    connected: bool,
    snapshot_id: i64,
    tabs: Vec<TabRow>,
    skipped: Vec<i64>,
    kind: RestoreKind,
    new_window: bool,
    /// Browsers: old window order -> the open window that has the rest of its tabs.
    homes: HashMap<i64, i64>,
    window_bounds: Vec<Option<Bounds>>,
}

/// Finds which open window each old window came back as: the one sharing the most tabs with it. Each
/// open window stands for one old window at most.
fn homes(old: &[TabRow], now: &[TabRow], matched: &[(i64, i64)]) -> HashMap<i64, i64> {
    let old: HashMap<i64, i64> = old.iter().map(|t| (t.id, t.window_order)).collect();
    let now: HashMap<i64, i64> = now.iter().map(|t| (t.id, t.browser_window_id)).collect();
    let mut shared: HashMap<(i64, i64), usize> = HashMap::new();
    for (o, n) in matched {
        if let (Some(o), Some(n)) = (old.get(o), now.get(n)) {
            *shared.entry((*o, *n)).or_default() += 1;
        }
    }
    let mut shared: Vec<_> = shared.into_iter().collect();
    shared.sort_by_key(|(pair, n)| (std::cmp::Reverse(*n), *pair));
    let mut out = HashMap::new();
    for ((o, n), _) in shared {
        if !out.contains_key(&o) && !out.values().any(|w| *w == n) {
            out.insert(o, n);
        }
    }
    out
}

fn plan(
    conn: &rusqlite::Connection,
    req: &RestoreRequest,
    is_connected: impl Fn(&str) -> bool,
) -> Result<Plan, String> {
    let e = |e: crate::db::DbError| e.to_string();
    let only = |tabs: Vec<TabRow>| -> Vec<TabRow> {
        match &req.tab_ids {
            Some(ids) => tabs.into_iter().filter(|t| ids.contains(&t.id)).collect(),
            None => tabs,
        }
    };
    match req.what {
        RestoreWhat::Missing => {
            let id = req.recovery_id.ok_or("recoveryId is required")?;
            let v = rec::view(conn, id).map_err(e)?.ok_or("recovery not found")?;
            let connected = is_connected(&v.recovery.client_id);
            let tabs = only(v.missing);
            let homes = if v.baseline.source_kind == "browser" {
                homes(
                    &snapshots::tabs_of(conn, v.baseline.id).map_err(e)?,
                    &snapshots::tabs_of(conn, v.current.id).map_err(e)?,
                    &v.matched,
                )
            } else {
                HashMap::new()
            };
            Ok(Plan {
                // Tabs whose whole window is gone get that window back.
                new_window: req.new_window
                    || (v.baseline.source_kind == "browser"
                        && tabs.iter().any(|t| !homes.contains_key(&t.window_order))),
                homes,
                window_bounds: v.baseline.window_bounds,
                client_id: v.recovery.client_id,
                browser: Browser::parse(&v.recovery.browser),
                source_kind: v.baseline.source_kind.clone(),
                source_app: v.baseline.source_app.clone(),
                project: v.baseline.project.clone(),
                connected,
                snapshot_id: v.baseline.id,
                tabs,
                skipped: vec![],
                kind: if req.tab_ids.as_ref().is_some_and(|t| t.len() == 1) {
                    RestoreKind::Tab
                } else {
                    RestoreKind::Missing
                },
            })
        }
        RestoreWhat::Tabs | RestoreWhat::Snapshot => {
            let sid = req.snapshot_id.ok_or("snapshotId is required")?;
            let snap = snapshots::get(conn, sid).map_err(e)?.ok_or("snapshot not found")?;
            let mut tabs = snapshots::tabs_of(conn, sid).map_err(e)?;
            if req.what == RestoreWhat::Tabs {
                if req.tab_ids.is_none() {
                    return Err("tabIds is required".into());
                }
                tabs = only(tabs);
            }
            let connected = is_connected(&snap.client_id);
            // An editor window that is closed has nothing open, whatever its last snapshot says.
            let closed = snap.source_kind == "editor" && snap.project.is_some() && !connected;
            let mut skipped = vec![];
            if req.what == RestoreWhat::Snapshot && !req.open_anyway && !closed {
                // Multiset: two copies in the snapshot and one open now means one gets opened.
                if let Some(cur) = rec::current_for(conn, &snap.client_id).map_err(e)? {
                    let mut open: HashMap<String, usize> = HashMap::new();
                    for t in snapshots::tabs_of(conn, cur.id).map_err(e)? {
                        *open.entry(t.normalized_url).or_default() += 1;
                    }
                    tabs.retain(|t| match open.get_mut(&t.normalized_url) {
                        Some(n) if *n > 0 => {
                            *n -= 1;
                            skipped.push(t.id);
                            false
                        }
                        _ => true,
                    });
                }
            }
            Ok(Plan {
                new_window: req.new_window,
                homes: HashMap::new(),
                window_bounds: snap.window_bounds,
                source_kind: snap.source_kind.clone(),
                source_app: snap.source_app.clone(),
                project: snap.project.clone(),
                connected,
                client_id: snap.client_id,
                browser: Browser::parse(&snap.browser),
                snapshot_id: sid,
                tabs,
                skipped,
                kind: if req.what == RestoreWhat::Snapshot {
                    RestoreKind::All
                } else {
                    RestoreKind::Tab
                },
            })
        }
    }
}

fn to_reopen(t: &TabRow, plan: &Plan) -> ReopenTab {
    let editor = plan.source_kind == "editor";
    ReopenTab {
        window_id: plan.homes.get(&t.window_order).copied(),
        bounds: plan.window_bounds.get(t.window_order as usize).copied().flatten(),
        column: t.group_id.filter(|_| editor),
        index: Some(t.tab_index),
        active: t.is_active,
        position: t.position.filter(|_| editor),
        url: t.url.clone(),
        pinned: t.is_pinned_tab,
        window_key: t.window_order.max(0) as u32,
        group_title: t.group_title.clone(),
        group_color: t
            .group_color
            .as_ref()
            .and_then(|c| serde_json::from_value::<GroupColor>(serde_json::Value::String(c.clone())).ok()),
    }
}

/// Opens through the OS: only http(s)/file URLs, in one call so the browser opens them in order.
fn open_via_system(st: &ServerState, browser: Browser, tabs: &[TabRow]) -> Vec<OpenResult> {
    open_web_pages(tabs, |urls| st.platform.open_urls(browser, urls))
}

/// Only web pages are handed to the OS (SECURITY.md, H1); other addresses get an error each.
fn open_web_pages(tabs: &[TabRow], open: impl FnOnce(&[String]) -> Result<(), String>) -> Vec<OpenResult> {
    let (ok, bad): (Vec<&TabRow>, Vec<&TabRow>) = tabs.iter().partition(|t| is_launchable(&t.url));
    let urls: Vec<String> = ok.iter().map(|t| t.url.clone()).collect();
    let launched = if urls.is_empty() { Ok(()) } else { open(&urls) };
    let mut by_url: Vec<OpenResult> = vec![];
    for t in tabs {
        let error = if bad.iter().any(|b| b.id == t.id) {
            Some("Only the browser extension can reopen this kind of address.".to_string())
        } else {
            launched.as_ref().err().cloned()
        };
        by_url.push(OpenResult {
            url: t.url.clone(),
            ok: error.is_none(),
            error,
        });
    }
    by_url
}

/// Browsers read without the extension: each page goes back to its own window where the browser can
/// be asked for that, else all of them open in its front window.
fn open_in_native_browser(st: &ServerState, b: &NativeBrowser, plan: &Plan) -> Vec<OpenResult> {
    let pages: Vec<ReopenTab> = plan
        .tabs
        .iter()
        .filter(|t| is_launchable(&t.url))
        .map(|t| to_reopen(t, plan))
        .collect();
    let has_windows = plan.new_window || !plan.homes.is_empty();
    let placed = (has_windows && !pages.is_empty())
        .then(|| st.platform.reopen_in_native_browser(b, &pages))
        .flatten();
    let Some(placed) = placed else {
        return open_web_pages(&plan.tabs, |urls| st.platform.open_in_native_browser(b, urls));
    };
    let mut results = open_web_pages(&plan.tabs, |_| Ok(()));
    for (i, r) in results.iter_mut().filter(|r| r.ok).enumerate() {
        if placed.get(i) != Some(&true) {
            r.ok = false;
            r.error = Some("The browser did not confirm this tab. Check it before trying again.".into());
        }
    }
    results
}

/// "This computer" documents: each reopens in the app that had it open, as recorded in the same
/// snapshot. Checked by `platform::vet_documents` (no programs, no terminals, file must exist).
fn open_local_documents(st: &ServerState, plan: &Plan) -> Vec<OpenResult> {
    let apps = {
        let db = st.db.lock().unwrap();
        crate::db::apps::apps_of(&db.conn, plan.snapshot_id).unwrap_or_default()
    };
    let mut results: Vec<OpenResult> = plan
        .tabs
        .iter()
        .map(|t| OpenResult {
            url: t.url.clone(),
            ok: false,
            error: None,
        })
        .collect();
    let mut keys: Vec<String> = plan.tabs.iter().filter_map(|t| t.app_id.clone()).collect();
    keys.sort();
    keys.dedup();
    for key in keys {
        let idx: Vec<usize> = (0..plan.tabs.len())
            .filter(|i| plan.tabs[*i].app_id.as_deref() == Some(key.as_str()))
            .collect();
        let app = apps.iter().map(|e| &e.app).find(|a| a.key() == key);
        let paths: Vec<String> = idx
            .iter()
            .filter_map(|i| crate::core::documents::file_url_to_path(&plan.tabs[*i].url))
            .collect();
        let outcome = match app {
            None => Err("The app that had this open is not recorded any more.".to_string()),
            Some(app) => crate::platform::vet_documents(app, &paths)
                .and_then(|ok| st.platform.open_documents_in(app, &ok).map(|_| ok)),
        };
        for i in idx {
            let path = crate::core::documents::file_url_to_path(&plan.tabs[i].url).unwrap_or_default();
            results[i].error = match &outcome {
                Ok(opened) if opened.contains(&path) => None,
                Ok(_) => Some("The file is missing, or is a kind TabKeeper doesn't reopen.".into()),
                Err(e) => Some(e.clone()),
            };
            results[i].ok = results[i].error.is_none();
        }
    }
    for r in results.iter_mut().filter(|r| !r.ok && r.error.is_none()) {
        r.error = Some("No app is recorded for this document.".into());
    }
    results
}

/// Editor files when the editor's extension isn't connected: the editor's own program opens them
/// (no windows or tab layout then). Only local files and folders; other kinds of editor tabs
/// (untitled, remote) need the extension.
fn open_in_editor(st: &ServerState, editor_app: Option<&str>, tabs: &[TabRow]) -> Vec<OpenResult> {
    let paths: Vec<Option<String>> = tabs
        .iter()
        .map(|t| crate::core::documents::file_url_to_path(&t.url))
        .collect();
    let usable: Vec<String> = crate::platform::vet_editor_paths(&paths.iter().flatten().cloned().collect::<Vec<_>>());
    let launched = match editor_app {
        Some(app) if !usable.is_empty() => st.platform.open_in_editor(app, &usable),
        Some(_) => Err("The files are no longer there.".into()),
        None => Err("Unknown editor.".into()),
    };
    tabs.iter()
        .zip(paths)
        .map(|(t, p)| {
            let error = match (&p, &launched) {
                (None, _) => Some("Only the editor extension can reopen this kind of tab.".to_string()),
                (Some(p), Ok(())) if usable.contains(p) => None,
                (Some(_), Ok(())) => Some("The file is no longer there.".to_string()),
                (Some(_), Err(e)) => Some(e.clone()),
            };
            OpenResult {
                url: t.url.clone(),
                ok: error.is_none(),
                error,
            }
        })
        .collect()
}

/// The path to hand the editor to get this project's window back: its folder or workspace file.
/// Several folders without a workspace file can't be named by one path, and remote projects need
/// the editor itself.
fn project_path(p: &Project) -> Option<String> {
    let [uri] = p.uris.as_slice() else { return None };
    let path = crate::core::documents::file_url_to_path(uri)?;
    crate::platform::vet_editor_paths(&[path]).pop()
}

/// Opens the project if its window isn't there, and waits for that window's extension, so the files
/// come back inside the project. The editor restores what it remembers itself in the meantime.
async fn open_project(st: &ServerState, plan: &Plan) {
    let (Some(app), Some(path)) = (plan.source_app.as_deref(), plan.project.as_ref().and_then(project_path)) else {
        return;
    };
    if let Err(e) = st.platform.open_in_editor(app, &[path]) {
        tracing::warn!(error = %e, "could not open the project");
        return;
    }
    let deadline = tokio::time::Instant::now() + st.editor_open_wait;
    while tokio::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if super::ws::is_connected(st, &plan.client_id) {
            tokio::time::sleep(Duration::from_millis(750)).await;
            return;
        }
    }
    tracing::info!("the project's window did not connect in time");
}

/// Simulated client: pretend the browser opened the tabs by recording a new snapshot that has
/// them. Lets the recovery flow be exercised end to end without a browser.
fn open_simulated(st: &ServerState, plan: &Plan) -> Result<Vec<OpenResult>, String> {
    let mut db = st.db.lock().unwrap();
    let cur = rec::current_for(&db.conn, &plan.client_id)
        .map_err(|e| e.to_string())?
        .ok_or("no current snapshot")?;
    let mut tabs = snapshots::tabs_of(&db.conn, cur.id).map_err(|e| e.to_string())?;
    let next_index = tabs.iter().filter(|t| t.window_order == 0).count() as i64;
    for (i, t) in plan.tabs.iter().enumerate() {
        let mut t = t.clone();
        t.window_order = 0;
        t.tab_index = next_index + i as i64;
        t.flags = 0;
        tabs.push(t);
    }
    let push = simulated_push(&cur.browser_session_id, now_ms(), &tabs);
    snapshots::ingest(&mut db.conn, &push, now_ms()).map_err(|e| e.to_string())?;
    Ok(plan
        .tabs
        .iter()
        .map(|t| OpenResult {
            url: t.url.clone(),
            ok: true,
            error: None,
        })
        .collect())
}

pub async fn restore(st: Arc<ServerState>, req: RestoreRequest) -> Result<RestoreOutcome, String> {
    let plan = {
        let db = st.db.lock().unwrap();
        plan(&db.conn, &req, |c| super::ws::is_connected(&st, c))?
    };
    let (via, results) = if plan.tabs.is_empty() {
        ("none".to_string(), vec![])
    } else if plan.client_id == SIMULATED_CLIENT_ID {
        ("simulated".to_string(), open_simulated(&st, &plan)?)
    } else if plan.client_id == super::local::LOCAL_CLIENT_ID {
        ("apps".to_string(), open_local_documents(&st, &plan))
    } else if let Some(b) = native_browsers::from_client_id(&plan.client_id) {
        ("system".to_string(), open_in_native_browser(&st, b, &plan))
    } else {
        let editor = plan.source_kind == "editor";
        if editor && !plan.connected {
            open_project(&st, &plan).await;
        }
        let reopen: Vec<ReopenTab> = plan.tabs.iter().map(|t| to_reopen(t, &plan)).collect();
        let view = plan.project.as_ref().and_then(|p| p.view.clone());
        match dispatch_reopen(&st, &plan.client_id, reopen, plan.new_window, view).await {
            Ok(r) => ("extension".to_string(), r),
            Err(DispatchError::NotConnected) if plan.source_kind == "editor" => (
                "system".to_string(),
                open_in_editor(&st, plan.source_app.as_deref(), &plan.tabs),
            ),
            Err(DispatchError::NotConnected) => ("system".to_string(), open_via_system(&st, plan.browser, &plan.tabs)),
            Err(DispatchError::NoAnswer) => (
                "extension".to_string(),
                plan.tabs
                    .iter()
                    .map(|t| OpenResult {
                        url: t.url.clone(),
                        ok: false,
                        error: Some(
                            "The browser extension did not confirm this tab. Check the browser before trying again."
                                .into(),
                        ),
                    })
                    .collect(),
            ),
        }
    };

    let mut outcome = RestoreOutcome {
        via,
        opened: vec![],
        failed: vec![],
        skipped: plan.skipped.clone(),
    };
    let now = now_ms();
    {
        let db = st.db.lock().unwrap();
        for (i, t) in plan.tabs.iter().enumerate() {
            // Results come back in the order sent; a short list means the rest were not opened.
            let r = results.get(i).filter(|r| r.url == t.url);
            let error = match r {
                Some(r) if r.ok => None,
                Some(r) => Some(r.error.clone().unwrap_or_else(|| "failed".into())),
                None => Some("no result from the browser".into()),
            };
            rec::log_restore(
                &db.conn,
                now,
                Some(plan.snapshot_id),
                Some(t.id),
                plan.kind,
                error.as_deref(),
            )
            .map_err(|e| e.to_string())?;
            match error {
                None => outcome.opened.push(t.id),
                Some(error) => outcome.failed.push(FailedTab {
                    tab_id: t.id,
                    url: t.url.clone(),
                    error,
                }),
            }
        }
    }
    tracing::info!(opened = outcome.opened.len(), failed = outcome.failed.len(), via = %outcome.via, "restore finished");
    let _ = st.events.send(ServerEvent::RestoreFinished {
        recovery_id: req.recovery_id,
        opened: outcome.opened.len(),
        failed: outcome.failed.len(),
        via: outcome.via.clone(),
    });
    Ok(outcome)
}

/// Undo for a tab closed in the browser: `url` must be in that browser's recently-closed list. The
/// extension lets the browser itself bring it back (place, scroll and history) when it still can.
pub async fn reopen_closed(st: Arc<ServerState>, client_id: String, url: String) -> Result<(), String> {
    let row = crate::db::recently_closed::list(&st.db.lock().unwrap().conn, i64::MAX)
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|c| c.client_id == client_id && c.url == url)
        .ok_or("That tab isn't in the recently closed list any more.")?;
    let tab = ReopenTab {
        url: url.clone(),
        pinned: false,
        window_key: 0,
        group_title: None,
        group_color: None,
        window_id: None,
        bounds: None,
        column: None,
        index: None,
        active: true,
        position: None,
    };
    let result = match dispatch_reopen(&st, &client_id, vec![tab], false, None).await {
        Ok(r) => match r.into_iter().next() {
            Some(r) if r.ok => Ok(()),
            r => Err(r.and_then(|r| r.error).unwrap_or_else(|| "failed".into())),
        },
        Err(DispatchError::NotConnected) if is_launchable(&url) => {
            st.platform.open_urls(Browser::parse(&row.browser), &[url])
        }
        Err(DispatchError::NotConnected) => Err("Only the browser extension can reopen this kind of address.".into()),
        Err(DispatchError::NoAnswer) => Err("The browser extension did not confirm this tab.".into()),
    };
    let error = result.as_ref().err().map(String::as_str);
    rec::log_restore(
        &st.db.lock().unwrap().conn,
        now_ms(),
        None,
        None,
        RestoreKind::Tab,
        error,
    )
    .map_err(|e| e.to_string())?;
    result
}

fn simulated_push(session: &str, at: i64, tabs: &[TabRow]) -> crate::protocol::SnapshotPush {
    use crate::protocol::*;
    let mut windows: Vec<i64> = tabs.iter().map(|t| t.window_order).collect();
    windows.sort_unstable();
    windows.dedup();
    SnapshotPush {
        protocol: 1,
        client_id: SIMULATED_CLIENT_ID.into(),
        browser: Browser::Chrome,
        browser_session_id: session.into(),
        trigger: Trigger::Change,
        captured_at: at,
        buffered: false,
        closing: false,
        windows: windows
            .iter()
            .map(|w| WindowInfo {
                id: *w + 1,
                order: *w as u32,
                focused: *w == 0,
                incognito: false,
                bounds: None,
            })
            .collect(),
        tabs: tabs
            .iter()
            .map(|t| TabInfo {
                window_id: t.window_order + 1,
                index: t.tab_index as u32,
                url: t.url.clone(),
                title: t.title.clone(),
                active: t.is_active,
                pinned: t.is_pinned_tab,
                group_id: t.group_id,
                group_title: t.group_title.clone(),
                group_color: t
                    .group_color
                    .as_ref()
                    .and_then(|c| serde_json::from_value(serde_json::Value::String(c.clone())).ok()),
                discarded: false,
                status: TabStatus::Complete,
                broken: t.flags & snapshots::FLAG_BROKEN != 0,
                app_id: None,
                position: None,
            })
            .collect(),
        source: None,
        favicons: vec![],
        recently_closed: None,
    }
}

/// Debug builds and the web harness: a Chrome session with 7 tabs, then a restart that brings
/// back 3 (one of them broken). Returns the new recovery.
pub fn simulate_bad_restore(st: &ServerState) -> Result<rec::RecoveryView, String> {
    let now = now_ms();
    let tab =
        |w: i64, i: i64, url: &str, title: &str, pinned: bool, group: Option<(&str, &str)>, broken: bool| TabRow {
            id: 0,
            snapshot_id: 0,
            browser_window_id: w + 1,
            window_order: w,
            tab_index: i,
            url: url.into(),
            normalized_url: String::new(),
            title: title.into(),
            is_active: i == 0,
            is_pinned_tab: pinned,
            group_id: group.map(|_| 1),
            group_title: group.map(|g| g.0.to_string()),
            group_color: group.map(|g| g.1.to_string()),
            flags: if broken { snapshots::FLAG_BROKEN } else { 0 },
            favicon_id: None,
            app_id: None,
            position: None,
        };
    let work = Some(("Work", "blue"));
    let before = vec![
        tab(0, 0, "https://mail.example.com/inbox", "Inbox (12)", true, None, false),
        tab(
            0,
            1,
            "https://github.com/tauri-apps/tauri/issues",
            "Issues · tauri-apps/tauri",
            false,
            work,
            false,
        ),
        tab(
            0,
            2,
            "https://docs.rs/rusqlite/latest/rusqlite/",
            "rusqlite - Rust",
            false,
            work,
            false,
        ),
        tab(
            0,
            3,
            "https://developer.mozilla.org/en-US/docs/Web/API/WebSocket",
            "WebSocket - Web APIs | MDN",
            false,
            work,
            false,
        ),
        tab(
            1,
            0,
            "https://en.wikipedia.org/wiki/Time_machine",
            "Time machine - Wikipedia",
            false,
            None,
            false,
        ),
        tab(1, 1, "https://news.ycombinator.com/", "Hacker News", false, None, false),
        tab(
            1,
            2,
            "https://www.example.org/recipes/lentil-soup",
            "Lentil soup recipe",
            false,
            None,
            false,
        ),
    ];
    let after = vec![
        tab(0, 0, "https://mail.example.com/inbox", "Inbox (12)", true, None, false),
        tab(0, 1, "https://news.ycombinator.com/", "Hacker News", false, None, false),
        tab(
            0,
            2,
            "https://docs.rs/rusqlite/latest/rusqlite/",
            "This site can’t be reached",
            false,
            None,
            true,
        ),
    ];
    let suffix = crate::core::hash::to_hex(&rand::random::<[u8; 6]>());
    let (old_session, new_session) = (format!("sim-old-{suffix}"), format!("sim-new-{suffix}"));
    let mut db = st.db.lock().unwrap();
    let e = |e: crate::db::DbError| e.to_string();
    snapshots::ingest(&mut db.conn, &simulated_push(&old_session, now - 90_000, &before), now).map_err(e)?;
    snapshots::ingest(&mut db.conn, &simulated_push(&new_session, now, &after), now).map_err(e)?;
    let v = rec::evaluate(&db.conn, SIMULATED_CLIENT_ID, &new_session, now)
        .map_err(e)?
        .ok_or("simulation produced no recovery")?;
    drop(db);
    super::recovery::announce(st, &v);
    Ok(v)
}
