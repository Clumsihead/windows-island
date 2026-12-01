use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, IsWindowVisible, SetWindowPos, SystemParametersInfoW, HWND_TOPMOST,
    SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_GETDESKWALLPAPER, SPI_SETDESKWALLPAPER, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

use crate::apps::shell_open;
use crate::island::Island;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Whether Windows starts the island when the user signs in. This is the same switch the tray's
/// "Launch at login" item flips, so it is read from the OS rather than from settings.json.
#[tauri::command]
pub fn autostart_get(app: AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn autostart_set(app: AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let launch = app.autolaunch();
    let changed = if enabled {
        launch.enable()
    } else {
        launch.disable()
    };
    changed.map_err(|e| format!("Could not change launch at login: {e}"))?;
    // The tray has the same switch; keep its tick right when Settings changes it.
    if let Some(item) = app
        .state::<crate::settings::SettingsState>()
        .autostart_item
        .lock()
        .unwrap()
        .as_ref()
    {
        let _ = item.set_checked(enabled);
    }
    Ok(())
}

#[tauri::command]
pub fn open_settings(page: String) -> Result<(), String> {
    let uri = match page.as_str() {
        "wifi" => "ms-settings:network-wifi",
        "bluetooth" => "ms-settings:bluetooth",
        "sound" => "ms-settings:sound",
        "display" => "ms-settings:display",
        "battery" => "ms-settings:batterysaver",
        _ => return Err("Unsupported settings page".into()),
    };
    shell_open(uri)
}

#[tauri::command]
pub fn wallpaper_set(path: String) -> Result<(), String> {
    apply_wallpaper(&path)
}

fn apply_wallpaper(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.is_absolute() || !p.is_file() {
        return Err("Pick an existing image file".into());
    }
    let ok_ext = p
        .extension()
        .map(|e| {
            let e = e.to_string_lossy().to_lowercase();
            ["jpg", "jpeg", "png", "bmp"].contains(&e.as_str())
        })
        .unwrap_or(false);
    if !ok_ext {
        return Err("Use a .jpg, .png or .bmp image".into());
    }
    let mut wide: Vec<u16> = path.encode_utf16().collect();
    wide.push(0);
    unsafe {
        SystemParametersInfoW(
            SPI_SETDESKWALLPAPER,
            0,
            Some(wide.as_mut_ptr() as *mut _),
            SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
        )
        .map_err(|e| e.to_string())
    }
}

// ---- circular wallpaper reveal ----
// A transparent, click-through window covers the screen and plays the animation with the new
// picture; when it has finished, the real wallpaper is set underneath and the window goes away.

const REVEAL_LABEL: &str = "wpreveal";
static REVEAL_TARGET: Mutex<Option<String>> = Mutex::new(None);
static REVEAL_RUN: AtomicU64 = AtomicU64::new(0);

unsafe extern "system" fn rainmeter_proc(h: HWND, lp: LPARAM) -> BOOL {
    let out = &mut *(lp.0 as *mut Option<isize>);
    if IsWindowVisible(h).as_bool() {
        let mut buf = [0u16; 64];
        let n = GetClassNameW(h, &mut buf);
        if n > 0 && String::from_utf16_lossy(&buf[..n as usize]) == "RainmeterMeterWindow" {
            *out = Some(h.0 as isize); // windows come top to bottom, so the last one is the lowest
        }
    }
    BOOL(1)
}

/// The lowest visible Rainmeter skin window, if Rainmeter is running. The reveal is slipped in just
/// beneath it so that skins stay on top of the animation instead of being covered by it.
fn lowest_rainmeter_skin() -> Option<HWND> {
    let mut found: Option<isize> = None;
    unsafe {
        let _ = EnumWindows(Some(rainmeter_proc), LPARAM(&mut found as *mut Option<isize> as isize));
    }
    found.map(|h| HWND(h as _))
}

fn check_image(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.is_absolute() || !p.is_file() || !is_wallpaper_ext(p) {
        return Err("Use an existing .jpg, .png or .bmp image".into());
    }
    Ok(())
}

/// Starts the reveal for `path`. Fails (so the caller can just set the wallpaper) if no window can be made.
#[tauri::command]
pub async fn wallpaper_reveal(app: AppHandle, path: String) -> Result<(), String> {
    check_image(&path)?;
    if let Some(old) = app.get_webview_window(REVEAL_LABEL) {
        let _ = old.destroy();
    }
    if let Ok(mut t) = REVEAL_TARGET.lock() {
        *t = Some(path);
    }
    let run = REVEAL_RUN.fetch_add(1, Ordering::SeqCst) + 1;
    let island = app.get_webview_window("island");
    let monitor = island
        .as_ref()
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
        .ok_or("No display found")?;
    // With Rainmeter skins on the desktop the overlay must not be top-most, or it would hide them.
    let skin = lowest_rainmeter_skin();
    let win = WebviewWindowBuilder::new(&app, REVEAL_LABEL, WebviewUrl::App("index.html".into()))
        .title("Wallpaper reveal")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(skin.is_none())
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = win.set_position(PhysicalPosition::new(monitor.position().x, monitor.position().y));
    let _ = win.set_size(PhysicalSize::new(monitor.size().width, monitor.size().height));
    let _ = win.set_ignore_cursor_events(true); // never swallows a click
    // Freeze the island's state for the duration (blur, hover-leave, desktop/full-screen detection).
    app.state::<Island>().reveal_active.store(true, Ordering::SeqCst);
    let _ = win.show();
    if let (Some(skin), Ok(h)) = (skin, win.hwnd()) {
        // directly beneath the lowest skin: above the wallpaper and icons, below every skin
        unsafe {
            let _ = SetWindowPos(HWND(h.0 as _), Some(skin), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }
    // keep the island itself above the animation (z-order only: no change to its window styles)
    if let Some(Ok(h)) = island.as_ref().map(|i| i.hwnd()) {
        unsafe {
            let _ = SetWindowPos(HWND(h.0 as _), Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }
    // safety net: never leave a full-screen window behind if the page fails to finish
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(std::time::Duration::from_secs(10))).await;
        if REVEAL_RUN.load(Ordering::SeqCst) == run {
            if let Some(w) = handle.get_webview_window(REVEAL_LABEL) {
                let _ = w.destroy();
            }
            handle.state::<Island>().reveal_active.store(false, Ordering::SeqCst);
        }
    });
    Ok(())
}

/// The picture the overlay should reveal.
#[tauri::command]
pub fn wallpaper_reveal_target() -> Option<String> {
    REVEAL_TARGET.lock().ok().and_then(|t| t.clone())
}

/// A full-size version of the picture for the overlay, as a data URL. The shell thumbnail is used when it
/// fits; otherwise the file itself.
#[tauri::command]
pub async fn wallpaper_image(path: String, size: u32) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        check_image(&path).ok()?;
        if let Ok(Some(t)) = crate::icons::thumbnail(&path, size.clamp(640, 2560)) {
            return Some(t);
        }
        let bytes = std::fs::read(&path).ok()?;
        if bytes.len() > 15_000_000 {
            return None;
        }
        let mime = match Path::new(&path).extension()?.to_string_lossy().to_lowercase().as_str() {
            "png" => "image/png",
            "bmp" => "image/bmp",
            _ => "image/jpeg",
        };
        Some(format!("data:{mime};base64,{}", B64.encode(bytes)))
    })
    .await
    .ok()
    .flatten()
}

