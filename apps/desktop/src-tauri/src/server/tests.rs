//! Protocol validation tests: everything that should be rejected is, with the right error code.

use super::*;
use axum::http::Request as HttpRequest;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;

const PORT: u16 = 47653;
const ORIGIN: &str = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

fn state() -> Arc<ServerState> {
    let st = ServerState::new(Arc::new(Mutex::new(Db::open_in_memory().unwrap())));
    st.port.store(PORT, Ordering::Relaxed);
    st
}

struct Req {
    method: Method,
    path: &'static str,
    body: Vec<u8>,
    headers: Vec<(&'static str, String)>,
}

impl Req {
    fn get(path: &'static str) -> Req {
        Req {
            method: Method::GET,
            path,
            body: vec![],
            headers: default_headers(),
        }
    }
    fn post(path: &'static str, body: &Value) -> Req {
        Req {
            method: Method::POST,
            path,
            body: serde_json::to_vec(body).unwrap(),
            headers: default_headers(),
        }
    }
    fn raw(mut self, body: &[u8]) -> Req {
        self.body = body.to_vec();
        self
    }
    fn header(mut self, k: &'static str, v: &str) -> Req {
        self.headers.retain(|(hk, _)| *hk != k);
        self.headers.push((k, v.to_string()));
        self
    }
    fn without(mut self, k: &'static str) -> Req {
        self.headers.retain(|(hk, _)| *hk != k);
        self
    }
    fn token(self, t: &str) -> Req {
        self.header("x-tabkeeper-token", t)
    }
}

fn default_headers() -> Vec<(&'static str, String)> {
    vec![
        ("host", format!("127.0.0.1:{PORT}")),
        ("origin", ORIGIN.to_string()),
        ("content-type", "application/json".to_string()),
    ]
}

async fn send(st: &Arc<ServerState>, r: Req) -> (StatusCode, Value, HeaderMap) {
    let mut b = HttpRequest::builder().method(r.method).uri(r.path);
    for (k, v) in r.headers {
        b = b.header(k, v);
    }
    let resp = router(st.clone())
        .oneshot(b.body(Body::from(r.body)).unwrap())
        .await
        .unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let v = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap()
    };
    (status, v, headers)
}

fn pair_body(code: &str) -> Value {
    json!({ "code": code, "clientId": "client-test-1", "browser": "chrome", "extensionVersion": "0.1.0" })
}

async fn paired(st: &Arc<ServerState>) -> String {
    let code = st.pairing.lock().unwrap().current().code;
    let (s, v, _) = send(st, Req::post("/v1/pair", &pair_body(&code))).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    v["token"].as_str().unwrap().to_string()
}

fn snapshot_body(session: &str, urls: &[&str]) -> Value {
    serde_json::to_value(crate::db::snapshots::tests::push(session, 1000, urls)).unwrap()
}

#[tokio::test]
async fn hello_works_with_extension_origin_and_sets_cors() {
    let st = state();
    let (s, v, h) = send(&st, Req::get("/v1/hello")).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v["app"], "tabkeeper");
    assert_eq!(h.get("access-control-allow-origin").unwrap(), ORIGIN);
}

#[tokio::test]
async fn hello_proves_identity_with_the_key_given_at_pairing() {
    let st = state();
    let (_, plain, _) = send(&st, Req::get("/v1/hello")).await;
    assert!(plain.get("proof").is_none(), "no nonce, no proof");
    let code = st.pairing.lock().unwrap().current().code;
    let (_, paired, _) = send(&st, Req::post("/v1/pair", &pair_body(&code))).await;
    let key_hex = paired["serverKey"].as_str().unwrap().to_string();
    assert_eq!(key_hex.len(), 64);
    let nonce = "0123456789abcdef0123456789abcdef";
    let mut r = Req::get("/v1/hello");
    r.path = "/v1/hello?nonce=0123456789abcdef0123456789abcdef";
    let (s, v, _) = send(&st, r).await;
    assert_eq!(s, StatusCode::OK);
    let key: Vec<u8> = (0..64)
        .step_by(2)
        .map(|i| u8::from_str_radix(&key_hex[i..i + 2], 16).unwrap())
        .collect();
    let expected = crate::core::hash::to_hex(&crate::core::hash::hmac_sha256(
        &key,
        format!("tabkeeper-hello:{nonce}").as_bytes(),
    ));
    assert_eq!(v["proof"], expected);
    // Bad nonces are ignored rather than echoed into the HMAC.
    let mut r = Req::get("/v1/hello");
    r.path = "/v1/hello?nonce=ZZZ";
    assert!(send(&st, r).await.1.get("proof").is_none());
}

