//! Retention rules, as a pure function over snapshot metadata.
//!
//! Never deleted: pinned snapshots, the latest pre-close snapshot of each client (the recovery
//! baseline), and the latest snapshot of each client (what is open now). Everything else goes
//! when it was last seen more than `retention_days` ago, and then oldest-first while more than
//! `max_snapshots` remain.

use std::collections::{HashMap, HashSet};

pub const DAY_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone)]
pub struct Candidate {
    pub id: i64,
    pub client_id: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub is_pinned: bool,
    pub is_pre_close: bool,
}

pub fn protected(snaps: &[Candidate]) -> HashSet<i64> {
    let mut latest: HashMap<&str, &Candidate> = HashMap::new();
    let mut latest_pre_close: HashMap<&str, &Candidate> = HashMap::new();
    let key = |c: &Candidate| (c.created_at, c.id);
    for c in snaps {
        let e = latest.entry(&c.client_id).or_insert(c);
        if key(c) > key(e) {
            *e = c;
        }
        if c.is_pre_close {
            let e = latest_pre_close.entry(&c.client_id).or_insert(c);
            if key(c) > key(e) {
                *e = c;
            }
        }
    }
    snaps
        .iter()
        .filter(|c| c.is_pinned)
        .map(|c| c.id)
        .chain(latest.values().map(|c| c.id))
        .chain(latest_pre_close.values().map(|c| c.id))
        .collect()
}

/// How long to remember things: a default, overridden per source (a browser install, a VS Code
/// install or one of its windows, or `local-apps` for documents open in other apps).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Retention {
    pub default_days: u32,
    /// Keyed by client id. A key that is an install also covers its windows (`<key>-w...`).
    pub by_source: HashMap<String, u32>,
    pub max_snapshots: u32,
}

impl Retention {
    pub fn days_for(&self, client_id: &str) -> u32 {
        if let Some(d) = self.by_source.get(client_id) {
            return *d;
        }
        self.by_source
            .iter()
            .find(|(k, _)| {
                client_id
                    .strip_prefix(k.as_str())
                    .is_some_and(|rest| rest.starts_with("-w"))
            })
            .map(|(_, d)| *d)
            .unwrap_or(self.default_days)
    }
}

/// Ids to delete, oldest first, with one retention for every source.
pub fn plan(snaps: &[Candidate], retention_days: u32, max_snapshots: u32, now: i64) -> Vec<i64> {
    plan_with(
        snaps,
        &Retention {
            default_days: retention_days,
            by_source: HashMap::new(),
            max_snapshots,
        },
        now,
    )
}

/// Ids to delete, oldest first. Each snapshot is judged by its own source's retention.
pub fn plan_with(snaps: &[Candidate], r: &Retention, now: i64) -> Vec<i64> {
    let max_snapshots = r.max_snapshots;
    let keep = protected(snaps);
    let cutoff_for = |c: &Candidate| now - r.days_for(&c.client_id) as i64 * DAY_MS;
    let mut sorted: Vec<&Candidate> = snaps.iter().collect();
    sorted.sort_by_key(|c| (c.last_seen_at, c.id));

    let mut delete: Vec<i64> = vec![];
    let mut remaining = snaps.len();
    for c in &sorted {
        if !keep.contains(&c.id) && c.last_seen_at < cutoff_for(c) {
            delete.push(c.id);
            remaining -= 1;
        }
    }
    let deleted: HashSet<i64> = delete.iter().copied().collect();
    for c in &sorted {
        if remaining <= max_snapshots as usize {
            break;
        }
        if !keep.contains(&c.id) && !deleted.contains(&c.id) {
            delete.push(c.id);
            remaining -= 1;
        }
    }
    delete
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(id: i64, client: &str, at_days_ago: i64, pinned: bool, pre_close: bool) -> Candidate {
        let now = 1000 * DAY_MS;
        Candidate {
            id,
            client_id: client.into(),
            created_at: now - at_days_ago * DAY_MS,
            last_seen_at: now - at_days_ago * DAY_MS,
            is_pinned: pinned,
            is_pre_close: pre_close,
        }
    }
    const NOW: i64 = 1000 * DAY_MS;

    #[test]
    fn deletes_older_than_retention() {
        let s = vec![
            c(1, "a", 40, false, false),
            c(2, "a", 10, false, false),
            c(3, "a", 1, false, false),
        ];
        assert_eq!(plan(&s, 30, 2000, NOW), vec![1]);
    }

    #[test]
    fn keeps_pinned_latest_and_latest_pre_close_even_when_old() {
        let s = vec![
            c(1, "a", 90, true, false),  // pinned
            c(2, "a", 80, false, true),  // older pre-close: may go
            c(3, "a", 70, false, false), // plain old
            c(4, "a", 60, false, true),  // latest pre-close for a
            c(5, "a", 50, false, false), // latest for a
            c(6, "b", 45, false, false), // latest for b
        ];
        assert_eq!(plan(&s, 30, 2000, NOW), vec![2, 3]);
    }

    #[test]
    fn max_count_trims_oldest_unprotected() {
        let s: Vec<_> = (1..=10).map(|i| c(i, "a", 20 - i, false, false)).collect();
        assert_eq!(plan(&s, 30, 7, NOW), vec![1, 2, 3]);
    }

    #[test]
    fn retention_per_source_with_window_sub_clients() {
        let s = vec![
            c(1, "chrome-main", 20, false, false),
            c(2, "chrome-main", 1, false, false),
            c(3, "vscode-abc", 20, false, false),
            c(4, "vscode-abc-w11", 5, false, false),
            c(5, "vscode-abc-w11", 1, false, false),
            c(6, "local-apps", 4, false, false),
            c(7, "local-apps", 0, false, false),
        ];
        let r = Retention {
            default_days: 30,
            by_source: [("vscode-abc".to_string(), 3), ("local-apps".to_string(), 2)].into(),
            max_snapshots: 2000,
        };
        // Chrome keeps 30 days; VS Code (and its window) 3 days; apps 2 days. Latest per client is kept.
        assert_eq!(plan_with(&s, &r, NOW), vec![4, 6]);
        assert_eq!(r.days_for("vscode-abc-w11"), 3);
        assert_eq!(
            r.days_for("vscode-abcdef"),
            30,
            "a different install is not a window of it"
        );
    }

    #[test]
    fn protected_alone_may_exceed_max() {
        let s = vec![
            c(1, "a", 5, true, false),
            c(2, "a", 4, true, false),
            c(3, "a", 3, false, false),
        ];
        assert_eq!(plan(&s, 30, 1, NOW), Vec::<i64>::new());
    }

    #[test]
    fn last_seen_not_created_decides_age() {
        // Created long ago but still the same tabs a day ago: deduped snapshots stay alive.
        let mut old = c(1, "a", 100, false, false);
        old.last_seen_at = NOW - DAY_MS;
        let s = vec![old, c(2, "a", 0, false, false)];
        assert!(plan(&s, 30, 2000, NOW).is_empty());
    }
}
