//! URL normalization used only for comparing tabs. The original URL is always what gets stored
//! and reopened.
//!
//! Rules: lowercase scheme and host, drop default ports, drop a trailing slash, remove tracking
//! parameters (`utm_*`, `fbclid`, `gclid`, `mc_eid`), sort the remaining query parameters, and
//! ignore the fragment. Inputs that do not parse as URLs are returned trimmed, so two identical
//! oddities still compare equal.

use url::Url;

fn is_tracking_param(key: &str) -> bool {
    let k = key.to_ascii_lowercase();
    k.starts_with("utm_") || k == "fbclid" || k == "gclid" || k == "mc_eid"
}

pub fn normalize_url(input: &str) -> String {
    let trimmed = input.trim();
    let Ok(mut url) = Url::parse(trimmed) else {
        return trimmed.to_string();
    };
    // The url crate already lowercases scheme and (for special schemes) host, and drops default
    // ports for http/https/ws/wss/ftp.
    url.set_fragment(None);

    let mut pairs: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| !is_tracking_param(k))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if pairs.is_empty() {
        url.set_query(None);
    } else {
        pairs.sort();
        url.query_pairs_mut().clear().extend_pairs(pairs);
    }

    if url.cannot_be_a_base() {
        return url.to_string();
    }
    let path = url.path().to_string();
    if path.len() > 1 && path.ends_with('/') {
        url.set_path(path.trim_end_matches('/'));
    }
    let mut out = url.to_string();
    // "https://a.com/" and "https://a.com" are the same page; the url crate always prints the
    // root slash, so remove it (before any query) for a canonical form.
    if url.path() == "/" {
        let after_authority = url[..url::Position::AfterPort].len();
        out.remove(after_authority);
    }
    out
}

/// Host of a URL for favicon lookup and domain display. Lowercase, no port.
pub fn domain_of(input: &str) -> Option<String> {
    Url::parse(input.trim())
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(s: &str) -> String {
        normalize_url(s)
    }

    #[test]
    fn lowercases_scheme_and_host_not_path() {
        assert_eq!(n("HTTPS://Example.COM/Path"), "https://example.com/Path");
    }

    #[test]
    fn drops_default_ports_keeps_others() {
        assert_eq!(n("https://a.com:443/x"), "https://a.com/x");
        assert_eq!(n("http://a.com:80/x"), "http://a.com/x");
        assert_eq!(n("http://a.com:8080/x"), "http://a.com:8080/x");
    }

    #[test]
    fn trailing_slash_and_root() {
        assert_eq!(n("https://a.com/"), "https://a.com");
        assert_eq!(n("https://a.com"), "https://a.com");
        assert_eq!(n("https://a.com/docs/"), "https://a.com/docs");
        assert_eq!(n("https://a.com/docs//"), "https://a.com/docs");
        assert_eq!(n("https://a.com/?q=1"), "https://a.com?q=1");
        assert_eq!(n("https://user@a.com:8443/"), "https://user@a.com:8443");
    }

    #[test]
    fn strips_tracking_params_and_sorts_rest() {
        assert_eq!(
            n("https://a.com/p?utm_source=x&b=2&UTM_Medium=y&a=1&fbclid=z&gclid=g&mc_eid=m"),
            "https://a.com/p?a=1&b=2"
        );
        assert_eq!(n("https://a.com/p?utm_source=x"), "https://a.com/p");
        assert_eq!(n("https://a.com/p?b=2&a=1"), n("https://a.com/p?a=1&b=2"));
    }

    #[test]
    fn keeps_repeated_params_in_value_order() {
        assert_eq!(n("https://a.com/?t=2&t=1"), "https://a.com?t=1&t=2");
    }

    #[test]
    fn ignores_fragment() {
        assert_eq!(n("https://a.com/x#section"), "https://a.com/x");
        assert_eq!(n("https://a.com/x?utm_campaign=1#top"), "https://a.com/x");
    }

    #[test]
    fn tracking_and_fragment_variants_compare_equal() {
        let base = n("https://news.example.com/story/42");
        for v in [
            "https://news.example.com/story/42/",
            "https://NEWS.example.com/story/42?utm_source=twitter",
            "https://news.example.com:443/story/42#comments",
            "https://news.example.com/story/42?fbclid=abc&utm_medium=social",
        ] {
            assert_eq!(n(v), base, "{v}");
        }
    }

    #[test]
    fn non_http_urls_survive() {
        assert_eq!(n("file:///Users/me/notes.txt"), "file:///Users/me/notes.txt");
        assert_eq!(n("mailto:a@b.com"), "mailto:a@b.com");
        assert_eq!(n("about:blank"), "about:blank");
    }

    #[test]
    fn unparseable_input_is_trimmed_not_lost() {
        assert_eq!(n("  not a url  "), "not a url");
        assert_eq!(n(""), "");
    }

    #[test]
    fn idempotent() {
        for s in [
            "HTTPS://A.com:443/x/?b=1&a=2&utm_x=3#f",
            "https://a.com/",
            "http://localhost:3000/app/",
            "https://a.com/search?q=hello+world",
        ] {
            assert_eq!(n(&n(s)), n(s), "{s}");
        }
    }

    #[test]
    fn domain() {
        assert_eq!(domain_of("https://Docs.RS:443/x").as_deref(), Some("docs.rs"));
        assert_eq!(domain_of("file:///x"), None);
    }
}
