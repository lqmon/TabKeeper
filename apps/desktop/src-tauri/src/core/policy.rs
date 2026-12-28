//! What the app drops or rewrites before a snapshot touches the database: excluded sites, private
//! windows (unless enabled), and query strings (when "strip query strings" is on). Applied to tabs,
//! favicons and the recently-closed list alike, so an excluded site leaves no trace.

use url::Url;

use super::normalize::domain_of;
use super::patterns::{any_match, compile, Pattern, PatternError};
use crate::db::settings::Settings;
use crate::protocol::SnapshotPush;

pub struct IngestPolicy {
    excluded: Vec<Pattern>,
    strip_query: bool,
    include_private: bool,
}

impl IngestPolicy {
    pub fn from_settings(s: &Settings) -> Result<Self, Vec<PatternError>> {
        Ok(IngestPolicy {
            excluded: compile(&s.excluded_patterns)?,
            strip_query: s.strip_query_strings,
            include_private: s.include_private_windows,
        })
    }

    pub fn is_excluded(&self, url: &str) -> bool {
        any_match(&self.excluded, url)
    }

    pub fn rewrite(&self, url: &str) -> String {
        if self.strip_query {
            strip_query(url)
        } else {
            url.to_string()
        }
    }

    pub fn apply(&self, push: &mut SnapshotPush) {
        if !self.include_private {
            let private: Vec<i64> = push.windows.iter().filter(|w| w.incognito).map(|w| w.id).collect();
            push.windows.retain(|w| !w.incognito);
            push.tabs.retain(|t| !private.contains(&t.window_id));
        }
        push.tabs.retain(|t| !self.is_excluded(&t.url));
        if let Some(src) = &mut push.source {
            if src
                .project
                .as_ref()
                .is_some_and(|p| p.uris.iter().any(|u| self.is_excluded(u)))
            {
                src.project = None;
            }
        }
        for t in &mut push.tabs {
            t.url = self.rewrite(&t.url);
        }
        // Favicons are kept only for domains that still have a tab in this snapshot.
        let domains: Vec<String> = push.tabs.iter().filter_map(|t| domain_of(&t.url)).collect();
        push.favicons
            .retain(|f| domains.iter().any(|d| d.eq_ignore_ascii_case(&f.domain)));
        if let Some(rc) = &mut push.recently_closed {
            rc.retain(|c| !self.is_excluded(&c.url));
            for c in rc.iter_mut() {
                c.url = self.rewrite(&c.url);
            }
        }
    }
}

pub fn strip_query(url: &str) -> String {
    match Url::parse(url) {
        Ok(mut u) => {
            u.set_query(None);
            u.set_fragment(None);
            u.to_string()
        }
        Err(_) => url.split(['?', '#']).next().unwrap_or(url).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::snapshots::tests::push;
    use crate::protocol::{ClosedTab, Favicon, WindowInfo};

    fn policy(patterns: &[&str], strip: bool, private: bool) -> IngestPolicy {
        IngestPolicy::from_settings(&Settings {
            excluded_patterns: patterns.iter().map(|s| s.to_string()).collect(),
            strip_query_strings: strip,
            include_private_windows: private,
            ..Default::default()
        })
        .unwrap()
    }

    #[test]
    fn excluded_tabs_favicons_and_closed_tabs_are_dropped() {
        let mut p = push("sess-aaaa1111", 0, &["https://bank.com/acct", "https://news.com/a"]);
        p.favicons = vec![
            Favicon {
                domain: "bank.com".into(),
                data_url: String::new(),
            },
            Favicon {
                domain: "news.com".into(),
                data_url: String::new(),
            },
        ];
        p.recently_closed = Some(vec![
            ClosedTab {
                url: "https://online.bank.com/x".into(),
                title: "x".into(),
                closed_at: 0,
            },
            ClosedTab {
                url: "https://ok.com/".into(),
                title: "ok".into(),
                closed_at: 0,
            },
        ]);
        policy(&["bank.com"], false, false).apply(&mut p);
        assert_eq!(
            p.tabs.iter().map(|t| t.url.as_str()).collect::<Vec<_>>(),
            ["https://news.com/a"]
        );
        assert_eq!(p.favicons.len(), 1);
        assert_eq!(p.favicons[0].domain, "news.com");
        assert_eq!(p.recently_closed.unwrap().len(), 1);
    }

    #[test]
    fn private_windows_dropped_unless_enabled() {
        let mut base = push("sess-aaaa1111", 0, &["https://a.com"]);
        base.windows.push(WindowInfo {
            id: 2,
            order: 1,
            focused: false,
            incognito: true,
            bounds: None,
        });
        let mut secret = base.tabs[0].clone();
        secret.window_id = 2;
        secret.url = "https://secret.com".into();
        base.tabs.push(secret);

        let mut p = base.clone();
        policy(&[], false, false).apply(&mut p);
        assert_eq!(p.tabs.len(), 1);
        assert_eq!(p.windows.len(), 1);

        let mut p = base;
        policy(&[], false, true).apply(&mut p);
        assert_eq!(p.tabs.len(), 2);
    }

    #[test]
    fn strip_query_rewrites_urls() {
        let mut p = push("sess-aaaa1111", 0, &["https://a.com/p?token=1#frag"]);
        policy(&[], true, false).apply(&mut p);
        assert_eq!(p.tabs[0].url, "https://a.com/p");
        assert_eq!(strip_query("odd?x#y"), "odd");
    }
}
