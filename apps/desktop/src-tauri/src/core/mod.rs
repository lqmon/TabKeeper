//! Logic with no database or network access: normalization, hashing, patterns, retention rules.
//! `paths` touches the filesystem and `scheduler` drives periodic jobs; everything else is pure.

pub mod apps;
pub mod documents;
pub mod favicon;
pub mod hash;
pub mod native_browsers;
pub mod normalize;
pub mod paths;
pub mod patterns;
pub mod policy;
pub mod prune;
pub mod recent_docs;
pub mod recovery;
pub mod scheduler;
pub mod session_files;
pub mod settle;

/// Milliseconds since the Unix epoch, UTC (decisions.md D9).
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
