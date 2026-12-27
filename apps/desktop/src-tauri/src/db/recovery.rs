//! Recovery records and the live comparison behind the recovery sheet.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::snapshots::{self, SnapshotRow, TabRow, FLAG_BROKEN};
use super::DbResult;
use crate::core::recovery::{compare, CmpTab, Comparison};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryRow {
    pub id: i64,
    pub created_at: i64,
    pub client_id: String,
    pub browser: String,
    pub session_id: String,
    pub status: String,
}

/// Everything the recovery sheet and compare view need.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryView {
    pub recovery: RecoveryRow,
    pub baseline: SnapshotRow,
    pub current: SnapshotRow,
    pub missing: Vec<TabRow>,
    pub suspect: Vec<TabRow>,
    pub extra: Vec<TabRow>,
    pub dismissed: Vec<TabRow>,
    /// (baseline tab id, current tab id)
    pub matched: Vec<(i64, i64)>,
}

impl RecoveryView {
    pub fn needs_attention(&self) -> bool {
        !self.missing.is_empty() || !self.suspect.is_empty()
    }
}

fn cmp_tabs(tabs: &[TabRow]) -> Vec<CmpTab> {
    tabs.iter()
        .map(|t| CmpTab {
            id: t.id,
            url: t.url.clone(),
            normalized_url: t.normalized_url.clone(),
            window_order: t.window_order,
            tab_index: t.tab_index,
            broken: t.flags & FLAG_BROKEN != 0,
        })
        .collect()
}

fn row(r: &rusqlite::Row) -> rusqlite::Result<RecoveryRow> {
    Ok(RecoveryRow {
        id: r.get(0)?,
        created_at: r.get(1)?,
        client_id: r.get(2)?,
        browser: r.get(3)?,
        session_id: r.get(4)?,
        status: r.get(5)?,
    })
}
/// Sessions made up for an editor window that didn't come back (`server::projects`).
pub const CLOSED_SESSION_PREFIX: &str = "closed-";

const COLS: &str = "id, created_at, client_id, browser, session_id, status";

pub fn get(conn: &Connection, id: i64) -> DbResult<Option<RecoveryRow>> {
    Ok(conn
        .query_row(&format!("SELECT {COLS} FROM recovery WHERE id = ?1"), [id], row)
        .optional()?)
}

