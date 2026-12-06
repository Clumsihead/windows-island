#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod apps;
mod audio;
mod clipboard;
mod devices;
mod foreground;
mod gpu;
mod hw;
mod icons;
mod island;
mod media;
mod radio;
mod scroll;
mod settings;
mod shelf;
mod stats;
mod system;
mod textutil;
mod tray;
mod updater;
mod whatsnew;
mod winsys;

use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, ShortcutState};

/// Register "launch at login" automatically the first time an installed build runs.
/// Set to false if you'd rather users opt in from the tray menu.
#[cfg(not(debug_assertions))]
const AUTOSTART_BY_DEFAULT: bool = true;

fn main() {
    let context = tauri::generate_context!();
    // Updates are only wired up when the build was given updater config (README, "Auto-update").
    // Dev and local builds skip it, so contributors never need the signing key.
    let updater_configured = context.config().plugins.0.contains_key("updater");

    let builder = tauri::Builder::default();

    // Release builds only: starting a second copy (say autostart plus a manual launch)
    // should just toggle the running island instead of fighting it for the hotkey.
    // Skipped in debug so `tauri dev` still runs while an installed copy is open.
    // Must be the first plugin registered.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        island::hotkey(app);
    }));

    let builder = if updater_configured {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    };

    let app = builder
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        if shortcut.matches(Modifiers::CONTROL | Modifiers::ALT, Code::KeyA) {
                            island::open_tab(app, "Apps"); // Ctrl+Alt+A: straight to app search
                        } else {
                            island::hotkey(app);
                        }
                    }
                })
                .build(),
        )
        .manage(island::Island::new())
        .manage(stats::StatsState::new())
        .manage(clipboard::ClipState::default())
        .manage(shelf::ShelfState::default())
        .manage(apps::AppIndex::default())
        .manage(updater::UpdaterState::new(updater_configured))
        .manage(settings::SettingsState::default())
        .invoke_handler(tauri::generate_handler![
            island::island_set_rect,
            island::island_set_expanded,
            island::island_set_pinned,
            island::island_set_scale,
            settings::settings_get,
            settings::set_island_size,
            settings::set_visibility_mode,
            settings::set_fullscreen_mode,
            settings::set_auto_update,
            island::island_get,
            stats::system_stats,
            media::media_get,
            media::media_art,
            media::media_control,
            media::media_seek,
            media::media_source_exe,
            devices::battery_get,
            devices::audio_devices,
            devices::audio_set_default,
            devices::bluetooth_devices,
            devices::bluetooth_set_connected,
            devices::wifi_scan,
            devices::wifi_connect,
            devices::wifi_disconnect,
            devices::wifi_forget,
            audio::audio_get,
            audio::audio_level,
            audio::audio_set_volume,
            audio::audio_toggle_mute,
            radio::radio_get,
            radio::radio_set,
            clipboard::clipboard_history,
            clipboard::clipboard_copy,
            clipboard::clipboard_clear,
            apps::apps_list,
            apps::apps_launch,
            system::open_settings,
            system::autostart_get,
            system::autostart_set,
            whatsnew::whats_new_close,
            system::wallpaper_set,
            system::wallpaper_reveal,
            system::wallpaper_reveal_target,
            system::wallpaper_reveal_done,
            system::wallpaper_image,
            system::power_action,
            system::wallpaper_get,
            system::list_images,
            system::default_wallpapers,
            stats::top_apps,
            gpu::gpu_stats,
            hw::brightness_get,
            hw::brightness_set,
            hw::dark_mode_get,
            hw::dark_mode_set,
            hw::network_info,
            audio::audio_device,
            icons::icons_get,
            clipboard::clipboard_pin,
            clipboard::clipboard_remove,
            clipboard::clipboard_paste,
            clipboard::clipboard_paste_text,
            shelf::shelf_list,
            shelf::shelf_add,
            shelf::shelf_remove,
            shelf::shelf_pin,
            shelf::shelf_clear,
            shelf::shelf_folders_add,
            shelf::shelf_folders_remove,
            shelf::shelf_dir,
            shelf::shelf_open,
            shelf::shelf_reveal,
            shelf::shelf_rename,
            shelf::shelf_recycle,
            shelf::shelf_copy_files,
            shelf::shelf_copy_into,
            shelf::shelf_drag_out,
            shelf::shelf_drop_done,
            apps::recent_files,
            updater::update_check,
            updater::update_install,
            updater::update_pending,
            updater::updater_status,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let win = app
                .get_webview_window(island::LABEL)
                .ok_or("island window missing from tauri.conf.json")?;

            island::prepare(&win)?;
            settings::load(&handle);
            shelf::load(&handle);
            tray::build(&handle)?;

            // Before the launch-at-login marker is written: the panel tells a real first run (no
            // marker, nothing recorded) apart from an upgrade by that file's absence.
            whatsnew::maybe_show(&handle);

            #[cfg(not(debug_assertions))]
            enable_autostart_on_first_run(app);

            if let Err(e) = app.global_shortcut().register("Ctrl+Alt+Shift+I") {
                eprintln!("Could not register Ctrl+Alt+Shift+I (already taken?): {e}");
            }
            if let Err(e) = app.global_shortcut().register("Ctrl+Alt+A") {
                eprintln!("Could not register Ctrl+Alt+A (already taken?): {e}");
            }

            apps::index_in_background(handle.clone());
            clipboard::start(handle.clone());
            shelf::start_watch(handle.clone());
            island::start_hover_loop(handle.clone());
            scroll::start(handle.clone());
            foreground::start(handle.clone());
            updater::start(handle.clone());
            hw::start_brightness_watcher(handle.clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::Focused(false) = event {
                if window.label() == island::LABEL {
                    island::on_blur(window.app_handle());
                }
            }
        })
        .build(context)
        .expect("error while building Windows Island");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            handle
                .state::<island::Island>()
                .foreground_running
                .store(false, std::sync::atomic::Ordering::SeqCst);
        }
    });
}

/// First run of an installed build: turn on "launch at login" once. After that the tray
/// checkbox is the source of truth, so a user who unticks it stays opted out.
#[cfg(not(debug_assertions))]
fn enable_autostart_on_first_run(app: &tauri::App) {
    use tauri_plugin_autostart::ManagerExt;

    let Ok(dir) = app.path().app_data_dir() else { return };
    let marker = dir.join("first-run-done");
    if marker.exists() {
        return;
    }
    let _ = std::fs::create_dir_all(&dir);
    // Only write the marker once the decision has really been applied. A failed enable (say,
    // Windows started us before Explorer could take the entry) used to be forgotten by the
    // marker being written first, so the switch stayed off for good. Leave the marker out
    // and the next launch tries again instead.
    let applied = if AUTOSTART_BY_DEFAULT {
        match app.autolaunch().enable() {
            Ok(()) => true,
            Err(e) => {
                eprintln!("Could not enable launch at login: {e}");
                false
            }
        }
    } else {
        true
    };
    if applied {
        let _ = std::fs::write(&marker, b"1");
    }
}
