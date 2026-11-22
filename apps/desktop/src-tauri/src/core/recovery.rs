//! The recovery engine: compares the last healthy snapshot from before a browser restart with
//! what the browser has open now. Pure: takes tab lists, returns ids. No I/O.
//!
//! - `missing`: tabs in the old snapshot whose normalized URL is not open now, counted as a
//!   multiset (two copies of one URL on purpose need two copies now).
//! - `suspect`: tabs open now that are flagged broken (error page, blank after a real URL, ...).
//!   A broken tab whose URL matches an old tab does not make the old tab missing.
//! - `extra`: tabs open now that match nothing in the old snapshot.
//! - `matched`: (old, new) pairs.
//! - `dismissed`: would-be-missing tabs the user marked "I already have this" for this baseline.

use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CmpTab {
    pub id: i64,
    /// Original URL, used only to break ties between copies with the same normalized URL.
    pub url: String,
    pub normalized_url: String,
    pub window_order: i64,
    pub tab_index: i64,
    pub broken: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Comparison {
    pub missing: Vec<i64>,
    pub suspect: Vec<i64>,
    pub extra: Vec<i64>,
    pub matched: Vec<(i64, i64)>,
    pub dismissed: Vec<i64>,
}

impl Comparison {
    pub fn needs_attention(&self) -> bool {
        !self.missing.is_empty() || !self.suspect.is_empty()
    }
}

/// `dismissed_urls` are normalized URLs the user said they already have.
pub fn compare(old: &[CmpTab], now: &[CmpTab], dismissed_urls: &HashSet<String>) -> Comparison {
    let mut out = Comparison::default();
    // Candidates per URL, in position order. Taking from the front pairs the Nth old copy with the
    // Nth new copy, which keeps duplicates stable.
    let mut sorted_now: Vec<&CmpTab> = now.iter().collect();
    sorted_now.sort_by_key(|t| (t.window_order, t.tab_index, t.id));
    let mut pool: HashMap<&str, Vec<&CmpTab>> = HashMap::new();
    for t in &sorted_now {
        pool.entry(t.normalized_url.as_str()).or_default().push(t);
    }
    let mut used: HashSet<i64> = HashSet::new();

    let mut sorted_old: Vec<&CmpTab> = old.iter().collect();
    sorted_old.sort_by_key(|t| (t.window_order, t.tab_index, t.id));
    // Two passes. First pair copies with the exact same URL (preferring the same place), so
    // "?utm_source=x" and the plain URL each pair with their own copy. Then pair what is left by
    // normalized URL (preferring the same place, so pinned/first tabs pair with themselves).
    let mut pairs: HashMap<i64, i64> = HashMap::new();
    for exact in [true, false] {
        for o in &sorted_old {
            if pairs.contains_key(&o.id) {
                continue;
            }
            let Some(c) = pool.get_mut(o.normalized_url.as_str()) else {
                continue;
            };
            let same_place = |n: &&CmpTab| n.window_order == o.window_order && n.tab_index == o.tab_index;
            let found = if exact {
                c.iter()
                    .position(|n| same_place(n) && n.url == o.url)
                    .or_else(|| c.iter().position(|n| n.url == o.url))
            } else {
                c.iter().position(same_place).or((!c.is_empty()).then_some(0))
            };
            if let Some(i) = found {
                let n = c.remove(i);
                used.insert(n.id);
                pairs.insert(o.id, n.id);
            }
        }
    }
    for o in &sorted_old {
        match pairs.get(&o.id) {
            Some(n) => out.matched.push((o.id, *n)),
            None if dismissed_urls.contains(&o.normalized_url) => out.dismissed.push(o.id),
            None => out.missing.push(o.id),
        }
    }
    for n in sorted_now {
        if n.broken {
            out.suspect.push(n.id);
        }
        if !used.contains(&n.id) {
            out.extra.push(n.id);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tabs(start_id: i64, urls: &[&str]) -> Vec<CmpTab> {
        urls.iter()
            .enumerate()
            .map(|(i, u)| CmpTab {
                id: start_id + i as i64,
                url: u.to_string(),
                normalized_url: crate::core::normalize::normalize_url(u),
                window_order: 0,
                tab_index: i as i64,
                broken: false,
            })
            .collect()
    }
    fn none() -> HashSet<String> {
        HashSet::new()
    }

    #[test]
    fn seven_to_three() {
        let old = tabs(
            1,
            &[
                "https://a.com",
                "https://b.com",
                "https://c.com",
                "https://d.com",
                "https://e.com",
                "https://f.com",
                "https://g.com",
            ],
        );
        let now = tabs(100, &["https://a.com", "https://c.com", "https://g.com"]);
        let r = compare(&old, &now, &none());
        assert_eq!(r.missing, vec![2, 4, 5, 6]);
        assert_eq!(r.matched, vec![(1, 100), (3, 101), (7, 102)]);
        assert!(r.extra.is_empty() && r.suspect.is_empty());
        assert!(r.needs_attention());
    }

    #[test]
    fn duplicates_are_a_multiset() {
        let old = tabs(1, &["https://a.com", "https://a.com", "https://a.com"]);
        let now = tabs(100, &["https://a.com"]);
        let r = compare(&old, &now, &none());
        assert_eq!(r.matched, vec![(1, 100)]);
        assert_eq!(r.missing, vec![2, 3]);
        // More copies now than before: the surplus is extra, nothing missing.
        let r = compare(
            &tabs(1, &["https://a.com"]),
            &tabs(100, &["https://a.com", "https://a.com"]),
            &none(),
        );
        assert!(r.missing.is_empty());
        assert_eq!(r.extra, vec![101]);
    }

    #[test]
    fn tracking_params_and_fragments_do_not_count_as_different() {
        let old = tabs(
            1,
            &["https://news.com/story?utm_source=tw#comments", "https://x.com/a/"],
        );
        let now = tabs(100, &["https://NEWS.com/story", "https://x.com/a?fbclid=1"]);
        assert!(!compare(&old, &now, &none()).needs_attention());
    }

    #[test]
    fn relaunch_with_zero_tabs_means_everything_missing() {
        let old = tabs(1, &["https://a.com", "https://b.com"]);
        let r = compare(&old, &[], &none());
        assert_eq!(r.missing, vec![1, 2]);
    }

    #[test]
    fn relaunch_with_more_tabs_than_before() {
        let old = tabs(1, &["https://a.com"]);
        let now = tabs(100, &["https://a.com", "https://new.com", "https://other.com"]);
        let r = compare(&old, &now, &none());
        assert!(!r.needs_attention());
        assert_eq!(r.extra, vec![101, 102]);
    }

    #[test]
    fn two_windows_with_identical_tabs() {
        let mut old = tabs(1, &["https://a.com", "https://b.com"]);
        let mut second = tabs(3, &["https://a.com", "https://b.com"]);
        for t in &mut second {
            t.window_order = 1;
        }
        old.extend(second);
        // Only one window came back.
        let now = tabs(100, &["https://a.com", "https://b.com"]);
        let r = compare(&old, &now, &none());
        assert_eq!(r.matched, vec![(1, 100), (2, 101)]);
        assert_eq!(r.missing, vec![3, 4]);
    }

    #[test]
    fn same_position_preferred_for_duplicates() {
        // Pinned tab at index 0 and a duplicate later: each pairs with the copy in its place.
        let old = tabs(1, &["https://mail.com", "https://x.com", "https://mail.com"]);
        let mut now = tabs(100, &["https://x.com", "https://mail.com", "https://mail.com"]);
        now[1].tab_index = 0;
        now[0].tab_index = 1;
        let r = compare(&old, &now, &none());
        assert!(r.matched.contains(&(1, 101)));
        assert!(r.missing.is_empty());
    }

    #[test]
    fn exact_url_preferred_among_normalized_duplicates() {
        let old = tabs(1, &["https://a.com", "https://s.com/p?utm_source=x", "https://s.com/p"]);
        let now = tabs(100, &["https://a.com", "https://s.com/p"]);
        let r = compare(&old, &now, &none());
        assert_eq!(
            r.missing,
            vec![2],
            "the tracking-param copy is the one that did not come back"
        );
    }

    #[test]
    fn broken_tabs_are_suspect_not_missing() {
        let old = tabs(1, &["https://a.com", "https://b.com"]);
        let mut now = tabs(100, &["https://a.com", "chrome-error://chromewebdata/"]);
        now[0].broken = true;
        now[1].broken = true;
        let r = compare(&old, &now, &none());
        assert_eq!(r.suspect, vec![100, 101]);
        assert_eq!(r.missing, vec![2]);
        assert_eq!(r.matched, vec![(1, 100)]);
        assert_eq!(r.extra, vec![101]);
    }

    #[test]
    fn dismissed_urls_are_not_missing() {
        let old = tabs(1, &["https://old-domain.com/page", "https://b.com"]);
        let now = tabs(100, &["https://new-domain.com/page"]);
        let dismissed: HashSet<String> = ["https://old-domain.com/page".to_string()].into();
        let r = compare(&old, &now, &dismissed);
        assert_eq!(r.dismissed, vec![1]);
        assert_eq!(r.missing, vec![2]);
    }

    #[test]
    fn identical_sets_need_nothing() {
        let old = tabs(1, &["https://a.com", "https://b.com"]);
        let r = compare(&old, &tabs(100, &["https://b.com", "https://a.com"]), &none());
        assert!(!r.needs_attention());
        assert_eq!(r.matched.len(), 2);
    }
}
