//! Rust mirror of `packages/shared/schema/protocol.schema.json`.
//!
//! The schema is the source of truth. `tests::fixtures_*` load the shared JSON fixtures, round-trip
//! them through these types and validate the output against the schema, so a field that exists on
//! one side only fails a test (decisions.md D11).
//!
//! serde enforces structure (`deny_unknown_fields`, enums). Length and count limits that serde
//! cannot express are checked in [`SnapshotPush::validate`].

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;
pub const DEFAULT_PORT: u16 = 47653;
pub const PORT_RANGE_END: u16 = 47663;
pub const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_TABS_PER_SNAPSHOT: usize = 5000;
pub const MAX_WINDOWS_PER_SNAPSHOT: usize = 500;
pub const MAX_FAVICONS_PER_SNAPSHOT: usize = 500;
pub const MAX_RECENTLY_CLOSED: usize = 100;
pub const MAX_URL_LENGTH: usize = 32768;
pub const MAX_TITLE_LENGTH: usize = 4096;
pub const MAX_FAVICON_DATA_URL_LENGTH: usize = 65536;
pub const AUTH_HEADER: &str = "x-tabkeeper-token";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Browser {
    Chrome,
    Edge,
    Brave,
    Firefox,
    Arc,
    Opera,
    Safari,
    Unknown,
}

