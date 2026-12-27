//! Desktop-shell glue that needs Tauri: the tray icon and its popover window, the tray menu,
//! close-to-tray, global shortcuts and launch at login.
//!
//! Tray behavior by OS (decisions.md D16):
//! - macOS and Windows: left click toggles a popover window placed at the tray icon, which hides
//!   when it loses focus; right click shows the menu.
//! - Linux: AppIndicator only supports a menu, so the menu is all there is; "Open TabKeeper" in it
//!   shows the main window.

use std::sync::Mutex;

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Rect, Runtime, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::db::{recovery, settings, settings::Settings};
use crate::AppState;

pub const MAIN: &str = "main";
pub const TRAY: &str = "tray";
const TRAY_ID: &str = "tabkeeper";
const POPOVER_W: f64 = 360.0;
const POPOVER_H: f64 = 540.0;

/// Menu items whose text or check state changes.
pub struct TrayHandles<R: Runtime> {
    status: MenuItem<R>,
    pause: CheckMenuItem<R>,
    badge: Mutex<bool>,
}

/// Shortcuts currently registered: (open palette, snapshot now).
#[derive(Default)]
pub struct Shortcuts(pub Mutex<(Option<Shortcut>, Option<Shortcut>)>);

fn icon(badge: bool) -> Image<'static> {
    let bytes: &'static [u8] = if cfg!(target_os = "macos") {
        if badge {
            include_bytes!("../icons/tray/template-badge.png")
        } else {
            include_bytes!("../icons/tray/template.png")
        }
    } else if badge {
        include_bytes!("../icons/tray/color-badge.png")
    } else {
        include_bytes!("../icons/tray/color.png")
    };
    Image::from_bytes(bytes).expect("tray icon PNG is valid")
}

pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    if let Some(t) = app.get_webview_window(TRAY) {
        let _ = t.hide();
    }
}

/// What the main window should open on, when asked from the tray popover or the island. Each window
/// has its own UI state, so the main one has to be told.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum OpenTarget {
    Snapshot { id: i64 },
    Recovery { id: i64 },
    Search,
}

pub fn show_main_at<R: Runtime>(app: &AppHandle<R>, open: Option<OpenTarget>) {
    show_main(app);
    if let Some(target) = open {
        let _ = app.emit_to(MAIN, "open-target", target);
    }
}

/// Where the popover goes: centered on the icon, below it when the tray is at the top of the
/// screen (macOS menu bar), above it otherwise (Windows taskbar), kept on the monitor.
pub fn popover_position(
    icon_x: f64,
    icon_y: f64,
    icon_w: f64,
    icon_h: f64,
    w: f64,
    h: f64,
    mon: (f64, f64, f64, f64),
) -> (f64, f64) {
    let (mx, my, mw, mh) = mon;
    let mut x = icon_x + icon_w / 2.0 - w / 2.0;
    x = x.clamp(mx + 8.0, mx + mw - w - 8.0);
    let top_half = icon_y < my + mh / 2.0;
    let y = if top_half {
        icon_y + icon_h + 6.0
    } else {
        icon_y - h - 6.0
    };
    (x, y.clamp(my, my + mh - h))
}

fn toggle_popover<R: Runtime>(app: &AppHandle<R>, rect: Rect) {
    let Some(win) = app.get_webview_window(TRAY) else {
        return;
    };
    if win.is_visible().unwrap_or(false) {
        let _ = win.hide();
        return;
    }
    let scale = win.scale_factor().unwrap_or(1.0);
    let pos = rect.position.to_physical::<f64>(scale);
    let size = rect.size.to_physical::<f64>(scale);
    let monitor = win
        .monitor_from_point(pos.x, pos.y)
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten());
    let mon = monitor
        .map(|m| {
            (
                m.position().x as f64,
                m.position().y as f64,
                m.size().width as f64,
                m.size().height as f64,
            )
        })
        .unwrap_or((0.0, 0.0, 1920.0 * scale, 1080.0 * scale));
    let (x, y) = popover_position(
        pos.x,
        pos.y,
        size.width,
        size.height,
        POPOVER_W * scale,
        POPOVER_H * scale,
        mon,
    );
    let _ = win.set_position(PhysicalPosition::new(x, y));
    let _ = win.show();
    let _ = win.set_focus();
}

pub fn setup_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    // The popover is a separate, borderless window that renders the same UI at ?view=tray.
    WebviewWindowBuilder::new(app, TRAY, WebviewUrl::App("index.html#tray".into()))
        .title("TabKeeper")
        .inner_size(POPOVER_W, POPOVER_H)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;

    let status = MenuItem::with_id(app, "status", "TabKeeper", false, None::<&str>)?;
    let pause = CheckMenuItem::with_id(app, "pause", "Pause tracking", true, false, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "snapshot", "Snapshot now", true, None::<&str>)?,
            &pause,
            &MenuItem::with_id(app, "open", "Open TabKeeper", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Quit TabKeeper", true, None::<&str>)?,
        ],
    )?;
    app.manage(TrayHandles {
        status,
        pause,
        badge: Mutex::new(false),
    });

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon(false))
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip("TabKeeper")
        .menu(&menu)
        // On Linux the menu is the only interaction available, so it opens on any click.
        .show_menu_on_left_click(cfg!(target_os = "linux"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "snapshot" => {
                snapshot_now(app);
            }
            "pause" => {
                let state = app.state::<AppState>();
                let paused = settings::load(&state.db.lock().unwrap().conn)
                    .map(|s| s.paused)
                    .unwrap_or(false);
                let _ = crate::server::set_paused(&state.server, !paused);
                refresh_tray(app);
            }
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                if !cfg!(target_os = "linux") {
                    toggle_popover(tray.app_handle(), rect);
                }
            }
        })
        .build(app)?;
    refresh_tray(app);
    Ok(())
}

