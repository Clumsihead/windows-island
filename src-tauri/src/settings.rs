//! Settings that survive restarts. For now that's just the island size.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::CheckMenuItem;
use tauri::{AppHandle, Emitter, Manager, State};

pub const SIZES: [&str; 3] = ["small", "medium", "large"];
/// "desktop": only on the desktop.  "peek": everywhere, but tucked to a thin edge over other apps.
pub const VISIBILITIES: [&str; 2] = ["desktop", "peek"];
/// What the island does while an app is full screen (F11 in a browser, a video, a game).
pub const FULLSCREEN_MODES: [&str; 2] = ["visible", "hidden"];

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub size: String,
    #[serde(default = "default_visibility")]
    pub visibility: String,
    /// "visible": the island behaves as usual over a full-screen app.  "hidden": it stays out of sight.
    #[serde(default = "default_fullscreen")]
    pub fullscreen: String,
    /// install a found update right after launch (false = just tell the user)
    #[serde(default)]
    pub auto_update: bool,
}

fn default_visibility() -> String {
    "peek".into()
}

fn default_fullscreen() -> String {
    "visible".into()
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            size: "medium".into(),
            visibility: default_visibility(),
            fullscreen: default_fullscreen(),
            auto_update: false,
        }
    }
}

#[derive(Default)]
pub struct SettingsState {
    pub current: Mutex<Settings>,
    /// Whether settings.json has been read yet. See `ensure_loaded`.
    loaded: Mutex<bool>,
    /// The tray's "Island size" tick marks, so they follow changes made inside the island too.
    pub menu: Mutex<Vec<(String, CheckMenuItem<tauri::Wry>)>>,
    /// Same for the "Visibility" submenu.
    pub vis_menu: Mutex<Vec<(String, CheckMenuItem<tauri::Wry>)>>,
    /// And for the "In full screen" submenu.
    pub fs_menu: Mutex<Vec<(String, CheckMenuItem<tauri::Wry>)>>,
    /// The tray's "Launch at login" tick, so the switch in Settings keeps it in step.
    pub autostart_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("settings.json"))
}

/// Reads settings.json, falling back per field for anything missing or invalid.
fn read(app: &AppHandle) -> Option<Settings> {
    let text = std::fs::read_to_string(file(app)?).ok()?;
    let mut s = serde_json::from_str::<Settings>(&text).ok()?;
    if !SIZES.contains(&s.size.as_str()) {
        s.size = "medium".into();
    }
    if !VISIBILITIES.contains(&s.visibility.as_str()) {
        s.visibility = default_visibility();
    }
    if !FULLSCREEN_MODES.contains(&s.fullscreen.as_str()) {
        s.fullscreen = default_fullscreen();
    }
    Some(s)
}

/// Reads settings.json exactly once, whether that happens in `load` at startup or in a command
/// that gets there first. The island's page can be up and asking before setup's `load` has run
/// (a release build loads its bundled page in a few milliseconds), and answering from the
/// defaults left "Medium" on screen for the rest of the session: the saved size looked lost on
/// every restart. Commands go through here too, so the first answer always comes from the file.
fn ensure_loaded(app: &AppHandle) {
    let st = app.state::<SettingsState>();
    let mut loaded = st.loaded.lock().unwrap();
    if *loaded {
        return;
    }
    if let Some(s) = read(app) {
        *st.current.lock().unwrap() = s;
    }
    // Hand the saved visibility mode to the island (it applies on the first foreground check).
    let desktop_only = st.current.lock().unwrap().visibility == "desktop";
    app.state::<crate::island::Island>().desktop_only.store(desktop_only, std::sync::atomic::Ordering::SeqCst);
    let hide_fs = st.current.lock().unwrap().fullscreen == "hidden";
    app.state::<crate::island::Island>().hide_in_fullscreen.store(hide_fs, std::sync::atomic::Ordering::SeqCst);
    *loaded = true;
}

