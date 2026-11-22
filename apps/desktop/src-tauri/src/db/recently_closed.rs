//! Latest copy of each browser install's "recently closed" list.

use rusqlite::{params, Connection};
use serde::Serialize;

use super::DbResult;
use crate::protocol::ClosedTab;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ClosedRow {
    pub client_id: String,
    pub browser: String,
    pub url: String,
    pub title: String,
    pub closed_at: i64,
}

pub fn replace(conn: &Connection, client_id: &str, list: &[ClosedTab], now: i64) -> DbResult<()> {
    conn.execute("DELETE FROM recently_closed WHERE client_id = ?1", [client_id])?;
    let mut st = conn.prepare_cached(
        "INSERT INTO recently_closed(client_id, position, url, title, closed_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    for (i, c) in list.iter().enumerate() {
        st.execute(params![client_id, i as i64, c.url, c.title, c.closed_at, now])?;
    }
    Ok(())
}

/// All installs' lists merged, newest close first.
pub fn list(conn: &Connection, limit: i64) -> DbResult<Vec<ClosedRow>> {
    let mut st = conn.prepare(
        "SELECT r.client_id, coalesce(c.browser, 'unknown'), r.url, r.title, r.closed_at
         FROM recently_closed r LEFT JOIN client c ON c.id = r.client_id
         ORDER BY r.closed_at DESC, r.position LIMIT ?1",
    )?;
    let rows = st.query_map([limit], |r| {
        Ok(ClosedRow {
            client_id: r.get(0)?,
            browser: r.get(1)?,
            url: r.get(2)?,
            title: r.get(3)?,
            closed_at: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}