/// Updates the badge (a recovery is waiting), the pause check and the status line.
pub fn refresh_tray<R: Runtime>(app: &AppHandle<R>) {
    let Some(h) = app.try_state::<TrayHandles<R>>() else {
        return;
    };
    let state = app.state::<AppState>();
    let (paused, waiting) = {
        let db = state.db.lock().unwrap();
        let paused = settings::load(&db.conn).map(|s| s.paused).unwrap_or(false);
        // view() resolves recoveries whose tabs are all back, so the badge clears by itself.
        let waiting = recovery::list_open(&db.conn)
            .unwrap_or_default()
            .iter()
            .filter(|r| {
                recovery::view(&db.conn, r.id)
                    .ok()
                    .flatten()
                    .is_some_and(|v| v.recovery.status == "open")
            })
            .count();
        (paused, waiting)
    };
    let _ = h.pause.set_checked(paused);
    let text = if waiting > 0 {
        format!("{waiting} recovery waiting")
    } else if paused {
        "Tracking paused".to_string()
    } else {
        "Tracking".to_string()
    };
    let _ = h.status.set_text(text);
    let mut badge = h.badge.lock().unwrap();
    if *badge != (waiting > 0) {
        *badge = waiting > 0;
        if let Some(tray) = app.tray_by_id(TRAY_ID) {
            let _ = tray.set_icon(Some(icon(*badge)));
            let _ = tray.set_icon_as_template(cfg!(target_os = "macos"));
        }
    }
}

/// Asks every connected browser for a snapshot (tray, global shortcut, app button).
pub fn snapshot_now<R: Runtime>(app: &AppHandle<R>) -> usize {
    let server = app.state::<AppState>().server.clone();
    let n = crate::server::ws::request_snapshots(&server);
    // Browsers read without the extension are read right away too.
    tauri::async_runtime::spawn_blocking(move || crate::server::native::sample_once(&server));
    tracing::info!(browsers = n, "snapshot requested");
    n
}

/// Registers the two global shortcuts from settings. Empty strings disable a shortcut.
/// Shortcuts do not work under Wayland (decisions.md D17); registration then fails quietly there.
pub fn apply_shortcuts<R: Runtime>(app: &AppHandle<R>, s: &Settings) -> Result<(), String> {
    let parse = |v: &str| -> Result<Option<Shortcut>, String> {
        if v.trim().is_empty() {
            Ok(None)
        } else {
            v.parse::<Shortcut>()
                .map(Some)
                .map_err(|e| format!("“{v}” is not a valid shortcut: {e}"))
        }
    };
    let palette = parse(&s.shortcut_palette)?;
    let snapshot = parse(&s.shortcut_snapshot)?;
    if palette.is_some() && palette == snapshot {
        return Err("The two shortcuts must be different.".into());
    }
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    for sc in [palette, snapshot].into_iter().flatten() {
        gs.register(sc).map_err(|e| format!("could not register {sc}: {e}"))?;
    }
    *app.state::<Shortcuts>().0.lock().unwrap() = (palette, snapshot);
    Ok(())
}

pub fn on_shortcut<R: Runtime>(app: &AppHandle<R>, shortcut: &Shortcut, state: ShortcutState) {
    if state != ShortcutState::Pressed {
        return;
    }
    let (palette, snapshot) = *app.state::<Shortcuts>().0.lock().unwrap();
    if Some(*shortcut) == palette {
        show_main(app);
        let _ = app.emit_to(MAIN, "open-palette", ());
    } else if Some(*shortcut) == snapshot {
        snapshot_now(app);
    }
}

pub fn apply_autostart<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let al = app.autolaunch();
    let now = al.is_enabled().unwrap_or(false);
    if now == enabled {
        return Ok(());
    }
    if enabled { al.enable() } else { al.disable() }.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{popover_position, OpenTarget};

    #[test]
    fn open_target_matches_the_ui() {
        let t: OpenTarget = serde_json::from_str(r#"{"type":"snapshot","id":7}"#).unwrap();
        assert_eq!(t, OpenTarget::Snapshot { id: 7 });
        assert_eq!(
            serde_json::to_string(&OpenTarget::Search).unwrap(),
            r#"{"type":"search"}"#
        );
    }

    #[test]
    fn popover_goes_below_a_top_tray_and_above_a_bottom_tray() {
        // macOS menu bar: icon at the top right.
        let (x, y) = popover_position(1800.0, 0.0, 44.0, 44.0, 720.0, 1080.0, (0.0, 0.0, 2880.0, 1800.0));
        assert_eq!((x, y), (1462.0, 50.0));
        // Windows taskbar: icon at the bottom right, popover kept on screen.
        let (x, y) = popover_position(1880.0, 1040.0, 32.0, 40.0, 360.0, 540.0, (0.0, 0.0, 1920.0, 1080.0));
        assert_eq!((x, y), (1552.0, 494.0));
        // Second monitor to the left.
        let (x, _) = popover_position(-100.0, 0.0, 20.0, 20.0, 360.0, 540.0, (-1920.0, 0.0, 1920.0, 1080.0));
        assert_eq!(x, -368.0, "clamped so the whole popover stays on the left monitor");
    }
}
