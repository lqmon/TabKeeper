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

/// Saves validated settings. `paused` goes through `set_paused` so its event fires; shortcuts and
/// launch-at-login are applied to the OS first, so a value the OS refuses is never saved.
#[tauri::command]
pub fn update_settings(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    settings: settings::Settings,
) -> CmdResult<settings::Settings> {
    settings.validate()?;
    let old = settings::load(&state.db.lock().unwrap().conn).map_err(err)?;
    if old.shortcut_palette != settings.shortcut_palette || old.shortcut_snapshot != settings.shortcut_snapshot {
        if let Err(e) = crate::shell::apply_shortcuts(&app, &settings) {
            let _ = crate::shell::apply_shortcuts(&app, &old);
            return Err(e);
        }
    }
    if old.launch_at_login != settings.launch_at_login {
        crate::shell::apply_autostart(&app, settings.launch_at_login)?;
    }
    let paused_changed = {
        let db = state.db.lock().unwrap();
        settings::save(&db.conn, &settings).map_err(err)?;
        old.paused != settings.paused
    };
    if paused_changed {
        crate::server::set_paused(&state.server, settings.paused).map_err(err)?;
    }
    if old.native_browsers != settings.native_browsers {
        // Read newly turned-on browsers now, so macOS asks for permission while the user is
        // looking at the switch rather than up to 15 seconds later.
        let server = state.server.clone();
        tauri::async_runtime::spawn_blocking(move || crate::server::native::sample_once(&server));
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
    retention_by_source: Option<std::collections::HashMap<String, u32>>,
) -> CmdResult<prune::PruneReport> {
    let db = state.db.lock().unwrap();
    let r = crate::core::prune::Retention {
        default_days: retention_days,
        by_source: retention_by_source.unwrap_or_default(),
        max_snapshots,
    };
    prune::preview_with(&db.conn, &r, now_ms()).map_err(err)
}

#[tauri::command]
pub fn prune_now(state: State<'_, AppState>) -> CmdResult<prune::PruneReport> {
    let mut db = state.db.lock().unwrap();
    let s = settings::load(&db.conn).map_err(err)?;
    prune::prune_with(&mut db.conn, &s.retention(), now_ms()).map_err(err)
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

// ---- Recovery (Phase 3) ----

use crate::db::recovery;
use crate::server::restore::{RestoreOutcome, RestoreRequest};

#[tauri::command]
pub fn list_recoveries(state: State<'_, AppState>) -> CmdResult<Vec<recovery::RecoveryRow>> {
    recovery::list_open(&state.db.lock().unwrap().conn).map_err(err)
}

/// Live comparison for the recovery sheet; recomputed on every call so reopened tabs drop out.
#[tauri::command]
pub fn get_recovery(state: State<'_, AppState>, id: i64) -> CmdResult<Option<recovery::RecoveryView>> {
    recovery::view(&state.db.lock().unwrap().conn, id).map_err(err)
}

#[tauri::command]
pub fn dismiss_recovery(app: tauri::AppHandle, state: State<'_, AppState>, id: i64) -> CmdResult<()> {
    recovery::set_status(&state.db.lock().unwrap().conn, id, "dismissed").map_err(err)?;
    crate::shell::refresh_tray(&app);
    Ok(())
}

/// "I already have this": stop reporting this missing tab for this recovery's baseline.
#[tauri::command]
pub fn dismiss_missing(
    state: State<'_, AppState>,
    recovery_id: i64,
    tab_id: i64,
) -> CmdResult<Option<recovery::RecoveryView>> {
    let db = state.db.lock().unwrap();
    let v = recovery::view(&db.conn, recovery_id)
        .map_err(err)?
        .ok_or("recovery not found")?;
    let tab = v
        .missing
        .iter()
        .find(|t| t.id == tab_id)
        .ok_or("tab is not in the missing list")?;
    recovery::dismiss_missing(&db.conn, v.baseline.id, &tab.normalized_url).map_err(err)?;
    recovery::view(&db.conn, recovery_id).map_err(err)
}

/// Reopens tabs (only ever called from a user action in the UI).
#[tauri::command]
pub async fn restore(state: State<'_, AppState>, request: RestoreRequest) -> CmdResult<RestoreOutcome> {
    crate::server::restore::restore(state.server.clone(), request).await
}

/// Debug builds only: fake a Chrome restart that lost 4 of 7 tabs.
#[tauri::command]
pub fn simulate_bad_restore(state: State<'_, AppState>) -> CmdResult<recovery::RecoveryView> {
    if cfg!(debug_assertions) {
        crate::server::restore::simulate_bad_restore(&state.server)
    } else {
        Err("only available in debug builds".into())
    }
}

// ---- Timeline, search and editing (Phase 4) ----

use crate::db::history;

#[tauri::command]
pub fn timeline(state: State<'_, AppState>) -> CmdResult<Vec<history::TimelineEntry>> {
    history::timeline(&state.db.lock().unwrap().conn).map_err(err)
}

#[tauri::command]
pub fn get_snapshot(state: State<'_, AppState>, id: i64) -> CmdResult<Option<snapshots::SnapshotWithTabs>> {
    let db = state.db.lock().unwrap();
    let Some(snapshot) = snapshots::get(&db.conn, id).map_err(err)? else {
        return Ok(None);
    };
    let tabs = snapshots::tabs_of(&db.conn, id).map_err(err)?;
    Ok(Some(snapshots::SnapshotWithTabs { snapshot, tabs }))
}

#[tauri::command]
pub fn search(state: State<'_, AppState>, query: String, limit: Option<i64>) -> CmdResult<Vec<history::SearchHit>> {
    history::search(
        &state.db.lock().unwrap().conn,
        &query,
        limit.unwrap_or(50).clamp(1, 200),
    )
    .map_err(err)
}

#[tauri::command]
pub fn set_snapshot_pinned(state: State<'_, AppState>, id: i64, pinned: bool) -> CmdResult<()> {
    history::set_pinned(&state.db.lock().unwrap().conn, id, pinned).map_err(err)
}

#[tauri::command]
pub fn set_snapshot_note(state: State<'_, AppState>, id: i64, note: Option<String>) -> CmdResult<()> {
    history::set_note(&state.db.lock().unwrap().conn, id, note.as_deref()).map_err(err)
}

#[tauri::command]
pub fn delete_snapshot(state: State<'_, AppState>, id: i64) -> CmdResult<bool> {
    history::delete_snapshot(&state.db.lock().unwrap().conn, id).map_err(err)
}

#[tauri::command]
pub fn compare_snapshots(
    state: State<'_, AppState>,
    old_id: i64,
    new_id: i64,
) -> CmdResult<Option<history::CompareView>> {
    history::compare(&state.db.lock().unwrap().conn, old_id, new_id).map_err(err)
}

#[tauri::command]
pub fn get_favicons(state: State<'_, AppState>, ids: Vec<i64>) -> CmdResult<Vec<history::FaviconData>> {
    history::favicons(&state.db.lock().unwrap().conn, &ids).map_err(err)
}

#[tauri::command]
pub fn set_favicon_color(state: State<'_, AppState>, id: i64, color: String) -> CmdResult<()> {
    history::set_favicon_color(&state.db.lock().unwrap().conn, id, &color).map_err(err)
}

// ---- Running apps (Phase 5) ----

use crate::core::apps::RunningApp;
use crate::db::apps;

#[tauri::command]
pub fn snapshot_apps(state: State<'_, AppState>, id: i64) -> CmdResult<Vec<apps::AppEntry>> {
    apps::apps_of(&state.db.lock().unwrap().conn, id).map_err(err)
}

/// What is running right now, for "was open then, not running now".
#[tauri::command]
pub async fn running_apps(state: State<'_, AppState>) -> CmdResult<Vec<RunningApp>> {
    let st = state.server.clone();
    tokio::task::spawn_blocking(move || st.platform.running_apps())
        .await
        .map_err(err)
}

/// Whether TabKeeper can see documents open in other apps (macOS: the Accessibility permission).
#[tauri::command]
pub fn documents_access(state: State<'_, AppState>) -> crate::platform::DocumentsAccess {
    state.server.platform.documents_access()
}

/// macOS: shows the system prompt for the Accessibility permission. Grants are made by the user in
/// System Settings; TabKeeper only asks.
#[tauri::command]
pub fn request_documents_access(state: State<'_, AppState>) -> crate::platform::DocumentsAccess {
    state.server.platform.request_documents_access();
    state.server.platform.documents_access()
}

/// Browsers read without the extension: which are on and what happened on the last read.
#[tauri::command]
pub fn native_browsers(state: State<'_, AppState>) -> crate::server::native::NativeReport {
    crate::server::native::report(&state.server)
}

/// Launches an app recorded in a snapshot. Only the app starts; its documents are not restored.
#[tauri::command]
pub async fn launch_app(state: State<'_, AppState>, entry_id: i64) -> CmdResult<()> {
    let entry = apps::get(&state.db.lock().unwrap().conn, entry_id)
        .map_err(err)?
        .ok_or("app not found")?;
    let st = state.server.clone();
    let app = entry.app.clone();
    let result = tokio::task::spawn_blocking(move || st.platform.launch_app(&app))
        .await
        .map_err(err)?;
    let db = state.db.lock().unwrap();
    recovery::log_restore(
        &db.conn,
        now_ms(),
        Some(entry.snapshot_id),
        None,
        recovery::RestoreKind::App,
        result.as_ref().err().map(String::as_str),
    )
    .map_err(err)?;
    result
}

// ---- Tray and window (Phase 5) ----

#[tauri::command]
pub fn show_main_window(app: tauri::AppHandle, open: Option<crate::shell::OpenTarget>) {
    crate::shell::show_main_at(&app, open);
}

/// What the island would be on this computer, or that it can't work here.
#[tauri::command]
pub async fn island_fit(app: tauri::AppHandle) -> CmdResult<crate::island::IslandFit> {
    crate::island::fit(&app).await
}

/// Sizes the island window (logical pixels) and reports the notch, if any.
#[tauri::command]
pub async fn island_resize(app: tauri::AppHandle, width: f64, height: f64) -> CmdResult<crate::island::IslandPlace> {
    crate::island::resize(&app, width, height).await
}

#[tauri::command]
pub fn hide_tray_popover(app: tauri::AppHandle) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window(crate::shell::TRAY) {
        let _ = w.hide();
    }
}

#[tauri::command]
pub fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// Asks every connected browser extension for a snapshot now; returns how many were asked.
#[tauri::command]
pub fn snapshot_now(app: tauri::AppHandle) -> usize {
    crate::shell::snapshot_now(&app)
}

// ---- Export, import, delete all (Phase 5) ----

use crate::db::transfer;

fn pick_path(app: &tauri::AppHandle, save: bool) -> Option<std::path::PathBuf> {
    use tauri_plugin_dialog::DialogExt;
    let d = app.dialog().file().add_filter("TabKeeper export", &["json"]);
    let picked = if save {
        d.set_file_name("tabkeeper-history.json").blocking_save_file()
    } else {
        d.blocking_pick_file()
    };
    picked.and_then(|p| p.into_path().ok())
}

/// Creates the file readable only by the user from the start (no window with default permissions).
fn write_private(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path)?;
    f.write_all(data)?;
    // An existing file keeps its old mode on open; narrow it too.
    crate::core::paths::restrict_file(path)
}

