//! Excluded-site patterns. Matching URLs are dropped when a snapshot arrives, before anything is
//! written to disk (README "Excluded domains").
//!
//! Pattern forms, one per entry:
//! - `bank.com`            the domain and all its subdomains
//! - `*.bank.*`            glob over the host (`*` any run of characters, `?` one character)
//! - `mail.example.com/u/*` glob over host + path (any entry containing `/`)
//! - `re:^https://[^/]*health` regular expression over the full URL
//!
//! Matching is case-insensitive for hosts. Query strings and fragments are not part of the glob
//! subject; use `re:` to match them.

use regex::{Regex, RegexBuilder};
use url::Url;

#[derive(Debug, Clone)]
enum Kind {
    Domain(String),
    HostGlob(String),
    PathGlob(String),
    Regex(Regex),
}

#[derive(Debug, Clone)]
pub struct Pattern {
    kind: Kind,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("pattern {index} (\"{pattern}\"): {reason}")]
pub struct PatternError {
    pub index: usize,
    pub pattern: String,
    pub reason: String,
}

impl Pattern {
    pub fn parse(raw: &str) -> Result<Option<Pattern>, String> {
        let p = raw.trim();
        if p.is_empty() || p.starts_with('#') {
            return Ok(None);
        }
        if let Some(re) = p.strip_prefix("re:") {
            // The regex crate guarantees linear-time matching, so a user pattern cannot hang ingest.
            let re = RegexBuilder::new(re)
                .case_insensitive(true)
                .size_limit(1 << 20)
                .build()
                .map_err(|e| e.to_string())?;
            return Ok(Some(Pattern { kind: Kind::Regex(re) }));
        }
        // Tolerate pasted URLs: drop a scheme if present.
        let p = p.split_once("://").map(|(_, rest)| rest).unwrap_or(p);
        let kind = if let Some((host, path)) = p.split_once('/') {
            Kind::PathGlob(format!("{}/{}", host.to_ascii_lowercase(), path))
        } else if p.contains('*') || p.contains('?') {
            Kind::HostGlob(p.to_ascii_lowercase())
        } else {
            Kind::Domain(p.trim_start_matches('.').to_ascii_lowercase())
        };
        Ok(Some(Pattern { kind }))
    }

    pub fn matches(&self, url: &str) -> bool {
        if let Kind::Regex(re) = &self.kind {
            return re.is_match(url);
        }
        let Ok(u) = Url::parse(url) else { return false };
        let host = u.host_str().unwrap_or("").to_ascii_lowercase();
        match &self.kind {
            Kind::Domain(d) => host == *d || host.ends_with(&format!(".{d}")),
            Kind::HostGlob(g) => glob(g, &host),
            Kind::PathGlob(g) => glob(g, &format!("{host}{}", u.path())),
            Kind::Regex(_) => unreachable!(),
        }
    }
}

/// Compiles all patterns; reports every bad one so the settings UI can point at them.
pub fn compile(patterns: &[String]) -> Result<Vec<Pattern>, Vec<PatternError>> {
    let mut out = vec![];
    let mut errs = vec![];
    for (index, p) in patterns.iter().enumerate() {
        match Pattern::parse(p) {
            Ok(Some(c)) => out.push(c),
            Ok(None) => {}
            Err(reason) => errs.push(PatternError {
                index,
                pattern: p.clone(),
                reason,
            }),
        }
    }
    if errs.is_empty() {
        Ok(out)
    } else {
        Err(errs)
    }
}

pub fn any_match(patterns: &[Pattern], url: &str) -> bool {
    patterns.iter().any(|p| p.matches(url))
}

/// Wildcard match with `*` and `?`, linear backtracking (no exponential blowup).
fn glob(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some((pi, ti));
            pi += 1;
        } else if let Some((sp, st)) = star {
            pi = sp + 1;
            ti = st + 1;
            star = Some((sp, st + 1));
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|&c| c == '*')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(pattern: &str, url: &str) -> bool {
        Pattern::parse(pattern).unwrap().unwrap().matches(url)
    }

    #[test]
    fn domain_matches_itself_and_subdomains_only() {
        assert!(m("bank.com", "https://bank.com/login"));
        assert!(m("bank.com", "https://www.Bank.com/"));
        assert!(m("BANK.com", "https://online.eu.bank.com/x?y=1"));
        assert!(!m("bank.com", "https://notbank.com/"));
        assert!(!m("bank.com", "https://bank.com.evil.net/"));
        assert!(!m("bank.com", "https://example.com/bank.com"));
    }

    #[test]
    fn host_globs() {
        assert!(m("*.health.*", "https://my.health.gov/"));
        assert!(!m("*.health.*", "https://health.gov/"));
        assert!(m("mail.?oogle.com", "https://mail.google.com/"));
    }

    #[test]
    fn path_globs() {
        assert!(m("mail.google.com/mail/*", "https://mail.google.com/mail/u/0/#inbox"));
        assert!(!m("mail.google.com/mail/*", "https://mail.google.com/chat/"));
        assert!(m(
            "https://docs.example.com/private/*",
            "https://docs.example.com/private/a"
        ));
        assert!(m("*/admin*", "https://anything.org/admin/users"));
    }

    #[test]
    fn regex_over_full_url() {
        assert!(m("re:token=", "https://a.com/cb?token=abc"));
        assert!(m("re:^https://[^/]*\\.internal/", "https://wiki.internal/page"));
        assert!(!m("re:^https://[^/]*\\.internal/", "https://internal.com/"));
    }

    #[test]
    fn blanks_and_comments_ignored_bad_regex_reported() {
        assert!(Pattern::parse("  ").unwrap().is_none());
        assert!(Pattern::parse("# banking").unwrap().is_none());
        let errs = compile(&["ok.com".into(), "re:(".into(), "re:[".into()]).unwrap_err();
        assert_eq!(errs.iter().map(|e| e.index).collect::<Vec<_>>(), vec![1, 2]);
    }

    #[test]
    fn glob_edge_cases() {
        assert!(glob("*", ""));
        assert!(glob("a*b*c", "aXXbYYc"));
        assert!(!glob("a*b*c", "aXXbYY"));
        assert!(glob("**a", "a"));
        // Pathological input stays fast.
        let long = "a".repeat(5000);
        assert!(!glob("*a*a*a*a*a*b", &long));
    }

    #[test]
    fn unparseable_urls_never_match_non_regex() {
        assert!(!m("bank.com", "not a url"));
    }
}
