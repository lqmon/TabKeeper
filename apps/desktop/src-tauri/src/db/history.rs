//! Reads and edits for the timeline UI: the scrubber's snapshot list, full-text search, pin/note/
//! delete, two-snapshot compare and favicon lookups.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, params_from_iter, Connection};
use serde::Serialize;

use super::recovery::compare_snapshots;
use super::snapshots::{SnapshotRow, TabRow};
use super::DbResult;
use crate::core::favicon;

/// One tick on the scrubber.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimelineEntry {
    pub id: i64,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub browser: String,
    pub client_id: String,
    /// "browser", "editor" or "apps"; the name and app id the source sent, if any.
    pub source_kind: String,
    pub source_name: Option<String>,
    pub source_app: Option<String>,
    pub tab_count: i64,
    pub window_count: i64,
    pub is_pinned: bool,
    pub is_pre_close: bool,
    pub note: Option<String>,
    /// Tabs (by normalized URL, as a multiset) gained and lost since the previous snapshot of the
    /// same browser install. Drives tick density.
    pub added: i64,
    pub removed: i64,
    /// Up to 3 most common domains, for the hover preview.
    pub top_domains: Vec<String>,
}

fn host(normalized: &str) -> &str {
    let rest = normalized.split_once("://").map(|(_, r)| r).unwrap_or(normalized);
    let end = rest.find(['/', '?', ':']).unwrap_or(rest.len());
    rest[..end].rsplit('@').next().unwrap_or("")
}

pub fn timeline(conn: &Connection) -> DbResult<Vec<TimelineEntry>> {
    let mut urls: HashMap<i64, Vec<String>> = HashMap::new();
    {
        let mut st = conn.prepare("SELECT snapshot_id, normalized_url FROM tab")?;
        let mut rows = st.query([])?;
        while let Some(r) = rows.next()? {
            urls.entry(r.get(0)?).or_default().push(r.get(1)?);
        }
    }
    let mut st = conn.prepare(
        "SELECT id, created_at, last_seen_at, browser, client_id, tab_count, window_count, is_pinned, is_pre_close, note,
                source_kind, source_name, source_app
         FROM snapshot ORDER BY client_id, created_at, id",
    )?;
    let rows = st.query_map([], |r| {
        Ok(TimelineEntry {
            id: r.get(0)?,
            created_at: r.get(1)?,
            last_seen_at: r.get(2)?,
            browser: r.get(3)?,
            client_id: r.get(4)?,
            tab_count: r.get(5)?,
            window_count: r.get(6)?,
            is_pinned: r.get(7)?,
            is_pre_close: r.get(8)?,
            note: r.get(9)?,
            source_kind: r.get(10)?,
            source_name: r.get(11)?,
            source_app: r.get(12)?,
            added: 0,
            removed: 0,
            top_domains: vec![],
        })
    })?;
    let mut out: Vec<TimelineEntry> = rows.collect::<Result<_, _>>()?;
    let empty = vec![];
    let mut prev: Option<(String, HashMap<&str, i64>)> = None;
    for e in &mut out {
        let mine = urls.get(&e.id).unwrap_or(&empty);
        let mut counts: HashMap<&str, i64> = HashMap::new();
        let mut domains: HashMap<&str, i64> = HashMap::new();
        for u in mine {
            *counts.entry(u.as_str()).or_default() += 1;
            *domains.entry(host(u)).or_default() += 1;
        }
        if let Some((client, before)) = &prev {
            if *client == e.client_id {
                for (u, n) in &counts {
                    e.added += (n - before.get(u).copied().unwrap_or(0)).max(0);
                }
                for (u, n) in before {
                    e.removed += (n - counts.get(u).copied().unwrap_or(0)).max(0);
                }
            } else {
                e.added = mine.len() as i64;
            }
        } else {
            e.added = mine.len() as i64;
        }
        let mut d: Vec<(&str, i64)> = domains.into_iter().filter(|(h, _)| !h.is_empty()).collect();
        d.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        e.top_domains = d.into_iter().take(3).map(|(h, _)| h.to_string()).collect();
        prev = Some((e.client_id.clone(), counts));
    }
    out.sort_by_key(|e| (e.created_at, e.id));
    Ok(out)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub tab_id: i64,
    pub snapshot_id: i64,
    pub created_at: i64,
    pub browser: String,
    pub title: String,
    pub url: String,
    pub favicon_id: Option<i64>,
    /// [start, end) ranges of matches in `title` and `url` in UTF-16 code units (JavaScript string
    /// indices), for highlighting.
    pub title_matches: Vec<(usize, usize)>,
    pub url_matches: Vec<(usize, usize)>,
    /// How many snapshots contain this page.
    pub seen_in: i64,
}

