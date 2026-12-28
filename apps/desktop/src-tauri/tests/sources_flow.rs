//! Sources beyond browsers, end to end: documents open in other apps ("This computer") come back
//! after a reboot and reopen in the app that had them; an editor's files reopen in the editor
//! itself when its extension isn't connected.

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tabkeeper_lib::core::apps::RunningApp;
use tabkeeper_lib::core::documents::{path_to_file_url, OpenDocument};
use tabkeeper_lib::core::native_browsers::{NativeBrowser, NativeRead, NativeWindow};
use tabkeeper_lib::db::Db;
use tabkeeper_lib::platform::Platform;
use tabkeeper_lib::protocol::{Bounds, Browser, ReopenTab};
use tabkeeper_lib::server::restore::{restore, RestoreRequest};
use tabkeeper_lib::server::{self, local, native, ServerEvent, ServerState};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

#[derive(Default)]
struct Machine {
    docs: Vec<OpenDocument>,
    boot: String,
    /// (app key or editor id, paths) for every reopen request.
    opened: Vec<(String, Vec<String>)>,
    /// What Safari answers over Apple Events.
    safari: Option<NativeRead>,
    /// Safari can be asked to reopen tabs in their windows; what it was asked.
    asked: Option<Vec<ReopenTab>>,
}

#[derive(Default, Clone)]
struct FakePlatform(Arc<Mutex<Machine>>);
impl Platform for FakePlatform {
    fn open_urls(&self, _: Browser, _: &[String]) -> Result<(), String> {
        Ok(())
    }
    fn open_documents(&self) -> Vec<OpenDocument> {
        self.0.lock().unwrap().docs.clone()
    }
    fn boot_id(&self) -> Option<String> {
        Some(self.0.lock().unwrap().boot.clone())
    }
    fn open_documents_in(&self, app: &RunningApp, paths: &[String]) -> Result<(), String> {
        self.0.lock().unwrap().opened.push((app.key(), paths.to_vec()));
        Ok(())
    }
    fn native_browsers_supported(&self) -> bool {
        true
    }
    fn can_read_browser(&self, b: &NativeBrowser) -> bool {
        !b.bundle_id.is_empty()
    }
    fn read_browser(&self, b: &NativeBrowser) -> NativeRead {
        match (b.id, &self.0.lock().unwrap().safari) {
            ("safari", Some(r)) => r.clone(),
            _ => NativeRead::NotRunning,
        }
    }
    fn reopen_in_native_browser(&self, _: &NativeBrowser, tabs: &[ReopenTab]) -> Option<Vec<bool>> {
        let asked = &mut self.0.lock().unwrap().asked;
        *asked.as_mut()? = tabs.to_vec();
        // The last one fails.
        Some((1..=tabs.len()).map(|i| i < tabs.len()).collect())
    }
    fn open_urls_in_bundle(&self, bundle: &str, urls: &[String]) -> Result<(), String> {
        self.0.lock().unwrap().opened.push((bundle.to_string(), urls.to_vec()));
        Ok(())
    }
    fn open_in_editor(&self, editor: &str, paths: &[String]) -> Result<(), String> {
        self.0.lock().unwrap().opened.push((editor.to_string(), paths.to_vec()));
        Ok(())
    }
}

fn app(name: &str, id: &str) -> RunningApp {
    RunningApp {
        exe_path: format!("/Applications/{name}.app"),
        display_name: name.into(),
        app_id: Some(id.into()),
        foreground: false,
    }
}

async fn start() -> (Arc<ServerState>, SocketAddr, FakePlatform) {
    let fake = FakePlatform::default();
    let db = Arc::new(Mutex::new(Db::open_in_memory().unwrap()));
    let st = ServerState::with(db, Box::new(fake.clone()), Duration::from_millis(1500));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(server::serve(st.clone(), listener));
    (st, addr, fake)
}

async fn wait_recovery(rx: &mut tokio::sync::broadcast::Receiver<ServerEvent>) -> (i64, String, Option<String>, usize) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let e = tokio::time::timeout_at(deadline, rx.recv())
            .await
            .expect("no recovery event")
            .unwrap();
        if let ServerEvent::RecoveryAvailable {
            recovery_id,
            source_kind,
            source_name,
            missing,
            ..
        } = e
        {
            return (recovery_id, source_kind, source_name, missing);
        }
    }
}

fn recovery_request(id: i64) -> RestoreRequest {
    serde_json::from_value(json!({ "what": "missing", "recoveryId": id })).unwrap()
}

