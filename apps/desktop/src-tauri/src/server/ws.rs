//! `/v1/ws`: the live channel the app uses to ask an extension to reopen tabs (decisions.md D4).
//! The first frame must be `{"type":"auth","token":...}` within 5 seconds. The app pings every 20
//! seconds, which also keeps a Chromium MV3 service worker alive while the socket is open.

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::Response;
use tokio::sync::mpsc;

use super::{authenticate_token, ServerEvent, ServerState, WsConn};
use crate::protocol::{OpenResult, ReopenTab, WsClientMessage, WsServerMessage, MAX_BODY_BYTES};

pub const AUTH_TIMEOUT: Duration = Duration::from_secs(5);
pub const PING_EVERY: Duration = Duration::from_secs(20);

pub async fn handler(State(st): State<Arc<ServerState>>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(MAX_BODY_BYTES)
        .on_upgrade(move |socket| run(st, socket))
}

fn parse(msg: Message) -> Option<WsClientMessage> {
    let Message::Text(t) = msg else { return None };
    let m: WsClientMessage = serde_json::from_str(t.as_str()).ok()?;
    m.validate().ok()?;
    Some(m)
}

async fn send(socket: &mut WebSocket, m: &WsServerMessage) -> bool {
    let text = serde_json::to_string(m).expect("serializable");
    socket.send(Message::Text(text.into())).await.is_ok()
}

async fn run(st: Arc<ServerState>, mut socket: WebSocket) {
    let first = tokio::time::timeout(AUTH_TIMEOUT, socket.recv()).await;
    let client_id = match first {
        Ok(Some(Ok(msg))) => match parse(msg) {
            Some(WsClientMessage::Auth { token, client_id }) => match authenticate_token(&st, &token) {
                // A VS Code window authenticates as its own sub-client of the paired install.
                Ok(c) => match client_id {
                    None => c,
                    Some(sub) if super::may_write_as(&c, &sub) => sub,
                    Some(_) => return,
                },
                Err(_) => return,
            },
            _ => return,
        },
        _ => return,
    };

    let (tx, mut rx) = mpsc::unbounded_channel();
    let conn_id = st.next_id.fetch_add(1, Ordering::Relaxed);
    st.ws
        .lock()
        .unwrap()
        .insert(client_id.clone(), WsConn { id: conn_id, tx });
    let _ = st.events.send(ServerEvent::ExtensionLink {
        client_id: client_id.clone(),
        connected: true,
    });
    tracing::info!("extension live channel connected");

    // Commands written to this socket and not answered yet; failed fast if the socket drops.
    let mut in_flight: Vec<u64> = vec![];
    if send(&mut socket, &WsServerMessage::Ready).await {
        let mut ping = tokio::time::interval(PING_EVERY);
        ping.tick().await; // the first tick is immediate
        loop {
            tokio::select! {
                out = rx.recv() => match out {
                    Some(m) => {
                        if let WsServerMessage::Reopen { command_id, .. } = &m {
                            in_flight.push(*command_id);
                        }
                        if !send(&mut socket, &m).await { break }
                    }
                    None => break,
                },
                incoming = socket.recv() => match incoming {
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    Some(Ok(msg)) => {
                        if let Some(WsClientMessage::Result { command_id, results }) = parse(msg) {
                            in_flight.retain(|c| *c != command_id);
                            if let Some(waiter) = st.pending.lock().unwrap().remove(&command_id) {
                                let _ = waiter.send(results);
                            }
                        }
                    }
                },
                _ = ping.tick() => if !send(&mut socket, &WsServerMessage::Ping).await { break },
            }
        }
    }

    {
        // Dropping the senders wakes the waiting dispatch_reopen calls with Disconnected.
        let mut pending = st.pending.lock().unwrap();
        for c in in_flight {
            pending.remove(&c);
        }
    }
    let mut conns = st.ws.lock().unwrap();
    if conns.get(&client_id).is_some_and(|c| c.id == conn_id) {
        conns.remove(&client_id);
        drop(conns);
        st.editor_dropped
            .lock()
            .unwrap()
            .insert(client_id.clone(), crate::core::now_ms());
        let _ = st.events.send(ServerEvent::ExtensionLink {
            client_id,
            connected: false,
        });
        tracing::info!("extension live channel closed");
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DispatchError {
    /// No live channel: the caller falls back to the OS.
    NotConnected,
    /// The extension took the command but did not answer in time, or disconnected before
    /// answering. Some tabs may have opened, so the caller must not fall back (that could open
    /// them twice).
    NoAnswer,
}

pub fn is_connected(st: &ServerState, client_id: &str) -> bool {
    st.ws.lock().unwrap().get(client_id).is_some_and(|c| !c.tx.is_closed())
}

/// Sends a reopen command and waits for the extension's per-tab results.
pub async fn dispatch_reopen(
    st: &ServerState,
    client_id: &str,
    tabs: Vec<ReopenTab>,
    new_window: bool,
    view: Option<String>,
) -> Result<Vec<OpenResult>, DispatchError> {
    let command_id = st.next_id.fetch_add(1, Ordering::Relaxed);
    // The extension opens tabs one by one with a short pause; allow for that.
    let wait = Duration::from_secs(10) + Duration::from_millis(500) * tabs.len() as u32;
    let (done_tx, done_rx) = tokio::sync::oneshot::channel();
    st.pending.lock().unwrap().insert(command_id, done_tx);
    let sent = {
        let conns = st.ws.lock().unwrap();
        conns
            .get(client_id)
            .map(|c| {
                c.tx.send(WsServerMessage::Reopen {
                    command_id,
                    tabs,
                    new_window,
                    view,
                })
                .is_ok()
            })
            .unwrap_or(false)
    };
    if !sent {
        st.pending.lock().unwrap().remove(&command_id);
        return Err(DispatchError::NotConnected);
    }
    match tokio::time::timeout(wait.min(Duration::from_secs(300)), done_rx).await {
        Ok(Ok(results)) => Ok(results),
        _ => {
            st.pending.lock().unwrap().remove(&command_id);
            Err(DispatchError::NoAnswer)
        }
    }
}

/// Asks every connected extension for a snapshot now. Returns how many were asked.
pub fn request_snapshots(st: &ServerState) -> usize {
    st.ws
        .lock()
        .unwrap()
        .values()
        .filter(|c| c.tx.send(WsServerMessage::SnapshotNow).is_ok())
        .count()
}
