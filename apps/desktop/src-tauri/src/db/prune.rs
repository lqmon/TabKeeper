//! Applies `core::prune` to the database.

use rusqlite::{params_from_iter, Connection};
use serde::Serialize;

use super::DbResult;
use crate::core::prune::{plan_with, Candidate, Retention, DAY_MS};

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PruneReport {
    pub snapshots: usize,
    pub tabs: usize,
    /// Oldest `created_at` that would remain, for "history goes back to ..." in the UI.
    pub oldest_kept: Option<i64>,
    pub total_snapshots: usize,
}

fn candidates(conn: &Connection) -> DbResult<Vec<Candidate>> {
    let mut st =
        conn.prepare("SELECT id, client_id, created_at, last_seen_at, is_pinned, is_pre_close FROM snapshot")?;
    let rows = st.query_map([], |r| {
        Ok(Candidate {
            id: r.get(0)?,
            client_id: r.get(1)?,
            created_at: r.get(2)?,
            last_seen_at: r.get(3)?,
            is_pinned: r.get(4)?,
            is_pre_close: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn report(conn: &Connection, all: &[Candidate], delete: &[i64]) -> DbResult<PruneReport> {
    let mut tabs = 0usize;
    for chunk in delete.chunks(500) {
        let q = format!(
            "SELECT count(*) FROM tab WHERE snapshot_id IN ({})",
            vec!["?"; chunk.len()].join(",")
        );
        tabs += conn.query_row(&q, params_from_iter(chunk), |r| r.get::<_, i64>(0))? as usize;
    }
    let oldest_kept = all
        .iter()
        .filter(|c| !delete.contains(&c.id))
        .map(|c| c.created_at)
        .min();
    Ok(PruneReport {
        snapshots: delete.len(),
        tabs,
        oldest_kept,
        total_snapshots: all.len(),
    })
}

/// What `prune` would delete with these limits, without deleting (settings preview).
pub fn preview(conn: &Connection, retention_days: u32, max_snapshots: u32, now: i64) -> DbResult<PruneReport> {
    preview_with(
        conn,
        &Retention {
            default_days: retention_days,
            max_snapshots,
            ..Default::default()
        },
        now,
    )
}

pub fn preview_with(conn: &Connection, r: &Retention, now: i64) -> DbResult<PruneReport> {
    let all = candidates(conn)?;
    let delete = plan_with(&all, r, now);
    report(conn, &all, &delete)
}

pub fn prune(conn: &mut Connection, retention_days: u32, max_snapshots: u32, now: i64) -> DbResult<PruneReport> {
    prune_with(
        conn,
        &Retention {
            default_days: retention_days,
            max_snapshots,
            ..Default::default()
        },
        now,
    )
}

pub fn prune_with(conn: &mut Connection, r: &Retention, now: i64) -> DbResult<PruneReport> {
    let retention_days = r.default_days;
    let all = candidates(conn)?;
    let delete = plan_with(&all, r, now);
    let rep = report(conn, &all, &delete)?;
    let tx = conn.transaction()?;
    for chunk in delete.chunks(500) {
        let q = format!(
            "DELETE FROM snapshot WHERE id IN ({})",
            vec!["?"; chunk.len()].join(",")
        );
        tx.execute(&q, params_from_iter(chunk))?;
    }
    // Favicons no tab points at any more, once they are also older than the retention window
    // (recent ones stay: the extension only sends a domain's icon once).
    tx.execute(
        "DELETE FROM favicon WHERE updated_at < ?1
           AND id NOT IN (SELECT favicon_id FROM tab WHERE favicon_id IS NOT NULL)",
        [now - retention_days as i64 * DAY_MS],
    )?;
    tx.commit()?;
    if rep.snapshots > 0 {
        conn.execute_batch("PRAGMA incremental_vacuum; PRAGMA optimize;")?;
    }
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::favicon::to_data_url;
    use crate::db::snapshots::{ingest, tests::push};
    use crate::db::Db;
    use crate::protocol::Favicon;

    const NOW: i64 = 100 * DAY_MS;

    fn count(db: &Db, table: &str) -> i64 {
        db.conn
            .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn prunes_old_snapshots_with_their_tabs_and_fts_rows() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(
            &mut db.conn,
            &push("sess-aaaa1111", NOW - 50 * DAY_MS, &["https://old.com/a"]),
            NOW,
        )
        .unwrap();
        ingest(
            &mut db.conn,
            &push("sess-aaaa1111", NOW - DAY_MS, &["https://new.com/b"]),
            NOW,
        )
        .unwrap();
        let pre = preview(&db.conn, 30, 2000, NOW).unwrap();
        assert_eq!((pre.snapshots, pre.tabs, pre.total_snapshots), (1, 1, 2));
        assert_eq!(count(&db, "snapshot"), 2, "preview must not delete");
        let rep = prune(&mut db.conn, 30, 2000, NOW).unwrap();
        assert_eq!(rep, pre);
        assert_eq!(count(&db, "snapshot"), 1);
        assert_eq!(count(&db, "tab"), 1);
        let hits: i64 = db
            .conn
            .query_row("SELECT count(*) FROM tab_fts WHERE tab_fts MATCH 'old'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(hits, 0);
    }

    #[test]
    fn latest_pre_close_survives_even_if_older_than_retention() {
        // The app was closed for 60 days; a buffered snapshot from before the last browser restart
        // arrives late. It is the recovery baseline, so pruning must not remove it.
        let mut db = Db::open_in_memory().unwrap();
        let mut old = push("sess-aaaa1111", NOW - 60 * DAY_MS, &["https://a.com", "https://b.com"]);
        old.buffered = true;
        let o = ingest(&mut db.conn, &old, NOW).unwrap();
        ingest(&mut db.conn, &push("sess-bbbb2222", NOW, &["https://a.com"]), NOW).unwrap();
        prune(&mut db.conn, 30, 2000, NOW).unwrap();
        let kept: bool = db
            .conn
            .query_row(
                "SELECT is_pre_close FROM snapshot WHERE id = ?1",
                [o.snapshot_id],
                |r| r.get(0),
            )
            .unwrap();
        assert!(kept);
    }

    #[test]
    fn orphan_favicons_removed_only_when_old() {
        let mut db = Db::open_in_memory().unwrap();
        let mut p = push("sess-aaaa1111", NOW - 50 * DAY_MS, &["https://old.com/a"]);
        p.favicons = vec![Favicon {
            domain: "old.com".into(),
            data_url: to_data_url("image/png", b"x"),
        }];
        ingest(&mut db.conn, &p, NOW - 50 * DAY_MS).unwrap();
        let mut q = push("sess-aaaa1111", NOW - DAY_MS, &["https://fresh.com/"]);
        q.favicons = vec![Favicon {
            domain: "fresh.com".into(),
            data_url: to_data_url("image/png", b"y"),
        }];
        ingest(&mut db.conn, &q, NOW - DAY_MS).unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", NOW, &["https://other.com"]), NOW).unwrap();
        prune(&mut db.conn, 30, 2000, NOW).unwrap();
        let domains: Vec<String> = db
            .conn
            .prepare("SELECT domain FROM favicon ORDER BY domain")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        // old.com: its snapshot was pruned and the icon is older than retention, so it goes.
        // fresh.com: still referenced by a kept snapshot.
        assert_eq!(domains, vec!["fresh.com"]);
    }
}
