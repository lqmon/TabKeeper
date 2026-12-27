//! Notices an editor project whose window didn't come back after a restart.
//!
//! Each editor window writes as `<install>-w<project>`. When a window starts a new session, the other
//! projects of that install should follow within a heartbeat. One that was open when the editor
//! closed and stays silent is recorded as "nothing open", so the usual recovery raises it.

use std::sync::Arc;

use rusqlite::Connection;

use super::ServerState;
use crate::core::now_ms;
use crate::db::snapshots::{self, IngestOutcome};
use crate::db::{recovery, DbResult};
use crate::protocol::{Browser, SnapshotPush, Source, SourceKind, Trigger};

/// Sessions TabKeeper makes up for a window that isn't there.
pub const CLOSED_SESSION_PREFIX: &str = recovery::CLOSED_SESSION_PREFIX;

/// Windows closed by quitting go silent together. Without the live channel's exact times, "together"
/// allows for the heartbeat (once a minute) and one that was missed.
const TOGETHER_MS: i64 = 150_000;
/// With the live channel: every window's connection drops within seconds when the editor quits.
const DROPPED_TOGETHER_MS: i64 = 10_000;

fn install_of(client_id: &str) -> Option<&str> {
    client_id.rfind("-w").map(|i| &client_id[..i])
}

