import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type Disk = { mount: string; used: number; size: number };
export type Stats = {
  cpu: number;
  cpuName: string;
  cpuMhz: number;
  ramUsed: number;
  ramTotal: number;
  disks: Disk[];
  rxSec: number;
  txSec: number;
  uptime: number;
};
export type AppUsage = { name: string; exe: string | null; memory: number; cpu: number };
export type TopApps = { byRam: AppUsage[]; byCpu: AppUsage[]; processCount: number };
export type Gpu = { available: boolean; name: string; vramTotal: number; vramUsed: number; usage: number };
export type Media = {
  available: boolean;
  title: string;
  artist: string;
  playing: boolean;
  position: number;
  duration: number;
  app: string;
  canSeek: boolean;
};
export type Audio = { volume: number; muted: boolean };
export type BatteryInfo = { hasBattery: boolean; percent: number; charging: boolean; pluggedIn: boolean };
export type WifiRaw = { networks: string; interfaces: string; profiles: string };
export type BtDevice = {
  id: string;
  name: string;
  connected: boolean;
  kind: "audio" | "phone" | "computer" | "input" | "other";
  address: string;
};
export type AudioDevice = { id: string; name: string; isDefault: boolean };
export type AudioDevices = { outputs: AudioDevice[]; inputs: AudioDevice[] };
export type Radios = { wifi: boolean | null; bluetooth: boolean | null };
export type NetInfo = { kind: string; name: string };
export type Clip = {
  id: string;
  kind: "text" | "image";
  text: string;
  thumb: string | null;
  width: number;
  height: number;
  size: number;
  time: number;
  pinned: boolean;
};
export type ShelfCategory =
  | "folder" | "images" | "video" | "audio" | "docs" | "archives" | "code" | "apps" | "fonts" | "other";
export type ShelfItem = {
  path: string;
  name: string;
  kind: "file" | "folder";
  category: ShelfCategory;
  pinned: boolean;
  addedAt: number;
  missing: boolean;
};
export type ShelfFolder = { path: string; name: string };
export type ShelfData = { items: ShelfItem[]; folders: ShelfFolder[] };
export type ShelfEntry = {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified: number;
  ext: string;
  category: ShelfCategory;
};
export type AppEntry = { name: string; path: string };
export type IslandWheel = { dir: number; x: number; y: number };
export type UpdateInfo = { version: string; notes: string | null };
export type SizeKey = "small" | "medium" | "large";
// "desktop": only on the desktop.  "peek": everywhere, but only a thin edge shows over other apps.
export type Visibility = "desktop" | "peek";
// What the island does while an app is full screen (F11, video, game).
export type FullscreenMode = "visible" | "hidden";
export type Settings = {
  size: SizeKey;
  visibility: Visibility;
  fullscreen: FullscreenMode;
  autoUpdate: boolean;
};
export type UpdaterStatus = { configured: boolean; current: string; lastChecked: number | null; lastResult: string };

export const EMPTY_MEDIA: Media = {
  available: false, title: "", artist: "", playing: false, position: 0, duration: 0, app: "", canSeek: false,
};

