//! End-to-end recovery over a real loopback socket: a fake extension sends 7 tabs, the browser
//! "restarts" with 3, and the app must report exactly the 4 missing ones, leave the 7-tab
//! snapshot untouched, and reopen them through the OS fallback or the extension's WebSocket.

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tabkeeper_lib::db::{recovery, snapshots, Db};
use tabkeeper_lib::platform::Platform;
use tabkeeper_lib::protocol::Browser;
use tabkeeper_lib::server::restore::{restore, RestoreRequest};
use tabkeeper_lib::server::{self, ServerEvent, ServerState};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

const ORIGIN: &str = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const CLIENT: &str = "client-flow-test";
const SEVEN: [&str; 7] = [
    "https://mail.example.com/inbox",
    "https://github.com/tauri-apps/tauri",
    "https://docs.rs/rusqlite/",
    "https://news.ycombinator.com/",
    "https://en.wikipedia.org/wiki/Time_machine",
    "https://example.org/recipes/soup?utm_source=x",
    "https://example.org/recipes/soup",
];

type Launches = Arc<Mutex<Vec<(Browser, Vec<String>)>>>;

#[derive(Default, Clone)]
struct FakePlatform(Launches);
impl Platform for FakePlatform {
    fn open_urls(&self, b: Browser, urls: &[String]) -> Result<(), String> {
        self.0.lock().unwrap().push((b, urls.to_vec()));
        Ok(())
    }
}

struct App {
    st: Arc<ServerState>,
    addr: SocketAddr,
    opened: FakePlatform,
}

async fn start() -> App {
    let opened = FakePlatform::default();
    let db = Arc::new(Mutex::new(Db::open_in_memory().unwrap()));
    let st = ServerState::with(db, Box::new(opened.clone()), Duration::from_millis(1500));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let addr = listener.local_addr().unwrap();
    st.port.store(addr.port(), std::sync::atomic::Ordering::Relaxed);
    tokio::spawn(server::serve(st.clone(), listener));
    App { st, addr, opened }
}

/// Minimal HTTP/1.1 client, so the test talks to the server exactly like a browser would.
async fn http(addr: SocketAddr, method: &str, path: &str, token: Option<&str>, body: Option<&Value>) -> (u16, Value) {
    let mut s = TcpStream::connect(addr).await.unwrap();
    let body = body.map(|b| b.to_string()).unwrap_or_default();
    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nOrigin: {ORIGIN}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
        addr.port(),
        body.len()
    );
    if let Some(t) = token {
        req.push_str(&format!("x-tabkeeper-token: {t}\r\n"));
    }
    req.push_str("\r\n");
    req.push_str(&body);
    s.write_all(req.as_bytes()).await.unwrap();
    let mut out = String::new();
    s.read_to_string(&mut out).await.unwrap();
    let status: u16 = out[9..12].parse().unwrap();
    let json = out
        .split("\r\n\r\n")
        .nth(1)
        .and_then(|b| serde_json::from_str(b).ok())
        .unwrap_or(Value::Null);
    (status, json)
}

async fn pair(app: &App) -> String {
    let code = app.st.pairing.lock().unwrap().current().code;
    let (s, v) = http(
        app.addr,
        "POST",
        "/v1/pair",
        None,
        Some(&json!({
            "code": code, "clientId": CLIENT, "browser": "chrome", "extensionVersion": "0.1.0"
        })),
    )
    .await;
    assert_eq!(s, 200, "{v}");
    v["token"].as_str().unwrap().to_string()
}

fn snapshot(session: &str, at: i64, urls: &[&str]) -> Value {
    json!({
        "protocol": 1, "clientId": CLIENT, "browser": "chrome", "browserSessionId": session,
        "trigger": "change", "capturedAt": at, "buffered": false, "closing": false,
        "windows": [{ "id": 1, "order": 0, "focused": true, "incognito": false }],
        "tabs": urls.iter().enumerate().map(|(i, u)| json!({
            "windowId": 1, "index": i, "url": u, "title": u, "active": i == 0, "pinned": i == 0,
            "discarded": false, "status": "complete", "broken": false
        })).collect::<Vec<_>>()
    })
}

