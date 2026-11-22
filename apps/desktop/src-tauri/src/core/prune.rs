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

/// Ids to delete, oldest first.
pub fn plan(snaps: &[Candidate], retention_days: u32, max_snapshots: u32, now: i64) -> Vec<i64> {
    let keep = protected(snaps);
    let cutoff = now - retention_days as i64 * DAY_MS;
    let mut sorted: Vec<&Candidate> = snaps.iter().collect();
    sorted.sort_by_key(|c| (c.last_seen_at, c.id));

    let mut delete: Vec<i64> = vec![];
    let mut remaining = snaps.len();
    for c in &sorted {
        if !keep.contains(&c.id) && c.last_seen_at < cutoff {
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
