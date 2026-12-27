//! Loopback HTTP server the extension talks to (decisions.md D1-D5).
//!
//! Every request passes [`guard`]: Host must be this server on loopback (DNS rebinding), Origin
//! must be a browser extension, and the global rate limit must allow it. Authenticated routes
//! then check the token. Bodies are read with an explicit cap so oversized requests get a
//! protocol-shaped 413 instead of a plain-text one.

pub mod local;
pub mod native;
pub mod pairing;
pub mod projects;
pub mod ratelimit;
pub mod recovery;
pub mod restore;
pub mod ws;

use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicU16, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::{to_bytes, Body};
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::de::DeserializeOwned;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, mpsc, oneshot};

use crate::core::hash::sha256_hex;
use crate::core::now_ms;
use crate::core::policy::IngestPolicy;
use crate::db::{clients, settings, snapshots, Db};
use crate::protocol::*;
use pairing::Pairing;
use ratelimit::TokenBucket;

const MAX_PAIR_BODY: usize = 4 * 1024;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ServerEvent {
    #[serde(rename_all = "camelCase")]
    SnapshotStored {
        snapshot_id: i64,
        client_id: String,
        deduped: bool,
        new_session: bool,
        tab_count: usize,
    },
    #[serde(rename_all = "camelCase")]
    Paired {
        client_id: String,
        browser: String,
    },
    /// Tracking was paused or resumed, from the app or an extension popup.
    #[serde(rename_all = "camelCase")]
    PausedChanged {
        paused: bool,
    },
    SettingsChanged,
    /// A browser came back from a restart with tabs missing or broken.
    #[serde(rename_all = "camelCase")]
    RecoveryAvailable {
        recovery_id: i64,
        client_id: String,
        browser: String,
        /// "browser", "editor" or "apps", and the source's display name if it sent one.
        source_kind: String,
        source_name: Option<String>,
        /// An editor project whose window didn't come back at all.
        whole_project: bool,
        tabs_before: i64,
        tabs_now: i64,
        missing: usize,
        suspect: usize,
    },
    #[serde(rename_all = "camelCase")]
    RestoreFinished {
        recovery_id: Option<i64>,
        opened: usize,
        failed: usize,
        via: String,
    },
    /// The extension's live channel (used for reopening tabs) connected or dropped.
    #[serde(rename_all = "camelCase")]
    ExtensionLink {
        client_id: String,
        connected: bool,
    },
}

pub struct WsConn {
    pub id: u64,
    pub tx: mpsc::UnboundedSender<WsServerMessage>,
}

pub struct ServerState {
    pub db: Arc<Mutex<Db>>,
    pub pairing: Mutex<Pairing>,
    pub port: AtomicU16,
    pub events: broadcast::Sender<ServerEvent>,
    /// Settle trackers for browser sessions that just started, per client.
    pub settles: Mutex<HashMap<String, crate::core::settle::Settle>>,
    pub settle_timeout: Duration,
    /// Live WebSocket per client, used to ask the extension to reopen tabs.
    pub ws: Mutex<HashMap<String, WsConn>>,
    /// Reopen commands waiting for the extension's result.
    pub pending: Mutex<HashMap<u64, oneshot::Sender<Vec<OpenResult>>>>,
    pub next_id: AtomicU64,
    pub platform: Box<dyn crate::platform::Platform>,
    /// When each editor window's live channel last closed: windows of a quitting editor go together.
    pub editor_dropped: Mutex<HashMap<String, i64>>,
    /// How long the other projects of an editor get to come back before one counts as missing.
    pub project_wait: Duration,
    /// How long to wait for a project's window after opening its folder.
    pub editor_open_wait: Duration,
    limiter: Mutex<TokenBucket>,
    pair_limiter: Mutex<TokenBucket>,
}

impl ServerState {
    pub fn new(db: Arc<Mutex<Db>>) -> Arc<Self> {
        Self::with(
            db,
            crate::platform::current(),
            Duration::from_millis(crate::core::settle::SETTLE_TIMEOUT_MS as u64),
        )
    }

