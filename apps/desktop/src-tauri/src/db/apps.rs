//! Running apps attached to snapshots (`app_entry`). Sampled with every snapshot, but only stored
//! when the set of apps changed: a new snapshot gets the current set, and a deduplicated snapshot
//! (same tabs) gets its set replaced if apps were opened or quit meanwhile.

use rusqlite::{params, Connection};

use super::DbResult;
use crate::core::apps::{apps_hash, RunningApp};

#[derive(Debug, Clone, serde::Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppEntry {
    pub id: i64,
    pub snapshot_id: i64,
    #[serde(flatten)]
    pub app: RunningApp,
}

pub fn apps_of(conn: &Connection, snapshot_id: i64) -> DbResult<Vec<AppEntry>> {
    let mut st = conn.prepare(
        "SELECT id, snapshot_id, exe_path, display_name, bundle_or_app_id, was_foreground FROM app_entry
         WHERE snapshot_id = ?1 ORDER BY display_name COLLATE NOCASE, id",
    )?;
    let rows = st.query_map([snapshot_id], |r| {
        Ok(AppEntry {
            id: r.get(0)?,
            snapshot_id: r.get(1)?,
            app: RunningApp {
                exe_path: r.get(2)?,
                display_name: r.get(3)?,
                app_id: r.get(4)?,
                foreground: r.get(5)?,
            },
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: i64) -> DbResult<Option<AppEntry>> {
    let sid: Option<i64> = conn
        .query_row("SELECT snapshot_id FROM app_entry WHERE id = ?1", [id], |r| r.get(0))
        .ok();
    Ok(match sid {
        Some(s) => apps_of(conn, s)?.into_iter().find(|a| a.id == id),
        None => None,
    })
}

/// Attaches `apps` to the snapshot unless it already has exactly this set. Returns whether
/// anything was written.
pub fn record(conn: &Connection, snapshot_id: i64, apps: &[RunningApp]) -> DbResult<bool> {
    let existing: Vec<RunningApp> = apps_of(conn, snapshot_id)?.into_iter().map(|e| e.app).collect();
    if !existing.is_empty() && apps_hash(&existing) == apps_hash(apps) {
        return Ok(false);
    }
    conn.execute("DELETE FROM app_entry WHERE snapshot_id = ?1", [snapshot_id])?;
    let mut st = conn.prepare_cached(
        "INSERT INTO app_entry(snapshot_id, exe_path, display_name, bundle_or_app_id, was_foreground) VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    for a in apps {
        st.execute(params![snapshot_id, a.exe_path, a.display_name, a.app_id, a.foreground])?;
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::snapshots::{ingest, tests::push};
    use crate::db::Db;

    fn app(name: &str) -> RunningApp {
        RunningApp {
            exe_path: format!("/Applications/{name}.app"),
            display_name: name.into(),
            app_id: Some(format!("com.x.{name}")),
            foreground: false,
        }
    }

    #[test]
    fn stores_only_when_the_set_changes_and_cascades() {
        let mut db = Db::open_in_memory().unwrap();
        let s = ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000)
            .unwrap()
            .snapshot_id;
        assert!(record(&db.conn, s, &[app("Slack"), app("Code")]).unwrap());
        // Same set, different foreground: nothing written.
        let mut fg = app("Code");
        fg.foreground = true;
        assert!(!record(&db.conn, s, &[fg, app("Slack")]).unwrap());
        assert!(record(&db.conn, s, &[app("Slack")]).unwrap());
        let got = apps_of(&db.conn, s).unwrap();
        assert_eq!(
            got.iter().map(|e| e.app.display_name.as_str()).collect::<Vec<_>>(),
            ["Slack"]
        );
        assert_eq!(
            get(&db.conn, got[0].id).unwrap().unwrap().app.app_id.as_deref(),
            Some("com.x.Slack")
        );
        db.conn.execute("DELETE FROM snapshot WHERE id = ?1", [s]).unwrap();
        assert!(apps_of(&db.conn, s).unwrap().is_empty());
    }
}