async fn send(app: &App, token: &str, body: &Value) {
    let (s, v) = http(app.addr, "POST", "/v1/snapshot", Some(token), Some(body)).await;
    assert_eq!(s, 200, "{v}");
}

async fn wait_recovery(rx: &mut tokio::sync::broadcast::Receiver<ServerEvent>) -> i64 {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let e = tokio::time::timeout_at(deadline, rx.recv())
            .await
            .expect("no recovery event")
            .unwrap();
        if let ServerEvent::RecoveryAvailable {
            recovery_id,
            missing,
            tabs_before,
            tabs_now,
            ..
        } = e
        {
            assert_eq!((missing, tabs_before, tabs_now), (4, 7, 3));
            return recovery_id;
        }
    }
}

/// 7 tabs, browser restart, 3 tabs back. Returns (recovery id, 7-tab snapshot id).
async fn seven_to_three(app: &App, token: &str, settle_by_repeat: bool) -> (i64, i64) {
    let mut rx = app.st.events.subscribe();
    let now = 1_763_800_000_000;
    send(app, token, &snapshot("sess-before-001", now, &SEVEN)).await;
    let three = snapshot("sess-after-0001", now + 60_000, &[SEVEN[0], SEVEN[3], SEVEN[6]]);
    send(app, token, &three).await;
    if settle_by_repeat {
        send(app, token, &three).await; // two identical snapshots: settled
    }
    let id = wait_recovery(&mut rx).await;
    let seven_id = app
        .st
        .db
        .lock()
        .unwrap()
        .conn
        .query_row(
            "SELECT id FROM snapshot WHERE browser_session_id = 'sess-before-001'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    (id, seven_id)
}

#[tokio::test]
async fn seven_tabs_three_back_reports_exactly_four_missing() {
    let app = start().await;
    let token = pair(&app).await;
    let (rid, seven_id) = seven_to_three(&app, &token, true).await;

    let v = recovery::view(&app.st.db.lock().unwrap().conn, rid).unwrap().unwrap();
    let missing: Vec<&str> = v.missing.iter().map(|t| t.url.as_str()).collect();
    // The two soup URLs differ only by a tracking param; the plain one came back, so the copy
    // with the tracking param is the missing one.
    assert_eq!(missing, [SEVEN[1], SEVEN[2], SEVEN[4], SEVEN[5]]);
    assert_eq!(v.baseline.id, seven_id);

    // The 7-tab snapshot is untouched: still pre-close, still 7 tabs, URLs stored as sent.
    let db = app.st.db.lock().unwrap();
    let s = snapshots::get(&db.conn, seven_id).unwrap().unwrap();
    assert!(s.is_pre_close);
    let urls: Vec<String> = snapshots::tabs_of(&db.conn, seven_id)
        .unwrap()
        .into_iter()
        .map(|t| t.url)
        .collect();
    assert_eq!(urls, SEVEN);
}

#[tokio::test]
async fn settle_timeout_triggers_evaluation_without_a_repeat() {
    let app = start().await;
    let token = pair(&app).await;
    let started = std::time::Instant::now();
    seven_to_three(&app, &token, false).await;
    assert!(
        started.elapsed() >= Duration::from_millis(1400),
        "evaluated before the settle timeout"
    );
}

#[tokio::test]
async fn reopen_missing_falls_back_to_the_os_without_extension() {
    let app = start().await;
    let token = pair(&app).await;
    let (rid, _) = seven_to_three(&app, &token, true).await;
    let req: RestoreRequest = serde_json::from_value(json!({ "what": "missing", "recoveryId": rid })).unwrap();
    let out = restore(app.st.clone(), req).await.unwrap();
    assert_eq!(out.via, "system");
    assert_eq!(out.opened.len(), 4);
    let calls = app.opened.0.lock().unwrap().clone();
    assert_eq!(
        calls,
        vec![(
            Browser::Chrome,
            vec![SEVEN[1].into(), SEVEN[2].into(), SEVEN[4].into(), SEVEN[5].into()]
        )]
    );
    let n: i64 = app
        .st
        .db
        .lock()
        .unwrap()
        .conn
        .query_row(
            "SELECT count(*) FROM restore_event WHERE kind = 'missing' AND result = 'opened'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 4);
}

#[tokio::test]
async fn reopen_through_the_extension_websocket() {
    let app = start().await;
    let token = pair(&app).await;
    let (rid, _) = seven_to_three(&app, &token, true).await;

    let mut req = format!("ws://127.0.0.1:{}/v1/ws", app.addr.port())
        .into_client_request()
        .unwrap();
    req.headers_mut().insert("Origin", ORIGIN.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
    ws.send(Message::Text(
        json!({ "type": "auth", "token": token }).to_string().into(),
    ))
    .await
    .unwrap();
    let ready: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(ready, json!({ "type": "ready" }));

    // Fake extension: open everything except the Wikipedia tab, which "fails".
    let ext = tokio::spawn(async move {
        loop {
            let msg = ws.next().await.unwrap().unwrap();
            let m: Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
            if m["type"] != "reopen" {
                continue;
            }
            let tabs = m["tabs"].as_array().unwrap().clone();
            let results: Vec<Value> = tabs
                .iter()
                .map(|t| {
                    let url = t["url"].as_str().unwrap();
                    if url.contains("wikipedia") {
                        json!({ "url": url, "ok": false, "error": "Tabs cannot be edited right now" })
                    } else {
                        json!({ "url": url, "ok": true })
                    }
                })
                .collect();
            ws.send(Message::Text(
                json!({ "type": "result", "commandId": m["commandId"], "results": results })
                    .to_string()
                    .into(),
            ))
            .await
            .unwrap();
            return (tabs, m["newWindow"].clone());
        }
    });

    let req: RestoreRequest =
        serde_json::from_value(json!({ "what": "missing", "recoveryId": rid, "newWindow": true })).unwrap();
    let out = restore(app.st.clone(), req).await.unwrap();
    let (sent_tabs, new_window) = ext.await.unwrap();
    assert_eq!(out.via, "extension");
    assert_eq!(out.opened.len(), 3);
    assert_eq!(out.failed.len(), 1);
    assert!(out.failed[0].url.contains("wikipedia"));
    assert_eq!(sent_tabs.len(), 4);
    assert_eq!(new_window, json!(true));
    assert!(
        app.opened.0.lock().unwrap().is_empty(),
        "no OS fallback when the extension answered"
    );
}

/// Connects as the extension, answers one reopen command with "ok" for every tab, and returns it.
async fn fake_extension(app: &App, token: &str) -> tokio::task::JoinHandle<Value> {
    let mut req = format!("ws://127.0.0.1:{}/v1/ws", app.addr.port())
        .into_client_request()
        .unwrap();
    req.headers_mut().insert("Origin", ORIGIN.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
    let auth = json!({ "type": "auth", "token": token }).to_string();
    ws.send(Message::Text(auth.into())).await.unwrap();
    ws.next().await.unwrap().unwrap(); // ready
    tokio::spawn(async move {
        loop {
            let m: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
            if m["type"] != "reopen" {
                continue;
            }
            let results: Vec<Value> = m["tabs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| json!({ "url": t["url"], "ok": true }))
                .collect();
            let done = json!({ "type": "result", "commandId": m["commandId"], "results": results }).to_string();
            ws.send(Message::Text(done.into())).await.unwrap();
            return m;
        }
    })
}

#[tokio::test]
async fn missing_tabs_go_back_to_their_own_windows() {
    let app = start().await;
    let token = pair(&app).await;
    let mut rx = app.st.events.subscribe();
    let bounds = |left: i32| json!({ "left": left, "top": 25, "width": 720, "height": 875 });
    // (window, address) pairs; windows are listed by id with their left edge.
    let snap = |session: &str, at: i64, windows: &[(i64, i32)], tabs: &[(i64, &str)]| {
        let mut s = snapshot(session, at, &tabs.iter().map(|t| t.1).collect::<Vec<_>>());
        s["windows"] = windows
            .iter()
            .enumerate()
            .map(|(i, (id, left))| {
                json!({ "id": id, "order": i, "focused": i == 0, "incognito": false, "bounds": bounds(*left) })
            })
            .collect();
        for (i, (w, _)) in tabs.iter().enumerate() {
            s["tabs"][i]["windowId"] = json!(w);
        }
        s
    };
    let [a, b, c, d, e, f, g] = SEVEN;
    let now = 1_763_800_000_000;
    let before = [(1, a), (1, b), (2, c), (2, d), (2, e), (3, f), (3, g)];
    send(
        &app,
        &token,
        &snap("sess-before-001", now, &[(1, 0), (2, 0), (3, 1440)], &before),
    )
    .await;
    // The second window is dragged next to the first: same tabs, so the same snapshot, new place.
    send(
        &app,
        &token,
        &snap("sess-before-001", now + 1, &[(1, 0), (2, 720), (3, 1440)], &before),
    )
    .await;
    // The third window is lost, and the other two come back in the other order with new ids.
    let after = snap(
        "sess-after-0001",
        now + 60_000,
        &[(82, 720), (81, 0)],
        &[(82, d), (82, e), (81, a)],
    );
    send(&app, &token, &after).await;
    send(&app, &token, &after).await;
    let rid = wait_recovery(&mut rx).await;

    let ext = fake_extension(&app, &token).await;
    let req: RestoreRequest = serde_json::from_value(json!({ "what": "missing", "recoveryId": rid })).unwrap();
    restore(app.st.clone(), req).await.unwrap();
    let m = ext.await.unwrap();
    assert_eq!(m["newWindow"], json!(true), "the lost window gets its own again");
    let got: Vec<Value> = m["tabs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| json!([t["url"], t["windowId"], t["bounds"]["left"]]))
        .collect();
    let lost = Value::Null;
    assert_eq!(
        got,
        [
            json!([b, 81, 0]),
            json!([c, 82, 720]),
            json!([f, lost, 1440]),
            json!([g, lost, 1440])
        ]
    );
}

#[tokio::test]
async fn a_recently_closed_tab_reopens_only_if_the_browser_listed_it() {
    use tabkeeper_lib::server::restore::reopen_closed;
    let app = start().await;
    let token = pair(&app).await;
    let mut s = snapshot("sess-before-001", 1_763_800_000_000, &SEVEN);
    s["recentlyClosed"] = json!([
        { "url": "https://closed.example/", "title": "Closed", "closedAt": 1 },
        { "url": "file:///etc/hosts", "title": "hosts", "closedAt": 1 },
    ]);
    send(&app, &token, &s).await;
    let reopen = |url: &str| reopen_closed(app.st.clone(), CLIENT.into(), url.into());

    // Without the extension the OS opens it, web pages only.
    reopen("https://closed.example/").await.unwrap();
    assert_eq!(
        *app.opened.0.lock().unwrap(),
        [(Browser::Chrome, vec!["https://closed.example/".to_string()])]
    );
    assert!(reopen("https://never-closed.example/").await.is_err());
    assert!(reopen("file:///etc/hosts").await.is_err());

    let ext = fake_extension(&app, &token).await;
    reopen("https://closed.example/").await.unwrap();
    let m = ext.await.unwrap();
    assert_eq!(m["tabs"][0]["url"], "https://closed.example/");
    assert_eq!(m["newWindow"], json!(false));
    assert_eq!(
        app.opened.0.lock().unwrap().len(),
        1,
        "the extension did it, not the OS"
    );
}

#[tokio::test]
async fn websocket_rejects_bad_token_and_bad_origin() {
    let app = start().await;
    let _ = pair(&app).await;
    let mut req = format!("ws://127.0.0.1:{}/v1/ws", app.addr.port())
        .into_client_request()
        .unwrap();
    req.headers_mut().insert("Origin", ORIGIN.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
    ws.send(Message::Text(
        json!({ "type": "auth", "token": "0".repeat(64) }).to_string().into(),
    ))
    .await
    .unwrap();
    // Server closes without "ready".
    let next = ws.next().await;
    assert!(!matches!(next, Some(Ok(Message::Text(_)))), "{next:?}");
    assert!(app.st.ws.lock().unwrap().is_empty());

    let mut req = format!("ws://127.0.0.1:{}/v1/ws", app.addr.port())
        .into_client_request()
        .unwrap();
    req.headers_mut()
        .insert("Origin", "https://evil.example".parse().unwrap());
    assert!(tokio_tungstenite::connect_async(req).await.is_err());
}

#[tokio::test]
async fn whole_snapshot_restore_skips_open_tabs_unless_asked() {
    let app = start().await;
    let token = pair(&app).await;
    let (_, seven_id) = seven_to_three(&app, &token, true).await;
    let req: RestoreRequest = serde_json::from_value(json!({ "what": "snapshot", "snapshotId": seven_id })).unwrap();
    let out = restore(app.st.clone(), req).await.unwrap();
    assert_eq!((out.opened.len(), out.skipped.len()), (4, 3));
    let req: RestoreRequest =
        serde_json::from_value(json!({ "what": "snapshot", "snapshotId": seven_id, "openAnyway": true })).unwrap();
    let out = restore(app.st.clone(), req).await.unwrap();
    assert_eq!((out.opened.len(), out.skipped.len()), (7, 0));
}

#[tokio::test]
async fn simulate_bad_restore_and_simulated_reopen() {
    let app = start().await;
    let v = server::restore::simulate_bad_restore(&app.st).unwrap();
    assert_eq!(v.missing.len(), 4);
    assert_eq!(v.suspect.len(), 1);
    let req: RestoreRequest =
        serde_json::from_value(json!({ "what": "missing", "recoveryId": v.recovery.id })).unwrap();
    let out = restore(app.st.clone(), req).await.unwrap();
    assert_eq!(out.via, "simulated");
    assert_eq!(out.opened.len(), 4);
    let after = recovery::view(&app.st.db.lock().unwrap().conn, v.recovery.id)
        .unwrap()
        .unwrap();
    assert!(after.missing.is_empty());
    assert!(
        app.opened.0.lock().unwrap().is_empty(),
        "simulation never opens a real browser"
    );
}

#[tokio::test]
async fn simulating_twice_gives_a_fresh_recovery_each_time() {
    let app = start().await;
    for _ in 0..2 {
        let v = server::restore::simulate_bad_restore(&app.st).unwrap();
        let req: RestoreRequest =
            serde_json::from_value(json!({ "what": "missing", "recoveryId": v.recovery.id })).unwrap();
        assert_eq!(restore(app.st.clone(), req).await.unwrap().opened.len(), 4);
    }
}

#[tokio::test]
async fn snapshot_now_reaches_connected_extensions() {
    let app = start().await;
    let token = pair(&app).await;
    assert_eq!(server::ws::request_snapshots(&app.st), 0, "nobody connected yet");
    let mut req = format!("ws://127.0.0.1:{}/v1/ws", app.addr.port())
        .into_client_request()
        .unwrap();
    req.headers_mut().insert("Origin", ORIGIN.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(req).await.unwrap();
    ws.send(Message::Text(
        json!({ "type": "auth", "token": token }).to_string().into(),
    ))
    .await
    .unwrap();
    let _ready = ws.next().await.unwrap().unwrap();
    assert_eq!(server::ws::request_snapshots(&app.st), 1);
    let m: Value = serde_json::from_str(ws.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(m, json!({ "type": "snapshotNow" }));
}