    /// For tests: a fake platform and a short settle timeout.
    pub fn with(
        db: Arc<Mutex<Db>>,
        platform: Box<dyn crate::platform::Platform>,
        settle_timeout: Duration,
    ) -> Arc<Self> {
        let (events, _) = broadcast::channel(64);
        Arc::new(ServerState {
            db,
            pairing: Mutex::new(Pairing::new()),
            port: AtomicU16::new(0),
            events,
            settles: Mutex::new(HashMap::new()),
            settle_timeout,
            ws: Mutex::new(HashMap::new()),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            platform,
            editor_dropped: Mutex::new(HashMap::new()),
            // 80 s and 30 s with the real settle timeout: longer than a heartbeat, and than a cold start.
            project_wait: settle_timeout * 4,
            editor_open_wait: settle_timeout * 3 / 2,
            // Heartbeats are once a minute and change bursts are debounced, so 20/s sustained
            // with a burst of 60 is far above legitimate use.
            limiter: Mutex::new(TokenBucket::new(60, 20.0)),
            pair_limiter: Mutex::new(TokenBucket::new(5, 0.5)),
        })
    }
}

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    code: ErrorCode,
    detail: Option<String>,
}

impl ApiError {
    fn new(status: StatusCode, code: ErrorCode, detail: impl Into<Option<String>>) -> Self {
        ApiError {
            status,
            code,
            detail: detail.into(),
        }
    }
    fn bad_request(detail: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, ErrorCode::BadRequest, Some(detail.into()))
    }
    fn internal() -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, ErrorCode::Internal, None)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(ErrorResponse {
                error: self.code,
                detail: self.detail,
            }),
        )
            .into_response()
    }
}

impl From<crate::db::DbError> for ApiError {
    fn from(e: crate::db::DbError) -> Self {
        tracing::error!(error = %e, "database error");
        ApiError::internal()
    }
}

pub fn is_extension_origin(origin: &str) -> bool {
    let rest = origin
        .strip_prefix("chrome-extension://")
        .or_else(|| origin.strip_prefix("moz-extension://"))
        .or_else(|| origin.strip_prefix("vscode-extension://"));
    matches!(rest, Some(id) if !id.is_empty() && id.len() <= 128
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.'))
}

/// A token lets an install write as itself, or as one of its sub-clients `<install>-w<suffix>`:
/// each VS Code window is a sub-client, so windows keep separate histories under one pairing.
/// Client ids TabKeeper uses for snapshots it takes itself ("This computer", browsers read
/// without the extension). No extension may pair as one, so none can write into their history.
pub fn is_own_client(client_id: &str) -> bool {
    client_id == local::LOCAL_CLIENT_ID || client_id.starts_with("native-")
}

pub fn may_write_as(token_client: &str, client: &str) -> bool {
    client == token_client
        || client
            .strip_prefix(token_client)
            .and_then(|rest| rest.strip_prefix("-w"))
            .is_some_and(|suffix| !suffix.is_empty())
}

fn is_loopback_host(host: &str, port: u16) -> bool {
    host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}")
}

fn cors_headers(h: &mut HeaderMap, origin: &HeaderValue) {
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
    h.insert(header::VARY, HeaderValue::from_static("Origin"));
    h.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("content-type, x-tabkeeper-token"),
    );
    h.insert(header::ACCESS_CONTROL_MAX_AGE, HeaderValue::from_static("600"));
}