pub fn list_open(conn: &Connection) -> DbResult<Vec<RecoveryRow>> {
    let mut st = conn.prepare(&format!(
        "SELECT {COLS} FROM recovery WHERE status = 'open' ORDER BY created_at DESC"
    ))?;
    let rows = st.query_map([], row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The latest pre-close snapshot of `client_id` from a session other than `session_id`.
pub fn baseline_for(conn: &Connection, client_id: &str, session_id: &str) -> DbResult<Option<SnapshotRow>> {
    let id: Option<i64> = conn
        .query_row(
            "SELECT id FROM snapshot WHERE client_id = ?1 AND browser_session_id != ?2 AND is_pre_close = 1
             ORDER BY created_at DESC, id DESC LIMIT 1",
            params![client_id, session_id],
            |r| r.get(0),
        )
        .optional()?;
    id.map(|id| snapshots::get(conn, id)).transpose().map(Option::flatten)
}

/// The latest snapshot of `client_id`: what the browser has open now.
pub fn current_for(conn: &Connection, client_id: &str) -> DbResult<Option<SnapshotRow>> {
    let id: Option<i64> = conn
        .query_row(
            "SELECT id FROM snapshot WHERE client_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 1",
            [client_id],
            |r| r.get(0),
        )
        .optional()?;
    id.map(|id| snapshots::get(conn, id)).transpose().map(Option::flatten)
}

pub fn dismissed_urls(conn: &Connection, snapshot_id: i64) -> DbResult<HashSet<String>> {
    let mut st = conn.prepare("SELECT normalized_url FROM dismissed_missing WHERE snapshot_id = ?1")?;
    let rows = st.query_map([snapshot_id], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Compares two snapshots by id (also used by the Compare view).
pub fn compare_snapshots(
    conn: &Connection,
    old_id: i64,
    new_id: i64,
) -> DbResult<(Vec<TabRow>, Vec<TabRow>, Comparison)> {
    let old = snapshots::tabs_of(conn, old_id)?;
    let new = snapshots::tabs_of(conn, new_id)?;
    let c = compare(&cmp_tabs(&old), &cmp_tabs(&new), &dismissed_urls(conn, old_id)?);
    Ok((old, new, c))
}

fn build_view(conn: &Connection, rec: RecoveryRow) -> DbResult<Option<RecoveryView>> {
    let Some(baseline) = baseline_for(conn, &rec.client_id, &rec.session_id)? else {
        return Ok(None);
    };
    let Some(current) = current_for(conn, &rec.client_id)? else {
        return Ok(None);
    };
    let (old, new, c) = compare_snapshots(conn, baseline.id, current.id)?;
    let by_id = |tabs: &[TabRow], ids: &[i64]| -> Vec<TabRow> {
        let m: HashMap<i64, &TabRow> = tabs.iter().map(|t| (t.id, t)).collect();
        ids.iter().filter_map(|i| m.get(i).map(|t| (*t).clone())).collect()
    };
    Ok(Some(RecoveryView {
        missing: by_id(&old, &c.missing),
        dismissed: by_id(&old, &c.dismissed),
        suspect: by_id(&new, &c.suspect),
        extra: by_id(&new, &c.extra),
        matched: c.matched,
        recovery: rec,
        baseline,
        current,
    }))
}

/// Live view of a recovery. An open recovery with nothing left to fix becomes `resolved`.
pub fn view(conn: &Connection, id: i64) -> DbResult<Option<RecoveryView>> {
    let Some(rec) = get(conn, id)? else { return Ok(None) };
    let Some(mut v) = build_view(conn, rec)? else {
        return Ok(None);
    };
    if v.recovery.status == "open" && !v.needs_attention() {
        set_status(conn, id, "resolved")?;
        v.recovery.status = "resolved".into();
    }
    Ok(Some(v))
}

/// Called once a new session has settled. Records a recovery when tabs are missing or broken.
pub fn evaluate(conn: &Connection, client_id: &str, session_id: &str, now: i64) -> DbResult<Option<RecoveryView>> {
    let Some(current) = current_for(conn, client_id)? else {
        return Ok(None);
    };
    if current.browser_session_id != session_id {
        return Ok(None); // the browser restarted again since; that session will be evaluated instead
    }
    let probe = RecoveryRow {
        id: 0,
        created_at: now,
        client_id: client_id.into(),
        browser: current.browser.clone(),
        session_id: session_id.into(),
        status: "open".into(),
    };
    let Some(v) = build_view(conn, probe)? else {
        return Ok(None);
    };
    if !v.needs_attention() {
        return Ok(None);
    }
    conn.execute(
        "INSERT INTO recovery(created_at, client_id, browser, session_id) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(client_id, session_id) DO NOTHING",
        params![now, client_id, current.browser, session_id],
    )?;
    // The window did come back after all: this recovery replaces the one that said it hadn't.
    conn.execute(
        "UPDATE recovery SET status = 'resolved'
         WHERE client_id = ?1 AND session_id != ?2 AND status = 'open' AND substr(session_id, 1, length(?3)) = ?3",
        params![client_id, session_id, CLOSED_SESSION_PREFIX],
    )?;
    let id: i64 = conn.query_row(
        "SELECT id FROM recovery WHERE client_id = ?1 AND session_id = ?2",
        params![client_id, session_id],
        |r| r.get(0),
    )?;
    view(conn, id)
}

pub fn set_status(conn: &Connection, id: i64, status: &str) -> DbResult<()> {
    conn.execute("UPDATE recovery SET status = ?2 WHERE id = ?1", params![id, status])?;
    Ok(())
}

pub fn dismiss_missing(conn: &Connection, snapshot_id: i64, normalized_url: &str) -> DbResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO dismissed_missing(snapshot_id, normalized_url) VALUES (?1, ?2)",
        params![snapshot_id, normalized_url],
    )?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RestoreKind {
    Tab,
    All,
    Missing,
    App,
}

impl RestoreKind {
    pub fn as_str(self) -> &'static str {
        match self {
            RestoreKind::Tab => "tab",
            RestoreKind::All => "all",
            RestoreKind::Missing => "missing",
            RestoreKind::App => "app",
        }
    }
}

pub fn log_restore(
    conn: &Connection,
    now: i64,
    snapshot_id: Option<i64>,
    tab_id: Option<i64>,
    kind: RestoreKind,
    error: Option<&str>,
) -> DbResult<()> {
    conn.execute(
        "INSERT INTO restore_event(created_at, snapshot_id, tab_id, kind, result, error) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![now, snapshot_id, tab_id, kind.as_str(), if error.is_some() { "failed" } else { "opened" }, error],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::snapshots::{ingest, tests::push};
    use crate::db::Db;

    const SEVEN: [&str; 7] = [
        "https://a.com",
        "https://b.com",
        "https://c.com",
        "https://d.com",
        "https://e.com",
        "https://f.com",
        "https://g.com",
    ];

    fn seven_then_three(db: &mut Db) -> i64 {
        let old = ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &SEVEN), 1000).unwrap();
        ingest(
            &mut db.conn,
            &push(
                "sess-bbbb2222",
                5000,
                &["https://a.com", "https://c.com", "https://g.com"],
            ),
            5000,
        )
        .unwrap();
        old.snapshot_id
    }

    fn urls(tabs: &[TabRow]) -> Vec<&str> {
        tabs.iter().map(|t| t.url.as_str()).collect()
    }

    #[test]
    fn evaluate_records_the_four_missing_tabs() {
        let mut db = Db::open_in_memory().unwrap();
        let seven_id = seven_then_three(&mut db);
        let v = evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 6000)
            .unwrap()
            .unwrap();
        assert_eq!(v.baseline.id, seven_id);
        assert_eq!(
            urls(&v.missing),
            ["https://b.com", "https://d.com", "https://e.com", "https://f.com"]
        );
        assert_eq!(v.recovery.status, "open");
        assert_eq!(list_open(&db.conn).unwrap().len(), 1);
        // The 7-tab snapshot is untouched.
        assert_eq!(snapshots::tabs_of(&db.conn, seven_id).unwrap().len(), 7);
        // Evaluating twice does not duplicate.
        evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 7000).unwrap();
        assert_eq!(list_open(&db.conn).unwrap().len(), 1);
    }

    #[test]
    fn nothing_missing_means_no_recovery() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        ingest(&mut db.conn, &push("sess-bbbb2222", 2000, &["https://a.com"]), 2000).unwrap();
        assert!(evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 3000)
            .unwrap()
            .is_none());
        assert!(list_open(&db.conn).unwrap().is_empty());
    }

    #[test]
    fn reopened_tabs_shrink_the_list_and_resolve_it() {
        let mut db = Db::open_in_memory().unwrap();
        seven_then_three(&mut db);
        let v = evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 6000)
            .unwrap()
            .unwrap();
        // The extension reports the reopened tabs.
        ingest(
            &mut db.conn,
            &push(
                "sess-bbbb2222",
                8000,
                &[
                    "https://a.com",
                    "https://c.com",
                    "https://g.com",
                    "https://b.com",
                    "https://d.com",
                ],
            ),
            8000,
        )
        .unwrap();
        let v2 = view(&db.conn, v.recovery.id).unwrap().unwrap();
        assert_eq!(urls(&v2.missing), ["https://e.com", "https://f.com"]);
        ingest(&mut db.conn, &push("sess-bbbb2222", 9000, &SEVEN), 9000).unwrap();
        let v3 = view(&db.conn, v.recovery.id).unwrap().unwrap();
        assert!(v3.missing.is_empty());
        assert_eq!(v3.recovery.status, "resolved");
        assert!(list_open(&db.conn).unwrap().is_empty());
    }

    #[test]
    fn i_already_have_this_is_remembered_per_baseline() {
        let mut db = Db::open_in_memory().unwrap();
        let seven_id = seven_then_three(&mut db);
        let v = evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 6000)
            .unwrap()
            .unwrap();
        dismiss_missing(&db.conn, seven_id, &v.missing[0].normalized_url).unwrap();
        let v2 = view(&db.conn, v.recovery.id).unwrap().unwrap();
        assert_eq!(v2.missing.len(), 3);
        assert_eq!(urls(&v2.dismissed), ["https://b.com"]);
    }

    #[test]
    fn closing_snapshot_is_not_the_baseline() {
        // The browser shut down window by window; the shrinking snapshot must not hide losses.
        let mut db = Db::open_in_memory().unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &SEVEN), 1000).unwrap();
        let mut shrinking = push("sess-aaaa1111", 2000, &["https://a.com"]);
        shrinking.closing = true;
        ingest(&mut db.conn, &shrinking, 2000).unwrap();
        ingest(&mut db.conn, &push("sess-bbbb2222", 3000, &["https://a.com"]), 3000).unwrap();
        let v = evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 4000)
            .unwrap()
            .unwrap();
        assert_eq!(v.baseline.tab_count, 7);
        assert_eq!(v.missing.len(), 6);
    }

    #[test]
    fn relaunch_with_zero_tabs() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(
            &mut db.conn,
            &push("sess-aaaa1111", 1000, &["https://a.com", "https://b.com"]),
            1000,
        )
        .unwrap();
        ingest(&mut db.conn, &push("sess-bbbb2222", 2000, &[]), 2000).unwrap();
        let v = evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 3000)
            .unwrap()
            .unwrap();
        assert_eq!(v.missing.len(), 2);
        assert_eq!(v.current.tab_count, 0);
    }

    #[test]
    fn app_started_after_browser_restart_with_late_buffered_snapshots() {
        // Extension flushes: old-session snapshots (buffered), then new-session ones, out of
        // capture order for the old session.
        let mut db = Db::open_in_memory().unwrap();
        let mut b1 = push("sess-aaaa1111", 3000, &SEVEN);
        b1.buffered = true;
        let mut b0 = push("sess-aaaa1111", 1000, &["https://a.com"]);
        b0.buffered = true;
        let mut n = push("sess-bbbb2222", 9000, &["https://a.com"]);
        n.buffered = true;
        ingest(&mut db.conn, &b1, 20_000).unwrap();
        ingest(&mut db.conn, &b0, 20_000).unwrap();
        let o = ingest(&mut db.conn, &n, 20_000).unwrap();
        assert!(o.new_session);
        let v = evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 20_000)
            .unwrap()
            .unwrap();
        assert_eq!(
            v.baseline.tab_count, 7,
            "latest old-session snapshot by capture time, not arrival"
        );
        assert_eq!(v.missing.len(), 6);
    }

    #[test]
    fn stale_session_is_not_evaluated() {
        let mut db = Db::open_in_memory().unwrap();
        seven_then_three(&mut db);
        ingest(&mut db.conn, &push("sess-cccc3333", 9000, &["https://a.com"]), 9000).unwrap();
        assert!(evaluate(&db.conn, "client-test-1", "sess-bbbb2222", 10_000)
            .unwrap()
            .is_none());
    }

    #[test]
    fn restore_events_logged() {
        let db = Db::open_in_memory().unwrap();
        log_restore(&db.conn, 1, None, None, RestoreKind::Missing, None).unwrap();
        log_restore(&db.conn, 2, None, None, RestoreKind::Tab, Some("browser refused")).unwrap();
        let rows: Vec<(String, String)> = db
            .conn
            .prepare("SELECT kind, result FROM restore_event ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(
            rows,
            vec![("missing".into(), "opened".into()), ("tab".into(), "failed".into())]
        );
    }
}
