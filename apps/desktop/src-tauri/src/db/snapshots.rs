//! Snapshot storage: ingest with dedupe, pre-close marking, and reads for the UI.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::Serialize;

use super::DbResult;
use crate::core::favicon;
use crate::core::hash::{content_hash, HashTab};
use crate::core::normalize::{domain_of, normalize_url};
use crate::protocol::{Bounds, Position, Project, SnapshotPush, SourceKind, WindowInfo};

pub const FLAG_DISCARDED: i64 = 1;
pub const FLAG_BROKEN: i64 = 2;
pub const FLAG_LOADING: i64 = 4;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IngestOutcome {
    pub snapshot_id: i64,
    pub deduped: bool,
    /// The push started a browser session this app had not seen for its client.
    pub new_session: bool,
    /// As `new_session`, but also true for a client's very first session.
    pub first_of_session: bool,
    pub content_hash: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRow {
    pub id: i64,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub source: String,
    pub browser: String,
    pub client_id: String,
    pub browser_session_id: String,
    pub trigger: String,
    pub tab_count: i64,
    pub window_count: i64,
    pub content_hash: String,
    pub is_pinned: bool,
    pub is_pre_close: bool,
    pub is_closing: bool,
    pub note: Option<String>,
    /// "browser", "editor" or "apps" (this computer's open documents).
    pub source_kind: String,
    /// Display name for non-browser sources, e.g. "Visual Studio Code · TabKeeper" or "This Mac".
    pub source_name: Option<String>,
    /// Short app id of the source, e.g. "vscode", "cursor" or "local".
    pub source_app: Option<String>,
    /// Editors: the project and layout, for reopening. Not needed by the UI.
    #[serde(skip)]
    pub project: Option<Project>,
    /// Browsers: where each window was, by window order. Not needed by the UI.
    #[serde(skip)]
    pub window_bounds: Vec<Option<Bounds>>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TabRow {
    pub id: i64,
    pub snapshot_id: i64,
    pub browser_window_id: i64,
    pub window_order: i64,
    pub tab_index: i64,
    pub url: String,
    pub normalized_url: String,
    pub title: String,
    pub is_active: bool,
    pub is_pinned_tab: bool,
    pub group_id: Option<i64>,
    pub group_title: Option<String>,
    pub group_color: Option<String>,
    pub flags: i64,
    pub favicon_id: Option<i64>,
    /// For documents from "this computer": the app that had it open (`RunningApp::key`).
    pub app_id: Option<String>,
    #[serde(skip)]
    pub position: Option<Position>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotWithTabs {
    pub snapshot: SnapshotRow,
    pub tabs: Vec<TabRow>,
}

struct PreparedTab {
    window_id: i64,
    window_order: u32,
    index: u32,
    url: String,
    normalized: String,
    title: String,
    active: bool,
    pinned: bool,
    group_id: Option<i64>,
    group_title: Option<String>,
    group_color: Option<&'static str>,
    flags: i64,
    domain: Option<String>,
    app_id: Option<String>,
    position: Option<Position>,
}

/// The snapshot's windows in the order `prepare_tabs` numbers them.
fn windows_in_order(push: &SnapshotPush) -> Vec<&WindowInfo> {
    let mut windows: Vec<_> = push.windows.iter().collect();
    windows.sort_by_key(|w| (w.order, w.id));
    windows
}

/// Window ids are browser-assigned and change across restarts, so tabs are positioned by the
/// window's order in the snapshot. Windows missing from `push.windows` are ordered after the
/// listed ones, in order of first appearance.
fn prepare_tabs(push: &SnapshotPush) -> Vec<PreparedTab> {
    let mut order: HashMap<i64, u32> = HashMap::new();
    for (i, w) in windows_in_order(push).iter().enumerate() {
        order.entry(w.id).or_insert(i as u32);
    }
    let mut next = order.len() as u32;
    push.tabs
        .iter()
        .map(|t| {
            let window_order = *order.entry(t.window_id).or_insert_with(|| {
                next += 1;
                next - 1
            });
            let mut flags = 0;
            if t.discarded {
                flags |= FLAG_DISCARDED;
            }
            if t.broken {
                flags |= FLAG_BROKEN;
            }
            if t.status == crate::protocol::TabStatus::Loading {
                flags |= FLAG_LOADING;
            }
            PreparedTab {
                window_id: t.window_id,
                window_order,
                index: t.index,
                normalized: normalize_url(&t.url),
                domain: domain_of(&t.url),
                app_id: t.app_id.clone(),
                position: t.position,
                url: t.url.clone(),
                title: t.title.clone(),
                active: t.active,
                pinned: t.pinned,
                group_id: t.group_id,
                group_title: t.group_title.clone(),
                group_color: t.group_color.map(|c| c.as_str()),
                flags,
            }
        })
        .collect()
}

/// Editors number files per column, so the column is part of a file's place there.
fn hash_of(tabs: &[PreparedTab], editor: bool) -> String {
    let mut h: Vec<HashTab> = tabs
        .iter()
        .map(|t| HashTab {
            window_order: t.window_order,
            tab_index: match t.group_id {
                Some(column) if editor => t.index + 10_000 * column.clamp(0, 100) as u32,
                _ => t.index,
            },
            normalized_url: &t.normalized,
            pinned: t.pinned,
            group_title: t.group_title.as_deref(),
            group_color: t.group_color,
            broken: t.flags & FLAG_BROKEN != 0,
        })
        .collect();
    content_hash(&mut h)
}

/// Stores a snapshot, or bumps `last_seen_at` on the latest one for the same client and session
/// when the content hash matches.
///
/// `created_at` is the extension's capture time (so buffered snapshots keep their original time),
/// clamped to `now` to tolerate clock skew.
pub fn ingest(conn: &mut Connection, push: &SnapshotPush, now: i64) -> DbResult<IngestOutcome> {
    let created_at = push.captured_at.min(now);
    let tabs = prepare_tabs(push);
    let editor = push.source.as_ref().is_some_and(|s| s.kind == SourceKind::Editor);
    let project = push
        .source
        .as_ref()
        .and_then(|s| s.project.as_ref())
        .map(|p| serde_json::to_string(p).expect("serializable"));
    let bounds: Vec<Option<Bounds>> = windows_in_order(push).iter().map(|w| w.bounds).collect();
    let bounds = bounds
        .iter()
        .any(Option::is_some)
        .then(|| serde_json::to_string(&bounds).expect("serializable"));
    let hash = hash_of(&tabs, editor);
    let tx = conn.transaction()?;

    if let Some(list) = &push.recently_closed {
        super::recently_closed::replace(&tx, &push.client_id, list, now)?;
    }

    let latest: Option<(i64, String, String, i64)> = tx
        .query_row(
            "SELECT id, browser_session_id, content_hash, created_at FROM snapshot
             WHERE client_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 1",
            [&push.client_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;

    let session_known: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM snapshot WHERE client_id = ?1 AND browser_session_id = ?2)",
        params![push.client_id, push.browser_session_id],
        |r| r.get(0),
    )?;

    if let Some((id, session, latest_hash, latest_created)) = &latest {
        // A buffered snapshot older than the latest one is history, not a duplicate of "now".
        let in_order = created_at >= *latest_created;
        if in_order && *session == push.browser_session_id && *latest_hash == hash && !push.closing {
            // Still here a while after a window closed: the browser wasn't quitting (decisions.md D7).
            tx.execute(
                "UPDATE snapshot SET last_seen_at = max(last_seen_at, ?2), window_bounds = coalesce(?3, window_bounds),
                                     is_closing = is_closing AND ?2 - created_at < ?4
                 WHERE id = ?1",
                params![id, created_at, bounds, QUIT_MS],
            )?;
            if editor {
                tx.execute(
                    "UPDATE snapshot SET project = coalesce(?2, project) WHERE id = ?1",
                    params![id, project],
                )?;
            }
            // Same tabs in the same places, but another one may be in front now, or an editor's
            // cursor may have moved. The snapshot keeps the latest of those.
            update_positions(&tx, *id, &tabs)?;
            tx.commit()?;
            return Ok(IngestOutcome {
                snapshot_id: *id,
                deduped: true,
                new_session: false,
                first_of_session: false,
                content_hash: hash,
            });
        }
    }

    let source = if push.buffered {
        "buffered"
    } else if push.trigger == crate::protocol::Trigger::Manual {
        "manual"
    } else {
        "extension"
    };
    tx.execute(
        "INSERT INTO snapshot(created_at, last_seen_at, source, browser, client_id, browser_session_id, trigger,
                              tab_count, window_count, content_hash, is_closing, source_kind, source_name, source_app, project, window_bounds)
         VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![
            created_at,
            source,
            push.browser.as_str(),
            push.client_id,
            push.browser_session_id,
            push.trigger.as_str(),
            tabs.len() as i64,
            count_windows(&tabs, push),
            hash,
            push.closing,
            push.source.as_ref().map(|s| s.kind.as_str()).unwrap_or("browser"),
            push.source.as_ref().map(|s| s.name.as_str()),
            push.source.as_ref().map(|s| s.app.as_str()),
            project,
            bounds,
        ],
    )?;
    let snapshot_id = tx.last_insert_rowid();

    let favicon_ids = upsert_favicons(&tx, push, now)?;
    insert_tabs(&tx, snapshot_id, &tabs, &favicon_ids)?;

    let new_session = latest.is_some() && !session_known;
    if new_session || push.buffered {
        recompute_pre_close(&tx, &push.client_id)?;
    }
    tx.commit()?;
    Ok(IngestOutcome {
        snapshot_id,
        deduped: false,
        new_session,
        first_of_session: !session_known,
        content_hash: hash,
    })
}

/// A browser that closes its windows to quit is gone within this time.
const QUIT_MS: i64 = 10_000;

fn update_positions(tx: &Transaction, snapshot_id: i64, tabs: &[PreparedTab]) -> DbResult<()> {
    let mut st = tx.prepare_cached(
        "UPDATE tab SET is_active = ?5, pos_line = coalesce(?6, pos_line), pos_character = coalesce(?7, pos_character),
                        pos_top = coalesce(?8, pos_top)
         WHERE snapshot_id = ?1 AND normalized_url = ?2 AND group_id IS ?3 AND tab_index = ?4 AND browser_window_id = ?9",
    )?;
    for t in tabs {
        st.execute(params![
            snapshot_id,
            t.normalized,
            t.group_id,
            t.index,
            t.active,
            t.position.map(|p| p.line),
            t.position.map(|p| p.character),
            t.position.map(|p| p.top),
            t.window_id,
        ])?;
    }
    Ok(())
}

fn count_windows(tabs: &[PreparedTab], push: &SnapshotPush) -> i64 {
    let mut ids: Vec<i64> = tabs.iter().map(|t| t.window_id).collect();
    ids.extend(push.windows.iter().map(|w| w.id));
    ids.sort_unstable();
    ids.dedup();
    ids.len() as i64
}

fn upsert_favicons(tx: &Transaction, push: &SnapshotPush, now: i64) -> DbResult<HashMap<String, i64>> {
    for f in &push.favicons {
        let Some((mime, bytes)) = favicon::parse_data_url(&f.data_url) else {
            continue;
        };
        tx.execute(
            "INSERT INTO favicon(domain, mime, bytes, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(domain) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes,
               updated_at = excluded.updated_at, dominant_color = NULL
             WHERE favicon.bytes IS NOT excluded.bytes",
            params![f.domain.to_ascii_lowercase(), mime, bytes, now],
        )?;
    }
    let mut st = tx.prepare_cached("SELECT domain, id FROM favicon")?;
    let map = st
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(map)
}

fn insert_tabs(
    tx: &Transaction,
    snapshot_id: i64,
    tabs: &[PreparedTab],
    favicons: &HashMap<String, i64>,
) -> DbResult<()> {
    let mut st = tx.prepare_cached(
        "INSERT INTO tab(snapshot_id, browser_window_id, window_order, tab_index, url, normalized_url, title,
                         is_active, is_pinned_tab, group_id, group_title, group_color, flags, favicon_id, app_id,
                         pos_line, pos_character, pos_top)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
    )?;
    for t in tabs {
        let fav = t.domain.as_ref().and_then(|d| favicons.get(d)).copied();
        st.execute(params![
            snapshot_id,
            t.window_id,
            t.window_order,
            t.index,
            t.url,
            t.normalized,
            t.title,
            t.active,
            t.pinned,
            t.group_id,
            t.group_title,
            t.group_color,
            t.flags,
            fav,
            t.app_id,
            t.position.map(|p| p.line),
            t.position.map(|p| p.character),
            t.position.map(|p| p.top),
        ])?;
    }
    Ok(())
}

/// Marks, for every browser session of `client_id` except the newest, its latest non-closing
/// snapshot as pre-close (decisions.md D7). Recomputed from stored session ids rather than
/// tracked incrementally, so late or out-of-order buffered snapshots end up correct.
pub fn recompute_pre_close(conn: &Connection, client_id: &str) -> DbResult<()> {
    conn.execute(
        "UPDATE snapshot SET is_pre_close = 0 WHERE client_id = ?1 AND is_pre_close = 1",
        [client_id],
    )?;
    conn.execute(
        "WITH sessions AS (
           SELECT browser_session_id, max(created_at) AS last_at FROM snapshot
           WHERE client_id = ?1 GROUP BY browser_session_id
         ),
         newest AS (SELECT browser_session_id FROM sessions ORDER BY last_at DESC LIMIT 1),
         candidates AS (
           SELECT s.id, row_number() OVER (PARTITION BY s.browser_session_id ORDER BY s.created_at DESC, s.id DESC) AS rn
           FROM snapshot s
           WHERE s.client_id = ?1 AND s.is_closing = 0
             AND s.browser_session_id NOT IN (SELECT browser_session_id FROM newest)
         )
         UPDATE snapshot SET is_pre_close = 1 WHERE id IN (SELECT id FROM candidates WHERE rn = 1)",
        [client_id],
    )?;
    Ok(())
}

