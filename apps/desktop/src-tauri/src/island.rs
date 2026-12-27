//! The island: an optional always-on-top control at the top center of the main screen
//! (decisions.md D56). On a Mac with a notch it grows out of the notch; on other Macs it is a pill
//! in the menu bar; on Windows and Linux a pill just under the top edge of the work area.
//!
//! The window is only ever as large as the shape drawn in it, so nothing around the pill blocks
//! clicks. The UI asks for a size; this file decides where that goes.

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::db::settings;
use crate::AppState;

pub const ISLAND: &str = "island";

/// Gap between the top edge and the pill where there is no menu bar to sit in.
#[cfg(not(target_os = "macos"))]
const EDGE_GAP: f64 = 6.0;
const DEFAULT_BAR: f64 = 32.0;

/// A camera notch, in logical points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Notch {
    pub x: f64,
    pub width: f64,
    pub height: f64,
}

/// Where the island hangs: the screen's left, top and width, and what is at its top edge.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Anchor {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    /// Height of the strip the collapsed pill fills (the menu bar on a Mac).
    pub bar: f64,
    pub notch: Option<Notch>,
}

/// What the UI needs to know to draw around the notch. Zeros when there is none.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IslandPlace {
    pub notch_width: f64,
    pub notch_height: f64,
    pub bar_height: f64,
}

impl From<Anchor> for IslandPlace {
    fn from(a: Anchor) -> Self {
        IslandPlace {
            notch_width: a.notch.map_or(0.0, |n| n.width),
            notch_height: a.notch.map_or(0.0, |n| n.height),
            bar_height: a.bar,
        }
    }
}

/// Clamps a size asked for by the UI: never larger than a small panel, never wider than the screen.
pub fn clamp_size(width: f64, height: f64, a: &Anchor) -> (f64, f64) {
    let finite = |v: f64, d: f64| if v.is_finite() { v } else { d };
    (
        finite(width, 160.0).clamp(80.0, 640.0).min(a.width),
        finite(height, DEFAULT_BAR).clamp(20.0, 480.0),
    )
}

/// Top-left corner for a window of `width`: centered on the notch, or on the screen without one.
pub fn position(width: f64, a: &Anchor) -> (f64, f64) {
    let center = a.notch.map_or(a.x + a.width / 2.0, |n| n.x + n.width / 2.0);
    ((center - width / 2.0).round(), a.y)
}

#[cfg(target_os = "macos")]
fn anchor<R: Runtime>(_win: &WebviewWindow<R>) -> Option<Anchor> {
    crate::platform::macos_screen::anchor()
}

#[cfg(not(target_os = "macos"))]
fn anchor<R: Runtime>(win: &WebviewWindow<R>) -> Option<Anchor> {
    let m = win.primary_monitor().ok().flatten()?;
    let s = m.scale_factor();
    let area = m.work_area();
    Some(Anchor {
        x: area.position.x as f64 / s,
        y: area.position.y as f64 / s + EDGE_GAP,
        width: area.size.width as f64 / s,
        bar: DEFAULT_BAR,
        notch: None,
    })
}

/// What the island would be on this computer, right now. The UI words the setting after it and
/// greys it out where the island can't work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandFit {
    /// macOS: around the camera notch.
    Notch,
    /// macOS without a notch: a pill in the menu bar.
    MenuBar,
    /// Windows, and Linux under X11: a pill at the top edge.
    TopEdge,
    /// Linux under Wayland, where an app can't place its own window or keep it on top.
    Wayland,
}

/// Whether GTK opens our windows on Wayland, from the environment. `GDK_BACKEND=x11` (which
/// AppImages set) means XWayland, where the island works.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn on_wayland(gdk_backend: Option<&str>, wayland_display: Option<&str>) -> bool {
    match gdk_backend.and_then(|b| b.split(',').next()).map(str::trim) {
        Some("x11") => false,
        Some("wayland") => true,
        _ => wayland_display.is_some_and(|d| !d.is_empty()),
    }
}

#[cfg(target_os = "linux")]
fn fit_here() -> IslandFit {
    let env = |k: &str| std::env::var(k).ok();
    if on_wayland(env("GDK_BACKEND").as_deref(), env("WAYLAND_DISPLAY").as_deref()) {
        IslandFit::Wayland
    } else {
        IslandFit::TopEdge
    }
}

#[cfg(windows)]
fn fit_here() -> IslandFit {
    IslandFit::TopEdge
}

/// Must run on the main thread (AppKit).
#[cfg(target_os = "macos")]
fn fit_here() -> IslandFit {
    match crate::platform::macos_screen::anchor() {
        Some(a) if a.notch.is_some() => IslandFit::Notch,
        _ => IslandFit::MenuBar,
    }
}

