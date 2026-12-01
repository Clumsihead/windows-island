//! "Is the desktop showing?" for the desktop-only visibility policy.
//!
//! Earlier versions asked *which window is in front* and classified its class name.
//! That is fragile: Win+D and "minimize all" hand focus to a rotating cast of shell
//! windows (taskbar, ForegroundStaging, ...), and hovering the island lets WebView2's
//! own helper windows grab focus, which looked like "an app is in front" and hid us.
//!
//! This version asks a steadier question instead: is there any real, visible,
//! non-minimised application window on the primary monitor? If not, the desktop is
//! showing. Focus is never consulted, so none of the above can fool it.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::time::Duration;

use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::{CloseHandle, HWND, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetDesktopWindow, GetSystemMetrics, GetWindow, GetWindowLongPtrW, GetWindowRect,
    GetWindowTextLengthW, GetWindowThreadProcessId, GetForegroundWindow, IsIconic, IsWindowVisible, GWL_EXSTYLE, GW_CHILD,
    GW_HWNDNEXT, GWL_STYLE, SM_CXSCREEN, SM_CYSCREEN, WS_CAPTION, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    WS_EX_TRANSPARENT,
};

use crate::island::{apply_visibility, set_fullscreen_active, Island};

/// Set by `recheck` to commit the next sample immediately (no debounce).
static FAST: AtomicBool = AtomicBool::new(false);

const POLL: Duration = Duration::from_millis(120);
/// Consecutive agreeing samples needed before the state flips (hysteresis).
const SAMPLES_TO_SHOW: u32 = 3; // ~360 ms: ride out the minimise animation
const SAMPLES_TO_HIDE: u32 = 2; // ~240 ms

/// Windows that exist but are shell chrome, not applications.
const IGNORED_CLASSES: &[&str] = &[
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "ForegroundStaging",
    "MultitaskingViewFrame",
    "TaskSwitcherWnd",
    "Windows.UI.Core.CoreWindow",
    "XamlExplorerHostIslandWindow",
    "TopLevelWindowForOverflowXamlIsland",
    "NotifyIconOverflowWindow",
    "TaskListThumbnailWnd",
    "Shell_InputSwitchTopLevelWindow",
    "Windows.UI.Composition.DesktopWindowContentBridge",
];

/// `GetWindow` returns `Result<HWND>` in recent `windows` crates and a bare `HWND` in
/// older ones; this lets the loop below compile against either.
trait AsHwnd {
    fn hwnd(self) -> Option<HWND>;
}
impl AsHwnd for HWND {
    fn hwnd(self) -> Option<HWND> {
        if self.0.is_null() { None } else { Some(self) }
    }
}
impl AsHwnd for windows::core::Result<HWND> {
    fn hwnd(self) -> Option<HWND> {
        self.ok().filter(|h| !h.0.is_null())
    }
}

fn class_of(h: HWND) -> String {
    let mut buf = [0u16; 96];
    let n = unsafe { GetClassNameW(h, &mut buf) };
    if n <= 0 {
        return String::new();
    }
    String::from_utf16_lossy(&buf[..n as usize])
}

fn exe_of(pid: u32) -> String {
    let Ok(process) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }) else {
        return String::new();
    };
    let mut path = [0u16; 1024];
    let mut len = path.len() as u32;
    let result = unsafe {
        QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(path.as_mut_ptr()),
            &mut len,
        )
    };
    let _ = unsafe { CloseHandle(process) };
    if result.is_err() {
        return String::new();
    }
    let full = String::from_utf16_lossy(&path[..len as usize]);
    full.rsplit(['\\', '/']).next().unwrap_or_default().to_string()
}

/// A real application window that covers part of the primary monitor.
struct Blocker {
    /// short description, used for logging
    desc: String,
    /// It fills the whole screen with no title bar: F11 in a browser, a video, a game.
    fullscreen: bool,
}

/// If `h` is a real application window that covers part of the primary monitor, describes it.
fn blocks(h: HWND, screen_w: i32, screen_h: i32, own_pid: u32) -> Option<Blocker> {
    if !unsafe { IsWindowVisible(h) }.as_bool() || unsafe { IsIconic(h) }.as_bool() {
        return None;
    }
    // Tool windows, click-through overlays and non-activating widgets aren't "apps".
    let ex = unsafe { GetWindowLongPtrW(h, GWL_EXSTYLE) } as u32;
    if ex & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0 | WS_EX_TRANSPARENT.0) != 0 {
        return None;
    }
    if unsafe { GetWindowTextLengthW(h) } == 0 {
        return None;
    }
    // Windows parked on other virtual desktops / suspended UWP frames are "cloaked".
    let mut cloaked = 0u32;
    let _ = unsafe {
        DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut c_void, 4)
    };
    if cloaked != 0 {
        return None;
    }
    let mut r = RECT::default();
    if unsafe { GetWindowRect(h, &mut r) }.is_err() {
        return None;
    }
    let w = r.right.min(screen_w) - r.left.max(0);
    let hgt = r.bottom.min(screen_h) - r.top.max(0);
    if w < 100 || hgt < 60 {
        return None; // off-screen or sliver
    }

    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    if pid == own_pid {
        return None;
    }
    let class = class_of(h);
    if IGNORED_CLASSES.contains(&class.as_str()) {
        return None;
    }
    let exe = exe_of(pid);
    // WebView2's helper processes belong to us; they must never count as an app.
    if exe.eq_ignore_ascii_case("msedgewebview2.exe") {
        return None;
    }
    // Full screen = covers the entire primary monitor (a maximised window stops at the taskbar and
    // has a title bar, so it doesn't qualify) and has dropped its caption.
    let style = unsafe { GetWindowLongPtrW(h, GWL_STYLE) } as u32;
    let fullscreen = r.left <= 0
        && r.top <= 0
        && r.right >= screen_w
        && r.bottom >= screen_h
        && style & WS_CAPTION.0 != WS_CAPTION.0;
    Some(Blocker { desc: format!("{class} ({exe})"), fullscreen })
}