/// Reads settings.json (if there is one). Call once at startup.
pub fn load(app: &AppHandle) {
    ensure_loaded(app);
}

fn save(app: &AppHandle, s: &Settings) {
    let Some(path) = file(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(s) {
        let _ = std::fs::write(path, text);
    }
}

/// Ticks exactly one item in the tray's size submenu.
pub fn sync_menu(app: &AppHandle) {
    let st = app.state::<SettingsState>();
    let size = st.current.lock().unwrap().size.clone();
    for (key, item) in st.menu.lock().unwrap().iter() {
        let _ = item.set_checked(key.as_str() == size);
    }
    let vis = st.current.lock().unwrap().visibility.clone();
    for (key, item) in st.vis_menu.lock().unwrap().iter() {
        let _ = item.set_checked(key.as_str() == vis);
    }
    let fs = st.current.lock().unwrap().fullscreen.clone();
    for (key, item) in st.fs_menu.lock().unwrap().iter() {
        let _ = item.set_checked(key.as_str() == fs);
    }
}

pub fn set_size(app: &AppHandle, size: &str) -> Result<(), String> {
    if !SIZES.contains(&size) {
        return Err("Unknown size".into());
    }
    // A change made right after launch must not save the defaults over the other saved fields.
    ensure_loaded(app);
    let snapshot = {
        let st = app.state::<SettingsState>();
        let mut cur = st.current.lock().unwrap();
        cur.size = size.to_string();
        cur.clone()
    };
    save(app, &snapshot);
    sync_menu(app);
    let _ = app.emit("settings:changed", snapshot);
    Ok(())
}

pub fn set_visibility(app: &AppHandle, mode: &str) -> Result<(), String> {
    if !VISIBILITIES.contains(&mode) {
        return Err("Unknown visibility mode".into());
    }
    ensure_loaded(app);
    let snapshot = {
        let st = app.state::<SettingsState>();
        let mut cur = st.current.lock().unwrap();
        cur.visibility = mode.to_string();
        cur.clone()
    };
    save(app, &snapshot);
    crate::island::set_desktop_only(app, mode == "desktop");
    sync_menu(app);
    let _ = app.emit("settings:changed", snapshot);
    Ok(())
}

pub fn set_fullscreen(app: &AppHandle, mode: &str) -> Result<(), String> {
    if !FULLSCREEN_MODES.contains(&mode) {
        return Err("Unknown full-screen mode".into());
    }
    ensure_loaded(app);
    let snapshot = {
        let st = app.state::<SettingsState>();
        let mut cur = st.current.lock().unwrap();
        cur.fullscreen = mode.to_string();
        cur.clone()
    };
    save(app, &snapshot);
    crate::island::set_hide_in_fullscreen(app, mode == "hidden");
    sync_menu(app);
    let _ = app.emit("settings:changed", snapshot);
    Ok(())
}

#[tauri::command]
pub fn settings_get(app: AppHandle, st: State<'_, SettingsState>) -> Settings {
    ensure_loaded(&app);
    st.current.lock().unwrap().clone()
}

#[tauri::command]
pub fn set_island_size(app: AppHandle, size: String) -> Result<(), String> {
    set_size(&app, &size)
}

#[tauri::command]
pub fn set_visibility_mode(app: AppHandle, mode: String) -> Result<(), String> {
    set_visibility(&app, &mode)
}

#[tauri::command]
pub fn set_fullscreen_mode(app: AppHandle, mode: String) -> Result<(), String> {
    set_fullscreen(&app, &mode)
}

#[tauri::command]
pub fn set_auto_update(app: AppHandle, on: bool) -> Result<(), String> {
    ensure_loaded(&app);
    let snapshot = {
        let st = app.state::<SettingsState>();
        let mut cur = st.current.lock().unwrap();
        cur.auto_update = on;
        cur.clone()
    };
    save(&app, &snapshot);
    let _ = app.emit("settings:changed", snapshot);
    Ok(())
}