pub async fn fit<R: Runtime>(app: &AppHandle<R>) -> Result<IslandFit, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(fit_here());
    })
    .map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())
}

/// Sizes and places the window. Must run on the main thread (AppKit). Returns the surroundings.
fn place<R: Runtime>(win: &WebviewWindow<R>, width: f64, height: f64) -> Option<IslandPlace> {
    let a = anchor(win)?;
    let (w, h) = clamp_size(width, height, &a);
    let (x, y) = position(w, &a);
    #[cfg(target_os = "macos")]
    if let Ok(ns) = win.ns_window() {
        crate::platform::macos_screen::set_frame(ns, x, y, w, h);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = win.set_size(tauri::LogicalSize::new(w, h));
        let _ = win.set_position(tauri::LogicalPosition::new(x, y));
    }
    Some(a.into())
}

/// The UI's request for a new size; also how it learns about the notch.
pub async fn resize<R: Runtime>(app: &AppHandle<R>, width: f64, height: f64) -> Result<IslandPlace, String> {
    let win = app.get_webview_window(ISLAND).ok_or("the island is off")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(place(&win, width, height));
    })
    .map_err(|e| e.to_string())?;
    rx.await.ok().flatten().ok_or_else(|| "no screen".into())
}

/// Opens or closes the island window to match the saved setting. Call from an async task, not from
/// a synchronous command: creating a window there can deadlock on Windows.
pub fn sync<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let on = settings::load(&app.state::<AppState>().db.lock().unwrap().conn)
        .map(|s| s.island)
        .unwrap_or(false);
    // The setting stays as it is: the same account may log in to an X11 session next time.
    #[cfg(target_os = "linux")]
    let on = on && fit_here() != IslandFit::Wayland;
    match (on, app.get_webview_window(ISLAND)) {
        (true, None) => {
            let win = WebviewWindowBuilder::new(app, ISLAND, WebviewUrl::App("index.html#island".into()))
                .title("TabKeeper island")
                .inner_size(160.0, DEFAULT_BAR)
                .resizable(false)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .always_on_top(true)
                .visible_on_all_workspaces(true)
                .skip_taskbar(true)
                .focused(false)
                .accept_first_mouse(true)
                .build()?;
            let w = win.clone();
            app.run_on_main_thread(move || {
                #[cfg(target_os = "macos")]
                if let Ok(ns) = w.ns_window() {
                    crate::platform::macos_screen::raise_above_menu_bar(ns);
                }
                place(&w, 160.0, DEFAULT_BAR);
            })?;
            tracing::info!("island on");
        }
        (false, Some(win)) => {
            win.destroy()?;
            tracing::info!("island off");
        }
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTCHED: Anchor = Anchor {
        x: 0.0,
        y: 0.0,
        width: 1512.0,
        bar: 32.0,
        notch: Some(Notch {
            x: 663.5,
            width: 185.0,
            height: 32.0,
        }),
    };

    #[test]
    fn centers_on_the_notch_and_on_the_screen() {
        assert_eq!(position(305.0, &NOTCHED), (604.0, 0.0));
        // Growing keeps the same center.
        assert_eq!(position(425.0, &NOTCHED), (544.0, 0.0));
        let second = Anchor {
            x: -1920.0,
            y: 6.0,
            width: 1920.0,
            bar: 32.0,
            notch: None,
        };
        assert_eq!(position(160.0, &second), (-1040.0, 6.0));
    }

    #[test]
    fn wayland_is_told_apart_from_xwayland() {
        assert!(on_wayland(None, Some("wayland-0")));
        assert!(on_wayland(Some("wayland,x11"), None));
        assert!(!on_wayland(Some("x11"), Some("wayland-0")));
        assert!(!on_wayland(None, None));
        assert!(!on_wayland(None, Some("")));
        assert_eq!(serde_json::to_string(&IslandFit::MenuBar).unwrap(), "\"menuBar\"");
    }

    #[test]
    fn sizes_are_clamped() {
        assert_eq!(clamp_size(5000.0, 5000.0, &NOTCHED), (640.0, 480.0));
        assert_eq!(clamp_size(0.0, 0.0, &NOTCHED), (80.0, 20.0));
        assert_eq!(clamp_size(f64::NAN, f64::INFINITY, &NOTCHED), (160.0, 32.0));
        let narrow = Anchor {
            width: 400.0,
            ..NOTCHED
        };
        assert_eq!(clamp_size(420.0, 200.0, &narrow).0, 400.0);
    }

    #[test]
    fn place_reports_the_notch() {
        let p = IslandPlace::from(NOTCHED);
        assert_eq!((p.notch_width, p.notch_height, p.bar_height), (185.0, 32.0, 32.0));
        assert_eq!(IslandPlace::from(Anchor { notch: None, ..NOTCHED }).notch_width, 0.0);
    }
}
