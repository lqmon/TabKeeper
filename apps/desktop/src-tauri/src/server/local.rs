//! The "this computer" source: documents open in other apps, plus the running apps, recorded as
//! snapshots of their own (client `local-apps`). It reuses everything browsers have: exclusions,
//! dedupe, timeline, search, per-source retention and recovery. Its "browser session" is the boot
//! of the machine, so after a restart the recovery sheet lists documents that are not open again.
//!
//! Documents are sampled by TabKeeper itself, never received from the network, which is why only
//! this source may carry the app that opens each document (`tab.app_id`).

use std::sync::Arc;
use std::time::Duration;

use super::{ServerEvent, ServerState};
use crate::core::apps::RunningApp;
use crate::core::documents::{path_to_file_url, OpenDocument};
use crate::core::now_ms;
use crate::core::policy::IngestPolicy;
use crate::db::{apps, settings, snapshots};
use crate::protocol::*;

pub const LOCAL_CLIENT_ID: &str = "local-apps";
pub const LOCAL_APP: &str = "local";

pub fn computer_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "This Mac"
    } else if cfg!(windows) {
        "This PC"
    } else {
        "This computer"
    }
}

/// One window per app that has documents open, one tab per document; apps ordered by name so the
/// content hash is stable between samples.
pub fn build_push(docs: &[OpenDocument], boot_id: &str, now: i64) -> SnapshotPush {
    let mut apps: Vec<&RunningApp> = vec![];
    for d in docs {
        if !apps.iter().any(|a| a.key() == d.app.key()) {
            apps.push(&d.app);
        }
    }
    apps.sort_by(|a, b| {
        a.display_name
            .to_lowercase()
            .cmp(&b.display_name.to_lowercase())
            .then(a.key().cmp(&b.key()))
    });
    let mut windows = vec![];
    let mut tabs = vec![];
    for (w, app) in apps.iter().enumerate() {
        windows.push(WindowInfo {
            id: w as i64 + 1,
            order: w as u32,
            focused: app.foreground,
            incognito: false,
            bounds: None,
        });
        let mut mine: Vec<&OpenDocument> = docs.iter().filter(|d| d.app.key() == app.key()).collect();
        mine.sort_by(|a, b| a.path.cmp(&b.path));
        for (i, d) in mine.iter().enumerate() {
            let Some(url) = path_to_file_url(&d.path) else { continue };
            let file_name = std::path::Path::new(&d.path)
                .file_name()
                .map(|f| f.to_string_lossy().to_string());
            tabs.push(TabInfo {
                window_id: w as i64 + 1,
                index: i as u32,
                url,
                title: d
                    .title
                    .clone()
                    .or(file_name)
                    .unwrap_or_default()
                    .chars()
                    .take(MAX_TITLE_LENGTH)
                    .collect(),
                active: false,
                pinned: false,
                group_id: None,
                group_title: Some(app.display_name.chars().take(256).collect()),
                group_color: None,
                discarded: false,
                status: TabStatus::Complete,
                broken: false,
                app_id: Some(app.key()),
                position: None,
            });
        }
    }
    SnapshotPush {
        protocol: PROTOCOL_VERSION,
        client_id: LOCAL_CLIENT_ID.into(),
        browser: Browser::Unknown,
        browser_session_id: boot_id.into(),
        trigger: Trigger::Heartbeat,
        captured_at: now,
        buffered: false,
        closing: false,
        windows,
        tabs,
        source: Some(Source {
            kind: SourceKind::Apps,
            app: LOCAL_APP.into(),
            name: computer_name().into(),
            project: None,
        }),
        favicons: vec![],
        recently_closed: None,
    }
}

/// Takes one sample. Does nothing while tracking is paused or app tracking is off.
pub fn sample_once(st: &Arc<ServerState>) {
    let s = match settings::load(&st.db.lock().unwrap().conn) {
        Ok(s) => s,
        Err(e) => return tracing::warn!(error = %e, "could not read settings"),
    };
    if s.paused || !s.track_apps {
        return;
    }
    // OS calls happen before the database lock is taken.
    let mut running = st.platform.running_apps();
    let docs = if s.track_documents {
        st.platform.open_documents()
    } else {
        vec![]
    };
    // Reopening a document looks its app up in this list, so every app holding one is recorded.
    for d in &docs {
        if !running.iter().any(|a| a.key() == d.app.key()) {
            running.push(d.app.clone());
        }
    }
    // Boot id identifies the session; without one, fall back to a fixed id (no reboot detection).
    let boot = st.platform.boot_id().unwrap_or_else(|| "boot-unknown".into());
    let push = build_push(&docs, &boot, now_ms());
    store_own(st, &s, push, Some(&running));
}