async fn guard(State(st): State<Arc<ServerState>>, req: Request, next: Next) -> Response {
    let port = st.port.load(Ordering::Relaxed);
    let host_ok = req
        .headers()
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|h| is_loopback_host(h, port));
    if !host_ok {
        return ApiError::new(StatusCode::FORBIDDEN, ErrorCode::ForbiddenHost, None).into_response();
    }
    // Web pages always send Origin on cross-origin requests, so a present Origin must be an
    // extension's. Chrome omits Origin on GETs from an extension that holds host permission, so a
    // missing Origin is allowed for GET only; POSTs from extensions always carry it.
    // (decisions.md D3; verified with Chromium in extension/e2e.)
    let origin = req.headers().get(header::ORIGIN).cloned();
    let origin_ok = match &origin {
        Some(o) => o.to_str().is_ok_and(is_extension_origin),
        None => req.method() == Method::GET,
    };
    if !origin_ok {
        return ApiError::new(StatusCode::FORBIDDEN, ErrorCode::ForbiddenOrigin, None).into_response();
    }
    if !st.limiter.lock().unwrap().try_take() {
        return ApiError::new(StatusCode::TOO_MANY_REQUESTS, ErrorCode::RateLimited, None).into_response();
    }
    let mut resp = if req.method() == Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(req).await
    };
    if let Some(o) = &origin {
        cors_headers(resp.headers_mut(), o);
    }
    resp
}

async fn read_json<T: DeserializeOwned>(body: Body, headers: &HeaderMap, limit: usize) -> Result<T, ApiError> {
    let too_large = || ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, ErrorCode::TooLarge, None);
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<usize>().ok());
    if declared.is_some_and(|n| n > limit) {
        return Err(too_large());
    }
    let bytes = to_bytes(body, limit).await.map_err(|_| too_large())?;
    serde_json::from_slice(&bytes).map_err(|e| ApiError::bad_request(format!("invalid JSON: {e}")))
}

/// Resolves the token header to a client id.
fn authenticate(st: &ServerState, headers: &HeaderMap) -> Result<String, ApiError> {
    let token = headers.get(AUTH_HEADER).and_then(|v| v.to_str().ok()).unwrap_or("");
    authenticate_token(st, token)
}

pub(crate) fn authenticate_token(st: &ServerState, token: &str) -> Result<String, ApiError> {
    let unauthorized = || ApiError::new(StatusCode::UNAUTHORIZED, ErrorCode::Unauthorized, None);
    if token.len() != 64 {
        return Err(unauthorized());
    }
    let db = st.db.lock().unwrap();
    clients::by_token_hash(&db.conn, &sha256_hex(token.as_bytes()))?.ok_or_else(unauthorized)
}

/// Unauthenticated. With `?nonce=<hex>` it also returns a proof that this is the app the extension
/// paired with, so a program squatting on the port cannot collect tokens or tabs (SECURITY.md, M1).
async fn hello(State(st): State<Arc<ServerState>>, req: Request) -> Result<Json<HelloResponse>, ApiError> {
    let nonce = req
        .uri()
        .query()
        .unwrap_or("")
        .split('&')
        .find_map(|kv| kv.strip_prefix("nonce="))
        .filter(|n| is_valid_nonce(n));
    let proof = match nonce {
        Some(n) => {
            let key = clients::server_key(&st.db.lock().unwrap().conn)?;
            let key = (0..key.len())
                .step_by(2)
                .filter_map(|i| u8::from_str_radix(&key[i..i + 2], 16).ok())
                .collect::<Vec<u8>>();
            Some(crate::core::hash::to_hex(&crate::core::hash::hmac_sha256(
                &key,
                format!("{HELLO_PROOF_PREFIX}{n}").as_bytes(),
            )))
        }
        None => None,
    };
    Ok(Json(HelloResponse {
        app: "tabkeeper".into(),
        protocol: PROTOCOL_VERSION,
        version: env!("CARGO_PKG_VERSION").into(),
        proof,
    }))
}