/// Words of the query as FTS5 prefix terms, all required. Punctuation is dropped so user input can
/// never be parsed as FTS syntax.
pub fn fts_query(q: &str) -> Option<(String, Vec<String>)> {
    let words: Vec<String> = q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .take(8)
        .map(|w| w.to_lowercase())
        .collect();
    if words.is_empty() {
        return None;
    }
    let expr = words
        .iter()
        .map(|w| format!("\"{w}\"*"))
        .collect::<Vec<_>>()
        .join(" AND ");
    Some((expr, words))
}

fn match_ranges(text: &str, words: &[String]) -> Vec<(usize, usize)> {
    let utf16 = |byte: usize| text[..byte].encode_utf16().count();
    byte_ranges(text, words)
        .into_iter()
        .map(|(s, e)| (utf16(s), utf16(e)))
        .collect()
}

fn byte_ranges(text: &str, words: &[String]) -> Vec<(usize, usize)> {
    let lower = text.to_lowercase();
    if lower.len() != text.len() {
        return vec![]; // case folding changed byte lengths; skip highlighting rather than misplace it
    }
    let mut out: Vec<(usize, usize)> = vec![];
    for w in words {
        let mut from = 0;
        while let Some(i) = lower[from..].find(w.as_str()) {
            let start = from + i;
            // Prefix semantics: only highlight at a word start.
            let at_word_start = start == 0 || !lower[..start].chars().next_back().is_some_and(char::is_alphanumeric);
            if at_word_start {
                out.push((start, start + w.len()));
            }
            from = start + w.len();
        }
    }
    out.sort_unstable();
    out.dedup();
    out
}

