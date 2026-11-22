//! Pure logic with no I/O beyond what each module documents. Everything here is unit-tested
//! without a database or a server.

pub mod favicon;
pub mod hash;
pub mod normalize;
pub mod paths;

/// Milliseconds since the Unix epoch, UTC (decisions.md D9).
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
