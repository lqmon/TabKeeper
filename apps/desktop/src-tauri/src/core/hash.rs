//! Content hash for dedupe. Two snapshots with the same hash are "the same tabs in the same
//! places", so the second only bumps `last_seen_at`.
//!
//! The hashed tuple is (window_order, tab_index, normalized_url, pinned, group title, group
//! color, broken). Group identity uses title + color because Chrome renumbers group ids after a
//! restart; `broken` is included so a tab that starts failing produces a new snapshot
//! (decisions.md D8).

use sha2::{Digest, Sha256};

pub struct HashTab<'a> {
    pub window_order: u32,
    pub tab_index: u32,
    pub normalized_url: &'a str,
    pub pinned: bool,
    pub group_title: Option<&'a str>,
    pub group_color: Option<&'a str>,
    pub broken: bool,
}

pub fn content_hash(tabs: &mut [HashTab<'_>]) -> String {
    tabs.sort_by(|a, b| {
        (a.window_order, a.tab_index, a.normalized_url).cmp(&(b.window_order, b.tab_index, b.normalized_url))
    });
    let mut h = Sha256::new();
    for t in tabs.iter() {
        // Lengths are written before variable fields so no two tuples serialize the same way.
        h.update(t.window_order.to_le_bytes());
        h.update(t.tab_index.to_le_bytes());
        for s in [Some(t.normalized_url), t.group_title, t.group_color] {
            match s {
                Some(s) => {
                    h.update([1u8]);
                    h.update((s.len() as u64).to_le_bytes());
                    h.update(s.as_bytes());
                }
                None => h.update([0u8]),
            }
        }
        h.update([t.pinned as u8, t.broken as u8]);
    }
    to_hex(&h.finalize())
}

/// HMAC-SHA256 (RFC 2104). Used for the server's proof of identity on `/v1/hello`; small enough
/// not to justify another crate.
pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut k = [0u8; BLOCK];
    if key.len() > BLOCK {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(k.map(|b| b ^ 0x36));
    inner.update(msg);
    let mut outer = Sha256::new();
    outer.update(k.map(|b| b ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().into()
}

pub fn sha256_hex(data: &[u8]) -> String {
    to_hex(&Sha256::digest(data))
}

pub fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 0xf) as usize] as char);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(w: u32, i: u32, url: &str) -> HashTab<'_> {
        HashTab {
            window_order: w,
            tab_index: i,
            normalized_url: url,
            pinned: false,
            group_title: None,
            group_color: None,
            broken: false,
        }
    }

    #[test]
    fn order_of_input_does_not_matter() {
        let a = content_hash(&mut [t(0, 0, "a"), t(0, 1, "b")]);
        let b = content_hash(&mut [t(0, 1, "b"), t(0, 0, "a")]);
        assert_eq!(a, b);
    }

    #[test]
    fn position_matters() {
        let a = content_hash(&mut [t(0, 0, "a"), t(0, 1, "b")]);
        let b = content_hash(&mut [t(0, 0, "b"), t(0, 1, "a")]);
        let c = content_hash(&mut [t(0, 0, "a"), t(1, 0, "b")]);
        assert_ne!(a, b);
        assert_ne!(a, c);
    }

    #[test]
    fn pinned_group_and_broken_matter() {
        let base = content_hash(&mut [t(0, 0, "a")]);
        let mut p = t(0, 0, "a");
        p.pinned = true;
        let mut g = t(0, 0, "a");
        g.group_title = Some("Work");
        let mut br = t(0, 0, "a");
        br.broken = true;
        for mut x in [p, g, br] {
            assert_ne!(content_hash(std::slice::from_mut(&mut x)), base);
        }
    }

    #[test]
    fn no_field_boundary_collisions() {
        let mut a = t(0, 0, "ab");
        a.group_title = Some("c");
        let mut b = t(0, 0, "a");
        b.group_title = Some("bc");
        assert_ne!(content_hash(&mut [a]), content_hash(&mut [b]));
    }

    #[test]
    fn empty_is_stable() {
        assert_eq!(content_hash(&mut []), sha256_hex(b""));
    }

    #[test]
    fn hmac_matches_rfc4231() {
        // Test case 2.
        assert_eq!(
            to_hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        // Test case 6: key longer than the block size.
        assert_eq!(
            to_hex(&hmac_sha256(
                &[0xaa; 131],
                b"Test Using Larger Than Block-Size Key - Hash Key First"
            )),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    #[test]
    fn hex() {
        assert_eq!(to_hex(&[0, 15, 255]), "000fff");
    }
}
