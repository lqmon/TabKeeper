//! macOS: documents open in other apps, through the Accessibility API. Each window of a
//! document-based app (Pages, Preview, TextEdit, Xcode, ...) exposes `AXDocument`, the file URL it
//! shows. Reading it needs the user's one-time Accessibility permission for TabKeeper; without it
//! nothing is read. A short messaging timeout keeps a frozen app from stalling sampling.

#![allow(non_upper_case_globals)]

use std::ffi::{c_char, c_void, CStr};

use objc2_app_kit::{NSApplicationActivationPolicy, NSWorkspace};

use crate::core::apps::RunningApp;
use crate::core::documents::{file_url_to_path, OpenDocument};

type CFTypeRef = *const c_void;
type CFStringRef = *const c_void;
type CFArrayRef = *const c_void;
type CFDictionaryRef = *const c_void;
type AXUIElementRef = *const c_void;

const UTF8: u32 = 0x0800_0100;
const AX_SUCCESS: i32 = 0;
const MAX_WINDOWS_PER_APP: isize = 50;

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    static kAXTrustedCheckOptionPrompt: CFStringRef;
    fn AXIsProcessTrusted() -> u8;
    fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> u8;
    fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
    fn AXUIElementCopyAttributeValue(element: AXUIElementRef, attribute: CFStringRef, value: *mut CFTypeRef) -> i32;
    fn AXUIElementSetMessagingTimeout(element: AXUIElementRef, timeout_seconds: f32) -> i32;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    static kCFBooleanTrue: CFTypeRef;
    static kCFTypeDictionaryKeyCallBacks: c_void;
    static kCFTypeDictionaryValueCallBacks: c_void;
    fn CFRelease(cf: CFTypeRef);
    fn CFGetTypeID(cf: CFTypeRef) -> usize;
    fn CFStringGetTypeID() -> usize;
    fn CFArrayGetTypeID() -> usize;
    fn CFArrayGetCount(array: CFArrayRef) -> isize;
    fn CFArrayGetValueAtIndex(array: CFArrayRef, index: isize) -> CFTypeRef;
    fn CFStringCreateWithBytes(
        alloc: CFTypeRef,
        bytes: *const u8,
        len: isize,
        encoding: u32,
        external: u8,
    ) -> CFStringRef;
    fn CFStringGetLength(s: CFStringRef) -> isize;
    fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
    fn CFStringGetCString(s: CFStringRef, buffer: *mut c_char, size: isize, encoding: u32) -> u8;
    fn CFDictionaryCreate(
        alloc: CFTypeRef,
        keys: *const CFTypeRef,
        values: *const CFTypeRef,
        count: isize,
        key_callbacks: *const c_void,
        value_callbacks: *const c_void,
    ) -> CFDictionaryRef;
}

/// An owned CF object, released on drop.
struct Owned(CFTypeRef);
impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: we own one reference (Create/Copy rule) and release it once.
            unsafe { CFRelease(self.0) }
        }
    }
}

fn cfstr(s: &str) -> Owned {
    // SAFETY: bytes and length describe a valid UTF-8 buffer for the duration of the call.
    Owned(unsafe { CFStringCreateWithBytes(std::ptr::null(), s.as_ptr(), s.len() as isize, UTF8, 0) })
}

fn to_string(s: CFTypeRef) -> Option<String> {
    // SAFETY: s is a live CF object; we check it is a CFString before treating it as one.
    unsafe {
        if s.is_null() || CFGetTypeID(s) != CFStringGetTypeID() {
            return None;
        }
        let len = CFStringGetLength(s);
        let size = CFStringGetMaximumSizeForEncoding(len, UTF8) + 1;
        let mut buf = vec![0 as c_char; size as usize];
        if CFStringGetCString(s, buf.as_mut_ptr(), size, UTF8) == 0 {
            return None;
        }
        Some(CStr::from_ptr(buf.as_ptr()).to_string_lossy().into_owned())
    }
}

