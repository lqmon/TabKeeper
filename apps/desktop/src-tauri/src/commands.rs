//! Tauri commands exposed to the UI. Thin: each locks the database, calls a repository function
//! and maps errors to strings for the frontend.

use std::sync::atomic::Ordering;

use serde::Serialize;
use tauri::State;

use crate::core::now_ms;
use crate::db::{clients, prune, recently_closed, settings, snapshots};
use crate::server::pairing::PairingCode;
use crate::server::ServerEvent;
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
    crate::server::set_paused(&state.server, paused).map_err(err)?;
    Ok(paused)
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> CmdResult<settings::Settings> {
    settings::load(&state.db.lock().unwrap().conn).map_err(err)
}

/// Saves validated settings. `paused` goes through `set_paused` so its event fires.
#[tauri::command]
pub fn update_settings(state: State<'_, AppState>, settings: settings::Settings) -> CmdResult<settings::Settings> {
    settings.validate()?;
    let paused_changed = {
        let db = state.db.lock().unwrap();
        let old = settings::load(&db.conn).map_err(err)?;
        settings::save(&db.conn, &settings).map_err(err)?;
        old.paused != settings.paused
    };
    if paused_changed {
        crate::server::set_paused(&state.server, settings.paused).map_err(err)?;
    }
    let _ = state.server.events.send(ServerEvent::SettingsChanged);
    Ok(settings)
}

/// "This is what would be deleted" for the retention settings, before saving them.
#[tauri::command]
pub fn prune_preview(
    state: State<'_, AppState>,
    retention_days: u32,
    max_snapshots: u32,
) -> CmdResult<prune::PruneReport> {
    let db = state.db.lock().unwrap();
    prune::preview(&db.conn, retention_days, max_snapshots, now_ms()).map_err(err)
}

#[tauri::command]
pub fn prune_now(state: State<'_, AppState>) -> CmdResult<prune::PruneReport> {
    let mut db = state.db.lock().unwrap();
    let s = settings::load(&db.conn).map_err(err)?;
    prune::prune(&mut db.conn, s.retention_days, s.max_snapshots, now_ms()).map_err(err)
}

#[tauri::command]
pub fn recently_closed(state: State<'_, AppState>) -> CmdResult<Vec<recently_closed::ClosedRow>> {
    recently_closed::list(&state.db.lock().unwrap().conn, 100).map_err(err)
}

#[tauri::command]
pub fn get_favicon(state: State<'_, AppState>, id: i64) -> CmdResult<Option<String>> {
    let db = state.db.lock().unwrap();
    snapshots::favicon_data_url(&db.conn, id).map_err(err)
}
