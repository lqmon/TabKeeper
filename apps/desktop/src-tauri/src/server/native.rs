//! Browsers read without the extension (macOS over Apple Events, see `core::native_browsers`;
//! Windows from session files, see `core::session_files`). Every
//! 15 seconds each browser turned on in Settings is read, if it is running, and stored as client
//! `native-<id>`. A relaunch of the browser (new process) is a new session, so recovery works as
//! with the extension. A browser whose extension has been heard from recently is skipped, so its
//! tabs aren't recorded twice.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;

use super::ServerState;
use crate::core::native_browsers::{self, NativeBrowser, NativeRead, BROWSERS};
use crate::core::now_ms;
use crate::db::{clients, settings};

pub const INTERVAL: Duration = Duration::from_secs(15);
/// An extension heard from within this long counts as connected.
const EXTENSION_FRESH_MS: i64 = 10 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NativeState {
    Off,
    NotRunning,
    /// Not allowed in System Settings › Privacy & Security › Automation.
    Denied,
    Failed,
    Ok,
    /// The browser's extension is connected; it is used instead.
    Extension,
    Waiting,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStatus {
    pub id: &'static str,
    pub name: &'static str,
    pub enabled: bool,
    pub state: NativeState,
    pub tabs: Option<usize>,
    pub checked_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeReport {
    /// True on macOS and Windows.
    pub supported: bool,
    /// How they are read here: "appleEvents" (macOS) or "sessionFiles" (Windows).
    pub method: &'static str,
    pub browsers: Vec<NativeStatus>,
}

/// Last read per browser: state, tab count, when.
type StatusMap = HashMap<&'static str, (NativeState, Option<usize>, i64)>;
static STATUS: Mutex<Option<StatusMap>> = Mutex::new(None);

fn set_status(id: &'static str, state: NativeState, tabs: Option<usize>) {
    STATUS
        .lock()
        .unwrap()
        .get_or_insert_with(HashMap::new)
        .insert(id, (state, tabs, now_ms()));
}

pub fn report(st: &ServerState) -> NativeReport {
    let enabled = settings::load(&st.db.lock().unwrap().conn)
        .map(|s| s.native_browsers)
        .unwrap_or_default();
    let status = STATUS.lock().unwrap().clone().unwrap_or_default();
    NativeReport {
        supported: st.platform.native_browsers_supported(),
        method: if cfg!(windows) { "sessionFiles" } else { "appleEvents" },
        browsers: BROWSERS
            .iter()
            .filter(|b| st.platform.can_read_browser(b))
            .map(|b| {
                let on = enabled.iter().any(|e| e == b.id);
                let (state, tabs, at) = match status.get(b.id) {
                    Some(&(s, t, at)) if on => (s, t, Some(at)),
                    _ if on => (NativeState::Waiting, None, None),
                    _ => (NativeState::Off, None, None),
                };
                NativeStatus {
                    id: b.id,
                    name: b.name,
                    enabled: on,
                    state,
                    tabs,
                    checked_at: at,
                }
            })
            .collect(),
    }
}

/// Whether this browser's extension is paired and was heard from recently.
fn extension_connected(st: &ServerState, b: &NativeBrowser, now: i64) -> bool {
    if b.browser == crate::protocol::Browser::Unknown {
        return false;
    }
    let list = clients::list(&st.db.lock().unwrap().conn).unwrap_or_default();
    list.iter().any(|c| {
        c.kind == "browser"
            && c.browser == b.browser.as_str()
            && c.last_seen_at.is_some_and(|t| now - t < EXTENSION_FRESH_MS)
    })
}

/// Reads every enabled browser once.
pub fn sample_once(st: &Arc<ServerState>) {
    if !st.platform.native_browsers_supported() {
        return;
    }
    let s = match settings::load(&st.db.lock().unwrap().conn) {
        Ok(s) => s,
        Err(e) => return tracing::warn!(error = %e, "could not read settings"),
    };
    if s.paused || s.native_browsers.is_empty() {
        return;
    }
    let boot = st.platform.boot_id().unwrap_or_else(|| "boot-unknown".into());
    for id in &s.native_browsers {
        let Some(b) = native_browsers::by_id(id).filter(|b| st.platform.can_read_browser(b)) else {
            continue;
        };
        let now = now_ms();
        if extension_connected(st, b, now) {
            set_status(b.id, NativeState::Extension, None);
            continue;
        }
        match st.platform.read_browser(b) {
            NativeRead::NotRunning => set_status(b.id, NativeState::NotRunning, None),
            NativeRead::Denied => set_status(b.id, NativeState::Denied, None),
            NativeRead::Pending => set_status(b.id, NativeState::Waiting, None),
            NativeRead::Failed(e) => {
                tracing::debug!(browser = b.id, error = %e, "could not read browser");
                set_status(b.id, NativeState::Failed, None);
            }
            NativeRead::Tabs { pid, windows } => {
                let push = native_browsers::build_push(b, &windows, &native_browsers::session_id(&boot, pid), now);
                set_status(b.id, NativeState::Ok, Some(push.tabs.len()));
                super::local::store_own(st, &s, push, None);
            }
        }
    }
}

pub async fn run(st: Arc<ServerState>) {
    loop {
        let st2 = st.clone();
        let _ = tokio::task::spawn_blocking(move || sample_once(&st2)).await;
        tokio::time::sleep(INTERVAL).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::native_browsers::NativeWindow;
    use crate::db::Db;

    #[derive(Default)]
    struct FakeMac(Mutex<HashMap<&'static str, NativeRead>>);
    impl crate::platform::Platform for FakeMac {
        fn open_urls(&self, _: crate::protocol::Browser, _: &[String]) -> Result<(), String> {
            Ok(())
        }
        fn native_browsers_supported(&self) -> bool {
            true
        }
        fn can_read_browser(&self, b: &NativeBrowser) -> bool {
            !b.bundle_id.is_empty()
        }
        fn boot_id(&self) -> Option<String> {
            Some("boot-1".into())
        }
        fn read_browser(&self, b: &NativeBrowser) -> NativeRead {
            self.0
                .lock()
                .unwrap()
                .get(b.id)
                .cloned()
                .unwrap_or(NativeRead::NotRunning)
        }
    }

    fn tabs(urls: &[&str]) -> NativeRead {
        NativeRead::Tabs {
            pid: 7,
            windows: vec![NativeWindow {
                urls: urls.iter().map(|u| Some(u.to_string())).collect(),
                titles: urls.iter().map(|u| Some(u.to_string())).collect(),
                active: 1,
                incognito: false,
                pinned: vec![],
                id: None,
                bounds: None,
            }],
        }
    }

    #[tokio::test]
    async fn reads_only_enabled_browsers_and_reports_each_state() {
        let fake = FakeMac::default();
        fake.0
            .lock()
            .unwrap()
            .insert("safari", tabs(&["https://a.com/", "https://b.com/"]));
        fake.0.lock().unwrap().insert("chrome", NativeRead::Denied);
        fake.0.lock().unwrap().insert("edge", tabs(&["https://edge.com/"]));
        let db = Arc::new(Mutex::new(Db::open_in_memory().unwrap()));
        {
            let d = db.lock().unwrap();
            let mut s = settings::load(&d.conn).unwrap();
            s.native_browsers = vec!["safari".into(), "chrome".into()];
            settings::save(&d.conn, &s).unwrap();
        }
        let st = ServerState::with(db.clone(), Box::new(fake), Duration::from_secs(20));
        sample_once(&st);
        let r = report(&st);
        let state = |id: &str| r.browsers.iter().find(|b| b.id == id).unwrap().clone();
        assert_eq!(
            (state("safari").state, state("safari").tabs),
            (NativeState::Ok, Some(2))
        );
        assert_eq!(state("chrome").state, NativeState::Denied);
        assert_eq!(state("edge").state, NativeState::Off);
        let d = db.lock().unwrap();
        let latest = crate::db::recovery::current_for(&d.conn, "native-safari")
            .unwrap()
            .unwrap();
        assert_eq!(
            (
                latest.tab_count,
                latest.source_kind.as_str(),
                latest.browser_session_id.as_str()
            ),
            (2, "browser", "boot-1-pid7")
        );
        assert!(crate::db::recovery::current_for(&d.conn, "native-edge")
            .unwrap()
            .is_none());
    }
}