fn copy_attr(el: AXUIElementRef, name: &Owned) -> Option<Owned> {
    let mut value: CFTypeRef = std::ptr::null();
    // SAFETY: el is a live AXUIElement and name a live CFString; value receives an owned object.
    let err = unsafe { AXUIElementCopyAttributeValue(el, name.0, &mut value) };
    (err == AX_SUCCESS && !value.is_null()).then_some(Owned(value))
}

/// Whether TabKeeper may read other apps' windows.
pub fn is_trusted() -> bool {
    // SAFETY: plain query with no arguments.
    unsafe { AXIsProcessTrusted() != 0 }
}

/// Shows macOS's own prompt that sends the user to Privacy & Security → Accessibility, with
/// TabKeeper already listed. Returns whether access is already granted.
pub fn request_trust() -> bool {
    // SAFETY: keys/values are valid CF objects for the call; the dictionary is released after.
    unsafe {
        let keys = [kAXTrustedCheckOptionPrompt];
        let values = [kCFBooleanTrue];
        let dict = Owned(CFDictionaryCreate(
            std::ptr::null(),
            keys.as_ptr(),
            values.as_ptr(),
            1,
            &kCFTypeDictionaryKeyCallBacks,
            &kCFTypeDictionaryValueCallBacks,
        ));
        AXIsProcessTrustedWithOptions(dict.0) != 0
    }
}

/// Documents shown in the windows of regular apps (those with a Dock icon), except TabKeeper's.
pub fn open_documents() -> Vec<OpenDocument> {
    if !is_trusted() {
        return vec![];
    }
    let own_pid = std::process::id() as i32;
    let (windows_attr, document_attr, title_attr) = (cfstr("AXWindows"), cfstr("AXDocument"), cfstr("AXTitle"));
    let mut out: Vec<OpenDocument> = vec![];
    let running = NSWorkspace::sharedWorkspace().runningApplications();
    for app in running.iter() {
        let pid = app.processIdentifier();
        if app.activationPolicy() != NSApplicationActivationPolicy::Regular || pid == own_pid {
            continue;
        }
        let info = RunningApp {
            exe_path: app
                .bundleURL()
                .and_then(|u| u.path())
                .map(|p| p.to_string())
                .unwrap_or_default(),
            display_name: app.localizedName().map(|n| n.to_string()).unwrap_or_default(),
            app_id: app.bundleIdentifier().map(|b| b.to_string()),
            foreground: app.isActive(),
        };
        // SAFETY: creating an element for a pid is always allowed; the result is owned.
        let el = Owned(unsafe { AXUIElementCreateApplication(pid) });
        if el.0.is_null() {
            continue;
        }
        // SAFETY: el is live. A quarter second per call keeps an unresponsive app from blocking.
        unsafe { AXUIElementSetMessagingTimeout(el.0, 0.25) };
        let Some(windows) = copy_attr(el.0, &windows_attr) else {
            continue;
        };
        // SAFETY: windows is a live CF object; type checked before use as an array.
        let count = unsafe {
            if CFGetTypeID(windows.0) != CFArrayGetTypeID() {
                continue;
            }
            CFArrayGetCount(windows.0).min(MAX_WINDOWS_PER_APP)
        };
        for i in 0..count {
            // SAFETY: i < count; the element is borrowed from the array (not owned, not released).
            let win = unsafe { CFArrayGetValueAtIndex(windows.0, i) };
            let Some(doc) = copy_attr(win, &document_attr) else {
                continue;
            };
            let Some(path) = to_string(doc.0).and_then(|u| file_url_to_path(&u)) else {
                continue;
            };
            if out.iter().any(|d| d.path == path && d.app.key() == info.key()) {
                continue;
            }
            let title = copy_attr(win, &title_attr)
                .and_then(|t| to_string(t.0))
                .filter(|t| !t.is_empty());
            out.push(OpenDocument {
                app: info.clone(),
                path,
                title,
            });
        }
    }
    out
}
