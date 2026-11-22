//! Periodic jobs. Today: pruning on launch and once a day.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::db::{prune, settings, Db};

pub const PRUNE_EVERY: Duration = Duration::from_secs(24 * 60 * 60);

pub fn prune_once(db: &Mutex<Db>) {
    let mut db = db.lock().unwrap();
    let result = settings::load(&db.conn)
        .and_then(|s| prune::prune(&mut db.conn, s.retention_days, s.max_snapshots, super::now_ms()));
    match result {
        Ok(r) => tracing::info!(snapshots = r.snapshots, tabs = r.tabs, "pruned history"),
        Err(e) => tracing::error!(error = %e, "pruning failed"),
    }
}

/// Runs forever: prune now, then every 24 hours. The first tick of a tokio interval fires
/// immediately, which is the "on launch" run.
pub async fn run(db: Arc<Mutex<Db>>) {
    let mut every = tokio::time::interval(PRUNE_EVERY);
    every.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        every.tick().await;
        let db = db.clone();
        let _ = tokio::task::spawn_blocking(move || prune_once(&db)).await;
    }
}
