//! AppKit calls behind the island window: where the notch is, and placing a window over the menu
//! bar. Everything here must run on the main thread; off it, the functions do nothing.

use std::ffi::c_void;

use objc2::{sel, MainThreadMarker};
use objc2_app_kit::{NSScreen, NSStatusWindowLevel, NSWindow};
use objc2_foundation::{NSObjectProtocol, NSPoint, NSRect, NSSize};

use crate::island::{Anchor, Notch};

fn notch_of(s: &NSScreen) -> Option<Notch> {
    // macOS 12 and later; the app still runs on 11.
    if !s.respondsToSelector(sel!(safeAreaInsets)) || !s.respondsToSelector(sel!(auxiliaryTopLeftArea)) {
        return None;
    }
    let height = s.safeAreaInsets().top;
    let (left, right) = (s.auxiliaryTopLeftArea(), s.auxiliaryTopRightArea());
    let x = left.origin.x + left.size.width;
    let width = right.origin.x - x;
    (height > 0.0 && width > 0.0).then_some(Notch { x, width, height })
}

/// The screen with a notch if there is one, otherwise the one with the menu bar. Coordinates have
/// their origin at the top left of the main screen, y downwards.
pub fn anchor() -> Option<Anchor> {
    let screens = NSScreen::screens(MainThreadMarker::new()?);
    let main = screens.iter().next()?;
    let main_h = main.frame().size.height;
    let (screen, notch) = screens
        .iter()
        .find_map(|s| notch_of(&s).map(|n| (s, Some(n))))
        .unwrap_or((main, None));
    let (f, v) = (screen.frame(), screen.visibleFrame());
    let top = f.origin.y + f.size.height;
    // Zero when the menu bar hides itself; use its usual height then.
    let menu_bar = top - (v.origin.y + v.size.height);
    Some(Anchor {
        x: f.origin.x,
        y: main_h - top,
        width: f.size.width,
        bar: notch.map_or(if menu_bar >= 20.0 { menu_bar - 1.0 } else { 24.0 }, |n| n.height),
        notch,
    })
}

fn window<'a>(ns: *mut c_void) -> Option<&'a NSWindow> {
    MainThreadMarker::new()?;
    // SAFETY: `ns` comes from `WebviewWindow::ns_window` of a live window, and this is the main thread.
    unsafe { ns.cast::<NSWindow>().as_ref() }
}

/// Sets size and position in one step, so the pill does not jump while it grows.
pub fn set_frame(ns: *mut c_void, x: f64, y: f64, w: f64, h: f64) {
    let (Some(win), Some(mtm)) = (window(ns), MainThreadMarker::new()) else {
        return;
    };
    let Some(main) = NSScreen::screens(mtm).iter().next() else {
        return;
    };
    let bottom = main.frame().size.height - y - h;
    win.setFrame_display(NSRect::new(NSPoint::new(x, bottom), NSSize::new(w, h)), true);
}

pub fn raise_above_menu_bar(ns: *mut c_void) {
    if let Some(win) = window(ns) {
        win.setLevel(NSStatusWindowLevel);
    }
}