impl Browser {
    pub fn as_str(self) -> &'static str {
        match self {
            Browser::Chrome => "chrome",
            Browser::Edge => "edge",
            Browser::Brave => "brave",
            Browser::Firefox => "firefox",
            Browser::Arc => "arc",
            Browser::Opera => "opera",
            Browser::Safari => "safari",
            Browser::Unknown => "unknown",
        }
    }
    pub fn parse(s: &str) -> Browser {
        serde_json::from_value(serde_json::Value::String(s.to_owned())).unwrap_or(Browser::Unknown)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Trigger {
    Heartbeat,
    Change,
    Startup,
    Manual,
}

impl Trigger {
    pub fn as_str(self) -> &'static str {
        match self {
            Trigger::Heartbeat => "heartbeat",
            Trigger::Change => "change",
            Trigger::Startup => "startup",
            Trigger::Manual => "manual",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GroupColor {
    Grey,
    Blue,
    Red,
    Yellow,
    Green,
    Pink,
    Purple,
    Cyan,
    Orange,
}

impl GroupColor {
    pub fn as_str(self) -> &'static str {
        match self {
            GroupColor::Grey => "grey",
            GroupColor::Blue => "blue",
            GroupColor::Red => "red",
            GroupColor::Yellow => "yellow",
            GroupColor::Green => "green",
            GroupColor::Pink => "pink",
            GroupColor::Purple => "purple",
            GroupColor::Cyan => "cyan",
            GroupColor::Orange => "orange",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TabStatus {
    Loading,
    Complete,
    Unloaded,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceKind {
    Browser,
    Editor,
    /// TabKeeper's own sampling of documents open in other apps; never accepted from the network.
    Apps,
}

impl SourceKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SourceKind::Browser => "browser",
            SourceKind::Editor => "editor",
            SourceKind::Apps => "apps",
        }
    }
}

/// What is sending. Absent means a browser.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Source {
    pub kind: SourceKind,
    pub app: String,
    pub name: String,
    /// Editors: what this window has open as its project, so it can be opened again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<Project>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Project {
    /// The workspace file, or the folders. Empty for a window without a project.
    pub uris: Vec<String>,
    /// Split layout and focused column. Written and read by the editor extension only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
}

pub const MAX_PROJECT_URIS: usize = 20;
pub const MAX_VIEW_LENGTH: usize = 8192;

/// Cursor and scroll position in an editor's file, zero-based.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Position {
    pub line: u32,
    pub character: u32,
    /// First visible line.
    pub top: u32,
}

impl Source {
    pub fn validate(&self) -> Result<(), String> {
        let app_ok = (1..=32).contains(&self.app.len())
            && self
                .app
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if !app_ok || self.name.is_empty() || self.name.chars().count() > 120 {
            return Err("bad source".into());
        }
        if let Some(p) = &self.project {
            let uris_ok =
                p.uris.len() <= MAX_PROJECT_URIS && p.uris.iter().all(|u| !u.is_empty() && u.len() <= MAX_URL_LENGTH);
            if self.kind != SourceKind::Editor || !uris_ok || p.view.as_ref().is_some_and(|v| v.len() > MAX_VIEW_LENGTH)
            {
                return Err("bad project".into());
            }
        }
        Ok(())
    }
}

/// Where a browser window is on the screen, in the browser's own units.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Bounds {
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WindowInfo {
    pub id: i64,
    pub order: u32,
    pub focused: bool,
    pub incognito: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bounds: Option<Bounds>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TabInfo {
    pub window_id: i64,
    pub index: u32,
    pub url: String,
    pub title: String,
    pub active: bool,
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_color: Option<GroupColor>,
    pub discarded: bool,
    pub status: TabStatus,
    pub broken: bool,
    /// Set only by TabKeeper for documents it samples itself; stripped from extension pushes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<Position>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Favicon {
    pub domain: String,
    pub data_url: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClosedTab {
    pub url: String,
    pub title: String,
    pub closed_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HelloResponse {
    pub app: String,
    pub protocol: u32,
    pub version: String,
    /// HMAC-SHA256(server key, "tabkeeper-hello:" + nonce), hex, when the request carried `?nonce=`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proof: Option<String>,
}

pub const HELLO_PROOF_PREFIX: &str = "tabkeeper-hello:";

/// Nonces are 16-64 random bytes as lowercase hex.
pub fn is_valid_nonce(s: &str) -> bool {
    (32..=128).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PairRequest {
    pub code: String,
    pub client_id: String,
    pub browser: Browser,
    pub extension_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PairResponse {
    pub token: String,
    /// Key the extension uses to check the app's identity before sending anything (see /v1/hello).
    pub server_key: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SnapshotPush {
    pub protocol: u32,
    pub client_id: String,
    pub browser: Browser,
    pub browser_session_id: String,
    pub trigger: Trigger,
    pub captured_at: i64,
    pub buffered: bool,
    pub closing: bool,
    pub windows: Vec<WindowInfo>,
    pub tabs: Vec<TabInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<Source>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub favicons: Vec<Favicon>,
    /// `None` means unchanged since the last accepted snapshot; `Some(vec![])` means now empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recently_closed: Option<Vec<ClosedTab>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SnapshotAck {
    pub snapshot_id: Option<i64>,
    pub deduped: bool,
    pub paused: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StatusResponse {
    pub paused: bool,
    pub client_id: String,
    pub include_internal_pages: bool,
    pub include_private_windows: bool,
    pub heartbeat_seconds: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PauseRequest {
    pub paused: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReopenTab {
    pub url: String,
    pub pinned: bool,
    pub window_key: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_color: Option<GroupColor>,
    /// The open window the tab belongs in, when the rest of its old window is still there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_id: Option<i64>,
    /// Where its old window was, for a new one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bounds: Option<Bounds>,
    /// Editors: the column the file was in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column: Option<i64>,
    /// Its place in the window (editors: in the column), and whether it was the one showing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<i64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub active: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<Position>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenResult {
    pub url: String,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// App to extension over `/v1/ws`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum WsServerMessage {
    Ready,
    Ping,
    /// Send a manual snapshot now (tray, global shortcut, app button).
    SnapshotNow,
    #[serde(rename_all = "camelCase")]
    Reopen {
        command_id: u64,
        tabs: Vec<ReopenTab>,
        new_window: bool,
        /// Editors: `Project::view` of the snapshot being restored.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        view: Option<String>,
    },
}

/// Extension to app over `/v1/ws`. The first message must be `Auth`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum WsClientMessage {
    #[serde(rename_all = "camelCase")]
    Auth {
        token: String,
        /// A sub-client of the token's install (one per VS Code window).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        client_id: Option<String>,
    },
    Pong,
    #[serde(rename_all = "camelCase")]
    Result {
        command_id: u64,
        results: Vec<OpenResult>,
    },
}

impl WsClientMessage {
    pub fn validate(&self) -> Result<(), String> {
        match self {
            WsClientMessage::Auth { client_id: Some(c), .. } if !is_id(c) => Err("bad clientId".into()),
            WsClientMessage::Auth { token, .. }
                if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) =>
            {
                Err("bad token".into())
            }
            WsClientMessage::Result { results, .. } if results.len() > MAX_TABS_PER_SNAPSHOT => {
                Err("too many results".into())
            }
            _ => Ok(()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    Unauthorized,
    ForbiddenOrigin,
    ForbiddenHost,
    BadRequest,
    TooLarge,
    RateLimited,
    BadPairingCode,
    Internal,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ErrorResponse {
    pub error: ErrorCode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

fn is_id(s: &str) -> bool {
    (8..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

impl PairRequest {
    pub fn validate(&self) -> Result<(), String> {
        if self.code.len() != 6 || !self.code.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("code must be 6 alphanumeric characters".into());
        }
        if !is_id(&self.client_id) {
            return Err("bad clientId".into());
        }
        if self.extension_version.len() > 32 {
            return Err("extensionVersion too long".into());
        }
        if let Some(src) = &self.source {
            src.validate()?;
        }
        Ok(())
    }
}

pub const MIN_HEARTBEAT_SECONDS: u32 = 30;
pub const MAX_HEARTBEAT_SECONDS: u32 = 3600;

impl StatusResponse {
    pub fn validate(&self) -> Result<(), String> {
        if !is_id(&self.client_id) {
            return Err("bad clientId".into());
        }
        if !(MIN_HEARTBEAT_SECONDS..=MAX_HEARTBEAT_SECONDS).contains(&self.heartbeat_seconds) {
            return Err("heartbeatSeconds out of range".into());
        }
        Ok(())
    }
}

impl SnapshotPush {
    /// Checks the limits from the schema that serde does not enforce.
    pub fn validate(&self) -> Result<(), String> {
        if self.protocol != PROTOCOL_VERSION {
            return Err(format!("unsupported protocol {}", self.protocol));
        }
        if !is_id(&self.client_id) {
            return Err("bad clientId".into());
        }
        if !is_id(&self.browser_session_id) {
            return Err("bad browserSessionId".into());
        }
        if let Some(src) = &self.source {
            src.validate()?;
        }
        if self.captured_at < 0 {
            return Err("capturedAt must be >= 0".into());
        }
        if self.tabs.len() > MAX_TABS_PER_SNAPSHOT {
            return Err(format!("more than {MAX_TABS_PER_SNAPSHOT} tabs"));
        }
        if self.windows.len() > MAX_WINDOWS_PER_SNAPSHOT {
            return Err(format!("more than {MAX_WINDOWS_PER_SNAPSHOT} windows"));
        }
        if self.favicons.len() > MAX_FAVICONS_PER_SNAPSHOT {
            return Err("too many favicons".into());
        }
        if self
            .recently_closed
            .as_ref()
            .is_some_and(|r| r.len() > MAX_RECENTLY_CLOSED)
        {
            return Err("too many recentlyClosed".into());
        }
        for t in &self.tabs {
            if t.url.is_empty() || t.url.len() > MAX_URL_LENGTH {
                return Err("tab url empty or too long".into());
            }
            if t.title.chars().count() > MAX_TITLE_LENGTH {
                return Err("tab title too long".into());
            }
            if t.app_id.as_ref().is_some_and(|a| a.len() > 256) {
                return Err("appId too long".into());
            }
            if t.group_title.as_ref().is_some_and(|g| g.chars().count() > 256) {
                return Err("group title too long".into());
            }
        }
        for c in self.recently_closed.iter().flatten() {
            if c.url.is_empty() || c.url.len() > MAX_URL_LENGTH || c.title.chars().count() > MAX_TITLE_LENGTH {
                return Err("recentlyClosed entry out of bounds".into());
            }
        }
        for f in &self.favicons {
            if f.domain.is_empty() || f.domain.len() > 253 {
                return Err("bad favicon domain".into());
            }
            if f.data_url.len() > MAX_FAVICON_DATA_URL_LENGTH
                || crate::core::favicon::parse_data_url(&f.data_url).is_none()
            {
                return Err("bad favicon dataUrl".into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    use std::path::PathBuf;

    fn shared_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../packages/shared")
    }

    fn schema() -> Value {
        let raw = std::fs::read_to_string(shared_dir().join("schema/protocol.schema.json")).expect("schema file");
        serde_json::from_str(&raw).unwrap()
    }

    fn validator(def: &str) -> jsonschema::Validator {
        let mut s = schema();
        s.as_object_mut()
            .unwrap()
            .insert("$ref".into(), Value::String(format!("#/$defs/{def}")));
        jsonschema::validator_for(&s).expect("compile schema")
    }

    fn fixtures(kind: &str) -> Vec<(String, String, Value)> {
        let dir = shared_dir().join("fixtures/json").join(kind);
        let mut out = vec![];
        for entry in std::fs::read_dir(&dir).expect("fixtures dir; run pnpm --filter @tabkeeper/shared fixtures:write")
        {
            let path = entry.unwrap().path();
            let name = path.file_stem().unwrap().to_string_lossy().to_string();
            let def = name.split('.').next().unwrap().to_string();
            let v: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            out.push((def, name, v));
        }
        assert!(!out.is_empty());
        out
    }

    /// Deserialize into the Rust type, run its validation, serialize back.
    fn roundtrip(def: &str, v: &Value) -> Result<Value, String> {
        fn go<T: serde::de::DeserializeOwned + Serialize>(
            v: &Value,
            check: impl Fn(&T) -> Result<(), String>,
        ) -> Result<Value, String> {
            let t: T = serde_json::from_value(v.clone()).map_err(|e| e.to_string())?;
            check(&t)?;
            Ok(serde_json::to_value(&t).unwrap())
        }
        match def {
            "HelloResponse" => go::<HelloResponse>(v, |_| Ok(())),
            "PairRequest" => go::<PairRequest>(v, |p| p.validate()),
            "PairResponse" => go::<PairResponse>(v, |p| {
                let hex64 = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
                if hex64(&p.token) && hex64(&p.server_key) {
                    Ok(())
                } else {
                    Err("bad token".into())
                }
            }),
            "SnapshotPush" => go::<SnapshotPush>(v, |s| s.validate()),
            "SnapshotAck" => go::<SnapshotAck>(v, |_| Ok(())),
            "StatusResponse" => go::<StatusResponse>(v, |s| s.validate()),
            "PauseRequest" => go::<PauseRequest>(v, |_| Ok(())),
            "WsServerMessage" => go::<WsServerMessage>(v, |_| Ok(())),
            "WsClientMessage" => go::<WsClientMessage>(v, |m| m.validate()),
            "ErrorResponse" => go::<ErrorResponse>(v, |_| Ok(())),
            other => panic!("fixture for unknown def {other}; add it to roundtrip()"),
        }
    }

    #[test]
    fn fixtures_valid_roundtrip_and_match_schema() {
        for (def, name, v) in fixtures("valid") {
            let out = roundtrip(&def, &v).unwrap_or_else(|e| panic!("{name}: {e}"));
            let val = validator(&def);
            assert!(val.is_valid(&out), "{name}: Rust output does not match schema: {out}");
            // Nothing the TS side sent should be lost on the way through Rust.
            assert_eq!(
                strip_nulls(&v),
                strip_nulls(&out),
                "{name}: round-trip changed the value"
            );
        }
    }

    #[test]
    fn fixtures_invalid_are_rejected() {
        for (def, name, v) in fixtures("invalid") {
            assert!(!validator(&def).is_valid(&v), "{name}: schema accepted it");
            assert!(roundtrip(&def, &v).is_err(), "{name}: Rust accepted it");
        }
    }

    // Optional fields are omitted by Rust when None, while TS fixtures may spell them as null.
    fn strip_nulls(v: &Value) -> Value {
        match v {
            Value::Object(m) => Value::Object(
                m.iter()
                    .filter(|(_, v)| !v.is_null())
                    .map(|(k, v)| (k.clone(), strip_nulls(v)))
                    .collect(),
            ),
            Value::Array(a) => Value::Array(a.iter().map(strip_nulls).collect()),
            other => other.clone(),
        }
    }

    #[test]
    fn title_limits_count_characters_not_bytes() {
        let (_, _, v) = fixtures("valid")
            .into_iter()
            .find(|f| f.1 == "SnapshotPush.seven-tabs")
            .unwrap();
        let mut p: SnapshotPush = serde_json::from_value(v).unwrap();
        p.tabs[0].title = "あ".repeat(MAX_TITLE_LENGTH);
        p.tabs[0].group_title = Some("あ".repeat(256));
        assert_eq!(p.validate(), Ok(()));
        p.tabs[0].title.push('あ');
        assert!(p.validate().is_err());
    }

    #[test]
    fn limits_match_schema() {
        let s = schema();
        let d = &s["$defs"];
        assert_eq!(
            d["SnapshotPush"]["properties"]["tabs"]["maxItems"],
            MAX_TABS_PER_SNAPSHOT
        );
        assert_eq!(
            d["SnapshotPush"]["properties"]["windows"]["maxItems"],
            MAX_WINDOWS_PER_SNAPSHOT
        );
        assert_eq!(
            d["SnapshotPush"]["properties"]["favicons"]["maxItems"],
            MAX_FAVICONS_PER_SNAPSHOT
        );
        assert_eq!(
            d["SnapshotPush"]["properties"]["recentlyClosed"]["maxItems"],
            MAX_RECENTLY_CLOSED
        );
        assert_eq!(d["Url"]["maxLength"], MAX_URL_LENGTH);
        assert_eq!(d["Title"]["maxLength"], MAX_TITLE_LENGTH);
        assert_eq!(
            d["Favicon"]["properties"]["dataUrl"]["maxLength"],
            MAX_FAVICON_DATA_URL_LENGTH
        );
    }

    #[test]
    fn enums_match_schema() {
        let s = schema();
        let browsers: Vec<String> = s["$defs"]["Browser"]["enum"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        for b in &browsers {
            assert_eq!(Browser::parse(b).as_str(), b);
        }
        let errs = s["$defs"]["ErrorResponse"]["properties"]["error"]["enum"]
            .as_array()
            .unwrap();
        for e in errs {
            let _: ErrorCode = serde_json::from_value(e.clone()).unwrap();
        }
    }
}
