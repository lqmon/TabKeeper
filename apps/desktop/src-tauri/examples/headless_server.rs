//! Runs only the loopback server, without the GUI. Used by the end-to-end test
//! (`extension/e2e/`) and handy while working on the extension.
//!
//!     TABKEEPER_DATA_DIR=/tmp/tk cargo run --example headless_server
//!
//! Prints one JSON line `{"port":..,"pairingCode":".."}` once listening, then one JSON line per
//! server event. Use a throwaway TABKEEPER_DATA_DIR: it writes a real database there.

use std::sync::{Arc, Mutex};

use tabkeeper_lib::db::Db;
use tabkeeper_lib::server::{self, ServerState};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_target(false)
        .init();
    let dir = tabkeeper_lib::core::paths::data_dir().expect("set TABKEEPER_DATA_DIR");
    let db = Db::open(&dir).expect("open database");
    let st = ServerState::new(Arc::new(Mutex::new(db)));
    let (listener, port) = server::bind().await.expect("bind");
    let code = st.pairing.lock().unwrap().current().code;
    println!("{}", serde_json::json!({ "port": port, "pairingCode": code }));
    let mut rx = st.events.subscribe();
    tokio::spawn(async move {
        while let Ok(e) = rx.recv().await {
            println!("{}", serde_json::to_string(&e).unwrap());
        }
    });
    server::serve(st, listener).await.expect("serve");
}
