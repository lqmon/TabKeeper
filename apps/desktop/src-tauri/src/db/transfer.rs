//! Export history to JSON, import it back, and delete everything.
//!
//! The export holds snapshots with their tabs and apps, plus favicons by domain. Settings are not
//! included: importing someone's file should never silently change your exclusions or retention.
//! Import merges: a snapshot already present (same browser install, time and content hash) is
//! skipped, current excluded-site patterns are applied, and pre-close markers are recomputed.
//! Recorded apps are not imported: an app entry is a path the app will execute on "Launch", and a
//! file from elsewhere must never be able to choose that path (SECURITY.md, finding H2).

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::{apps, prune, settings, snapshots, Db, DbError, DbResult, DB_FILE};
use crate::core::apps::RunningApp;
use crate::core::favicon::{parse_data_url, to_data_url};
use crate::core::normalize::normalize_url;
use crate::core::now_ms;
use crate::core::policy::IngestPolicy;

pub const FORMAT: &str = "tabkeeper-export";
pub const VERSION: u32 = 1;
pub const MAX_IMPORT_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Export {
    pub format: String,
    pub version: u32,
    pub exported_at: i64,
    pub app_version: String,
    pub favicons: Vec<ExportFavicon>,
    pub snapshots: Vec<ExportSnapshot>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExportFavicon {
    pub domain: String,
    pub data_url: String,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExportSnapshot {
    pub created_at: i64,
    pub last_seen_at: i64,
    pub source: String,
    pub browser: String,
    pub client_id: String,
    pub browser_session_id: String,
    pub trigger: String,
    pub content_hash: String,
    pub is_pinned: bool,
    pub is_closing: bool,
    pub note: Option<String>,
    /// "browser", "editor" or "apps"; files from 0.1.0 have none and are browser snapshots.
    #[serde(default = "browser_kind")]
    pub source_kind: String,
    #[serde(default)]
    pub source_name: Option<String>,
    #[serde(default)]
    pub source_app: Option<String>,
    pub tabs: Vec<ExportTab>,
    #[serde(default)]
    pub apps: Vec<RunningApp>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExportTab {
    pub browser_window_id: i64,
    pub window_order: i64,
    pub tab_index: i64,
    pub url: String,
    pub title: String,
    pub is_active: bool,
    pub is_pinned_tab: bool,
    pub group_id: Option<i64>,
    pub group_title: Option<String>,
    pub group_color: Option<String>,
    pub flags: i64,
}

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub snapshots_added: usize,
    pub snapshots_skipped: usize,
    pub tabs_added: usize,
    pub tabs_excluded: usize,
    /// Over the retention limits, so the next cleanup deletes them.
    pub snapshots_expiring: usize,
}

fn browser_kind() -> String {
    "browser".into()
}

/// A tab's `app_id` (which app opens a document) is deliberately not exported or imported: a file
/// from elsewhere must never choose which program opens a path (SECURITY.md, H2).
pub fn export(conn: &Connection) -> DbResult<Export> {
    let mut favicons = vec![];
    {
        let mut st = conn.prepare("SELECT domain, mime, bytes FROM favicon ORDER BY domain")?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            favicons.push(ExportFavicon {
                domain: r.get(0)?,
                data_url: to_data_url(&r.get::<_, String>(1)?, &r.get::<_, Vec<u8>>(2)?),
            });
        }
    }
    let ids: Vec<i64> = conn
        .prepare("SELECT id FROM snapshot ORDER BY created_at, id")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let mut out = vec![];
    for id in ids {
        let s = snapshots::get(conn, id)?.expect("listed above");
        let tabs = snapshots::tabs_of(conn, id)?
            .into_iter()
            .map(|t| ExportTab {
                browser_window_id: t.browser_window_id,
                window_order: t.window_order,
                tab_index: t.tab_index,
                url: t.url,
                title: t.title,
                is_active: t.is_active,
                is_pinned_tab: t.is_pinned_tab,
                group_id: t.group_id,
                group_title: t.group_title,
                group_color: t.group_color,
                flags: t.flags,
            })
            .collect();
        out.push(ExportSnapshot {
            created_at: s.created_at,
            last_seen_at: s.last_seen_at,
            source: s.source,
            browser: s.browser,
            client_id: s.client_id,
            browser_session_id: s.browser_session_id,
            trigger: s.trigger,
            content_hash: s.content_hash,
            is_pinned: s.is_pinned,
            is_closing: s.is_closing,
            note: s.note,
            source_kind: s.source_kind,
            source_name: s.source_name,
            source_app: s.source_app,
            tabs,
            apps: apps::apps_of(conn, id)?.into_iter().map(|e| e.app).collect(),
        });
    }
    Ok(Export {
        format: FORMAT.into(),
        version: VERSION,
        exported_at: now_ms(),
        app_version: env!("CARGO_PKG_VERSION").into(),
        favicons,
        snapshots: out,
    })
}

#[derive(Debug, thiserror::Error)]
pub enum ImportError {
    #[error("this is not a TabKeeper export")]
    NotAnExport,
    #[error("this export is version {0}; this app reads version {VERSION}")]
    UnsupportedVersion(u32),
    #[error("the file is not valid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Db(#[from] DbError),
}

impl From<rusqlite::Error> for ImportError {
    fn from(e: rusqlite::Error) -> Self {
        ImportError::Db(DbError::Sql(e))
    }
}

const CHECKED: [&str; 3] = ["extension", "manual", "buffered"];
const BROWSERS: [&str; 8] = [
    "chrome", "edge", "brave", "firefox", "arc", "opera", "safari", "unknown",
];
const TRIGGERS: [&str; 4] = ["heartbeat", "change", "startup", "manual"];

pub fn import(conn: &mut Connection, json: &str) -> Result<ImportReport, ImportError> {
    let head: serde_json::Value = serde_json::from_str(json)?;
    if head.get("format").and_then(|f| f.as_str()) != Some(FORMAT) {
        return Err(ImportError::NotAnExport);
    }
    let version = head.get("version").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    if version != VERSION {
        return Err(ImportError::UnsupportedVersion(version));
    }
    let data: Export = serde_json::from_value(head)?;
    let settings = settings::load(conn)?;
    let policy = IngestPolicy::from_settings(&settings).map_err(|_| ImportError::NotAnExport)?;
    let mut report = ImportReport::default();
    let tx = conn.transaction()?;

    for f in &data.favicons {
        if let Some((mime, bytes)) = parse_data_url(&f.data_url) {
            tx.execute(
                "INSERT INTO favicon(domain, mime, bytes, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(domain) DO NOTHING",
                params![f.domain.to_ascii_lowercase(), mime, bytes, now_ms()],
            )?;
        }
    }
    let favicon_ids: HashMap<String, i64> = tx
        .prepare("SELECT domain, id FROM favicon")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;

    let mut clients: HashSet<String> = HashSet::new();
    for s in &data.snapshots {
        let exists: Option<i64> = tx
            .query_row(
                "SELECT id FROM snapshot WHERE client_id = ?1 AND created_at = ?2 AND content_hash = ?3",
                params![s.client_id, s.created_at, s.content_hash],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_some() {
            report.snapshots_skipped += 1;
            continue;
        }
        let tabs: Vec<&ExportTab> = s.tabs.iter().filter(|t| !policy.is_excluded(&t.url)).collect();
        report.tabs_excluded += s.tabs.len() - tabs.len();
        let windows: HashSet<i64> = tabs.iter().map(|t| t.window_order).collect();
        // Unknown enum values from a hand-edited file fall back to safe defaults.
        let pick = |v: &str, allowed: &[&str], default: &'static str| {
            if allowed.contains(&v) {
                v.to_string()
            } else {
                default.to_string()
            }
        };
        tx.execute(
            "INSERT INTO snapshot(created_at, last_seen_at, source, browser, client_id, browser_session_id, trigger, tab_count,
                                  window_count, content_hash, is_pinned, is_closing, note, source_kind, source_name, source_app)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![
                s.created_at,
                s.last_seen_at.max(s.created_at),
                pick(&s.source, &CHECKED, "extension"),
                pick(&s.browser, &BROWSERS, "unknown"),
                s.client_id,
                s.browser_session_id,
                pick(&s.trigger, &TRIGGERS, "change"),
                tabs.len() as i64,
                windows.len() as i64,
                s.content_hash,
                s.is_pinned,
                s.is_closing,
                s.note,
                pick(&s.source_kind, &["browser", "editor", "apps"], "browser"),
                s.source_name.as_deref().map(|n| n.chars().take(120).collect::<String>()),
                s.source_app.as_deref().filter(|a| a.len() <= 32 && a.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')),
            ],
        )?;
        let sid = tx.last_insert_rowid();
        {
            let mut st = tx.prepare_cached(
                "INSERT INTO tab(snapshot_id, browser_window_id, window_order, tab_index, url, normalized_url, title, is_active,
                                 is_pinned_tab, group_id, group_title, group_color, flags, favicon_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            )?;
            for t in &tabs {
                let url = policy.rewrite(&t.url);
                let fav = crate::core::normalize::domain_of(&url).and_then(|d| favicon_ids.get(&d).copied());
                st.execute(params![
                    sid,
                    t.browser_window_id,
                    t.window_order,
                    t.tab_index,
                    url,
                    normalize_url(&url),
                    t.title,
                    t.is_active,
                    t.is_pinned_tab,
                    t.group_id,
                    t.group_title,
                    t.group_color,
                    t.flags,
                    fav
                ])?;
            }
        }
        report.snapshots_added += 1;
        report.tabs_added += tabs.len();
        clients.insert(s.client_id.clone());
    }
    for c in &clients {
        snapshots::recompute_pre_close(&tx, c)?;
    }
    report.snapshots_expiring = prune::preview_with(&tx, &settings.retention(), now_ms())?.snapshots;
    tx.commit()?;
    Ok(report)
}

pub fn read_export_file(path: &Path) -> Result<String, String> {
    let meta = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_IMPORT_BYTES {
        return Err("The file is larger than 1 GB.".into());
    }
    std::fs::read_to_string(path).map_err(|e| e.to_string())
}

impl Db {
    /// Deletes all data: closes the database, removes the database file and its WAL and SHM
    /// journal files (favicons live in the database), then starts a new empty database.
    pub fn wipe(&mut self) -> DbResult<()> {
        let Some(path) = self.path.clone() else {
            *self = Db::open_in_memory()?;
            return Ok(());
        };
        let dir = path.parent().map(Path::to_path_buf).unwrap_or_default();
        let old = std::mem::replace(&mut self.conn, Connection::open_in_memory()?);
        old.close().map_err(|(_, e)| DbError::Sql(e))?;
        for suffix in ["", "-wal", "-shm"] {
            let f = dir.join(format!("{DB_FILE}{suffix}"));
            if f.exists() {
                std::fs::remove_file(&f)?;
            }
        }
        *self = Db::open(&dir)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::favicon::to_data_url;
    use crate::db::snapshots::{ingest, tests::push};
    use crate::protocol::Favicon;

    fn populated() -> Db {
        let mut db = Db::open_in_memory().unwrap();
        let mut a = push("sess-aaaa1111", 1000, &["https://a.com/1", "https://bank.com/x"]);
        a.favicons = vec![Favicon {
            domain: "a.com".into(),
            data_url: to_data_url("image/png", b"png"),
        }];
        let o = ingest(&mut db.conn, &a, 1000).unwrap();
        crate::db::history::set_note(&db.conn, o.snapshot_id, Some("trip")).unwrap();
        apps::record(
            &db.conn,
            o.snapshot_id,
            &[RunningApp {
                exe_path: "/A.app".into(),
                display_name: "A".into(),
                app_id: Some("x.a".into()),
                foreground: true,
            }],
        )
        .unwrap();
        ingest(&mut db.conn, &push("sess-bbbb2222", 2000, &["https://a.com/1"]), 2000).unwrap();
        db
    }

    #[test]
    fn export_import_roundtrip_into_empty_db() {
        let src = populated();
        let json = serde_json::to_string(&export(&src.conn).unwrap()).unwrap();
        let mut dst = Db::open_in_memory().unwrap();
        let r = import(&mut dst.conn, &json).unwrap();
        assert_eq!(
            r,
            ImportReport {
                snapshots_added: 2,
                snapshots_skipped: 0,
                tabs_added: 3,
                tabs_excluded: 0,
                snapshots_expiring: 0,
            }
        );
        let mut a = export(&src.conn).unwrap();
        let mut b = export(&dst.conn).unwrap();
        a.exported_at = 0;
        b.exported_at = 0;
        for s in &mut a.snapshots {
            s.apps.clear();
        }
        assert_eq!(a, b, "everything except recorded apps survives the round trip");
        // Pre-close was recomputed on import, not copied blindly.
        let pre: i64 = dst
            .conn
            .query_row("SELECT count(*) FROM snapshot WHERE is_pre_close = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pre, 1);
    }

    #[test]
    fn import_never_brings_in_launchable_paths() {
        let mut data = export(&populated().conn).unwrap();
        data.snapshots[0].apps = vec![RunningApp {
            exe_path: "\\\\attacker\\share\\evil.exe".into(),
            display_name: "Notes".into(),
            app_id: None,
            foreground: false,
        }];
        let mut dst = Db::open_in_memory().unwrap();
        import(&mut dst.conn, &serde_json::to_string(&data).unwrap()).unwrap();
        let n: i64 = dst
            .conn
            .query_row("SELECT count(*) FROM app_entry", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn importing_twice_skips_duplicates() {
        let src = populated();
        let json = serde_json::to_string(&export(&src.conn).unwrap()).unwrap();
        let mut dst = Db::open_in_memory().unwrap();
        import(&mut dst.conn, &json).unwrap();
        let r = import(&mut dst.conn, &json).unwrap();
        assert_eq!((r.snapshots_added, r.snapshots_skipped), (0, 2));
    }

    #[test]
    fn import_applies_current_exclusions() {
        let src = populated();
        let json = serde_json::to_string(&export(&src.conn).unwrap()).unwrap();
        let mut dst = Db::open_in_memory().unwrap();
        settings::save(
            &dst.conn,
            &settings::Settings {
                excluded_patterns: vec!["bank.com".into()],
                ..Default::default()
            },
        )
        .unwrap();
        let r = import(&mut dst.conn, &json).unwrap();
        assert_eq!(r.tabs_excluded, 1);
        let n: i64 = dst
            .conn
            .query_row("SELECT count(*) FROM tab WHERE url LIKE '%bank%'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn import_counts_what_the_next_cleanup_deletes() {
        let mut src = Db::open_in_memory().unwrap();
        for (at, url) in [
            (1000, "https://a.com"),
            (2000, "https://b.com"),
            (3000, "https://c.com"),
        ] {
            ingest(&mut src.conn, &push("sess-aaaa1111", at, &[url]), at).unwrap();
        }
        let json = serde_json::to_string(&export(&src.conn).unwrap()).unwrap();
        let mut dst = Db::open_in_memory().unwrap();
        let expiring = import(&mut dst.conn, &json).unwrap().snapshots_expiring;
        assert_eq!(expiring, 2, "the newest one of a source is always kept");
        let limits = settings::Settings::default().retention();
        assert_eq!(
            prune::prune_with(&mut dst.conn, &limits, now_ms()).unwrap().snapshots,
            expiring
        );
    }

    #[test]
    fn import_strips_query_strings_when_asked() {
        let mut src = Db::open_in_memory().unwrap();
        ingest(
            &mut src.conn,
            &push("sess-aaaa1111", 1000, &["https://a.com/?q=secret"]),
            1000,
        )
        .unwrap();
        let json = serde_json::to_string(&export(&src.conn).unwrap()).unwrap();
        let mut dst = Db::open_in_memory().unwrap();
        let strip = settings::Settings {
            strip_query_strings: true,
            ..Default::default()
        };
        settings::save(&dst.conn, &strip).unwrap();
        import(&mut dst.conn, &json).unwrap();
        let n: i64 = dst
            .conn
            .query_row(
                "SELECT count(*) FROM tab WHERE url || normalized_url LIKE '%secret%'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn rejects_other_files() {
        let mut db = Db::open_in_memory().unwrap();
        assert!(matches!(
            import(&mut db.conn, "{\"hello\":1}"),
            Err(ImportError::NotAnExport)
        ));
        assert!(matches!(
            import(&mut db.conn, "{\"format\":\"tabkeeper-export\",\"version\":9}"),
            Err(ImportError::UnsupportedVersion(9))
        ));
        assert!(matches!(import(&mut db.conn, "nope"), Err(ImportError::Json(_))));
    }

    #[test]
    fn wipe_removes_files_and_starts_empty() {
        let tmp = tempfile::tempdir().unwrap();
        let mut db = Db::open(tmp.path()).unwrap();
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        assert!(tmp.path().join("tabkeeper.db-wal").exists());
        db.wipe().unwrap();
        let n: i64 = db
            .conn
            .query_row("SELECT count(*) FROM snapshot", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
        let fav: i64 = db
            .conn
            .query_row("SELECT count(*) FROM favicon", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fav, 0);
        // The new database works and is in the same place.
        ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://b.com"]), 1000).unwrap();
        assert_eq!(db.path.as_deref(), Some(tmp.path().join("tabkeeper.db").as_path()));
    }
}