fn row_to_snapshot(r: &rusqlite::Row) -> rusqlite::Result<SnapshotRow> {
    Ok(SnapshotRow {
        id: r.get(0)?,
        created_at: r.get(1)?,
        last_seen_at: r.get(2)?,
        source: r.get(3)?,
        browser: r.get(4)?,
        client_id: r.get(5)?,
        browser_session_id: r.get(6)?,
        trigger: r.get(7)?,
        tab_count: r.get(8)?,
        window_count: r.get(9)?,
        content_hash: r.get(10)?,
        is_pinned: r.get(11)?,
        is_pre_close: r.get(12)?,
        is_closing: r.get(13)?,
        note: r.get(14)?,
        source_kind: r.get(15)?,
        source_name: r.get(16)?,
        source_app: r.get(17)?,
        project: r
            .get::<_, Option<String>>(18)?
            .and_then(|p| serde_json::from_str(&p).ok()),
        window_bounds: r
            .get::<_, Option<String>>(19)?
            .and_then(|b| serde_json::from_str(&b).ok())
            .unwrap_or_default(),
    })
}

const SNAPSHOT_COLS: &str = "id, created_at, last_seen_at, source, browser, client_id, browser_session_id, trigger, \
     tab_count, window_count, content_hash, is_pinned, is_pre_close, is_closing, note, source_kind, source_name, source_app, project, window_bounds";