export const api = {
  // island window
  setRect: (r: { x: number; y: number; w: number; h: number }) => invoke("island_set_rect", r),
  setExpanded: (expanded: boolean) => invoke("island_set_expanded", { expanded }),
  setPinned: (pinned: boolean) => invoke("island_set_pinned", { pinned }),
  setScale: (scale: number) => invoke("island_set_scale", { scale }),
  getSettings: () => invoke<Settings>("settings_get"),
  setIslandSize: (size: SizeKey) => invoke("set_island_size", { size }),
  setVisibility: (mode: Visibility) => invoke("set_visibility_mode", { mode }),
  setFullscreenMode: (mode: FullscreenMode) => invoke("set_fullscreen_mode", { mode }),
  getIsland: () => invoke<{ expanded: boolean; held: boolean; tucked: boolean }>("island_get"),
  // system
  stats: () => invoke<Stats>("system_stats"),
  topApps: () => invoke<TopApps>("top_apps"),
  gpu: () => invoke<Gpu>("gpu_stats"),
  netInfo: () => invoke<NetInfo>("network_info"),
  // media + audio
  media: () => invoke<Media>("media_get"),
  mediaArt: () => invoke<string | null>("media_art"),
  mediaControl: (action: "toggle" | "next" | "prev") => invoke("media_control", { action }),
  mediaSeek: (seconds: number) => invoke("media_seek", { seconds }),
  mediaSourceExe: () => invoke<string | null>("media_source_exe"),
  // Controls tab panels
  battery: () => invoke<BatteryInfo>("battery_get"),
  wifiScan: () => invoke<WifiRaw>("wifi_scan"),
  wifiConnect: (ssid: string, password: string | null, security: string, saved: boolean) =>
    invoke("wifi_connect", { ssid, password, security, saved }),
  wifiDisconnect: () => invoke("wifi_disconnect"),
  wifiForget: (name: string) => invoke("wifi_forget", { name }),
  bluetoothDevices: () => invoke<BtDevice[]>("bluetooth_devices"),
  setBluetooth: (address: string, connect: boolean) => invoke("bluetooth_set_connected", { address, connect }),
  audioDevices: () => invoke<AudioDevices>("audio_devices"),
  setDefaultAudio: (id: string) => invoke("audio_set_default", { id }),
  audio: () => invoke<Audio | null>("audio_get"),
  audioLevel: () => invoke<number>("audio_level"),
  audioDevice: () => invoke<string | null>("audio_device"),
  setVolume: (volume: number) => invoke("audio_set_volume", { volume }),
  toggleMute: () => invoke("audio_toggle_mute"),
  // toggles
  radios: () => invoke<Radios>("radio_get"),
  setRadio: (kind: "wifi" | "bluetooth", on: boolean) => invoke("radio_set", { kind, on }),
  darkGet: () => invoke<boolean>("dark_mode_get"),
  darkSet: (dark: boolean) => invoke("dark_mode_set", { dark }),
  brightnessGet: () => invoke<number | null>("brightness_get"),
  brightnessSet: (percent: number) => invoke("brightness_set", { percent }),
  openSettings: (page: string) => invoke("open_settings", { page }),
  // the "What's new" panel lives in its own window; this just puts it away
  whatsNewClose: () => invoke("whats_new_close"),
  // whether Windows starts the island when the user signs in (same switch as the tray)
  autostartGet: () => invoke<boolean>("autostart_get"),
  autostartSet: (enabled: boolean) => invoke("autostart_set", { enabled }),
  // clipboard
  clips: () => invoke<Clip[]>("clipboard_history"),
  clipCopy: (id: string) => invoke("clipboard_copy", { id }),
  clipPaste: (id: string) => invoke("clipboard_paste", { id }),
  clipPin: (id: string) => invoke("clipboard_pin", { id }),
  clipRemove: (id: string) => invoke("clipboard_remove", { id }),
  clipClear: () => invoke("clipboard_clear"),
  pasteText: (text: string) => invoke("clipboard_paste_text", { text }),
  // shelf
  shelfList: () => invoke<ShelfData>("shelf_list"),
  shelfAdd: (paths: string[]) => invoke<number>("shelf_add", { paths }),
  shelfRemove: (paths: string[]) => invoke("shelf_remove", { paths }),
  shelfPin: (path: string) => invoke<boolean>("shelf_pin", { path }),
  shelfClear: () => invoke("shelf_clear"),
  shelfFoldersAdd: (path: string) => invoke("shelf_folders_add", { path }),
  shelfFoldersRemove: (path: string) => invoke("shelf_folders_remove", { path }),
  shelfDir: (path: string) => invoke<ShelfEntry[]>("shelf_dir", { path }),
  shelfOpen: (path: string) => invoke("shelf_open", { path }),
  shelfReveal: (path: string) => invoke("shelf_reveal", { path }),
  shelfRename: (path: string, name: string) => invoke<string>("shelf_rename", { path, name }),
  shelfRecycle: (paths: string[]) => invoke("shelf_recycle", { paths }),
  shelfCopyFiles: (paths: string[]) => invoke("shelf_copy_files", { paths }),
  shelfCopyInto: (dir: string, paths: string[]) => invoke<number>("shelf_copy_into", { dir, paths }),
  shelfDragOut: (paths: string[]) => invoke("shelf_drag_out", { paths }),
  shelfDropDone: () => invoke("shelf_drop_done"),
  // apps + files
  apps: () => invoke<AppEntry[]>("apps_list"),
  recentFiles: () => invoke<AppEntry[]>("recent_files"),
  launch: (path: string) => invoke("apps_launch", { path }),
  icons: (paths: string[], size: number) => invoke<Record<string, string>>("icons_get", { paths, size }),
  // wallpaper
  wallpaperGet: () => invoke<string | null>("wallpaper_get"),
  setWallpaper: (path: string) => invoke("wallpaper_set", { path }),
  /** Sets the wallpaper with the circular reveal from the centre of the screen. */
  wallpaperReveal: (path: string) => invoke("wallpaper_reveal", { path }),
  wallpaperRevealTarget: () => invoke<string | null>("wallpaper_reveal_target"),
  wallpaperRevealDone: (apply: boolean) => invoke("wallpaper_reveal_done", { apply }),
  wallpaperImage: (path: string, size: number) => invoke<string | null>("wallpaper_image", { path, size }),
  listImages: (dir: string) => invoke<string[]>("list_images", { dir }),
  defaultWallpapers: () => invoke<string[]>("default_wallpapers"),
  // power
  power: (action: "lock" | "sleep" | "restart" | "shutdown") => invoke("power_action", { action }),
  // auto-update
  updatePending: () => invoke<UpdateInfo | null>("update_pending"),
  updateInstall: () => invoke("update_install"),
  updateCheck: () => invoke<UpdateInfo | null>("update_check"),
  updaterStatus: () => invoke<UpdaterStatus>("updater_status"),
  setAutoUpdate: (on: boolean) => invoke("set_auto_update", { on }),
};

export const onExpanded = (cb: (v: boolean) => void) => listen<boolean>("island:expanded", (e) => cb(e.payload));
export const onSettings = (cb: (s: Settings) => void) => listen<Settings>("settings:changed", (e) => cb(e.payload));
export const onTucked = (cb: (tucked: boolean) => void) => listen<boolean>("island:tucked", (e) => cb(e.payload));
export const onBrightness = (cb: (percent: number) => void) => listen<number>("brightness:changed", (e) => cb(e.payload));
export const onGoto = (cb: (tab: string) => void) => listen<string>("island:goto", (e) => cb(e.payload));
export const onWheel = (cb: (e: IslandWheel) => void) => listen<IslandWheel>("island:wheel", (e) => cb(e.payload));
export const onClips = (cb: (c: Clip[]) => void) => listen<Clip[]>("clipboard:changed", (e) => cb(e.payload));
export const onShelf = (cb: (d: ShelfData) => void) => listen<ShelfData>("shelf:changed", (e) => cb(e.payload));
export const onUpdate = (cb: (u: UpdateInfo) => void) => listen<UpdateInfo>("update:available", (e) => cb(e.payload));
export const onUpdateProgress = (cb: (pct: number | null) => void) =>
  listen<number | null>("update:progress", (e) => cb(e.payload));
