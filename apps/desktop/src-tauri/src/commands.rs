//! Tauri commands exposed to the UI. Thin: each locks the database, calls a repository function
//! and maps errors to strings for the frontend.

use std::sync::atomic::Ordering;

use serde::Serialize;
use tauri::State;

use crate::db::{clients, settings, snapshots};
use crate::server::pairing::PairingCode;
use crate::AppState;

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub port: u16,
    pub pairing: PairingCode,
    pub clients: Vec<clients::Client>,
    pub paused: bool,
    pub data_dir: String,
    pub db_size_bytes: u64,
}

#[tauri::command]
pub fn get_status(state: State<'_, AppState>) -> CmdResult<Status> {
    let pairing = state.server.pairing.lock().unwrap().current();
    let db = state.db.lock().unwrap();
    Ok(Status {
        port: state.server.port.load(Ordering::Relaxed),
        pairing,
        clients: clients::list(&db.conn).map_err(err)?,
        paused: settings::load(&db.conn).map_err(err)?.paused,
        data_dir: state.data_dir.display().to_string(),
        db_size_bytes: db.size_bytes(),
    })
}

#[tauri::command]
pub fn latest_snapshot(state: State<'_, AppState>) -> CmdResult<Option<snapshots::SnapshotWithTabs>> {
    let db = state.db.lock().unwrap();
    snapshots::latest_with_tabs(&db.conn).map_err(err)
}

#[tauri::command]
pub fn rotate_pairing_code(state: State<'_, AppState>) -> PairingCode {
    let mut p = state.server.pairing.lock().unwrap();
    p.rotate();
    p.current()
}

#[tauri::command]
pub fn set_paused(state: State<'_, AppState>, paused: bool) -> CmdResult<bool> {
    let db = state.db.lock().unwrap();
    let mut s = settings::load(&db.conn).map_err(err)?;
    s.paused = paused;
    settings::save(&db.conn, &s).map_err(err)?;
    tracing::info!(paused, "tracking pause changed");
    Ok(paused)
}

#[tauri::command]
pub fn get_favicon(state: State<'_, AppState>, id: i64) -> CmdResult<Option<String>> {
    let db = state.db.lock().unwrap();
    snapshots::favicon_data_url(&db.conn, id).map_err(err)
}
