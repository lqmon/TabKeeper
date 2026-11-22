//! Pairing codes (decisions.md D5). The current code is shown in the app; the extension trades it
//! for a long-lived token once.

use std::time::{Duration, Instant};

use rand::Rng;

/// No 0/O/1/I, so codes survive being read off a screen.
const ALPHABET: &[u8] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
pub const CODE_TTL: Duration = Duration::from_secs(5 * 60);
pub const MAX_FAILURES: u32 = 5;

pub struct Pairing {
    code: String,
    issued_at: Instant,
    failures: u32,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingCode {
    pub code: String,
    pub expires_in_secs: u64,
}

impl Default for Pairing {
    fn default() -> Self {
        Self::new()
    }
}

impl Pairing {
    pub fn new() -> Self {
        Pairing {
            code: generate_code(),
            issued_at: Instant::now(),
            failures: 0,
        }
    }

    pub fn rotate(&mut self) {
        *self = Pairing::new();
    }

    fn rotate_if_expired(&mut self, now: Instant) {
        if now.saturating_duration_since(self.issued_at) >= CODE_TTL {
            self.rotate();
        }
    }

    pub fn current(&mut self) -> PairingCode {
        let now = Instant::now();
        self.rotate_if_expired(now);
        let left = CODE_TTL.saturating_sub(now.saturating_duration_since(self.issued_at));
        PairingCode {
            code: self.code.clone(),
            expires_in_secs: left.as_secs(),
        }
    }

    /// Codes are single-use: a correct code rotates immediately. Too many wrong guesses rotate too.
    pub fn try_consume(&mut self, candidate: &str) -> bool {
        self.rotate_if_expired(Instant::now());
        if constant_time_eq(candidate.to_ascii_uppercase().as_bytes(), self.code.as_bytes()) {
            self.rotate();
            true
        } else {
            self.failures += 1;
            if self.failures >= MAX_FAILURES {
                self.rotate();
            }
            false
        }
    }

    #[cfg(test)]
    pub fn expire_for_test(&mut self) {
        self.issued_at -= CODE_TTL;
    }
}

fn generate_code() -> String {
    let mut rng = rand::rng();
    (0..6)
        .map(|_| ALPHABET[rng.random_range(0..ALPHABET.len())] as char)
        .collect()
}

/// 32 random bytes from the OS CSPRNG, hex-encoded.
pub fn generate_token() -> String {
    let bytes: [u8; 32] = rand::random();
    crate::core::hash::to_hex(&bytes)
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_shape() {
        let c = Pairing::new().current();
        assert_eq!(c.code.len(), 6);
        assert!(c.code.bytes().all(|b| ALPHABET.contains(&b)));
        assert!(c.expires_in_secs > 290);
    }

    #[test]
    fn correct_code_is_single_use_and_case_insensitive() {
        let mut p = Pairing::new();
        let code = p.current().code;
        assert!(p.try_consume(&code.to_ascii_lowercase()));
        assert!(!p.try_consume(&code));
    }

    #[test]
    fn rotates_after_max_failures() {
        let mut p = Pairing::new();
        let code = p.current().code;
        for _ in 0..MAX_FAILURES {
            assert!(!p.try_consume("ZZZZZZ!"));
        }
        // Astronomically unlikely to regenerate the same code.
        assert_ne!(p.current().code, code);
    }

    #[test]
    fn expired_code_is_rejected() {
        let mut p = Pairing::new();
        let code = p.current().code;
        p.expire_for_test();
        assert!(!p.try_consume(&code));
    }

    #[test]
    fn tokens_are_64_hex_and_distinct() {
        let a = generate_token();
        assert_eq!(a.len(), 64);
        assert!(a.bytes().all(|b| b.is_ascii_hexdigit()));
        assert_ne!(a, generate_token());
    }
}
