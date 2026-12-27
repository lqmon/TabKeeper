//! TabKeeper desktop core. `core`, `db`, `protocol` and `server` have no Tauri dependency and are
//! tested on their own; this file only wires them into the Tauri app.

pub mod commands;
pub mod core;
pub mod db;
pub mod island;
pub mod platform;
pub mod protocol;
pub mod server;
pub mod shell;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{Emitter, Manager};
use tokio::sync::broadcast::error::RecvError;

use db::Db;
use server::ServerState;

pub struct AppState {
    pub db: Arc<Mutex<Db>>,
    pub server: Arc<ServerState>,
    pub data_dir: PathBuf,
}

pub const PORT_FILE: &str = "port";

fn init_tracing() {
    use tracing_subscriber::EnvFilter;
    // Info level carries ids and counts only. URLs and titles may appear at trace level, which is
    // never enabled by default.
    let filter = EnvFilter::try_from_env("TABKEEPER_LOG").unwrap_or_else(|_| EnvFilter::new("info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .try_init();
}

/// Native notification for a recovery, unless turned off in settings. Never opens anything.
fn notify_if_needed(app: &tauri::AppHandle, event: &server::ServerEvent) {
    use tauri::Manager;
    use tauri_plugin_notification::NotificationExt;
    let server::ServerEvent::RecoveryAvailable {
        browser,
        source_kind,
        source_name,
        whole_project,
        tabs_before,
        tabs_now,
        missing,
        suspect,
        ..
    } = event
    else {
        return;
    };
    let enabled = app
        .state::<AppState>()
        .db
        .lock()
        .map(|db| db::settings::load(&db.conn).map(|s| s.notifications).unwrap_or(true))
        .unwrap_or(true);
    if !enabled {
        return;
    }
    let body = if *whole_project {
        server::recovery::project_message(source_name.as_deref(), *tabs_before)
    } else {
        server::recovery::message_for(
            source_kind,
            browser,
            source_name.as_deref(),
            *tabs_before,
            *tabs_now,
            *missing,
            *suspect,
        )
    };
    if let Err(e) = app.notification().builder().title("TabKeeper").body(body).show() {
        tracing::warn!(error = %e, "could not show notification");
    }
}

pub fn run() {
    init_tracing();
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        core::paths::move_old_identifier_dirs(std::path::Path::new(&home));
    }
    let data_dir = core::paths::data_dir().expect("cannot determine the data directory (HOME/APPDATA not set)");
    let db = Db::open(&data_dir).unwrap_or_else(|e| panic!("cannot open database in {}: {e}", data_dir.display()));
    tracing::info!("database opened");
    let db = Arc::new(Mutex::new(db));
    let server = ServerState::new(db.clone());

    let db_for_jobs = db.clone();
    let state = AppState {
        db,
        server: server.clone(),
        data_dir: data_dir.clone(),
    };

    let app = tauri::Builder::default()
        // Must be first: a second launch focuses the running app instead of starting another.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            shell::show_main(app)
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&[shell::TRAY, island::ISLAND])
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| shell::on_shortcut(app, shortcut, event.state()))
                .build(),
        )
        .manage(state)
        .manage(shell::Shortcuts::default())
        .on_window_event(|window, event| match event {
            // Closing the main window keeps TabKeeper running in the tray so tracking continues.
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() == shell::MAIN => {
                api.prevent_close();
                let _ = window.hide();
            }
            tauri::WindowEvent::Focused(false) if window.label() == shell::TRAY => {
                let _ = window.hide();
            }
            _ => {}
        })
        .setup(move |app| {
            shell::setup_tray(app.handle())?;
            let current = db::settings::load(&app.state::<AppState>().db.lock().unwrap().conn).unwrap_or_default();
            if let Err(e) = shell::apply_shortcuts(app.handle(), &current) {
                tracing::warn!(error = %e, "global shortcuts not registered");
            }

            let st = server.clone();
            let port_file = data_dir.join(PORT_FILE);
            tauri::async_runtime::spawn(async move {
                match server::bind().await {
                    Ok((listener, port)) => {
                        let written = std::fs::write(&port_file, port.to_string())
                            .and_then(|_| core::paths::restrict_file(&port_file));
                        if let Err(e) = written {
                            tracing::warn!(error = %e, "could not write port file");
                        }
                        if let Err(e) = server::serve(st, listener).await {
                            tracing::error!(error = %e, "loopback server stopped");
                        }
                    }
                    Err(e) => tracing::error!(error = %e, "no free port in 47653-47663"),
                }
            });

            tauri::async_runtime::spawn(core::scheduler::run(db_for_jobs.clone()));
            // "This computer": documents open in other apps, and running apps.
            tauri::async_runtime::spawn(server::local::run(server.clone()));
            // Browsers read without the extension (macOS, only those turned on in Settings).
            tauri::async_runtime::spawn(server::native::run(server.clone()));

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = island::sync(&handle) {
                    tracing::warn!(error = %e, "could not show the island");
                }
            });

            let handle = app.handle().clone();
            let mut rx = server.events.subscribe();
            tauri::async_runtime::spawn(async move {
                loop {
                    match rx.recv().await {
                        Ok(event) => {
                            notify_if_needed(&handle, &event);
                            if !matches!(event, server::ServerEvent::SnapshotStored { deduped: true, .. }) {
                                shell::refresh_tray(&handle);
                            }
                            if matches!(event, server::ServerEvent::SettingsChanged) {
                                if let Err(e) = island::sync(&handle) {
                                    tracing::warn!(error = %e, "could not change the island");
                                }
                            }
                            let _ = handle.emit("server-event", event);
                        }
                        Err(RecvError::Lagged(_)) => continue,
                        Err(RecvError::Closed) => break,
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_status,
            commands::latest_snapshot,
            commands::rotate_pairing_code,
            commands::set_paused,
            commands::get_favicon,
            commands::get_settings,
            commands::update_settings,
            commands::prune_preview,
            commands::prune_now,
            commands::recently_closed,
            commands::list_recoveries,
            commands::get_recovery,
            commands::dismiss_recovery,
            commands::dismiss_missing,
            commands::restore,
            commands::simulate_bad_restore,
            commands::timeline,
            commands::get_snapshot,
            commands::search,
            commands::set_snapshot_pinned,
            commands::set_snapshot_note,
            commands::delete_snapshot,
            commands::compare_snapshots,
            commands::get_favicons,
            commands::set_favicon_color,
            commands::snapshot_apps,
            commands::running_apps,
            commands::launch_app,
            commands::documents_access,
            commands::request_documents_access,
            commands::native_browsers,
            commands::show_main_window,
            commands::island_fit,
            commands::island_resize,
            commands::hide_tray_popover,
            commands::quit_app,
            commands::snapshot_now,
            commands::export_history,
            commands::import_history,
            commands::delete_all_data,
        ])
        .build(tauri::generate_context!())
        .expect("error while building TabKeeper");
    app.run(|_app, _event| {
        // macOS: clicking the Dock icon after the window was closed brings it back.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            shell::show_main(_app);
        }
    });
}