/// Saves the whole history as JSON where the user chooses. Returns the snapshot count, or None if
/// the dialog was cancelled. The file is readable only by the user, like the database.
#[tauri::command]
pub async fn export_history(app: tauri::AppHandle, state: State<'_, AppState>) -> CmdResult<Option<usize>> {
    let a = app.clone();
    let Some(path) = tokio::task::spawn_blocking(move || pick_path(&a, true))
        .await
        .map_err(err)?
    else {
        return Ok(None);
    };
    let data = transfer::export(&state.db.lock().unwrap().conn).map_err(err)?;
    let n = data.snapshots.len();
    let json = serde_json::to_vec(&data).map_err(err)?;
    write_private(&path, &json).map_err(err)?;
    tracing::info!(snapshots = n, "history exported");
    Ok(Some(n))
}

#[tauri::command]
pub async fn import_history(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> CmdResult<Option<transfer::ImportReport>> {
    let a = app.clone();
    let Some(path) = tokio::task::spawn_blocking(move || pick_path(&a, false))
        .await
        .map_err(err)?
    else {
        return Ok(None);
    };
    let json = transfer::read_export_file(&path)?;
    let report = transfer::import(&mut state.db.lock().unwrap().conn, &json).map_err(err)?;
    tracing::info!(
        added = report.snapshots_added,
        skipped = report.snapshots_skipped,
        "history imported"
    );
    let _ = state.server.events.send(ServerEvent::SettingsChanged);
    Ok(Some(report))
}

/// Deletes the database, its journal files and the favicon cache, forgets paired browsers and
/// resets settings. `confirm` must be "delete" so a stray call cannot do it.
#[tauri::command]
pub fn delete_all_data(app: tauri::AppHandle, state: State<'_, AppState>, confirm: String) -> CmdResult<()> {
    if confirm != "delete" {
        return Err("not confirmed".into());
    }
    // Paired extensions' tokens are gone with the database: drop their live channels too.
    state.server.ws.lock().unwrap().clear();
    state.server.settles.lock().unwrap().clear();
    state.db.lock().unwrap().wipe().map_err(err)?;
    state.server.pairing.lock().unwrap().rotate();
    let defaults = settings::Settings::default();
    let _ = crate::shell::apply_shortcuts(&app, &defaults);
    let _ = crate::shell::apply_autostart(&app, false);
    crate::shell::refresh_tray(&app);
    tracing::info!("all data deleted");
    let _ = state.server.events.send(ServerEvent::SettingsChanged);
    Ok(())
}
