//! Glue between incoming snapshots and the recovery engine: start a settle tracker when a new
//! browser session appears, feed it the following snapshots, and evaluate once it settles (or
//! times out). Announces a recovery with `ServerEvent::RecoveryAvailable`.

use std::sync::Arc;

use super::{ServerEvent, ServerState};
use crate::core::now_ms;
use crate::core::settle::Settle;
use crate::db::recovery::{self, RecoveryView};

pub fn on_snapshot(st: &Arc<ServerState>, client_id: &str, session_id: &str, hash: &str, new_session: bool) {
    let now = now_ms();
    if new_session {
        let timeout = st.settle_timeout;
        st.settles.lock().unwrap().insert(
            client_id.to_string(),
            Settle::with_timeout(session_id, now, hash, timeout.as_millis() as i64),
        );
        let (st, client, session) = (st.clone(), client_id.to_string(), session_id.to_string());
        tokio::spawn(async move {
            tokio::time::sleep(timeout).await;
            let fire = {
                let mut settles = st.settles.lock().unwrap();
                settles
                    .get_mut(&client)
                    .is_some_and(|s| s.session_id == session && s.check_timeout(now_ms()))
            };
            if fire {
                evaluate(st, client, session).await;
            }
        });
        return;
    }
    let fire = {
        let mut settles = st.settles.lock().unwrap();
        settles
            .get_mut(client_id)
            .is_some_and(|s| s.session_id == session_id && s.observe(hash, now))
    };
    if fire {
        tokio::spawn(evaluate(st.clone(), client_id.to_string(), session_id.to_string()));
    }
}

/// Runs the comparison for a settled session and announces it if anything needs attention.
pub async fn evaluate(st: Arc<ServerState>, client_id: String, session_id: String) -> Option<RecoveryView> {
    let db = st.db.clone();
    let (c, s) = (client_id.clone(), session_id.clone());
    let view = tokio::task::spawn_blocking(move || recovery::evaluate(&db.lock().unwrap().conn, &c, &s, now_ms()))
        .await
        .ok()?;
    st.settles.lock().unwrap().remove(&client_id);
    match view {
        Ok(Some(v)) => {
            announce(&st, &v);
            Some(v)
        }
        Ok(None) => {
            tracing::info!("browser session settled; nothing missing");
            None
        }
        Err(e) => {
            tracing::error!(error = %e, "recovery evaluation failed");
            None
        }
    }
}

pub fn announce(st: &ServerState, v: &RecoveryView) {
    tracing::info!(
        recovery_id = v.recovery.id,
        missing = v.missing.len(),
        suspect = v.suspect.len(),
        "recovery available"
    );
    let _ = st.events.send(ServerEvent::RecoveryAvailable {
        recovery_id: v.recovery.id,
        client_id: v.recovery.client_id.clone(),
        browser: v.recovery.browser.clone(),
        source_kind: v.baseline.source_kind.clone(),
        source_name: v.baseline.source_name.clone(),
        whole_project: v.recovery.session_id.starts_with(recovery::CLOSED_SESSION_PREFIX) && v.current.tab_count == 0,
        tabs_before: v.baseline.tab_count,
        tabs_now: v.current.tab_count,
        missing: v.missing.len(),
        suspect: v.suspect.len(),
    });
}

/// "Chrome reopened with 3 tabs. You had 7. 4 are missing." Used by the notification and banner.
/// Editors: "Visual Studio Code · api reopened with 2 files." This computer: "This Mac restarted
/// with 1 document open." Same wording as `recoveryMessage` in the UI.
pub fn message(browser: &str, before: i64, now: i64, missing: usize, suspect: usize) -> String {
    message_for("browser", browser, None, before, now, missing, suspect)
}

/// For an editor project whose window didn't come back. Same wording as `projectMessage` in the UI.
pub fn project_message(source_name: Option<&str>, before: i64) -> String {
    let files = if before == 1 {
        "1 file".to_string()
    } else {
        format!("{before} files")
    };
    format!(
        "{} didn't come back. It had {files} open.",
        source_name.unwrap_or("A project")
    )
}

pub fn message_for(
    kind: &str,
    browser: &str,
    source_name: Option<&str>,
    before: i64,
    now: i64,
    missing: usize,
    suspect: usize,
) -> String {
    let (noun, verb, tail) = match kind {
        "editor" => ("file", "reopened with", ""),
        "apps" => ("document", "restarted with", " open"),
        _ => ("tab", "reopened with", ""),
    };
    let name = source_name
        .map(str::to_string)
        .unwrap_or_else(|| browser_name(browser).to_string());
    let count = |n: i64| {
        if n == 1 {
            format!("1 {noun}")
        } else {
            format!("{n} {noun}s")
        }
    };
    let mut out = format!("{name} {verb} {}{tail}. You had {before}.", count(now));
    if missing > 0 {
        out.push_str(&format!(
            " {missing} {} missing.",
            if missing == 1 { "is" } else { "are" }
        ));
    }
    if suspect > 0 {
        out.push_str(&format!(
            " {suspect} {} not loading.",
            if suspect == 1 { "is" } else { "are" }
        ));
    }
    out
}

pub fn browser_name(b: &str) -> &'static str {
    match b {
        "chrome" => "Chrome",
        "edge" => "Edge",
        "brave" => "Brave",
        "firefox" => "Firefox",
        "arc" => "Arc",
        "opera" => "Opera",
        "safari" => "Safari",
        _ => "Your browser",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_text() {
        assert_eq!(
            message("chrome", 7, 3, 4, 0),
            "Chrome reopened with 3 tabs. You had 7. 4 are missing."
        );
        assert_eq!(
            message("firefox", 2, 1, 1, 1),
            "Firefox reopened with 1 tab. You had 2. 1 is missing. 1 is not loading."
        );
        assert_eq!(
            message("unknown", 5, 0, 5, 0),
            "Your browser reopened with 0 tabs. You had 5. 5 are missing."
        );
    }

    #[test]
    fn a_whole_project_is_named() {
        assert_eq!(
            project_message(Some("Visual Studio Code · api"), 4),
            "Visual Studio Code · api didn't come back. It had 4 files open."
        );
    }

    #[test]
    fn messages_name_editors_and_this_computer() {
        assert_eq!(
            message_for("editor", "unknown", Some("Visual Studio Code · api"), 4, 2, 2, 0),
            "Visual Studio Code · api reopened with 2 files. You had 4. 2 are missing."
        );
        assert_eq!(
            message_for("apps", "unknown", Some("This Mac"), 4, 1, 3, 0),
            "This Mac restarted with 1 document open. You had 4. 3 are missing."
        );
    }
}
