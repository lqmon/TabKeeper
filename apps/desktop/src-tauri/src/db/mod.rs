//! SQLite storage. One connection, owned by [`Db`], guarded by a mutex in the app state. All
//! writes are small and fast; a pool would add complexity without a measurable win here.

pub mod apps;
pub mod clients;
pub mod history;
pub mod migrations;
pub mod prune;
pub mod recently_closed;
pub mod recovery;
pub mod settings;
pub mod snapshots;
pub mod transfer;

use std::path::{Path, PathBuf};

use rusqlite::Connection;

pub const DB_FILE: &str = "tabkeeper.db";

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error(transparent)]
    Sql(#[from] rusqlite::Error),
    #[error(transparent)]
    Migration(#[from] migrations::MigrationError),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

pub type DbResult<T> = Result<T, DbError>;

pub struct Db {
    pub conn: Connection,
    pub path: Option<PathBuf>,
}

impl Db {
    pub fn open(dir: &Path) -> DbResult<Db> {
        crate::core::paths::ensure_private_dir(dir)?;
        let path = dir.join(DB_FILE);
        let conn = Connection::open(&path)?;
        let mut db = Db {
            conn,
            path: Some(path.clone()),
        };
        db.init()?;
        // WAL and SHM files are created on first write; restrict all three.
        for suffix in ["", "-wal", "-shm"] {
            crate::core::paths::restrict_file(&PathBuf::from(format!("{}{suffix}", path.display())))?;
        }
        Ok(db)
    }

    pub fn open_in_memory() -> DbResult<Db> {
        let mut db = Db {
            conn: Connection::open_in_memory()?,
            path: None,
        };
        db.init()?;
        Ok(db)
    }

    fn init(&mut self) -> DbResult<()> {
        // Only takes effect on a new database (before the first table); lets pruning give space back.
        self.conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
        self.conn.pragma_update(None, "journal_mode", "WAL")?;
        self.conn.pragma_update(None, "foreign_keys", true)?;
        self.conn.pragma_update(None, "synchronous", "NORMAL")?;
        self.conn.busy_timeout(std::time::Duration::from_secs(5))?;
        migrations::migrate(&mut self.conn)?;
        Ok(())
    }

    pub fn size_bytes(&self) -> u64 {
        let Some(p) = &self.path else { return 0 };
        ["", "-wal", "-shm"]
            .iter()
            .filter_map(|s| std::fs::metadata(format!("{}{s}", p.display())).ok())
            .map(|m| m.len())
            .sum()
    }
}