#[tokio::test]
async fn documents_missing_after_a_reboot_reopen_in_their_own_apps() {
    let (st, _, fake) = start().await;
    let dir = tempfile::tempdir().unwrap();
    let file = |n: &str| {
        let p = dir.path().join(n);
        std::fs::write(&p, "x").unwrap();
        p.to_string_lossy().to_string()
    };
    let (report, a, b, script) = (file("Report.pages"), file("a.pdf"), file("b.pdf"), file("run.command"));
    let (pages, preview, terminal) = (
        app("Pages", "com.apple.iWork.Pages"),
        app("Preview", "com.apple.Preview"),
        app("Terminal", "com.apple.Terminal"),
    );
    let doc = |app: &RunningApp, p: &str| OpenDocument {
        app: app.clone(),
        path: p.into(),
        title: None,
    };

    let mut rx = st.events.subscribe();
    {
        let mut m = fake.0.lock().unwrap();
        m.boot = "boot-1".into();
        m.docs = vec![
            doc(&pages, &report),
            doc(&preview, &a),
            doc(&preview, &b),
            doc(&terminal, &script),
        ];
    }
    local::sample_once(&st);
    local::sample_once(&st);
    tokio::time::sleep(Duration::from_millis(50)).await;

    // Reboot: only one PDF is open again.
    {
        let mut m = fake.0.lock().unwrap();
        m.boot = "boot-2".into();
        m.docs = vec![doc(&preview, &a)];
    }
    local::sample_once(&st);
    local::sample_once(&st);
    let (id, kind, name, missing) = wait_recovery(&mut rx).await;
    assert_eq!(
        (kind.as_str(), name.as_deref(), missing),
        ("apps", Some(local::computer_name()), 3)
    );

    let out = restore(st.clone(), recovery_request(id)).await.unwrap();
    let mut opened = fake.0.lock().unwrap().opened.clone();
    opened.sort();
    assert_eq!(
        opened,
        [
            ("com.apple.Preview".to_string(), vec![b.clone()]),
            ("com.apple.iWork.Pages".to_string(), vec![report.clone()])
        ]
    );
    // The script recorded in Terminal is never run.
    assert_eq!(out.opened.len(), 2);
    assert_eq!(out.failed.len(), 1);
    assert_eq!(out.failed[0].url, path_to_file_url(&script).unwrap());
}