/// Walks every top-level window, top of the Z-order down, and returns the front-most real app window.
fn find_blocker() -> Option<Blocker> {
    let (sw, sh) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    let own = std::process::id();
    let mut cur = unsafe { GetWindow(GetDesktopWindow(), GW_CHILD) }.hwnd();
    let mut guard = 0;
    while let Some(h) = cur {
        guard += 1;
        if guard > 5000 {
            break;
        }
        cur = unsafe { GetWindow(h, GW_HWNDNEXT) }.hwnd();
        if let Some(desc) = blocks(h, sw, sh, own) {
            return Some(desc);
        }
    }
    None
}

/// Remembers the last real window that was in front (not the island, not WebView2's
/// helper windows) so "paste" can hand focus back to it even after you clicked the island.
fn record_foreground(app: &AppHandle, last: &mut isize) {
    let fg = unsafe { GetForegroundWindow() };
    let raw = fg.0 as isize;
    if raw == 0 || raw == *last {
        return;
    }
    *last = raw;
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(fg, Some(&mut pid)) };
    if pid == std::process::id() || exe_of(pid).eq_ignore_ascii_case("msedgewebview2.exe") {
        return;
    }
    app.state::<Island>().prev_fg.store(raw, SeqCst);
}

pub fn start(app: AppHandle) {
    let running = app.state::<Island>().foreground_running.clone();
    let spawned = std::thread::Builder::new()
        .name("island-desktop-monitor".into())
        .spawn(move || {
            let mut committed: Option<bool> = None;
            let mut pending: Option<(bool, u32)> = None;
            let mut last_fg: isize = 0;
            // Full-screen state gets the same kind of debounce, so a window flickering through the
            // F11 transition doesn't flash the island.
            let mut fs_committed = false;
            let mut fs_count = 0u32;

            while running.load(SeqCst) {
                record_foreground(&app, &mut last_fg);
                // The wallpaper reveal opens a full-screen window of our own; don't let the desktop/
                // full-screen state change (and tuck or hide the island) while it plays.
                if app.state::<Island>().reveal_active.load(SeqCst) {
                    std::thread::sleep(POLL);
                    continue;
                }
                let blocker = find_blocker();
                let desktop = blocker.is_none();
                let fast = FAST.swap(false, SeqCst);

                let fs = blocker.as_ref().is_some_and(|b| b.fullscreen);
                if fs == fs_committed {
                    fs_count = 0;
                } else {
                    fs_count += 1;
                    if fast || fs_count >= 2 {
                        fs_committed = fs;
                        fs_count = 0;
                        eprintln!("[island] full screen = {fs}");
                        set_fullscreen_active(&app, fs);
                    }
                }

                if committed == Some(desktop) {
                    pending = None;
                } else {
                    let need = if fast || committed.is_none() {
                        1
                    } else if desktop {
                        SAMPLES_TO_SHOW
                    } else {
                        SAMPLES_TO_HIDE
                    };
                    let count = match pending {
                        Some((d, n)) if d == desktop => n + 1,
                        _ => 1,
                    };
                    pending = Some((desktop, count));

                    if count >= need {
                        committed = Some(desktop);
                        pending = None;
                        eprintln!(
                            "[island] desktop showing = {desktop}  ({})",
                            blocker.as_ref().map_or("no application windows open", |b| b.desc.as_str())
                        );
                        app.state::<Island>().desktop_active.store(desktop, SeqCst);
                        // Always apply (not only on change) so the very first result also
                        // shows or hides the window correctly.
                        apply_visibility(&app);
                    }
                }
                std::thread::sleep(POLL);
            }
        });
    if let Err(e) = spawned {
        eprintln!("[island] could not start desktop monitor: {e}");
    }
}

/// Called when the desktop-only preference changes: commit the next sample right away.
pub fn recheck(_app: &AppHandle) {
    FAST.store(true, SeqCst);
}
