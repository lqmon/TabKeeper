//! Runs only the loopback server, without the GUI. Used by the end-to-end test
//! (`extension/e2e/`) and handy while working on the extension.
//!
//!     TABKEEPER_DATA_DIR=/tmp/tk cargo run --example headless_server
//!
//! Prints one JSON line `{"port":..,"pairingCode":".."}` once listening, then one JSON line per
//! server event. Use a throwaway TABKEEPER_DATA_DIR: it writes a real database there.
//!
//! Commands on stdin, one per line (the UI's buttons, for tests):
//!   restore-missing <recovery id>   reopen the missing tabs; prints {"restore": outcome}
//!   simulate                        simulate a bad restore; prints {"simulated": recovery id}

use std::sync::{Arc, Mutex};
use std::time::Duration;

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
    let db = Arc::new(Mutex::new(db));
    // Tests can shorten the waits that follow from the settle timeout (20 s in the app).
    let st = match std::env::var("TABKEEPER_SETTLE_MS").ok().and_then(|v| v.parse().ok()) {
        Some(ms) => ServerState::with(db, tabkeeper_lib::platform::current(), Duration::from_millis(ms)),
        None => ServerState::new(db),
    };
    let (listener, port) = server::bind().await.expect("bind");
    let code = st.pairing.lock().unwrap().current().code;
    println!("{}", serde_json::json!({ "port": port, "pairingCode": code }));
    let mut rx = st.events.subscribe();
    tokio::spawn(async move {
        while let Ok(e) = rx.recv().await {
            println!("{}", serde_json::to_string(&e).unwrap());
        }
    });
    let cmd_state = st.clone();
    tokio::spawn(async move {
        use tokio::io::AsyncBufReadExt;
        let mut lines = tokio::io::BufReader::new(tokio::io::stdin()).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let parts: Vec<&str> = line.split_whitespace().collect();
            match parts.as_slice() {
                ["restore-missing", id] => {
                    let req = serde_json::from_value(
                        serde_json::json!({ "what": "missing", "recoveryId": id.parse::<i64>().unwrap_or(0) }),
                    )
                    .unwrap();
                    let out = server::restore::restore(cmd_state.clone(), req).await;
                    println!(
                        "{}",
                        serde_json::json!({ "restore": out.map_err(|e| e.to_string()).ok() })
                    );
                }
                ["simulate"] => {
                    let id = server::restore::simulate_bad_restore(&cmd_state)
                        .map(|v| v.recovery.id)
                        .ok();
                    println!("{}", serde_json::json!({ "simulated": id }));
                }
                _ => eprintln!("unknown command"),
            }
        }
    });
    server::serve(st, listener).await.expect("serve");
}