async fn pair(State(st): State<Arc<ServerState>>, req: Request) -> Result<Json<PairResponse>, ApiError> {
    if !st.pair_limiter.lock().unwrap().try_take() {
        return Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            ErrorCode::RateLimited,
            None,
        ));
    }
    let (parts, body) = req.into_parts();
    let p: PairRequest = read_json(body, &parts.headers, MAX_PAIR_BODY).await?;
    p.validate().map_err(ApiError::bad_request)?;
    if p.source.as_ref().is_some_and(|s| s.kind == SourceKind::Apps) || is_own_client(&p.client_id) {
        return Err(ApiError::bad_request("the apps source is TabKeeper's own"));
    }
    if !st.pairing.lock().unwrap().try_consume(&p.code) {
        tracing::warn!("pairing attempt with wrong or expired code");
        return Err(ApiError::new(StatusCode::FORBIDDEN, ErrorCode::BadPairingCode, None));
    }
    let token = pairing::generate_token();
    let server_key = {
        let db = st.db.lock().unwrap();
        clients::upsert_with_source(
            &db.conn,
            &p.client_id,
            p.browser.as_str(),
            &sha256_hex(token.as_bytes()),
            &p.extension_version,
            now_ms(),
            p.source.as_ref().map(|s| s.kind.as_str()).unwrap_or("browser"),
            p.source.as_ref().map(|s| s.name.as_str()),
        )?;
        clients::server_key(&db.conn)?
    };
    tracing::info!(browser = p.browser.as_str(), "extension paired");
    let _ = st.events.send(ServerEvent::Paired {
        client_id: p.client_id,
        browser: p.browser.as_str().into(),
    });
    Ok(Json(PairResponse { token, server_key }))
}

async fn status(State(st): State<Arc<ServerState>>, headers: HeaderMap) -> Result<Json<StatusResponse>, ApiError> {
    let client_id = authenticate(&st, &headers)?;
    let s = settings::load(&st.db.lock().unwrap().conn)?;
    Ok(Json(status_for(&s, client_id)))
}

fn status_for(s: &settings::Settings, client_id: String) -> StatusResponse {
    StatusResponse {
        paused: s.paused,
        client_id,
        include_internal_pages: s.include_internal_pages,
        include_private_windows: s.include_private_windows,
        heartbeat_seconds: s.heartbeat_seconds,
    }
}

/// Sets the shared pause flag. Every place that changes it goes through here so the tray, the UI
/// and every paired extension agree.
pub fn set_paused(st: &ServerState, paused: bool) -> Result<settings::Settings, crate::db::DbError> {
    let s = {
        let db = st.db.lock().unwrap();
        let mut s = settings::load(&db.conn)?;
        s.paused = paused;
        settings::save(&db.conn, &s)?;
        s
    };
    tracing::info!(paused, "tracking pause changed");
    let _ = st.events.send(ServerEvent::PausedChanged { paused });
    Ok(s)
}

async fn pause(State(st): State<Arc<ServerState>>, req: Request) -> Result<Json<StatusResponse>, ApiError> {
    let (parts, body) = req.into_parts();
    let client_id = authenticate(&st, &parts.headers)?;
    let p: PauseRequest = read_json(body, &parts.headers, MAX_PAIR_BODY).await?;
    let s = set_paused(&st, p.paused)?;
    Ok(Json(status_for(&s, client_id)))
}