/// Stores a snapshot TabKeeper took itself ("This computer", browsers read without the
/// extension): ingest policy, dedupe, settle tracking and the UI event, as for extension pushes.
pub(super) fn store_own(
    st: &Arc<ServerState>,
    s: &settings::Settings,
    mut push: SnapshotPush,
    running: Option<&[RunningApp]>,
) {
    let client = push.client_id.clone();
    let session = push.browser_session_id.clone();
    let outcome = {
        let mut db = st.db.lock().unwrap();
        let Ok(policy) = IngestPolicy::from_settings(s) else {
            return;
        };
        policy.apply(&mut push);
        let o = match snapshots::ingest(&mut db.conn, &push, now_ms()) {
            Ok(o) => o,
            Err(e) => return tracing::warn!(error = %e, client = %client, "could not store an own snapshot"),
        };
        if let Some(running) = running {
            if let Err(e) = apps::record(&db.conn, o.snapshot_id, running) {
                tracing::warn!(error = %e, "could not store running apps");
            }
        }
        o
    };
    // Counts only: never paths, URLs or titles in logs.
    tracing::debug!(client = %client, tabs = push.tabs.len(), deduped = outcome.deduped, "own snapshot");
    super::recovery::on_snapshot(st, &client, &session, &outcome.content_hash, outcome.new_session);
    let _ = st.events.send(ServerEvent::SnapshotStored {
        snapshot_id: outcome.snapshot_id,
        client_id: client,
        deduped: outcome.deduped,
        new_session: outcome.new_session,
        tab_count: push.tabs.len(),
    });
}

/// Samples every heartbeat interval (from settings, read each time so changes apply).
pub async fn run(st: Arc<ServerState>) {
    loop {
        let st2 = st.clone();
        let _ = tokio::task::spawn_blocking(move || sample_once(&st2)).await;
        let secs = settings::load(&st.db.lock().unwrap().conn)
            .map(|s| s.heartbeat_seconds)
            .unwrap_or(60);
        tokio::time::sleep(Duration::from_secs(secs.max(30) as u64)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(app: &str, path: &str, title: Option<&str>) -> OpenDocument {
        OpenDocument {
            app: RunningApp {
                exe_path: format!("/Applications/{app}.app"),
                display_name: app.into(),
                app_id: Some(format!("com.x.{app}")),
                foreground: false,
            },
            path: path.into(),
            title: title.map(Into::into),
        }
    }

    #[test]
    fn documents_become_tabs_grouped_by_app_in_a_stable_order() {
        // An absolute path needs a drive letter on Windows.
        let (dir, url) = if cfg!(windows) {
            ("C:\\Users\\me\\", "file:///C:/Users/me/")
        } else {
            ("/Users/me/", "file:///Users/me/")
        };
        let docs = [
            doc("Preview", &format!("{dir}b.pdf"), None),
            doc("Pages", &format!("{dir}Report.pages"), Some("Report — Edited")),
            doc("Preview", &format!("{dir}a.pdf"), Some("a.pdf")),
        ];
        let p = build_push(&docs, "boot-1764800000", 1000);
        assert_eq!(p.client_id, LOCAL_CLIENT_ID);
        assert_eq!(p.source.as_ref().unwrap().kind, SourceKind::Apps);
        let urls: Vec<(&str, &str, Option<&str>)> = p
            .tabs
            .iter()
            .map(|t| (t.url.strip_prefix(url).unwrap(), t.title.as_str(), t.app_id.as_deref()))
            .collect();
        assert_eq!(
            urls,
            [
                ("Report.pages", "Report — Edited", Some("com.x.Pages")),
                ("a.pdf", "a.pdf", Some("com.x.Preview")),
                ("b.pdf", "b.pdf", Some("com.x.Preview")),
            ]
        );
        assert_eq!(p.windows.len(), 2);
        assert!(p.validate().is_ok());
        // Same documents in another order: same snapshot content.
        let again = build_push(
            &[docs[2].clone(), docs[0].clone(), docs[1].clone()],
            "boot-1764800000",
            2000,
        );
        assert_eq!(
            serde_json::to_value(&p.tabs).unwrap(),
            serde_json::to_value(&again.tabs).unwrap()
        );
    }
}