/// The animation has finished (or could not run): set the real wallpaper, give Windows' own fade a moment
/// behind the overlay, then remove the overlay.
#[tauri::command]
pub async fn wallpaper_reveal_done(app: AppHandle, apply: bool) -> Result<(), String> {
    let path = REVEAL_TARGET.lock().ok().and_then(|mut t| t.take());
    let result = match (apply, path) {
        (true, Some(p)) => apply_wallpaper(&p),
        _ => Ok(()),
    };
    let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(std::time::Duration::from_millis(450))).await;
    if let Some(w) = app.get_webview_window(REVEAL_LABEL) {
        let _ = w.destroy();
    }
    app.state::<Island>().reveal_active.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub fn power_action(action: String) -> Result<(), String> {
    let (exe, args): (&str, &[&str]) = match action.as_str() {
        "lock" => ("rundll32.exe", &["user32.dll,LockWorkStation"]),
        "sleep" => ("rundll32.exe", &["powrprof.dll,SetSuspendState", "0,1,0"]),
        "restart" => ("shutdown.exe", &["/r", "/t", "0"]),
        "shutdown" => ("shutdown.exe", &["/s", "/t", "0"]),
        _ => return Err("Unsupported power action".into()),
    };
    Command::new(exe)
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Path of the current desktop wallpaper.
#[tauri::command]
pub fn wallpaper_get() -> Option<String> {
    let mut buf = [0u16; 520];
    unsafe {
        SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            buf.len() as u32,
            Some(buf.as_mut_ptr() as *mut _),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .ok()?;
    }
    let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let s = String::from_utf16_lossy(&buf[..n]);
    if s.is_empty() { None } else { Some(s) }
}

fn is_wallpaper_ext(p: &Path) -> bool {
    p.extension()
        .map(|e| {
            let e = e.to_string_lossy().to_lowercase();
            ["jpg", "jpeg", "png", "bmp"].contains(&e.as_str())
        })
        .unwrap_or(false)
}

/// Images in a folder, newest first.
#[tauri::command(async)]
pub fn list_images(dir: String) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(&dir) else { return vec![] };
    let mut found: Vec<(std::time::SystemTime, String)> = rd
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if !p.is_file() || !is_wallpaper_ext(&p) {
                return None;
            }
            let when = e.metadata().ok()?.modified().ok()?;
            Some((when, p.to_string_lossy().to_string()))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().take(80).map(|(_, p)| p).collect()
}

/// A few of the wallpapers that ship with Windows, to seed the "Recent" row.
#[tauri::command(async)]
pub fn default_wallpapers() -> Vec<String> {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let Ok(rd) = std::fs::read_dir(Path::new(&root).join(r"Web\Wallpaper")) else { return vec![] };
    let mut out = Vec::new();
    for sub in rd.flatten() {
        if let Ok(files) = std::fs::read_dir(sub.path()) {
            for f in files.flatten() {
                let p = f.path();
                if p.is_file() && is_wallpaper_ext(&p) {
                    out.push(p.to_string_lossy().to_string());
                }
            }
        }
    }
    out.truncate(8);
    out
}