async fn snapshot(State(st): State<Arc<ServerState>>, req: Request) -> Result<Json<SnapshotAck>, ApiError> {
    let (parts, body) = req.into_parts();
    let client_id = authenticate(&st, &parts.headers)?;
    let mut push: SnapshotPush = read_json(body, &parts.headers, MAX_BODY_BYTES).await?;
    push.validate().map_err(ApiError::bad_request)?;
    // Only TabKeeper itself labels documents with the app that opened them (see core::local).
    for t in &mut push.tabs {
        t.app_id = None;
    }
    if push.source.as_ref().is_some_and(|s| s.kind == SourceKind::Apps) {
        return Err(ApiError::bad_request("the apps source is TabKeeper's own"));
    }
    if !may_write_as(&client_id, &push.client_id) {
        // A token only lets an install write its own history.
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            ErrorCode::Unauthorized,
            Some("clientId does not match token".into()),
        ));
    }

    let session_id = push.browser_session_id.clone();
    // The writer may be an editor window (`<install>-w<id>`): sessions and recovery are per writer.
    let writer = push.client_id.clone();
    let db = st.db.clone();
    let apps_st = st.clone();
    let editor = push.source.as_ref().is_some_and(|s| s.kind == SourceKind::Editor);
    let (ack, event, hash, first) = tokio::task::spawn_blocking(move || -> Result<_, ApiError> {
        // Enumerate apps before taking the database lock (it can take tens of ms on Windows and
        // Linux), and not at all when app tracking is off.
        let track_apps = settings::load(&db.lock().unwrap().conn)?.track_apps;
        let running = if track_apps {
            Some(apps_st.platform.running_apps())
        } else {
            None
        };
        let mut db = db.lock().unwrap();
        let now = now_ms();
        clients::touch(&db.conn, &client_id, now)?;
        let s = settings::load(&db.conn)?;
        if s.paused {
            return Ok((
                SnapshotAck {
                    snapshot_id: None,
                    deduped: false,
                    paused: true,
                },
                None,
                None,
                false,
            ));
        }
        // Settings are validated on save, so patterns compile; if they somehow do not, store nothing
        // rather than store a site the user asked to exclude.
        let policy = IngestPolicy::from_settings(&s).map_err(|_| ApiError::internal())?;
        policy.apply(&mut push);
        let o = snapshots::ingest(&mut db.conn, &push, now)?;
        if let Some(running) = running.filter(|_| s.track_apps) {
            // Apps are machine-wide; they ride along with whichever browser's snapshot arrives.
            crate::db::apps::record(&db.conn, o.snapshot_id, &running)?;
        }
        let event = ServerEvent::SnapshotStored {
            snapshot_id: o.snapshot_id,
            client_id: writer,
            deduped: o.deduped,
            new_session: o.new_session,
            tab_count: push.tabs.len(),
        };
        Ok((
            SnapshotAck {
                snapshot_id: Some(o.snapshot_id),
                deduped: o.deduped,
                paused: false,
            },
            Some(event),
            Some(o.content_hash),
            o.first_of_session,
        ))
    })
    .await
    .map_err(|_| ApiError::internal())??;

    if let Some(ServerEvent::SnapshotStored {
        snapshot_id,
        deduped,
        new_session,
        tab_count,
        ..
    }) = &event
    {
        // Counts and ids only: URLs and titles never go to logs at info level.
        tracing::info!(snapshot_id, deduped, new_session, tab_count, "snapshot received");
    }
    if let (
        Some(ServerEvent::SnapshotStored {
            client_id, new_session, ..
        }),
        Some(hash),
    ) = (&event, &hash)
    {
        recovery::on_snapshot(&st, client_id, &session_id, hash, *new_session);
        if editor && first {
            projects::on_new_session(&st, client_id, now_ms());
        }
    }
    if let Some(e) = event {
        let _ = st.events.send(e);
    }
    Ok(Json(ack))
}

async fn not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        ErrorCode::BadRequest,
        Some("no such route".into()),
    )
}

pub fn router(st: Arc<ServerState>) -> Router {
    Router::new()
        .route("/v1/hello", get(hello))
        .route("/v1/pair", post(pair))
        .route("/v1/status", get(status))
        .route("/v1/snapshot", post(snapshot))
        .route("/v1/pause", post(pause))
        .route("/v1/ws", get(ws::handler))
        .fallback(not_found)
        .layer(middleware::from_fn_with_state(st.clone(), guard))
        .with_state(st)
}

/// Binds the first free port in `DEFAULT_PORT..=PORT_RANGE_END` on 127.0.0.1.
pub async fn bind() -> std::io::Result<(TcpListener, u16)> {
    let mut last_err = None;
    for port in DEFAULT_PORT..=PORT_RANGE_END {
        match TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await {
            Ok(l) => return Ok((l, port)),
            Err(e) => last_err = Some(e),
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("no ports in range")))
}

pub async fn serve(st: Arc<ServerState>, listener: TcpListener) -> std::io::Result<()> {
    let port = listener.local_addr()?.port();
    st.port.store(port, Ordering::Relaxed);
    tracing::info!(port, "loopback server listening on 127.0.0.1");
    axum::serve(listener, router(st)).await
}

#[cfg(test)]
mod tests;
