//! Hand-rolled versioned migrations using SQLite's `user_version`.
//!
//! Each entry in [`MIGRATIONS`] moves the schema from version `i` to `i + 1` inside one
//! transaction. Never edit a shipped migration; append a new one.

use rusqlite::Connection;

pub const MIGRATIONS: &[&str] = &[
    include_str!("sql/001_initial.sql"),
    include_str!("sql/002_recently_closed.sql"),
    include_str!("sql/003_recovery.sql"),
    include_str!("sql/004_sources.sql"),
    include_str!("sql/005_editor_state.sql"),
];

pub fn current_version(conn: &Connection) -> rusqlite::Result<u32> {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0))
}

pub fn latest_version() -> u32 {
    MIGRATIONS.len() as u32
}

/// Applies pending migrations. Refuses to open a database written by a newer app version rather
/// than guessing at its schema.
pub fn migrate(conn: &mut Connection) -> Result<u32, MigrationError> {
    migrate_to(conn, latest_version())
}

pub fn migrate_to(conn: &mut Connection, target: u32) -> Result<u32, MigrationError> {
    let from = current_version(conn)?;
    if from > latest_version() {
        return Err(MigrationError::TooNew {
            found: from,
            supported: latest_version(),
        });
    }
    for v in from..target {
        let tx = conn.transaction()?;
        tx.execute_batch(MIGRATIONS[v as usize])?;
        tx.pragma_update(None, "user_version", v + 1)?;
        tx.commit()?;
        tracing::info!(version = v + 1, "applied migration");
    }
    if target == latest_version() {
        add_window_bounds(conn)?;
    }
    Ok(current_version(conn)?)
}

/// Where each browser window was on the screen: a JSON list of `protocol::Bounds` by window order.
/// Not a numbered migration, so that 0.4.1, which ignores the column, can still open the database.
fn add_window_bounds(conn: &Connection) -> rusqlite::Result<()> {
    let there: bool = conn.query_row(
        "SELECT count(*) FROM pragma_table_info('snapshot') WHERE name = 'window_bounds'",
        [],
        |r| r.get(0),
    )?;
    if !there {
        conn.execute_batch("ALTER TABLE snapshot ADD COLUMN window_bounds TEXT")?;
    }
    Ok(())
}

#[derive(Debug, thiserror::Error)]
pub enum MigrationError {
    #[error("database schema v{found} is newer than this app supports (v{supported})")]
    TooNew { found: u32, supported: u32 },
    #[error(transparent)]
    Sql(#[from] rusqlite::Error),
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tables(conn: &Connection) -> Vec<String> {
        let mut st = conn
            .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','index','trigger') AND name NOT LIKE 'sqlite_%' ORDER BY name")
            .unwrap();
        st.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    }

    #[test]
    fn from_empty_to_latest() {
        let mut c = Connection::open_in_memory().unwrap();
        assert_eq!(current_version(&c).unwrap(), 0);
        assert_eq!(migrate(&mut c).unwrap(), latest_version());
        let t = tables(&c);
        for want in [
            "snapshot",
            "tab",
            "favicon",
            "app_entry",
            "restore_event",
            "kv",
            "client",
            "tab_fts",
            "recently_closed",
            "recovery",
            "dismissed_missing",
            "snapshot_source_kind",
            "snapshot_created_at",
            "tab_snapshot_id",
            "tab_normalized_url",
        ] {
            assert!(t.iter().any(|n| n == want), "missing {want} in {t:?}");
        }
    }

    #[test]
    fn from_each_prior_version_matches_fresh() {
        let mut fresh = Connection::open_in_memory().unwrap();
        migrate(&mut fresh).unwrap();
        let want = tables(&fresh);
        for start in 0..=latest_version() {
            let mut c = Connection::open_in_memory().unwrap();
            migrate_to(&mut c, start).unwrap();
            assert_eq!(current_version(&c).unwrap(), start);
            migrate(&mut c).unwrap();
            assert_eq!(tables(&c), want, "upgrading from v{start}");
        }
    }

    #[test]
    fn upgrade_keeps_existing_rows() {
        let mut c = Connection::open_in_memory().unwrap();
        migrate_to(&mut c, 1).unwrap();
        c.execute_batch(
            "INSERT INTO snapshot(id,created_at,last_seen_at,source,browser,client_id,browser_session_id,trigger,tab_count,window_count,content_hash)
               VALUES (7,1,1,'extension','firefox','c','s','change',0,0,'h');
             INSERT INTO kv VALUES ('settings','{\"paused\":true}');",
        )
        .unwrap();
        migrate(&mut c).unwrap();
        let n: i64 = c
            .query_row("SELECT count(*) FROM snapshot WHERE id = 7", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
        let v: String = c
            .query_row("SELECT value FROM kv WHERE key='settings'", [], |r| r.get(0))
            .unwrap();
        assert!(v.contains("paused"));
    }

    #[test]
    fn window_bounds_leave_the_version_that_0_4_1_opens() {
        let mut c = Connection::open_in_memory().unwrap();
        assert_eq!(migrate(&mut c).unwrap(), 5);
        c.prepare("SELECT window_bounds FROM snapshot").unwrap();
    }

    #[test]
    fn rerun_is_noop() {
        let mut c = Connection::open_in_memory().unwrap();
        migrate(&mut c).unwrap();
        assert_eq!(migrate(&mut c).unwrap(), latest_version());
    }

    #[test]
    fn refuses_newer_schema() {
        let mut c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "user_version", latest_version() + 1).unwrap();
        assert!(matches!(migrate(&mut c), Err(MigrationError::TooNew { .. })));
    }

    #[test]
    fn fts_follows_inserts_and_cascading_deletes() {
        let mut c = Connection::open_in_memory().unwrap();
        c.pragma_update(None, "foreign_keys", true).unwrap();
        migrate(&mut c).unwrap();
        c.execute_batch(
            "INSERT INTO snapshot(id,created_at,last_seen_at,source,browser,client_id,browser_session_id,trigger,tab_count,window_count,content_hash)
               VALUES (1,0,0,'extension','chrome','c','s','change',1,1,'h');
             INSERT INTO tab(snapshot_id,browser_window_id,window_order,tab_index,url,normalized_url,title,is_active,is_pinned_tab)
               VALUES (1,1,0,0,'https://rust-lang.org','https://rust-lang.org','Rust Programming Language',1,0);",
        )
        .unwrap();
        let hits = |c: &Connection| -> i64 {
            c.query_row(
                "SELECT count(*) FROM tab_fts WHERE tab_fts MATCH 'programming'",
                [],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_eq!(hits(&c), 1);
        c.execute("DELETE FROM snapshot WHERE id = 1", []).unwrap();
        assert_eq!(
            c.query_row("SELECT count(*) FROM tab", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(hits(&c), 0);
    }
}
