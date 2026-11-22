//! Favicon data URL parsing. The extension sends 32px images as base64 data URLs; the app stores
//! the decoded bytes. The app never fetches favicons itself (README "Privacy").

pub const MAX_FAVICON_BYTES: usize = 48 * 1024;

const ALLOWED_MIME: &[&str] = &[
    "image/png",
    "image/x-icon",
    "image/vnd.microsoft.icon",
    "image/svg+xml",
    "image/jpeg",
    "image/webp",
    "image/gif",
];

/// Returns (mime, bytes) for a `data:<mime>;base64,<payload>` URL with an allowed image type.
pub fn parse_data_url(s: &str) -> Option<(String, Vec<u8>)> {
    let rest = s.strip_prefix("data:")?;
    let (meta, payload) = rest.split_once(',')?;
    let mime = meta.strip_suffix(";base64")?;
    if !ALLOWED_MIME.contains(&mime) {
        return None;
    }
    let bytes = decode_base64(payload)?;
    if bytes.is_empty() || bytes.len() > MAX_FAVICON_BYTES {
        return None;
    }
    Some((mime.to_string(), bytes))
}

/// Standard base64 with optional padding. Small enough not to justify a crate.
fn decode_base64(s: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    }
    let s = s.trim_end_matches('=').as_bytes();
    if s.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    for chunk in s.chunks(4) {
        let mut acc = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            acc |= val(c)? << (18 - 6 * i);
        }
        let n = chunk.len() * 6 / 8;
        for i in 0..n {
            out.push((acc >> (16 - 8 * i)) as u8);
        }
    }
    Some(out)
}

pub fn to_data_url(mime: &str, bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(bytes.len() * 4 / 3 + 32);
    s.push_str("data:");
    s.push_str(mime);
    s.push_str(";base64,");
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                s.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        for data in [&b"a"[..], b"ab", b"abc", b"abcd", &[0u8, 255, 128, 7, 9]] {
            let url = to_data_url("image/png", data);
            let (mime, bytes) = parse_data_url(&url).unwrap();
            assert_eq!(mime, "image/png");
            assert_eq!(bytes, data);
        }
    }

    #[test]
    fn rejects_non_images_and_bad_base64() {
        assert!(parse_data_url("data:text/html;base64,PGI+").is_none());
        assert!(parse_data_url("data:image/png,raw").is_none());
        assert!(parse_data_url("data:image/png;base64,@@@@").is_none());
        assert!(parse_data_url("https://a.com/favicon.ico").is_none());
    }

    #[test]
    fn rejects_oversized() {
        let big = vec![1u8; MAX_FAVICON_BYTES + 1];
        assert!(parse_data_url(&to_data_url("image/png", &big)).is_none());
    }
}