/// The projects of `trigger`'s install that were open when the editor closed and haven't returned.
/// `since` is when `trigger`'s new session began.
pub fn missing_projects(
    conn: &Connection,
    trigger: &str,
    since: i64,
    dropped_at: impl Fn(&str) -> Option<i64>,
) -> DbResult<Vec<String>> {
    let Some(install) = install_of(trigger) else {
        return Ok(vec![]);
    };
    struct Session {
        client: String,
        first: i64,
        last: i64,
    }
    let mut st = conn.prepare(
        "SELECT client_id, min(created_at), max(last_seen_at) FROM snapshot
         WHERE source_kind = 'editor' AND substr(client_id, 1, length(?1)) = ?1
         GROUP BY client_id, browser_session_id",
    )?;
    let sessions: Vec<Session> = st
        .query_map([format!("{install}-w")], |r| {
            Ok(Session {
                client: r.get(0)?,
                first: r.get(1)?,
                last: r.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let live: Vec<&Session> = sessions.iter().filter(|s| s.last >= since).collect();
    // A window that was open before and still is: the editor didn't restart, this one just opened.
    if live.iter().any(|s| s.first < since - 5_000) {
        return Ok(vec![]);
    }
    let ended: Vec<&Session> = sessions.iter().filter(|s| s.last < since).collect();
    let Some(closed_at) = ended.iter().map(|s| s.last).max() else {
        return Ok(vec![]);
    };
    let last_drop = ended.iter().filter_map(|s| dropped_at(&s.client)).max();
    let mut out: Vec<String> = vec![];
    for s in ended {
        let together = match (dropped_at(&s.client), last_drop) {
            (Some(d), Some(last)) => last - d <= DROPPED_TOGETHER_MS,
            _ => closed_at - s.last <= TOGETHER_MS,
        };
        if !together || out.contains(&s.client) || live.iter().any(|l| l.client == s.client) {
            continue;
        }
        // Nothing to bring back if it had no files, or is already known to be closed.
        if recovery::current_for(conn, &s.client)?.is_some_and(|c| !c.is_closing && c.tab_count > 0) {
            out.push(s.client.clone());
        }
    }
    Ok(out)
}

/// Records that `client` has nothing open. The marker is a closing snapshot, so it never becomes the
/// state to restore. Returns its session.
fn mark_closed(conn: &mut Connection, client: &str, now: i64) -> DbResult<Option<(String, IngestOutcome)>> {
    let Some(last) = recovery::current_for(conn, client)? else {
        return Ok(None);
    };
    let session = format!("{CLOSED_SESSION_PREFIX}{now}");
    let push = SnapshotPush {
        protocol: crate::protocol::PROTOCOL_VERSION,
        client_id: client.into(),
        browser: Browser::Unknown,
        browser_session_id: session.clone(),
        trigger: Trigger::Heartbeat,
        captured_at: now,
        buffered: false,
        closing: true,
        windows: vec![],
        tabs: vec![],
        source: Some(Source {
            kind: SourceKind::Editor,
            app: last.source_app.unwrap_or_else(|| "editor".into()),
            name: last.source_name.unwrap_or_else(|| "Editor".into()),
            project: None,
        }),
        favicons: vec![],
        recently_closed: None,
    };
    let outcome = snapshots::ingest(conn, &push, now)?;
    Ok(Some((session, outcome)))
}

/// Call when an editor window starts a session the app hasn't seen.
pub fn on_new_session(st: &Arc<ServerState>, client_id: &str, since: i64) {
    if install_of(client_id).is_none() {
        return;
    }
    let (st, trigger) = (st.clone(), client_id.to_string());
    tokio::spawn(async move {
        tokio::time::sleep(st.project_wait).await;
        let db = st.db.clone();
        let st2 = st.clone();
        let marked = tokio::task::spawn_blocking(move || -> DbResult<Vec<(String, String)>> {
            let mut db = db.lock().unwrap();
            if crate::db::settings::load(&db.conn)?.paused {
                return Ok(vec![]);
            }
            let dropped = st2.editor_dropped.lock().unwrap().clone();
            let mut out = vec![];
            for client in missing_projects(&db.conn, &trigger, since, |c| dropped.get(c).copied())? {
                if super::ws::is_connected(&st2, &client) {
                    continue;
                }
                if let Some((session, _)) = mark_closed(&mut db.conn, &client, now_ms())? {
                    out.push((client, session));
                }
            }
            Ok(out)
        })
        .await;
        match marked {
            Ok(Ok(list)) => {
                for (client, session) in list {
                    super::recovery::evaluate(st.clone(), client, session).await;
                }
            }
            Ok(Err(e)) => tracing::error!(error = %e, "could not check for missing projects"),
            Err(_) => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::snapshots::tests::push;
    use crate::db::Db;

    fn window(db: &mut Db, client: &str, session: &str, at: i64, files: &[&str]) {
        let mut p = push(session, at, files);
        p.client_id = client.into();
        p.browser = Browser::Unknown;
        p.source = Some(Source {
            kind: SourceKind::Editor,
            app: "vscode".into(),
            name: format!("Visual Studio Code · {client}"),
            project: None,
        });
        snapshots::ingest(&mut db.conn, &p, at).unwrap();
    }

    const A: &str = "vscode-0123456789abcdef-waaaa";
    const B: &str = "vscode-0123456789abcdef-wbbbb";
    const C: &str = "vscode-0123456789abcdef-wcccc";
    const FILES: [&str; 2] = ["file:///a/1.rs", "file:///a/2.rs"];
    fn none(_: &str) -> Option<i64> {
        None
    }

    #[test]
    fn finds_the_project_that_did_not_return() {
        let mut db = Db::open_in_memory().unwrap();
        window(&mut db, A, "sess-a-one", 1_000_000, &FILES);
        window(&mut db, B, "sess-b-one", 1_030_000, &FILES);
        window(&mut db, C, "sess-c-one", 100_000, &FILES); // closed long before the editor was
        window(&mut db, A, "sess-a-two", 2_000_000, &FILES);
        assert_eq!(missing_projects(&db.conn, A, 2_000_000, none).unwrap(), [B]);
        // Marked once, it raises a recovery with every file, and isn't found again.
        let (session, _) = mark_closed(&mut db.conn, B, 2_080_000).unwrap().unwrap();
        let v = recovery::evaluate(&db.conn, B, &session, 2_080_000).unwrap().unwrap();
        assert_eq!((v.baseline.tab_count, v.current.tab_count, v.missing.len()), (2, 0, 2));
        assert!(missing_projects(&db.conn, A, 2_000_000, none).unwrap().is_empty());
        // The window comes back with everything: that recovery resolves, and the marker is never the baseline.
        window(&mut db, B, "sess-b-two", 2_100_000, &FILES);
        let v = recovery::view(&db.conn, v.recovery.id).unwrap().unwrap();
        assert_eq!(v.recovery.status, "resolved");
        assert!(recovery::evaluate(&db.conn, B, "sess-b-two", 2_100_001)
            .unwrap()
            .is_none());
    }

    #[test]
    fn a_window_that_returns_half_empty_replaces_the_closed_recovery() {
        let mut db = Db::open_in_memory().unwrap();
        window(&mut db, A, "sess-a-one", 1_000_000, &FILES);
        window(&mut db, B, "sess-b-one", 1_000_000, &FILES);
        window(&mut db, A, "sess-a-two", 2_000_000, &FILES);
        let (session, _) = mark_closed(&mut db.conn, B, 2_080_000).unwrap().unwrap();
        recovery::evaluate(&db.conn, B, &session, 2_080_000).unwrap().unwrap();
        window(&mut db, B, "sess-b-two", 2_100_000, &FILES[..1]);
        let v = recovery::evaluate(&db.conn, B, "sess-b-two", 2_100_001)
            .unwrap()
            .unwrap();
        assert_eq!((v.baseline.tab_count, v.missing.len()), (2, 1));
        assert_eq!(recovery::list_open(&db.conn).unwrap().len(), 1, "not asked about twice");
    }

    #[test]
    fn quiet_when_the_editor_kept_running_or_the_window_was_closed_on_purpose() {
        let mut db = Db::open_in_memory().unwrap();
        window(&mut db, B, "sess-b-one", 1_990_000, &FILES);
        window(&mut db, C, "sess-c-one", 1_000_000, &FILES);
        window(&mut db, C, "sess-c-one", 2_010_000, &FILES); // open before and after
        window(&mut db, A, "sess-a-one", 2_000_000, &FILES);
        assert!(missing_projects(&db.conn, A, 2_000_000, none).unwrap().is_empty());

        // B's window went a minute before the editor quit.
        let mut db = Db::open_in_memory().unwrap();
        window(&mut db, A, "sess-a-one", 1_000_000, &FILES);
        window(&mut db, B, "sess-b-one", 1_000_000, &FILES);
        window(&mut db, A, "sess-a-two", 2_000_000, &FILES);
        let dropped = |c: &str| Some(if c == B { 1_010_000 } else { 1_070_000 });
        assert!(missing_projects(&db.conn, A, 2_000_000, dropped).unwrap().is_empty());
    }
}
