//! App settings, stored as one JSON blob under `kv.key = 'settings'` (decisions.md D10).
//! Missing fields take their defaults, so adding a setting needs no migration.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::DbResult;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub paused: bool,
    pub retention_days: u32,
    pub max_snapshots: u32,
    pub heartbeat_seconds: u32,
    pub notifications: bool,
    pub track_apps: bool,
    pub launch_at_login: bool,
    pub excluded_patterns: Vec<String>,
    pub strip_query_strings: bool,
    pub include_internal_pages: bool,
    pub include_private_windows: bool,
    /// Days to remember, per source (client id); sources not listed use `retention_days`.
    /// `local-apps` is this computer's open documents and apps.
    pub retention_by_source: std::collections::HashMap<String, u32>,
    /// Record which documents other apps have open (macOS: needs Accessibility permission).
    pub track_documents: bool,
    /// macOS: browsers read without the extension, over Apple Events ("safari", "chrome", …;
    /// see `core::native_browsers`). Off for all by default: each needs the user's permission.
    pub native_browsers: Vec<String>,
    /// Global shortcut that shows the app with the command palette open. Empty = off.
    pub shortcut_palette: String,
    /// Global shortcut that asks every connected browser for a snapshot. Empty = off.
    pub shortcut_snapshot: String,
    /// Show the island: a small always-on-top control at the top of the screen.
    pub island: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            paused: false,
            retention_days: 30,
            max_snapshots: 2000,
            heartbeat_seconds: 60,
            notifications: true,
            track_apps: true,
            launch_at_login: false,
            excluded_patterns: vec![],
            strip_query_strings: false,
            include_internal_pages: false,
            include_private_windows: false,
            retention_by_source: Default::default(),
            track_documents: true,
            native_browsers: vec![],
            shortcut_palette: "CmdOrCtrl+Alt+K".into(),
            shortcut_snapshot: "CmdOrCtrl+Alt+S".into(),
            island: false,
        }
    }
}

impl Settings {
    /// Rejects values the UI must never be able to store. Pattern errors name each bad entry.
    pub fn retention(&self) -> crate::core::prune::Retention {
        crate::core::prune::Retention {
            default_days: self.retention_days,
            by_source: self.retention_by_source.clone(),
            max_snapshots: self.max_snapshots,
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if !(1..=3650).contains(&self.retention_days) {
            return Err("retention must be between 1 and 3650 days".into());
        }
        if self.retention_by_source.len() > 200
            || self
                .retention_by_source
                .iter()
                .any(|(k, d)| k.len() > 80 || !(1..=3650).contains(d))
        {
            return Err("each source must be remembered for 1 to 3650 days".into());
        }
        if self.native_browsers.len() > 20
            || self
                .native_browsers
                .iter()
                .any(|b| crate::core::native_browsers::by_id(b).is_none())
        {
            return Err("unknown browser in the list of browsers read without the extension".into());
        }
        if !(10..=1_000_000).contains(&self.max_snapshots) {
            return Err("max snapshots must be between 10 and 1,000,000".into());
        }
        if !(crate::protocol::MIN_HEARTBEAT_SECONDS..=crate::protocol::MAX_HEARTBEAT_SECONDS)
            .contains(&self.heartbeat_seconds)
        {
            return Err("snapshot interval must be between 30 seconds and 1 hour".into());
        }
        if self.excluded_patterns.len() > 1000 {
            return Err("too many excluded patterns (max 1000)".into());
        }
        crate::core::patterns::compile(&self.excluded_patterns)
            .map(|_| ())
            .map_err(|errs| errs.iter().map(|e| e.to_string()).collect::<Vec<_>>().join("; "))
    }
}

const KEY: &str = "settings";

pub fn load(conn: &Connection) -> DbResult<Settings> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM kv WHERE key = ?1", [KEY], |r| r.get(0))
        .optional()?;
    Ok(match raw {
        Some(s) => serde_json::from_str(&s)?,
        None => Settings::default(),
    })
}

pub fn save(conn: &Connection, s: &Settings) -> DbResult<()> {
    conn.execute(
        "INSERT INTO kv(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![KEY, serde_json::to_string(s)?],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn defaults_then_roundtrip() {
        let db = Db::open_in_memory().unwrap();
        assert_eq!(load(&db.conn).unwrap(), Settings::default());
        let s = Settings {
            paused: true,
            retention_days: 7,
            ..Default::default()
        };
        save(&db.conn, &s).unwrap();
        assert_eq!(load(&db.conn).unwrap(), s);
    }

    #[test]
    fn validation() {
        assert!(Settings::default().validate().is_ok());
        for bad in [
            Settings {
                retention_days: 0,
                ..Default::default()
            },
            Settings {
                max_snapshots: 1,
                ..Default::default()
            },
            Settings {
                heartbeat_seconds: 5,
                ..Default::default()
            },
            Settings {
                excluded_patterns: vec!["re:(".into()],
                ..Default::default()
            },
        ] {
            assert!(bad.validate().is_err(), "{bad:?}");
        }
    }

    #[test]
    fn missing_fields_take_defaults() {
        let db = Db::open_in_memory().unwrap();
        db.conn
            .execute("INSERT INTO kv VALUES ('settings', '{\"paused\":true}')", [])
            .unwrap();
        let s = load(&db.conn).unwrap();
        assert!(s.paused);
        assert_eq!(s.retention_days, 30);
    }
}