#[tokio::test]
async fn firefox_origin_accepted() {
    let st = state();
    let (s, _, _) = send(
        &st,
        Req::get("/v1/hello").header("origin", "moz-extension://1b2c3d4e-0000-4a4a-9b9b-123456789abc"),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
}

#[tokio::test]
async fn bad_origins_rejected() {
    let st = state();
    for o in [
        "https://evil.example",
        "http://127.0.0.1:47653",
        "null",
        "chrome-extension://",
        "chrome-extension://abc/../x",
        "file://",
    ] {
        let (s, v, h) = send(&st, Req::get("/v1/hello").header("origin", o)).await;
        assert_eq!(s, StatusCode::FORBIDDEN, "{o}");
        assert_eq!(v["error"], "forbidden_origin");
        assert!(h.get("access-control-allow-origin").is_none());
    }
    // Bad origins are rejected on POST too, before auth or body parsing.
    let (s, v, _) = send(
        &st,
        Req::post("/v1/pair", &pair_body("AAAAAA")).header("origin", "https://evil.example"),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    assert_eq!(v["error"], "forbidden_origin");
}

#[tokio::test]
async fn missing_origin_allowed_for_get_only() {
    // Chrome omits Origin on extension GETs (see guard()); the token still protects /v1/status.
    let st = state();
    let (s, _, h) = send(&st, Req::get("/v1/hello").without("origin")).await;
    assert_eq!(s, StatusCode::OK);
    assert!(h.get("access-control-allow-origin").is_none());
    let (s, v, _) = send(&st, Req::get("/v1/status").without("origin")).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    assert_eq!(v["error"], "unauthorized");
    for path in ["/v1/pair", "/v1/snapshot"] {
        let mut r = Req::post("/v1/pair", &pair_body("AAAAAA")).without("origin");
        r.path = path;
        let (s, v, _) = send(&st, r).await;
        assert_eq!(s, StatusCode::FORBIDDEN, "{path}");
        assert_eq!(v["error"], "forbidden_origin");
    }
}

#[tokio::test]
async fn non_loopback_host_rejected() {
    // A web page that rebinds evil.example to 127.0.0.1 still sends Host: evil.example.
    let st = state();
    for h in ["evil.example:47653", "127.0.0.1:1", "0.0.0.0:47653"] {
        let (s, v, _) = send(&st, Req::get("/v1/hello").header("host", h)).await;
        assert_eq!(s, StatusCode::FORBIDDEN, "{h}");
        assert_eq!(v["error"], "forbidden_host");
    }
    let (s, _, _) = send(&st, Req::get("/v1/hello").header("host", "localhost:47653")).await;
    assert_eq!(s, StatusCode::OK);
}

#[tokio::test]
async fn preflight_answered() {
    let st = state();
    let mut r = Req::get("/v1/snapshot");
    r.method = Method::OPTIONS;
    let (s, _, h) = send(&st, r).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert!(h
        .get("access-control-allow-headers")
        .unwrap()
        .to_str()
        .unwrap()
        .contains("x-tabkeeper-token"));
}

#[tokio::test]
async fn pairing_flow_issues_working_token() {
    let st = state();
    let token = paired(&st).await;
    let (s, v, _) = send(&st, Req::get("/v1/status").token(&token)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(
        v,
        json!({ "paused": false, "clientId": "client-test-1", "includeInternalPages": false, "includePrivateWindows": false, "heartbeatSeconds": 60 })
    );
    // The token itself is not stored.
    let stored: String = st
        .db
        .lock()
        .unwrap()
        .conn
        .query_row("SELECT token_hash FROM client", [], |r| r.get(0))
        .unwrap();
    assert_ne!(stored, token);
    assert_eq!(stored, sha256_hex(token.as_bytes()));
}

#[tokio::test]
async fn wrong_pairing_code_rejected_and_code_is_single_use() {
    let st = state();
    let (s, v, _) = send(&st, Req::post("/v1/pair", &pair_body("ZZZZZZ"))).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    assert_eq!(v["error"], "bad_pairing_code");

    let code = st.pairing.lock().unwrap().current().code;
    assert_eq!(
        send(&st, Req::post("/v1/pair", &pair_body(&code))).await.0,
        StatusCode::OK
    );
    assert_eq!(
        send(&st, Req::post("/v1/pair", &pair_body(&code))).await.0,
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn pairing_is_rate_limited() {
    let st = state();
    let mut limited = false;
    for _ in 0..10 {
        let (s, _, _) = send(&st, Req::post("/v1/pair", &pair_body("ZZZZZZ"))).await;
        if s == StatusCode::TOO_MANY_REQUESTS {
            limited = true;
            break;
        }
    }
    assert!(limited);
}

#[tokio::test]
async fn missing_or_wrong_token_rejected() {
    let st = state();
    let _ = paired(&st).await;
    let body = snapshot_body("sess-aaaa1111", &["https://a.com"]);
    for t in [None, Some("short"), Some(&*"0".repeat(64))] {
        let mut r = Req::post("/v1/snapshot", &body);
        if let Some(t) = t {
            r = r.token(t);
        }
        let (s, v, _) = send(&st, r).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED, "{t:?}");
        assert_eq!(v["error"], "unauthorized");
    }
    let n: i64 = st
        .db
        .lock()
        .unwrap()
        .conn
        .query_row("SELECT count(*) FROM snapshot", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn token_cannot_write_for_another_client() {
    let st = state();
    let token = paired(&st).await;
    let mut body = snapshot_body("sess-aaaa1111", &["https://a.com"]);
    body["clientId"] = json!("client-someone-else");
    let (s, _, _) = send(&st, Req::post("/v1/snapshot", &body).token(&token)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn malformed_json_rejected() {
    let st = state();
    let token = paired(&st).await;
    for raw in [&b"{not json"[..], b"", b"[]", b"{\"protocol\":1}", b"null"] {
        let (s, v, _) = send(&st, Req::post("/v1/snapshot", &json!({})).raw(raw).token(&token)).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{}", String::from_utf8_lossy(raw));
        assert_eq!(v["error"], "bad_request");
    }
}

#[tokio::test]
async fn schema_violations_rejected() {
    let st = state();
    let token = paired(&st).await;
    let mut unknown = snapshot_body("sess-aaaa1111", &["https://a.com"]);
    unknown["surprise"] = json!(1);
    let mut proto = snapshot_body("sess-aaaa1111", &["https://a.com"]);
    proto["protocol"] = json!(2);
    let mut session = snapshot_body("sess-aaaa1111", &["https://a.com"]);
    session["browserSessionId"] = json!("../../etc");
    for body in [unknown, proto, session] {
        let (s, _, _) = send(&st, Req::post("/v1/snapshot", &body).token(&token)).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }
}

#[tokio::test]
async fn oversized_body_rejected() {
    let st = state();
    let token = paired(&st).await;
    let big = vec![b' '; MAX_BODY_BYTES + 1];
    let (s, v, _) = send(&st, Req::post("/v1/snapshot", &json!({})).raw(&big).token(&token)).await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(v["error"], "too_large");
    // A lying Content-Length is caught up front too.
    let (s, _, _) = send(
        &st,
        Req::post("/v1/snapshot", &json!({}))
            .header("content-length", "999999999")
            .token(&token),
    )
    .await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn too_many_tabs_rejected() {
    let st = state();
    let token = paired(&st).await;
    let urls: Vec<String> = (0..=MAX_TABS_PER_SNAPSHOT)
        .map(|i| format!("https://a.com/{i}"))
        .collect();
    let refs: Vec<&str> = urls.iter().map(|s| s.as_str()).collect();
    let (s, v, _) = send(
        &st,
        Req::post("/v1/snapshot", &snapshot_body("sess-aaaa1111", &refs)).token(&token),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert!(v["detail"].as_str().unwrap().contains("tabs"));
}

#[tokio::test]
async fn snapshot_stored_then_deduped_and_event_emitted() {
    let st = state();
    let token = paired(&st).await;
    let mut rx = st.events.subscribe();
    let body = snapshot_body("sess-aaaa1111", &["https://a.com", "https://b.com"]);
    let (s, v, _) = send(&st, Req::post("/v1/snapshot", &body).token(&token)).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert_eq!(v["deduped"], false);
    let id = v["snapshotId"].as_i64().unwrap();
    let (_, v2, _) = send(&st, Req::post("/v1/snapshot", &body).token(&token)).await;
    assert_eq!(v2["deduped"], true);
    assert_eq!(v2["snapshotId"].as_i64().unwrap(), id);
    match rx.recv().await.unwrap() {
        ServerEvent::SnapshotStored {
            snapshot_id, tab_count, ..
        } => {
            assert_eq!((snapshot_id, tab_count), (id, 2));
        }
        e => panic!("unexpected {e:?}"),
    }
}

#[tokio::test]
async fn pause_from_extension_is_shared_and_announced() {
    let st = state();
    let token = paired(&st).await;
    let mut rx = st.events.subscribe();
    let (s, v, _) = send(&st, Req::post("/v1/pause", &json!({ "paused": true })).token(&token)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v["paused"], true);
    assert!(matches!(
        rx.recv().await.unwrap(),
        ServerEvent::PausedChanged { paused: true }
    ));
    let (_, v, _) = send(&st, Req::get("/v1/status").token(&token)).await;
    assert_eq!(v["paused"], true);
    let body = snapshot_body("sess-aaaa1111", &["https://a.com"]);
    let (_, v, _) = send(&st, Req::post("/v1/snapshot", &body).token(&token)).await;
    assert_eq!(v["paused"], true);
    // Unauthenticated pause is refused.
    let (s, _, _) = send(&st, Req::post("/v1/pause", &json!({ "paused": false }))).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _, _) = send(&st, Req::post("/v1/pause", &json!({ "paused": "no" })).token(&token)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn excluded_sites_and_private_windows_never_reach_disk() {
    let st = state();
    let token = paired(&st).await;
    {
        let db = st.db.lock().unwrap();
        let s = settings::Settings {
            excluded_patterns: vec!["bank.com".into(), "re:token=".into()],
            ..Default::default()
        };
        settings::save(&db.conn, &s).unwrap();
    }
    let mut body = snapshot_body(
        "sess-aaaa1111",
        &[
            "https://www.bank.com/acct",
            "https://ok.com/cb?token=1",
            "https://news.com/",
        ],
    );
    body["windows"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "id": 2, "order": 1, "focused": false, "incognito": true }));
    let mut private_tab = body["tabs"][0].clone();
    private_tab["windowId"] = json!(2);
    private_tab["url"] = json!("https://private.example/");
    body["tabs"].as_array_mut().unwrap().push(private_tab);
    body["recentlyClosed"] = json!([{ "url": "https://bank.com/x", "title": "x", "closedAt": 1 }]);
    let (s, v, _) = send(&st, Req::post("/v1/snapshot", &body).token(&token)).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let db = st.db.lock().unwrap();
    let urls: Vec<String> = db
        .conn
        .prepare("SELECT url FROM tab UNION ALL SELECT url FROM recently_closed")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    assert_eq!(urls, vec!["https://news.com/".to_string()]);
}

#[tokio::test]
async fn paused_snapshots_are_not_stored() {
    let st = state();
    let token = paired(&st).await;
    {
        let db = st.db.lock().unwrap();
        settings::save(
            &db.conn,
            &settings::Settings {
                paused: true,
                ..Default::default()
            },
        )
        .unwrap();
    }
    let (s, v, _) = send(
        &st,
        Req::post("/v1/snapshot", &snapshot_body("sess-aaaa1111", &["https://a.com"])).token(&token),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v, json!({ "snapshotId": null, "deduped": false, "paused": true }));
    let n: i64 = st
        .db
        .lock()
        .unwrap()
        .conn
        .query_row("SELECT count(*) FROM snapshot", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn global_rate_limit() {
    let st = state();
    let mut codes = vec![];
    for _ in 0..80 {
        codes.push(send(&st, Req::get("/v1/hello")).await.0);
    }
    assert!(codes.contains(&StatusCode::TOO_MANY_REQUESTS));
}

/// Real socket: the server binds loopback only and serves a request end to end.
#[tokio::test]
async fn binds_loopback_and_serves_over_tcp() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let st = ServerState::new(Arc::new(Mutex::new(Db::open_in_memory().unwrap())));
    // Port 0 so parallel test runs and a running app do not collide with the real range.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let addr = listener.local_addr().unwrap();
    assert!(addr.ip().is_loopback());
    tokio::spawn(serve(st.clone(), listener));
    // serve() stores the port before accepting.
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
    let req = format!(
        "GET /v1/hello HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nOrigin: {ORIGIN}\r\nConnection: close\r\n\r\n",
        addr.port()
    );
    s.write_all(req.as_bytes()).await.unwrap();
    let mut out = String::new();
    s.read_to_string(&mut out).await.unwrap();
    assert!(out.starts_with("HTTP/1.1 200"), "{out}");
    assert!(out.contains("\"app\":\"tabkeeper\""));
}

#[test]
fn sub_clients_are_only_the_installs_own_windows() {
    assert!(may_write_as("vscode-abc12345", "vscode-abc12345"));
    assert!(may_write_as("vscode-abc12345", "vscode-abc12345-w1f2e3d4"));
    assert!(!may_write_as("vscode-abc12345", "vscode-abc12345-w"));
    assert!(!may_write_as("vscode-abc12345", "vscode-abc123456"));
    assert!(!may_write_as("vscode-abc12345", "client-test-1"));
}

#[tokio::test]
async fn editor_windows_write_as_sub_clients_and_cannot_forge_app_documents() {
    let st = state();
    let token = paired(&st).await;
    let mut body = snapshot_body("sess-aaaa1111", &["file:///Users/me/a.rs"]);
    body["clientId"] = json!("client-test-1-wabc123");
    body["source"] = json!({ "kind": "editor", "app": "vscode", "name": "Visual Studio Code · demo" });
    body["tabs"][0]["appId"] = json!("com.apple.Terminal");
    let (s, v, _) = send(
        &st,
        Req::post("/v1/snapshot", &body)
            .token(&token)
            .header("origin", "vscode-extension://tabkeeper.tabkeeper-vscode"),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let (kind, name, app): (String, String, Option<String>) = st
        .db
        .lock()
        .unwrap()
        .conn
        .query_row(
            "SELECT s.source_kind, s.source_name, t.app_id FROM snapshot s JOIN tab t ON t.snapshot_id = s.id",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((kind.as_str(), name.as_str()), ("editor", "Visual Studio Code · demo"));
    assert_eq!(app, None, "appId from an extension is dropped");
    // Another install's id, and the apps source, are refused.
    body["clientId"] = json!("someone-else-wabc");
    assert_eq!(
        send(&st, Req::post("/v1/snapshot", &body).token(&token)).await.0,
        StatusCode::FORBIDDEN
    );
    body["clientId"] = json!("client-test-1");
    body["source"] = json!({ "kind": "apps", "app": "local", "name": "This Mac" });
    assert_eq!(
        send(&st, Req::post("/v1/snapshot", &body).token(&token)).await.0,
        StatusCode::BAD_REQUEST
    );
}
