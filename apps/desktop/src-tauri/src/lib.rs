//! TabKeeper desktop core. `core`, `db`, `protocol` and `server` have no Tauri dependency and are
//! tested on their own; this file only wires them into the Tauri app.

pub mod commands;
pub mod core;
pub mod db;
pub mod protocol;
pub mod server;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::Emitter;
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

pub fn run() {
    init_tracing();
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

    tauri::Builder::default()
        .manage(state)
        .setup(move |app| {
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

            let handle = app.handle().clone();
            let mut rx = server.events.subscribe();
            tauri::async_runtime::spawn(async move {
                loop {
                    match rx.recv().await {
                        Ok(event) => {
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running TabKeeper");
}
