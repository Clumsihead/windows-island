//! The "What's new" panel that drops out of the island after an update.
//!
//! It shows once per version: the version it last showed for is written straight away, so the panel
//! comes up on the first launch after an update and never again for that same version, whether it
//! was dismissed or the app was closed with it open. The notes themselves live in
//! `src/changelog.ts`, next to the code that renders them.

use std::path::PathBuf;
use std::time::Duration;

use tauri::{AppHandle, Manager, PhysicalPosition};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
};

/// Its own window, like the drop card: it has to sit above other apps without taking focus.
pub const LABEL: &str = "whatsnew";
/// Gap between the island's notch and the top of the panel, in logical pixels, so the panel reads
/// as coming out of the island rather than covering it.
const GAP: f64 = 46.0;
/// The island itself is still settling at launch; the panel is a follow-up.
const DELAY: Duration = Duration::from_millis(1400);

/// The version that ran last time. Written on every start, read before writing.
fn seen_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("last-version"))
}

/// Raises the panel when a *different* version ran before, and remembers this one either way. Runs
/// at startup; never fails loudly, a missing panel is not worth an error.
pub fn maybe_show(app: &AppHandle) {
    let version = app.package_info().version.to_string();
    let Some(path) = seen_file(app) else { return };
    let last = std::fs::read_to_string(&path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    // Recorded before the panel is shown, on every start, so each version can raise it at most once.
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(&path, &version);

    if !should_show(last.as_deref(), &version) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(DELAY);
        show(&app);
    });
}

/// The whole rule, kept separate so it can be tested: only a version *change* raises the panel.
/// Nothing recorded means this is an install, not an update; the same version again means it has
/// already been shown for that version.
fn should_show(last: Option<&str>, current: &str) -> bool {
    matches!(last, Some(previous) if previous != current)
}

/// Puts the panel under the notch on the monitor the island is on, then brings it up.
fn show(app: &AppHandle) {
    let Some(win) = app.get_webview_window(LABEL) else { return };
    let monitor = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let width = win
            .outer_size()
            .map(|s| s.width as i32)
            .unwrap_or((560.0 * scale).round() as i32);
        let x = monitor.position().x + (monitor.size().width as i32 - width) / 2;
        let y = monitor.position().y + (GAP * scale).round() as i32;
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
    let _ = win.show();
    // The island is top-most too: sit above it without taking focus from what the user is doing.
    if let Ok(h) = win.hwnd() {
        unsafe {
            let _ = SetWindowPos(
                HWND(h.0 as _),
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

/// The panel's "Got it": hide it. The version is already recorded, so it stays gone.
#[tauri::command]
pub fn whats_new_close(app: AppHandle) {
    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.hide();
    }
}

#[cfg(test)]
mod tests {
    use super::should_show;

    #[test]
    fn a_fresh_install_does_not_raise_the_panel() {
        assert!(!should_show(None, "0.6.0"));
    }

    #[test]
    fn the_same_version_never_raises_it_again() {
        // However many starts happen on the same version.
        for _ in 0..3 {
            assert!(!should_show(Some("0.6.0"), "0.6.0"));
        }
    }

    #[test]
    fn a_new_version_raises_it_exactly_once() {
        // First start on the new version: the previous one is what was recorded.
        assert!(should_show(Some("0.5.1"), "0.6.0"));
        // The next start records the new version, so it stays away.
        assert!(!should_show(Some("0.6.0"), "0.6.0"));
    }

    #[test]
    fn going_back_a_version_also_counts_as_a_change() {
        assert!(should_show(Some("0.6.0"), "0.5.1"));
    }
}
