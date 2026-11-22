//! Settle detection: after a browser restarts, its tab count climbs for a few seconds while the
//! session is restored. Comparing too early would report tabs as missing that are about to appear.
//! A new session is settled when two consecutive snapshots have the same content, or when
//! `SETTLE_TIMEOUT_MS` has passed since the session was first seen.

pub const SETTLE_TIMEOUT_MS: i64 = 20_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settle {
    pub session_id: String,
    pub started_at: i64,
    timeout_ms: i64,
    last_hash: Option<String>,
    done: bool,
}

impl Settle {
    pub fn new(session_id: impl Into<String>, started_at: i64, first_hash: impl Into<String>) -> Self {
        Self::with_timeout(session_id, started_at, first_hash, SETTLE_TIMEOUT_MS)
    }

    pub fn with_timeout(
        session_id: impl Into<String>,
        started_at: i64,
        first_hash: impl Into<String>,
        timeout_ms: i64,
    ) -> Self {
        Settle {
            session_id: session_id.into(),
            started_at,
            timeout_ms,
            last_hash: Some(first_hash.into()),
            done: false,
        }
    }

    /// Feed the next snapshot of this session. Returns true the first time the session settles.
    pub fn observe(&mut self, hash: &str, now: i64) -> bool {
        if self.done {
            return false;
        }
        let same = self.last_hash.as_deref() == Some(hash);
        self.last_hash = Some(hash.to_string());
        if same || now - self.started_at >= self.timeout_ms {
            self.done = true;
            return true;
        }
        false
    }

    /// For the timer: true the first time the timeout has passed.
    pub fn check_timeout(&mut self, now: i64) -> bool {
        if !self.done && now - self.started_at >= self.timeout_ms {
            self.done = true;
            return true;
        }
        false
    }

    pub fn is_done(&self) -> bool {
        self.done
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settles_on_two_identical_snapshots() {
        let mut s = Settle::new("s", 0, "h3");
        assert!(!s.observe("h5", 2000)); // still restoring
        assert!(!s.observe("h7", 5000));
        assert!(s.observe("h7", 10_000));
        assert!(!s.observe("h7", 11_000), "fires once");
    }

    #[test]
    fn settles_on_timeout_even_if_still_changing() {
        let mut s = Settle::new("s", 0, "a");
        assert!(!s.check_timeout(19_999));
        assert!(!s.observe("b", 10_000));
        assert!(s.check_timeout(20_000));
        assert!(!s.check_timeout(30_000));
        assert!(s.is_done());
    }

    #[test]
    fn late_snapshot_after_timeout_settles() {
        let mut s = Settle::new("s", 0, "a");
        assert!(s.observe("b", 25_000));
    }
}
