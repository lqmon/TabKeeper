//! Paired extension installs. Only a SHA-256 of each token is stored (decisions.md D5).

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use super::DbResult;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Client {
    pub id: String,
    pub browser: String,
    pub extension_version: String,
    pub paired_at: i64,
    pub last_seen_at: Option<i64>,
    /// "browser" or "editor".
    pub kind: String,
    /// Display name for editors, e.g. "Visual Studio Code".
    pub name: Option<String>,
}

/// The server's secret for proving its identity to paired extensions (`/v1/hello` proof). Created
/// once per database; deleting all data makes a new one.
pub fn server_key(conn: &Connection) -> DbResult<String> {
    if let Some(k) = conn
        .query_row("SELECT value FROM kv WHERE key = 'server_key'", [], |r| r.get(0))
        .optional()?
    {
        return Ok(k);
    }
    let k = crate::core::hash::to_hex(&rand::random::<[u8; 32]>());
    conn.execute("INSERT INTO kv(key, value) VALUES ('server_key', ?1)", [&k])?;
    Ok(k)
}

/// Pairing again from the same install replaces its token.
pub fn upsert(conn: &Connection, id: &str, browser: &str, token_hash: &str, version: &str, now: i64) -> DbResult<()> {
    upsert_with_source(conn, id, browser, token_hash, version, now, "browser", None)
}

#[allow(clippy::too_many_arguments)]
pub fn upsert_with_source(
    conn: &Connection,
    id: &str,
    browser: &str,
    token_hash: &str,
    version: &str,
    now: i64,
    kind: &str,
    name: Option<&str>,
) -> DbResult<()> {
    conn.execute(
        "INSERT INTO client(id, browser, token_hash, extension_version, paired_at, kind, name) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET browser = excluded.browser, token_hash = excluded.token_hash,
           extension_version = excluded.extension_version, paired_at = excluded.paired_at,
           kind = excluded.kind, name = excluded.name",
        params![id, browser, token_hash, version, now, kind, name],
    )?;
    Ok(())
}

pub fn by_token_hash(conn: &Connection, token_hash: &str) -> DbResult<Option<String>> {
    Ok(conn
        .query_row("SELECT id FROM client WHERE token_hash = ?1", [token_hash], |r| {
            r.get(0)
        })
        .optional()?)
}

pub fn touch(conn: &Connection, id: &str, now: i64) -> DbResult<()> {
    conn.execute("UPDATE client SET last_seen_at = ?2 WHERE id = ?1", params![id, now])?;
    Ok(())
}

pub fn list(conn: &Connection) -> DbResult<Vec<Client>> {
    let mut st = conn.prepare(
        "SELECT id, browser, extension_version, paired_at, last_seen_at, kind, name FROM client ORDER BY paired_at",
    )?;
    let rows = st.query_map([], |r| {
        Ok(Client {
            id: r.get(0)?,
            browser: r.get(1)?,
            extension_version: r.get(2)?,
            paired_at: r.get(3)?,
            last_seen_at: r.get(4)?,
            kind: r.get(5)?,
            name: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}