pub fn get(conn: &Connection, id: i64) -> DbResult<Option<SnapshotRow>> {
    Ok(conn
        .query_row(
            &format!("SELECT {SNAPSHOT_COLS} FROM snapshot WHERE id = ?1"),
            [id],
            row_to_snapshot,
        )
        .optional()?)
}

pub fn tabs_of(conn: &Connection, snapshot_id: i64) -> DbResult<Vec<TabRow>> {
    let mut st = conn.prepare(
        "SELECT id, snapshot_id, browser_window_id, window_order, tab_index, url, normalized_url, title, is_active,
                is_pinned_tab, group_id, group_title, group_color, flags, favicon_id, app_id, pos_line,
                pos_character, pos_top
         FROM tab WHERE snapshot_id = ?1 ORDER BY window_order, tab_index, id",
    )?;
    let rows = st.query_map([snapshot_id], |r| {
        Ok(TabRow {
            id: r.get(0)?,
            snapshot_id: r.get(1)?,
            browser_window_id: r.get(2)?,
            window_order: r.get(3)?,
            tab_index: r.get(4)?,
            url: r.get(5)?,
            normalized_url: r.get(6)?,
            title: r.get(7)?,
            is_active: r.get(8)?,
            is_pinned_tab: r.get(9)?,
            group_id: r.get(10)?,
            group_title: r.get(11)?,
            group_color: r.get(12)?,
            flags: r.get(13)?,
            favicon_id: r.get(14)?,
            app_id: r.get(15)?,
            position: match (r.get(16)?, r.get(17)?, r.get(18)?) {
                (Some(line), Some(character), Some(top)) => Some(Position { line, character, top }),
                _ => None,
            },
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::db::Db;
    use crate::protocol::*;

    pub fn tab(window_id: i64, index: u32, url: &str) -> TabInfo {
        TabInfo {
            window_id,
            index,
            url: url.into(),
            title: format!("Title of {url}"),
            active: index == 0,
            pinned: false,
            group_id: None,
            group_title: None,
            group_color: None,
            discarded: false,
            status: TabStatus::Complete,
            broken: false,
            app_id: None,
            position: None,
        }
    }

    pub fn push(session: &str, at: i64, urls: &[&str]) -> SnapshotPush {
        SnapshotPush {
            protocol: 1,
            client_id: "client-test-1".into(),
            browser: Browser::Chrome,
            browser_session_id: session.into(),
            trigger: Trigger::Change,
            captured_at: at,
            buffered: false,
            closing: false,
            windows: vec![WindowInfo {
                id: 1,
                order: 0,
                focused: true,
                incognito: false,
                bounds: None,
            }],
            tabs: urls.iter().enumerate().map(|(i, u)| tab(1, i as u32, u)).collect(),
            source: None,
            favicons: vec![],
            recently_closed: None,
        }
    }

    fn count(db: &Db) -> i64 {
        db.conn
            .query_row("SELECT count(*) FROM snapshot", [], |r| r.get(0))
            .unwrap()
    }

    fn pre_close_ids(db: &Db) -> Vec<i64> {
        let mut st = db
            .conn
            .prepare("SELECT id FROM snapshot WHERE is_pre_close = 1 ORDER BY id")
            .unwrap();
        st.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    }

    #[test]
    fn stores_tabs_with_original_and_normalized_url() {
        let mut db = Db::open_in_memory().unwrap();
        let o = ingest(
            &mut db.conn,
            &push("sess-aaaa1111", 1000, &["https://A.com/x/?utm_source=1#f"]),
            2000,
        )
        .unwrap();
        assert!(!o.deduped);
        let tabs = tabs_of(&db.conn, o.snapshot_id).unwrap();
        assert_eq!(tabs[0].url, "https://A.com/x/?utm_source=1#f");
        assert_eq!(tabs[0].normalized_url, "https://a.com/x");
        let s = get(&db.conn, o.snapshot_id).unwrap().unwrap();
        assert_eq!((s.created_at, s.tab_count, s.window_count), (1000, 1, 1));
    }

    #[test]
    fn identical_content_dedupes_and_bumps_last_seen() {
        let mut db = Db::open_in_memory().unwrap();
        let a = ingest(
            &mut db.conn,
            &push("sess-aaaa1111", 1000, &["https://a.com", "https://b.com"]),
            1000,
        )
        .unwrap();
        // Title and tracking-param changes do not count as content changes.
        let mut p = push("sess-aaaa1111", 5000, &["https://a.com/?utm_x=1", "https://b.com"]);
        p.tabs[1].title = "changed".into();
        let b = ingest(&mut db.conn, &p, 5000).unwrap();
        assert!(b.deduped);
        assert_eq!(a.snapshot_id, b.snapshot_id);
        assert_eq!(count(&db), 1);
        assert_eq!(get(&db.conn, a.snapshot_id).unwrap().unwrap().last_seen_at, 5000);
    }

    #[test]
    fn closing_one_window_is_not_quitting() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://old.com"]), 1000).unwrap();
        let mut p = push("sess-aaaa1111", 2000, &["https://a.com", "https://b.com"]);
        p.closing = true;
        let id = ingest(&mut db.conn, &p, 2000).unwrap().snapshot_id;
        let mut seen = |at: i64| {
            (p.closing, p.captured_at) = (false, at);
            assert!(ingest(&mut db.conn, &p, at).unwrap().deduped);
            get(&db.conn, id).unwrap().unwrap().is_closing
        };
        assert!(seen(5000), "a slow quit can still send something");
        assert!(!seen(12_000));
        ingest(&mut db.conn, &push("sess-bbbb2222", 20_000, &["https://a.com"]), 20_000).unwrap();
        assert_eq!(pre_close_ids(&db), vec![id]);
    }

    #[test]
    fn switching_tabs_updates_which_one_is_in_front() {
        let mut db = Db::open_in_memory().unwrap();
        let mut p = push("sess-aaaa1111", 1000, &["https://a.com", "https://b.com"]);
        let id = ingest(&mut db.conn, &p, 1000).unwrap().snapshot_id;
        (p.tabs[0].active, p.tabs[1].active, p.captured_at) = (false, true, 2000);
        assert!(ingest(&mut db.conn, &p, 2000).unwrap().deduped);
        let front: Vec<bool> = tabs_of(&db.conn, id).unwrap().iter().map(|t| t.is_active).collect();
        assert_eq!(front, [false, true]);
    }

    #[test]
    fn changed_content_inserts() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        ingest(
            &mut db.conn,
            &push("sess-aaaa1111", 2000, &["https://a.com", "https://b.com"]),
            2000,
        )
        .unwrap();
        assert_eq!(count(&db), 2);
    }

    #[test]
    fn dedupe_is_per_client() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        let mut other = push("sess-bbbb2222", 2000, &["https://a.com"]);
        other.client_id = "client-test-2".into();
        let o = ingest(&mut db.conn, &other, 2000).unwrap();
        assert!(!o.deduped);
        assert!(
            !o.new_session,
            "first snapshot from a new client is not a browser restart"
        );
        assert_eq!(count(&db), 2);
        assert!(pre_close_ids(&db).is_empty());
    }

    #[test]
    fn session_change_marks_last_snapshot_of_previous_session_pre_close() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        let last_old = ingest(
            &mut db.conn,
            &push("sess-aaaa1111", 2000, &["https://a.com", "https://b.com"]),
            2000,
        )
        .unwrap();
        let new = ingest(&mut db.conn, &push("sess-bbbb2222", 3000, &["https://a.com"]), 3000).unwrap();
        assert!(new.new_session);
        assert_eq!(pre_close_ids(&db), vec![last_old.snapshot_id]);
    }

    #[test]
    fn same_tabs_in_a_new_session_are_not_deduped() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        let o = ingest(&mut db.conn, &push("sess-bbbb2222", 2000, &["https://a.com"]), 2000).unwrap();
        assert!(!o.deduped);
        assert!(o.new_session);
    }

    #[test]
    fn closing_snapshot_is_never_pre_close() {
        let mut db = Db::open_in_memory().unwrap();
        let healthy = ingest(
            &mut db.conn,
            &push(
                "sess-aaaa1111",
                1000,
                &["https://a.com", "https://b.com", "https://c.com"],
            ),
            1000,
        )
        .unwrap();
        let mut shrinking = push("sess-aaaa1111", 2000, &["https://a.com"]);
        shrinking.closing = true;
        ingest(&mut db.conn, &shrinking, 2000).unwrap();
        ingest(&mut db.conn, &push("sess-bbbb2222", 3000, &["https://a.com"]), 3000).unwrap();
        assert_eq!(pre_close_ids(&db), vec![healthy.snapshot_id]);
    }

    #[test]
    fn late_buffered_snapshot_from_old_session_is_reconciled() {
        let mut db = Db::open_in_memory().unwrap();
        let a = ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        ingest(&mut db.conn, &push("sess-bbbb2222", 5000, &["https://a.com"]), 5000).unwrap();
        assert_eq!(pre_close_ids(&db), vec![a.snapshot_id]);
        // A snapshot from the old session, taken at t=2000, arrives late from the offline buffer.
        let mut late = push("sess-aaaa1111", 2000, &["https://a.com", "https://b.com"]);
        late.buffered = true;
        let l = ingest(&mut db.conn, &late, 6000).unwrap();
        assert_eq!(pre_close_ids(&db), vec![l.snapshot_id]);
        assert_eq!(get(&db.conn, l.snapshot_id).unwrap().unwrap().source, "buffered");
    }

    #[test]
    fn future_capture_time_is_clamped() {
        let mut db = Db::open_in_memory().unwrap();
        let o = ingest(&mut db.conn, &push("sess-aaaa1111", 99_999, &["https://a.com"]), 1000).unwrap();
        assert_eq!(get(&db.conn, o.snapshot_id).unwrap().unwrap().created_at, 1000);
    }

    #[test]
    fn favicons_are_stored_once_per_domain_and_linked() {
        let mut db = Db::open_in_memory().unwrap();
        let mut p = push(
            "sess-aaaa1111",
            1000,
            &["https://a.com/1", "https://a.com/2", "https://b.com"],
        );
        p.favicons = vec![Favicon {
            domain: "a.com".into(),
            data_url: favicon::to_data_url("image/png", b"png"),
        }];
        let o = ingest(&mut db.conn, &p, 1000).unwrap();
        let tabs = tabs_of(&db.conn, o.snapshot_id).unwrap();
        assert!(tabs[0].favicon_id.is_some());
        assert_eq!(tabs[0].favicon_id, tabs[1].favicon_id);
        assert_eq!(tabs[2].favicon_id, None);
        let n: i64 = db
            .conn
            .query_row("SELECT count(*) FROM favicon", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
        assert_eq!(
            crate::db::history::favicons(&db.conn, &[tabs[0].favicon_id.unwrap()]).unwrap()[0].data_url,
            p.favicons[0].data_url
        );
    }

    #[test]
    fn windows_ordered_by_order_field_not_id() {
        let mut db = Db::open_in_memory().unwrap();
        let mut p = push("sess-aaaa1111", 1000, &[]);
        p.windows = vec![
            WindowInfo {
                id: 900,
                order: 0,
                focused: true,
                incognito: false,
                bounds: None,
            },
            WindowInfo {
                id: 5,
                order: 1,
                focused: false,
                incognito: false,
                bounds: None,
            },
        ];
        p.tabs = vec![
            tab(5, 0, "https://second.com"),
            tab(900, 0, "https://first.com"),
            tab(77, 0, "https://unlisted.com"),
        ];
        let o = ingest(&mut db.conn, &p, 1000).unwrap();
        let tabs = tabs_of(&db.conn, o.snapshot_id).unwrap();
        let urls: Vec<_> = tabs.iter().map(|t| t.url.as_str()).collect();
        assert_eq!(
            urls,
            ["https://first.com", "https://second.com", "https://unlisted.com"]
        );
        assert_eq!(get(&db.conn, o.snapshot_id).unwrap().unwrap().window_count, 3);
    }

    #[test]
    fn recently_closed_replaced_only_when_sent() {
        let mut db = Db::open_in_memory().unwrap();
        let closed = |u: &str, at: i64| ClosedTab {
            url: u.into(),
            title: u.into(),
            closed_at: at,
        };
        let mut p = push("sess-aaaa1111", 1000, &["https://a.com"]);
        p.recently_closed = Some(vec![closed("https://x.com", 900), closed("https://y.com", 950)]);
        ingest(&mut db.conn, &p, 1000).unwrap();
        // Deduped snapshot without the list: list unchanged.
        ingest(&mut db.conn, &push("sess-aaaa1111", 2000, &["https://a.com"]), 2000).unwrap();
        let rows = crate::db::recently_closed::list(&db.conn, 10).unwrap();
        assert_eq!(
            rows.iter().map(|r| r.url.as_str()).collect::<Vec<_>>(),
            ["https://y.com", "https://x.com"]
        );
        // Empty list clears it, even on a deduped snapshot.
        let mut p = push("sess-aaaa1111", 3000, &["https://a.com"]);
        p.recently_closed = Some(vec![]);
        assert!(ingest(&mut db.conn, &p, 3000).unwrap().deduped);
        assert!(crate::db::recently_closed::list(&db.conn, 10).unwrap().is_empty());
    }

    #[test]
    fn broken_flag_change_is_a_new_snapshot() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        let mut p = push("sess-aaaa1111", 2000, &["https://a.com"]);
        p.tabs[0].broken = true;
        let o = ingest(&mut db.conn, &p, 2000).unwrap();
        assert!(!o.deduped);
        assert_eq!(
            tabs_of(&db.conn, o.snapshot_id).unwrap()[0].flags & FLAG_BROKEN,
            FLAG_BROKEN
        );
    }
}