async fn http(addr: SocketAddr, method: &str, path: &str, token: Option<&str>, body: &Value) -> (u16, Value) {
    let mut s = TcpStream::connect(addr).await.unwrap();
    let body = body.to_string();
    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nOrigin: vscode-extension://tabkeeper.tabkeeper-vscode\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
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
    (
        status,
        out.split("\r\n\r\n")
            .nth(1)
            .and_then(|b| serde_json::from_str(b).ok())
            .unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn editor_files_reopen_in_the_editor_when_its_extension_is_offline() {
    let (st, addr, fake) = start().await;
    let dir = tempfile::tempdir().unwrap();
    let files: Vec<String> = ["main.rs", "lib.rs", "README.md"]
        .iter()
        .map(|n| {
            let p = dir.path().join(n);
            std::fs::write(&p, "x").unwrap();
            p.to_string_lossy().to_string()
        })
        .collect();
    let source = json!({ "kind": "editor", "app": "vscode", "name": "Visual Studio Code · api" });
    let code = st.pairing.lock().unwrap().current().code;
    let (s, v) = http(
        addr,
        "POST",
        "/v1/pair",
        None,
        &json!({ "code": code, "clientId": "vscode-0123456789abcdef", "browser": "unknown", "extensionVersion": "0.1.0", "source": source }),
    )
    .await;
    assert_eq!(s, 200, "{v}");
    let token = v["token"].as_str().unwrap().to_string();

    let push = |session: &str, at: i64, urls: &[String]| {
        json!({
            "protocol": 1, "clientId": "vscode-0123456789abcdef-wabc123", "browser": "unknown",
            "browserSessionId": session, "trigger": "change", "capturedAt": at, "buffered": false,
            "closing": false, "source": source,
            "windows": [{ "id": 1, "order": 0, "focused": true, "incognito": false }],
            "tabs": urls.iter().enumerate().map(|(i, u)| json!({
                "windowId": 1, "index": i, "url": u, "title": u, "active": i == 0, "pinned": false,
                "discarded": false, "status": "complete", "broken": false
            })).collect::<Vec<_>>()
        })
    };
    let mut urls: Vec<String> = files.iter().map(|p| path_to_file_url(p).unwrap()).collect();
    urls.push("untitled:Untitled-1".into());
    let mut rx = st.events.subscribe();
    for (session, at, n) in [
        ("sess-0001", 1_000, 4),
        ("sess-0001", 2_000, 4),
        ("sess-0002", 3_000, 1),
        ("sess-0002", 4_000, 1),
    ] {
        let (s, v) = http(
            addr,
            "POST",
            "/v1/snapshot",
            Some(&token),
            &push(session, at, &urls[..n]),
        )
        .await;
        assert_eq!(s, 200, "{v}");
    }
    let (id, kind, name, missing) = wait_recovery(&mut rx).await;
    assert_eq!(
        (kind.as_str(), name.as_deref(), missing),
        ("editor", Some("Visual Studio Code · api"), 3)
    );

    let out = restore(st.clone(), recovery_request(id)).await.unwrap();
    assert_eq!(out.via, "system");
    assert_eq!(
        fake.0.lock().unwrap().opened,
        [("vscode".to_string(), files[1..].to_vec())]
    );
    // An untitled buffer can only come back through the extension.
    assert_eq!(out.failed.len(), 1);
    assert_eq!(out.failed[0].url, "untitled:Untitled-1");
}

#[tokio::test]
async fn a_project_that_did_not_return_opens_its_folder_and_then_its_files() {
    let (st, addr, fake) = start().await;
    let dir = tempfile::tempdir().unwrap();
    let project = |name: &str| {
        let d = dir.path().join(name);
        std::fs::create_dir(&d).unwrap();
        let files: Vec<String> = ["a.rs", "b.rs"]
            .iter()
            .map(|n| {
                std::fs::write(d.join(n), "x").unwrap();
                d.join(n).to_string_lossy().to_string()
            })
            .collect();
        (d.to_string_lossy().to_string(), files)
    };
    let ((api, api_files), (web, web_files)) = (project("api"), project("web"));
    let install = "vscode-0123456789abcdef";
    let code = st.pairing.lock().unwrap().current().code;
    let source = json!({ "kind": "editor", "app": "vscode", "name": "Visual Studio Code" });
    let (_, v) = http(
        addr,
        "POST",
        "/v1/pair",
        None,
        &json!({ "code": code, "clientId": install, "browser": "unknown", "extensionVersion": "0.4.0", "source": source }),
    )
    .await;
    let token = v["token"].as_str().unwrap().to_string();
    let now = tabkeeper_lib::core::now_ms();
    let push = |name: &str, folder: &str, files: &[String], session: &str, at: i64| {
        json!({
            "protocol": 1, "clientId": format!("{install}-w{name}"), "browser": "unknown", "browserSessionId": session,
            "trigger": "change", "capturedAt": at, "buffered": false, "closing": false,
            "source": { "kind": "editor", "app": "vscode", "name": format!("Visual Studio Code · {name}"),
                        "project": { "uris": [path_to_file_url(folder).unwrap()], "view": "{\"columns\":1}" } },
            "windows": [{ "id": 1, "order": 0, "focused": true, "incognito": false }],
            "tabs": files.iter().enumerate().map(|(i, p)| json!({
                "windowId": 1, "index": i, "url": path_to_file_url(p).unwrap(), "title": p, "active": i == 0, "pinned": false,
                "groupId": 1, "discarded": false, "status": "complete", "broken": false,
                "position": { "line": 3, "character": 1, "top": 0 }
            })).collect::<Vec<_>>()
        })
    };
    let mut rx = st.events.subscribe();
    for body in [
        push("api", &api, &api_files, "sess-api-1", now - 60_000),
        push("web", &web, &web_files, "sess-web-1", now - 60_000),
        push("web", &web, &web_files, "sess-web-2", now), // the editor is back, with one project
    ] {
        let (s, v) = http(addr, "POST", "/v1/snapshot", Some(&token), &body).await;
        assert_eq!(s, 200, "{v}");
    }
    let (id, _, name, missing) = wait_recovery(&mut rx).await;
    assert_eq!((name.as_deref(), missing), (Some("Visual Studio Code · api"), 2));

    // No window connects here, so after the folder the files go to the editor's own program.
    let out = restore(st.clone(), recovery_request(id)).await.unwrap();
    assert_eq!((out.opened.len(), out.via.as_str()), (2, "system"));
    assert_eq!(
        fake.0.lock().unwrap().opened,
        [("vscode".to_string(), vec![api]), ("vscode".to_string(), api_files)]
    );
}

fn safari_tabs(pid: i32, urls: &[&str]) -> NativeRead {
    NativeRead::Tabs {
        pid,
        windows: vec![NativeWindow {
            urls: urls.iter().map(|u| Some(u.to_string())).collect(),
            titles: urls.iter().map(|u| Some(format!("Page {u}"))).collect(),
            active: 1,
            incognito: false,
            pinned: vec![],
            id: None,
            bounds: None,
        }],
    }
}

#[tokio::test]
async fn safari_without_the_extension_recovers_after_a_relaunch() {
    let (st, addr, fake) = start().await;
    {
        let db = st.db.lock().unwrap();
        let mut s = tabkeeper_lib::db::settings::load(&db.conn).unwrap();
        s.native_browsers = vec!["safari".into()];
        tabkeeper_lib::db::settings::save(&db.conn, &s).unwrap();
    }
    let seven = [
        "https://mail.example.com/inbox",
        "https://github.com/tauri-apps/tauri",
        "https://docs.rs/rusqlite/",
        "https://news.ycombinator.com/",
        "https://en.wikipedia.org/wiki/Time_machine",
        "https://example.org/recipes/soup",
        "javascript:alert(1)",
    ];
    let mut rx = st.events.subscribe();
    fake.0.lock().unwrap().boot = "boot-9".into();
    fake.0.lock().unwrap().safari = Some(safari_tabs(100, &seven));
    native::sample_once(&st);
    native::sample_once(&st);
    tokio::time::sleep(Duration::from_millis(50)).await;
    // Safari quit and was started again (new process) with 3 of its tabs.
    fake.0.lock().unwrap().safari = Some(safari_tabs(200, &seven[..3]));
    native::sample_once(&st);
    native::sample_once(&st);
    let (id, kind, name, missing) = wait_recovery(&mut rx).await;
    assert_eq!(
        (kind.as_str(), name.as_deref(), missing),
        ("browser", Some("Safari"), 4)
    );

    let out = restore(st.clone(), recovery_request(id)).await.unwrap();
    assert_eq!(out.via, "system");
    let opened = fake.0.lock().unwrap().opened.clone();
    assert_eq!(
        opened,
        [(
            "com.apple.Safari".to_string(),
            seven[3..6].iter().map(|u| u.to_string()).collect::<Vec<_>>()
        )]
    );
    // Never handed to the OS: only web pages are.
    assert_eq!(out.failed.len(), 1);
    assert_eq!(out.failed[0].url, "javascript:alert(1)");

    // No extension can pair as one of TabKeeper's own sources.
    let code = st.pairing.lock().unwrap().current().code;
    let (status, _) = http(
        addr,
        "POST",
        "/v1/pair",
        None,
        &json!({ "code": code, "clientId": "native-safari", "browser": "safari", "extensionVersion": "0.2.0" }),
    )
    .await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn safari_tabs_go_back_to_their_own_windows() {
    let (st, _, fake) = start().await;
    {
        let db = st.db.lock().unwrap();
        let mut s = tabkeeper_lib::db::settings::load(&db.conn).unwrap();
        s.native_browsers = vec!["safari".into()];
        tabkeeper_lib::db::settings::save(&db.conn, &s).unwrap();
    }
    let right = Bounds {
        left: 700,
        top: 30,
        width: 600,
        height: 800,
    };
    let read = |pid: i32, windows: &[(i64, Option<Bounds>, &[&str])]| {
        let windows = windows.iter().map(|(id, bounds, urls)| {
            let NativeRead::Tabs { mut windows, .. } = safari_tabs(pid, urls) else {
                panic!()
            };
            (windows[0].id, windows[0].bounds) = (Some(*id), *bounds);
            windows.remove(0)
        });
        Some(NativeRead::Tabs {
            pid,
            windows: windows.collect(),
        })
    };
    let (a, b, c, d) = ("https://a.com/", "https://b.com/", "https://c.com/", "https://d.com/");
    let mut rx = st.events.subscribe();
    {
        let mut m = fake.0.lock().unwrap();
        m.boot = "boot-9".into();
        m.asked = Some(vec![]);
        m.safari = read(100, &[(11, None, &[a, b]), (12, Some(right), &[c, d])]);
    }
    native::sample_once(&st);
    // Two sessions in the same millisecond have no order.
    tokio::time::sleep(Duration::from_millis(50)).await;
    // Relaunched: the left window is back with one tab, the right one is gone.
    fake.0.lock().unwrap().safari = read(200, &[(57, None, &[a])]);
    native::sample_once(&st);
    native::sample_once(&st);
    let (id, ..) = wait_recovery(&mut rx).await;

    let out = restore(st.clone(), recovery_request(id)).await.unwrap();
    let m = fake.0.lock().unwrap();
    let asked: Vec<_> = m
        .asked
        .as_ref()
        .unwrap()
        .iter()
        .map(|t| (t.url.as_str(), t.window_id, t.bounds))
        .collect();
    assert_eq!(
        asked,
        [(b, Some(57), None), (c, None, Some(right)), (d, None, Some(right))]
    );
    // Told which one failed, and nothing is opened twice.
    assert_eq!(
        (out.opened.len(), out.failed.len(), out.failed[0].url.as_str()),
        (2, 1, d)
    );
    assert!(m.opened.is_empty());
}