/// Distinct pages (by normalized URL) matching every word, best match first, newest copy of each.
pub fn search(conn: &Connection, q: &str, limit: i64) -> DbResult<Vec<SearchHit>> {
    let Some((expr, words)) = fts_query(q) else {
        return Ok(vec![]);
    };
    // Group in SQL so a common word over 100k tab rows returns `limit` rows, not 100k. In SQLite a
    // bare column next to max() comes from the row holding the max, i.e. the newest copy.
    let mut st = conn.prepare(
        "WITH m AS (SELECT rowid, rank FROM tab_fts WHERE tab_fts MATCH ?1)
         SELECT t.id, t.snapshot_id, max(s.created_at), s.browser, t.title, t.url, t.favicon_id, count(*), min(m.rank) AS best
         FROM m JOIN tab t ON t.id = m.rowid JOIN snapshot s ON s.id = t.snapshot_id
         GROUP BY t.normalized_url
         ORDER BY best, max(s.created_at) DESC
         LIMIT ?2",
    )?;
    let rows = st.query_map(params![expr, limit], |r| {
        let title: String = r.get(4)?;
        let url: String = r.get(5)?;
        Ok(SearchHit {
            tab_id: r.get(0)?,
            snapshot_id: r.get(1)?,
            created_at: r.get(2)?,
            browser: r.get(3)?,
            title_matches: match_ranges(&title, &words),
            url_matches: match_ranges(&url, &words),
            title,
            url,
            favicon_id: r.get(6)?,
            seen_in: r.get(7)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn set_pinned(conn: &Connection, id: i64, pinned: bool) -> DbResult<()> {
    conn.execute("UPDATE snapshot SET is_pinned = ?2 WHERE id = ?1", params![id, pinned])?;
    Ok(())
}

pub fn set_note(conn: &Connection, id: i64, note: Option<&str>) -> DbResult<()> {
    let note = note
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(|n| n.chars().take(2000).collect::<String>());
    conn.execute("UPDATE snapshot SET note = ?2 WHERE id = ?1", params![id, note])?;
    Ok(())
}

pub fn delete_snapshot(conn: &Connection, id: i64) -> DbResult<bool> {
    Ok(conn.execute("DELETE FROM snapshot WHERE id = ?1", [id])? > 0)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompareView {
    pub old: SnapshotRow,
    pub new: SnapshotRow,
    pub old_tabs: Vec<TabRow>,
    pub new_tabs: Vec<TabRow>,
    pub missing: Vec<i64>,
    pub extra: Vec<i64>,
    pub suspect: Vec<i64>,
    pub matched: Vec<(i64, i64)>,
}

pub fn compare(conn: &Connection, old_id: i64, new_id: i64) -> DbResult<Option<CompareView>> {
    let (Some(old), Some(new)) = (
        super::snapshots::get(conn, old_id)?,
        super::snapshots::get(conn, new_id)?,
    ) else {
        return Ok(None);
    };
    let (old_tabs, new_tabs, c) = compare_snapshots(conn, old_id, new_id)?;
    Ok(Some(CompareView {
        old,
        new,
        old_tabs,
        new_tabs,
        missing: c.missing,
        extra: c.extra,
        suspect: c.suspect,
        matched: c.matched,
    }))
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FaviconData {
    pub id: i64,
    pub domain: String,
    pub data_url: String,
    pub dominant_color: Option<String>,
}

pub fn favicons(conn: &Connection, ids: &[i64]) -> DbResult<Vec<FaviconData>> {
    let ids: Vec<i64> = ids
        .iter()
        .copied()
        .collect::<HashSet<_>>()
        .into_iter()
        .take(1000)
        .collect();
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let q = format!(
        "SELECT id, domain, mime, bytes, dominant_color FROM favicon WHERE id IN ({})",
        vec!["?"; ids.len()].join(",")
    );
    let mut st = conn.prepare(&q)?;
    let rows = st.query_map(params_from_iter(ids.iter()), |r| {
        Ok(FaviconData {
            id: r.get(0)?,
            domain: r.get(1)?,
            data_url: favicon::to_data_url(&r.get::<_, String>(2)?, &r.get::<_, Vec<u8>>(3)?),
            dominant_color: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// The UI measures a favicon's dominant color once (it has a canvas) and stores it here.
pub fn set_favicon_color(conn: &Connection, id: i64, color: &str) -> DbResult<()> {
    let ok = color.len() == 7 && color.starts_with('#') && color[1..].bytes().all(|b| b.is_ascii_hexdigit());
    if ok {
        conn.execute(
            "UPDATE favicon SET dominant_color = ?2 WHERE id = ?1",
            params![id, color],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::snapshots::{ingest, tests::push};
    use crate::db::Db;

    #[test]
    fn timeline_counts_changes_per_client() {
        let mut db = Db::open_in_memory().unwrap();
        ingest(
            &mut db.conn,
            &push(
                "sess-aaaa1111",
                1000,
                &["https://a.com/1", "https://a.com/2", "https://b.com"],
            ),
            1000,
        )
        .unwrap();
        ingest(
            &mut db.conn,
            &push("sess-aaaa1111", 2000, &["https://a.com/1", "https://c.com"]),
            2000,
        )
        .unwrap();
        let mut other = push("sess-bbbb2222", 1500, &["https://z.com"]);
        other.client_id = "client-test-2".into();
        ingest(&mut db.conn, &other, 1500).unwrap();
        let t = timeline(&db.conn).unwrap();
        assert_eq!(t.iter().map(|e| e.created_at).collect::<Vec<_>>(), [1000, 1500, 2000]);
        assert_eq!((t[0].added, t[0].removed), (3, 0));
        assert_eq!(t[0].top_domains, ["a.com", "b.com"]);
        assert_eq!((t[1].added, t[1].removed), (1, 0));
        assert_eq!((t[2].added, t[2].removed), (1, 2));
    }

    #[test]
    fn fts_query_is_sanitized() {
        assert_eq!(fts_query("rust sqlite").unwrap().0, "\"rust\"* AND \"sqlite\"*");
        assert_eq!(
            fts_query("\"); DROP TABLE tab; --").unwrap().0,
            "\"drop\"* AND \"table\"* AND \"tab\"*"
        );
        assert!(fts_query("  ** ").is_none());
    }

    #[test]
    fn search_dedupes_pages_and_highlights() {
        let mut db = Db::open_in_memory().unwrap();
        for (i, urls) in [
            ["https://docs.rs/rusqlite", "https://news.com"],
            ["https://docs.rs/rusqlite/", "https://x.com"],
        ]
        .iter()
        .enumerate()
        {
            ingest(&mut db.conn, &push("sess-aaaa1111", 1000 * (i as i64 + 1), urls), 5000).unwrap();
        }
        let hits = search(&db.conn, "rusql", 10).unwrap();
        assert_eq!(hits.len(), 1, "same page in two snapshots is one hit");
        assert_eq!(hits[0].created_at, 2000, "newest copy");
        assert_eq!(hits[0].seen_in, 2);
        assert_eq!(
            &hits[0].url[hits[0].url_matches[0].0..hits[0].url_matches[0].1],
            "rusql"
        );
        assert!(search(&db.conn, "nothing-like-this", 10).unwrap().is_empty());
        assert!(search(&db.conn, "\"", 10).unwrap().is_empty());
    }

    #[test]
    fn search_is_fast_on_100k_tabs() {
        let mut db = Db::open_in_memory().unwrap();
        let words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"];
        // 2500 snapshots x 40 tabs = 100,000 tab rows.
        let tx = db.conn.transaction().unwrap();
        for s in 0..2500i64 {
            tx.execute(
                "INSERT INTO snapshot(id,created_at,last_seen_at,source,browser,client_id,browser_session_id,trigger,tab_count,window_count,content_hash)
                 VALUES (?1,?1,?1,'extension','chrome','c','s','change',40,1,'h')",
                [s + 1],
            )
            .unwrap();
            for i in 0..40i64 {
                let n = (s * 7 + i) % 900;
                let url = format!("https://site{n}.example.com/{}/{i}", words[(n % 8) as usize]);
                tx.execute(
                    "INSERT INTO tab(snapshot_id,browser_window_id,window_order,tab_index,url,normalized_url,title,is_active,is_pinned_tab)
                     VALUES (?1,1,0,?2,?3,?3,?4,0,0)",
                    params![s + 1, i, url, format!("Page {n} about {}", words[(n % 8) as usize])],
                )
                .unwrap();
            }
        }
        tx.commit().unwrap();
        let start = std::time::Instant::now();
        let hits = search(&db.conn, "about delta", 50).unwrap();
        let took = start.elapsed();
        assert_eq!(hits.len(), 50);
        assert!(hits.iter().all(|h| h.title.contains("delta")));
        println!("search over 100k tabs: {took:?}");
        // Debug builds are slow; release is several times faster. This guards against
        // accidentally quadratic queries, not against small regressions.
        assert!(took < std::time::Duration::from_secs(5), "{took:?}");
    }

    #[test]
    fn highlight_ranges_are_utf16_indices() {
        // "é" is 2 bytes in UTF-8 but 1 code unit in UTF-16; "😀" is 4 bytes and 2 units.
        let r = match_ranges("Café 😀 rust", &["rust".to_string()]);
        assert_eq!(r, vec![(8, 12)]);
        assert_eq!(
            "Café 😀 rust".encode_utf16().skip(8).take(4).collect::<Vec<_>>(),
            "rust".encode_utf16().collect::<Vec<_>>()
        );
    }

    #[test]
    fn pin_note_delete() {
        let mut db = Db::open_in_memory().unwrap();
        let o = ingest(&mut db.conn, &push("sess-aaaa1111", 1000, &["https://a.com"]), 1000).unwrap();
        set_pinned(&db.conn, o.snapshot_id, true).unwrap();
        set_note(&db.conn, o.snapshot_id, Some("  before the trip  ")).unwrap();
        let t = &timeline(&db.conn).unwrap()[0];
        assert!(t.is_pinned);
        assert_eq!(t.note.as_deref(), Some("before the trip"));
        set_note(&db.conn, o.snapshot_id, Some("   ")).unwrap();
        assert_eq!(timeline(&db.conn).unwrap()[0].note, None);
        assert!(delete_snapshot(&db.conn, o.snapshot_id).unwrap());
        assert!(timeline(&db.conn).unwrap().is_empty());
    }

    #[test]
    fn favicon_color_validated() {
        let db = Db::open_in_memory().unwrap();
        db.conn
            .execute(
                "INSERT INTO favicon(id,domain,mime,bytes,updated_at) VALUES (1,'a.com','image/png',x'89',0)",
                [],
            )
            .unwrap();
        set_favicon_color(&db.conn, 1, "red; DROP").unwrap();
        set_favicon_color(&db.conn, 1, "#3a7bff").unwrap();
        let f = favicons(&db.conn, &[1, 1, 99]).unwrap();
        assert_eq!(f.len(), 1);
        assert_eq!(f[0].dominant_color.as_deref(), Some("#3a7bff"));
        assert!(f[0].data_url.starts_with("data:image/png;base64,"));
    }

    #[test]
    fn host_extraction() {
        assert_eq!(host("https://a.com/x"), "a.com");
        assert_eq!(host("https://u@b.com:8080?q"), "b.com");
        assert_eq!(host("about:blank"), "about");
    }
}
