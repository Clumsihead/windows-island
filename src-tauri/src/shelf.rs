//! The shelf: a persistent list of file and folder *links*.
//!
//! Dropping files on the card at the top of the screen (window `shelfdrop`) adds their paths to a
//! JSON list in the app-data folder. The Shelf tab browses that list, plus any folders the user
//! added, and can open, copy, rename, pin, recycle and drag items back out to other apps.
//!
//! Nothing here has an extension allow-list: every file type is a first-class item, and the only
//! classification is cosmetic (a category for the filter chips).

use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::Ordering::SeqCst;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, State};
use windows::core::{implement, BOOL, HSTRING, PCWSTR};
use windows::Win32::Foundation::{
    COLORREF, GlobalFree, DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, HANDLE,
    HGLOBAL, HWND, POINT, SIZE,
};
use windows::Win32::Graphics::Gdi::{DeleteObject, GetObjectW, BITMAP, HBITMAP};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IDataObject,
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, DVASPECT_CONTENT, FORMATETC, STGMEDIUM,
    STGMEDIUM_0, TYMED_HGLOBAL,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{
    DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, OleUninitialize, CF_HDROP,
    DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_NONE,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
use windows::Win32::UI::Shell::{
    Common::ITEMIDLIST, BHID_DataObject, IDragSourceHelper, IShellItemArray,
    IShellItemImageFactory, SHCreateItemFromParsingName, SHCreateShellItemArrayFromIDLists,
    SHFileOperationW, SHParseDisplayName, CLSID_DragDropHelper, DROPFILES, FOF_ALLOWUNDO,
    FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHDRAGIMAGE, SHFILEOPSTRUCTW,
    SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetWindowThreadProcessId, PeekMessageW, SetWindowPos, HWND_TOPMOST, MSG,
    PM_NOREMOVE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
};

use crate::island::Island;

/// Window that shows the "Drop here" card.
pub const DROP_LABEL: &str = "shelfdrop";
/// The card only appears this close to the top edge of its monitor (logical px), so dragging a
/// window by its title bar never summons it.
const DROP_EDGE: f64 = 8.0;
const MAX_ITEMS: usize = 200;
const MAX_DIR_ENTRIES: usize = 1000;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShelfItem {
    pub path: String,
    pub name: String,
    /// "file" or "folder"
    pub kind: String,
    /// Cosmetic filter category ("folder" for folders).
    pub category: String,
    pub pinned: bool,
    pub added_at: u64,
    /// Recomputed on every change; not meaningful on disk.
    #[serde(default)]
    pub missing: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShelfFolder {
    pub path: String,
    pub name: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShelfData {
    pub items: Vec<ShelfItem>,
    pub folders: Vec<ShelfFolder>,
}

#[derive(Default)]
pub struct ShelfState {
    inner: Mutex<ShelfData>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: u64,
    pub ext: String,
    pub category: String,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// ---- classification (cosmetic only: every type is accepted) ----

/// Broad category for the filter chips. Unknown and extension-less files are "other", which is
/// still a fully usable shelf item.
pub fn category_of_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    category_of_ext(&ext)
}

pub fn category_of_ext(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "tif" | "tiff" | "svg" | "ico" | "heic"
        | "avif" | "raw" | "cr2" | "nef" | "dng" | "psd" | "ai" | "eps" => "images",
        "mp4" | "mkv" | "avi" | "mov" | "wmv" | "webm" | "flv" | "m4v" | "mpg" | "mpeg"
        | "m2ts" | "3gp" => "video",
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "wma" | "opus" | "aiff" | "mid"
        | "midi" => "audio",
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "rtf" | "odt"
        | "ods" | "odp" | "csv" | "epub" | "mobi" | "pages" | "numbers" | "key" => "docs",
        "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "iso" | "dmg" | "cab" => "archives",
        "ts" | "tsx" => "code",
        "js" | "jsx" | "json" | "html" | "css" | "scss" | "py" | "rs" | "go" | "java" | "c"
        | "cpp" | "h" | "cs" | "rb" | "php" | "sh" | "ps1" | "sql" | "yml" | "yaml" | "toml"
        | "xml" | "ini" => "code",
        "exe" | "msi" | "lnk" | "bat" | "cmd" | "com" | "appref-ms" => "apps",
        "ttf" | "otf" | "woff" | "woff2" => "fonts",
        _ => "other",
    }
}

fn is_hidden_name(name: &str) -> bool {
    name.starts_with('.')
}

// ---- persistence ----

fn data_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("shelf.json"))
}

pub fn load(app: &AppHandle) {
    let Some(path) = data_file(app) else { return };
    let Ok(text) = std::fs::read_to_string(path) else { return };
    let Ok(mut data) = serde_json::from_str::<ShelfData>(&text) else { return };
    for item in data.items.iter_mut() {
        item.missing = !Path::new(&item.path).exists();
    }
    data.items.sort_by_key(|i| !i.pinned);
    let state = app.state::<ShelfState>();
    *state.inner.lock().unwrap() = data;
}

fn persist(app: &AppHandle, data: &ShelfData) {
    let Some(path) = data_file(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(data) {
        let _ = std::fs::write(path, text);
    }
}

/// Applies `change`, re-sorts (pinned first, newest first inside each group), refreshes the
/// "missing" flags, saves, and tells both windows.
fn commit(app: &AppHandle, change: impl FnOnce(&mut ShelfData)) {
    let state = app.state::<ShelfState>();
    let mut data = state.inner.lock().unwrap();
    change(&mut data);
    data.items.sort_by_key(|i| !i.pinned);
    for item in data.items.iter_mut() {
        item.missing = !Path::new(&item.path).exists();
    }
    persist(app, &data);
    let snapshot = data.clone();
    drop(data);
    let _ = app.emit("shelf:changed", snapshot);
}

// ---- items ----

fn item_for(path: &str) -> Option<ShelfItem> {
    let p = Path::new(path);
    let meta = std::fs::metadata(p).ok()?;
    let is_dir = meta.is_dir();
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string());
    Some(ShelfItem {
        path: path.to_string(),
        name,
        kind: if is_dir { "folder".into() } else { "file".into() },
        category: if is_dir { "folder".into() } else { category_of_path(p).into() },
        pinned: false,
        added_at: now_ms(),
        missing: false,
    })
}

/// Adds one item, moving an existing entry for the same path back to the front.
fn push_unique(items: &mut Vec<ShelfItem>, item: ShelfItem) {
    if let Some(pos) = items.iter().position(|i| i.path.eq_ignore_ascii_case(&item.path)) {
        let mut old = items.remove(pos);
        old.added_at = item.added_at;
        old.missing = false;
        items.insert(0, old);
    } else {
        items.insert(0, item);
    }
    if items.len() > MAX_ITEMS {
        items.sort_by_key(|i| !i.pinned);
        items.truncate(MAX_ITEMS);
    }
}

// ---- commands ----

#[tauri::command]
pub fn shelf_list(state: State<'_, ShelfState>) -> ShelfData {
    state.inner.lock().unwrap().clone()
}

#[tauri::command]
pub fn shelf_add(app: AppHandle, paths: Vec<String>) -> usize {
    let items: Vec<ShelfItem> = paths.iter().filter_map(|p| item_for(p)).collect();
    let count = items.len();
    commit(&app, |data| {
        for item in items {
            push_unique(&mut data.items, item);
        }
    });
    count
}

#[tauri::command]
pub fn shelf_remove(app: AppHandle, paths: Vec<String>) {
    commit(&app, |data| {
        data.items.retain(|i| !paths.iter().any(|p| p.eq_ignore_ascii_case(&i.path)));
    });
}

#[tauri::command]
pub fn shelf_pin(app: AppHandle, path: String) -> bool {
    let mut pinned = false;
    commit(&app, |data| {
        if let Some(item) = data.items.iter_mut().find(|i| i.path.eq_ignore_ascii_case(&path)) {
            item.pinned = !item.pinned;
            pinned = item.pinned;
        }
    });
    pinned
}

#[tauri::command]
pub fn shelf_clear(app: AppHandle) {
    commit(&app, |data| data.items.clear());
}

#[tauri::command]
pub fn shelf_folders_add(app: AppHandle, path: String) -> Result<(), String> {
    if !Path::new(&path).is_dir() {
        return Err("Pick an existing folder".into());
    }
    let name = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());
    commit(&app, |data| {
        if !data.folders.iter().any(|f| f.path.eq_ignore_ascii_case(&path)) {
            data.folders.push(ShelfFolder { path: path.clone(), name });
        }
    });
    Ok(())
}

#[tauri::command]
pub fn shelf_folders_remove(app: AppHandle, path: String) {
    commit(&app, |data| {
        data.folders.retain(|f| !f.path.eq_ignore_ascii_case(&path));
    });
}

/// One folder's contents: folders first, then files, both name-sorted. Hidden (dot) names are
/// skipped, everything else is listed whatever its extension.
#[tauri::command(async)]
pub fn shelf_dir(path: String) -> Vec<DirEntry> {
    let Ok(read) = std::fs::read_dir(&path) else { return vec![] };
    let mut out: Vec<DirEntry> = read
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if is_hidden_name(&name) {
                return None;
            }
            let meta = entry.metadata().ok()?;
            let p = entry.path();
            let full = p.to_string_lossy().to_string();
            let is_dir = meta.is_dir();
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            let ext = p
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            Some(DirEntry {
                name,
                path: full,
                is_dir,
                size: if is_dir { 0 } else { meta.len() },
                modified,
                category: if is_dir { "folder".into() } else { category_of_ext(&ext).into() },
                ext,
            })
        })
        .take(MAX_DIR_ENTRIES)
        .collect();
    out.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out
}

#[tauri::command]
pub fn shelf_open(path: String) -> Result<(), String> {
    crate::apps::shell_open(&path)
}

#[tauri::command]
pub fn shelf_reveal(path: String) -> Result<(), String> {
    Command::new("explorer.exe")
        .arg(format!("/select,\"{path}\""))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// New names that Windows accepts as one path component.
fn valid_name(name: &str) -> bool {
    let trimmed = name.trim();
    !trimmed.is_empty()
        && trimmed != "."
        && trimmed != ".."
        && !trimmed.chars().any(|c| matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        && !trimmed.ends_with('.')
}

/// Renames inside the same folder, keeping the original extension when the new name has none.
/// If the item is on the shelf, its saved path follows the rename.
#[tauri::command(async)]
pub fn shelf_rename(app: AppHandle, path: String, name: String) -> Result<String, String> {
    if !valid_name(&name) {
        return Err("That name can't be used".into());
    }
    let old = Path::new(&path);
    let parent = old.parent().ok_or("That item has no folder")?;
    let mut new_name = name.trim().to_string();
    if old.is_file() {
        let had_ext = old.extension().is_some();
        let typed_ext = Path::new(&new_name).extension().is_some();
        if had_ext && !typed_ext {
            if let Some(ext) = old.extension() {
                new_name.push('.');
                new_name.push_str(&ext.to_string_lossy());
            }
        }
    }
    let target = parent.join(&new_name);
    if target.exists() {
        return Err("Something with that name already exists".into());
    }
    std::fs::rename(old, &target).map_err(|e| e.to_string())?;
    let next = target.to_string_lossy().to_string();
    commit(&app, |data| {
        for item in data.items.iter_mut() {
            if item.path.eq_ignore_ascii_case(&path) {
                item.path = next.clone();
                item.name = new_name.clone();
            }
        }
    });
    Ok(next)
}

/// Moves items to the Recycle Bin (undoable from Explorer).
#[tauri::command(async)]
pub fn shelf_recycle(paths: Vec<String>) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let mut from: Vec<u16> = Vec::new();
    for p in &paths {
        from.extend(p.encode_utf16());
        from.push(0);
    }
    from.push(0);
    let flags = FOF_ALLOWUNDO.0 | FOF_NOCONFIRMATION.0 | FOF_SILENT.0 | FOF_NOERRORUI.0;
    let op = SHFILEOPSTRUCTW {
        hwnd: HWND::default(),
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        pTo: PCWSTR::null(),
        fFlags: flags as u16,
        fAnyOperationsAborted: BOOL(0),
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: PCWSTR::null(),
    };
    let rc = unsafe { SHFileOperationW(&op as *const _ as *mut _) };
    if rc != 0 {
        return Err(format!("Windows couldn't move that to the Recycle Bin ({rc})"));
    }
    Ok(())
}

/// Puts real file data on the clipboard (CF_HDROP), so Ctrl+V works in Explorer and other apps.
#[tauri::command(async)]
pub fn shelf_copy_files(paths: Vec<String>) -> Result<(), String> {
    if paths.is_empty() {
        return Err("Nothing to copy".into());
    }
    let mut list: Vec<u16> = Vec::new();
    for p in &paths {
        list.extend(p.encode_utf16());
        list.push(0);
    }
    list.push(0);
    let header = std::mem::size_of::<DROPFILES>();
    let bytes = header + list.len() * 2;
    unsafe {
        let mem = GlobalAlloc(GMEM_MOVEABLE, bytes).map_err(|e| e.to_string())?;
        let ptr = GlobalLock(mem);
        if ptr.is_null() {
            return Err("Out of memory".into());
        }
        let files = ptr as *mut DROPFILES;
        (*files).pFiles = header as u32;
        (*files).pt = POINT::default();
        (*files).fNC = BOOL(0);
        (*files).fWide = BOOL(1);
        std::ptr::copy_nonoverlapping(
            list.as_ptr(),
            (ptr as *mut u8).add(header) as *mut u16,
            list.len(),
        );
        let _ = GlobalUnlock(mem);
        if OpenClipboard(None).is_err() {
            return Err("The clipboard is busy".into());
        }
        let _ = EmptyClipboard();
        let set = SetClipboardData(CF_HDROP.0 as u32, Some(HANDLE(mem.0)));
        let _ = CloseClipboard();
        if set.is_err() {
            return Err("Couldn't copy those files".into());
        }
    }
    Ok(())
}

// ---- copy files into a folder (drop on an open folder view) ----

fn free_target(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let p = Path::new(name);
    let stem = p
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| name.to_string());
    let ext = p
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for n in 2..10_000 {
        let candidate = dir.join(format!("{stem} ({n}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{stem} (copy){ext}"))
}

fn copy_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    if src.is_dir() {
        std::fs::create_dir_all(dst)?;
        for entry in std::fs::read_dir(src)?.flatten() {
            copy_recursive(&entry.path(), &dst.join(entry.file_name()))?;
        }
        Ok(())
    } else {
        std::fs::copy(src, dst).map(|_| ())
    }
}

#[tauri::command(async)]
pub fn shelf_copy_into(dir: String, paths: Vec<String>) -> Result<usize, String> {
    let target_dir = PathBuf::from(&dir);
    if !target_dir.is_dir() {
        return Err("Open a folder first".into());
    }
    let mut copied = 0usize;
    for path in paths {
        let src = Path::new(&path);
        let Some(name) = src.file_name() else { continue };
        let dst = free_target(&target_dir, &name.to_string_lossy());
        if copy_recursive(src, &dst).is_ok() {
            copied += 1;
        }
    }
    if copied == 0 {
        return Err("Couldn't copy those items".into());
    }
    Ok(copied)
}

// ---- native drag-out ----

#[implement(IDropSource)]
struct DragSource;

/// The island handle and drag log for the drag currently in progress, so `QueryContinueDrag` can
/// fold the island away at the release moment, before the drop target starts its copy.
static DRAG_CONTEXT: Mutex<Option<(AppHandle, Option<PathBuf>)>> = Mutex::new(None);

/// Runs when the drag is released or cancelled, while `DoDragDrop` is still on the stack and
/// BEFORE the drop target's slow Drop runs. Hides the island now instead of after the copy.
fn end_drag_now(reason: &str) {
    let ctx = DRAG_CONTEXT.lock().unwrap().clone();
    if let Some((app, log)) = ctx {
        drag_log(&log, format!("drag ended at release ({reason})"));
        crate::island::minimize_now(&app);
        app.state::<Island>().drag_out.store(false, SeqCst);
    }
}

impl IDropSource_Impl for DragSource_Impl {
    fn QueryContinueDrag(
        &self,
        fescapepressed: BOOL,
        grfkeystate: windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS,
    ) -> windows::core::HRESULT {
        if fescapepressed.as_bool() {
            end_drag_now("cancel");
            return DRAGDROP_S_CANCEL;
        }
        // Left button still down: keep dragging. Released: the drop is done. The key state OLE
        // passes in can miss the button when the webview owns the mouse capture, so the real
        // button state is checked too (otherwise the drag would end the instant it starts).
        let left_down = grfkeystate.0 & 0x0001 != 0
            || unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) } < 0;
        if !left_down {
            // Fold the island away now: Explorer's Drop handler copies the file synchronously
            // inside DoDragDrop, so waiting for DoDragDrop to return leaves the island stuck
            // open for the whole copy.
            end_drag_now("drop");
            return DRAGDROP_S_DROP;
        }
        windows::core::HRESULT(0)
    }

    fn GiveFeedback(&self, _dweffect: DROPEFFECT) -> windows::core::HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}

/// Appends one line to `shelf-drag.log` in the app-data folder, so a drag that does nothing can
/// be diagnosed from what Windows actually returned.
fn drag_log(log: &Option<PathBuf>, line: String) {
    use std::io::Write;
    let Some(path) = log else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{} {}", now_ms(), line);
    }
}

/// CF_HDROP memory: a `DROPFILES` header followed by the double-null-terminated wide path list.
/// Whoever it is given to takes ownership.
fn hdrop_mem(paths: &[String]) -> Result<HGLOBAL, String> {
    let mut list: Vec<u16> = Vec::new();
    for p in paths {
        list.extend(p.encode_utf16());
        list.push(0);
    }
    list.push(0);
    let header = std::mem::size_of::<DROPFILES>();
    let bytes = header + list.len() * 2;
    unsafe {
        let mem = GlobalAlloc(GMEM_MOVEABLE, bytes).map_err(|e| e.to_string())?;
        let ptr = GlobalLock(mem);
        if ptr.is_null() {
            return Err("Out of memory".into());
        }
        let files = ptr as *mut DROPFILES;
        (*files).pFiles = header as u32;
        (*files).pt = POINT::default();
        (*files).fNC = BOOL(0);
        (*files).fWide = BOOL(1);
        std::ptr::copy_nonoverlapping(
            list.as_ptr(),
            (ptr as *mut u8).add(header) as *mut u16,
            list.len(),
        );
        let _ = GlobalUnlock(mem);
        Ok(mem)
    }
}

/// Adds `paths` to a drag object as CF_HDROP, the format nearly every drop target reads. Failing
/// is only logged: the shell's own object already carries the items in several other formats.
unsafe fn add_hdrop(data: &IDataObject, paths: &[String], log: &Option<PathBuf>) {
    let mem = match hdrop_mem(paths) {
        Ok(mem) => mem,
        Err(e) => {
            drag_log(log, format!("CF_HDROP: {e}"));
            return;
        }
    };
    let format = FORMATETC {
        cfFormat: CF_HDROP.0,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    let medium = STGMEDIUM {
        tymed: TYMED_HGLOBAL.0 as u32,
        u: STGMEDIUM_0 {
            hGlobal: HGLOBAL(mem.0),
        },
        pUnkForRelease: std::mem::ManuallyDrop::new(None),
    };
    // fRelease = true: on success the object owns the memory and frees it with the drag.
    if let Err(e) = data.SetData(&format, &medium, true) {
        drag_log(log, format!("CF_HDROP SetData failed: {e:?}"));
        let _ = GlobalFree(Some(HGLOBAL(mem.0)));
    }
}

/// The picture Windows carries under the cursor for a drag: the shell's icon of the item, as a
/// 32-bit bitmap with alpha (which is what the drag helper needs to key the background out).
/// `None` just means the drag runs with the plain cursor, exactly as it did before.
unsafe fn drag_image(path: &str) -> Option<(HBITMAP, SIZE)> {
    let wide = HSTRING::from(path);
    let item: IShellItemImageFactory = SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None).ok()?;
    let wanted = 96;
    let bitmap = item
        .GetImage(
            SIZE {
                cx: wanted,
                cy: wanted,
            },
            SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK,
        )
        .ok()?;
    // The shell can answer with a different size than the one asked for (an icon may come back
    // at its only size), so the bitmap's real dimensions are read back rather than assumed.
    let mut info = BITMAP::default();
    let got = GetObjectW(
        bitmap.into(),
        std::mem::size_of::<BITMAP>() as i32,
        Some(&mut info as *mut BITMAP as *mut _),
    );
    let size = if got > 0 && info.bmWidth > 0 && info.bmHeight > 0 {
        SIZE {
            cx: info.bmWidth,
            cy: info.bmHeight,
        }
    } else {
        SIZE {
            cx: wanted,
            cy: wanted,
        }
    };
    Some((bitmap, size))
}

/// Hands the icon to the OLE drag helper so it paints it under the cursor. Failures are only
/// logged: the drag works either way, it just shows the plain effect cursor.
unsafe fn attach_drag_image(data: &IDataObject, paths: &[String], log: &Option<PathBuf>) {
    let Some(path) = paths.first() else { return };
    let Some((bitmap, size)) = drag_image(path) else {
        drag_log(log, format!("no icon for {path}"));
        return;
    };
    let image = SHDRAGIMAGE {
        sizeDragImage: size,
        // The cursor sits in the middle of the picture, the way Explorer's own drags look.
        ptOffset: POINT {
            x: size.cx / 2,
            y: size.cy / 2,
        },
        hbmpDragImage: bitmap,
        crColorKey: COLORREF(0),
    };
    let set =
        CoCreateInstance::<_, IDragSourceHelper>(&CLSID_DragDropHelper, None, CLSCTX_INPROC_SERVER)
            .and_then(|helper| helper.InitializeFromBitmap(&image, data));
    match set {
        Ok(()) => drag_log(
            log,
            format!(
                "drag image {}x{} from {path}",
                image.sizeDragImage.cx, image.sizeDragImage.cy
            ),
        ),
        Err(e) => drag_log(log, format!("drag image failed: {e:?}")),
    }
    // The helper has its own copy by now.
    let _ = DeleteObject(bitmap.into());
}

unsafe fn drag_source(paths: &[String], log: &Option<PathBuf>) -> Result<(), String> {
    let mut pidls: Vec<*const ITEMIDLIST> = Vec::new();
    for path in paths {
        let wide = HSTRING::from(path.as_str());
        let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
        let mut attrs = 0u32;
        match SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, Some(&mut attrs)) {
            Ok(()) if !pidl.is_null() => pidls.push(pidl),
            other => drag_log(log, format!("parse failed for {path}: {other:?}")),
        }
    }
    if pidls.is_empty() {
        return Err("Those items can't be dragged".into());
    }

    // The object has to be the shell's own file object, built from the items' PIDLs. It carries
    // CF_HDROP and the Shell ID List Array that Explorer, uploads, shortcuts and launcher toolbars
    // read, so targets can answer with an effect. (The PIDLs used to be handed to
    // `SHCreateDataObject` as children of a null folder, which the shell cannot resolve, so every
    // target refused and Windows painted the blocked cursor.) The array copies the PIDLs, so they
    // are still ours to free below.
    let list: Vec<*const ITEMIDLIST> = pidls.clone();
    let data = match SHCreateShellItemArrayFromIDLists(&list)
        .and_then(|array: IShellItemArray| array.BindToHandler(None, &BHID_DataObject))
    {
        Ok(data) => data,
        Err(e) => {
            drag_log(log, format!("couldn't build the drag object: {e:?}"));
            for pidl in pidls {
                CoTaskMemFree(Some(pidl as *const _));
            }
            return Err("Couldn't start the drag".into());
        }
    };
    add_hdrop(&data, paths, log);
    attach_drag_image(&data, paths, log);

    let source: IDropSource = DragSource.into();
    let mut effect = DROPEFFECT_NONE;
    let hr = DoDragDrop(&data, &source, DROPEFFECT_COPY | DROPEFFECT_LINK, &mut effect);
    drag_log(
        log,
        format!("DoDragDrop -> {hr:?}, effect {}, {} item(s)", effect.0, pidls.len()),
    );

    for pidl in pidls {
        CoTaskMemFree(Some(pidl as *const _));
    }
    Ok(())
}

/// Starts a real Windows drag so items can be dropped into Explorer, apps and uploads. Only COPY
/// and LINK are offered, so a drag can never delete a shelf entry.
///
/// The drag runs on its own STA thread with OLE initialized there (`DoDragDrop` pumps that
/// thread's message loop). Explorer's drop handler copies the file synchronously inside
/// `DoDragDrop`, so running it on the main UI thread froze the island for the whole copy. On a
/// worker thread the main thread stays free for the hotkey, clicks and hover while the copy runs.
#[tauri::command]
pub fn shelf_drag_out(app: AppHandle, paths: Vec<String>) -> Result<(), String> {
    if paths.is_empty() {
        return Err("Nothing to drag".into());
    }
    // Keeps the island open while the item is carried outside it.
    app.state::<Island>().drag_out.store(true, SeqCst);
    let handle = app.clone();
    let log = app.path().app_data_dir().ok().map(|d| d.join("shelf-drag.log"));
    *DRAG_CONTEXT.lock().unwrap() = Some((app.clone(), log.clone()));
    // Thread that owns the island window; the drag thread shares its input queue so OLE receives
    // the mouse moves and the button release that drive the drag.
    let ui_thread = app
        .get_webview_window(crate::island::LABEL)
        .and_then(|w| w.hwnd().ok())
        .map(|h| unsafe { GetWindowThreadProcessId(HWND(h.0 as _), None) })
        .filter(|t| *t != 0)
        .unwrap_or_else(|| unsafe { GetCurrentThreadId() });
    std::thread::spawn(move || {
        let co = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        let ole = unsafe { OleInitialize(None) };
        // Force this thread's message queue into existence before attaching its input.
        let mut msg = MSG::default();
        unsafe {
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        }
        let drag_thread = unsafe { GetCurrentThreadId() };
        let attached = unsafe { AttachThreadInput(drag_thread, ui_thread, true) }.as_bool();
        drag_log(
            &log,
            format!(
                "drag thread started (com {co:?}, ole {ole:?}, attached {attached})"
            ),
        );
        if let Err(e) = unsafe { drag_source(&paths, &log) } {
            drag_log(&log, format!("error: {e}"));
            eprintln!("shelf drag-out: {e}");
        }
        if attached {
            unsafe {
                let _ = AttachThreadInput(drag_thread, ui_thread, false);
            }
        }
        *DRAG_CONTEXT.lock().unwrap() = None;
        handle.state::<Island>().drag_out.store(false, SeqCst);
        if ole.is_ok() {
            unsafe { OleUninitialize() };
        }
        if co.is_ok() {
            unsafe { CoUninitialize() };
        }
    });
    Ok(())
}

// ---- the drop card ----

#[tauri::command]
pub fn shelf_drop_done(app: AppHandle) {
    hide_card(&app);
    // Open the island onto the Shelf tab, so the items that just went on the shelf are right there
    // to confirm (or open) instead of the user having to summon the island themselves.
    crate::island::open_tab(&app, "Shelf");
}

/// Where the card sits while no drag is in progress. The window is created visible but parked off
/// every monitor: WebView2 only registers its drop target once the window has been composited, and
/// Windows shows its blocked cursor over a window without one, so a card that was first shown
/// mid-drag could never be dropped on. Parked-but-visible keeps the target live from startup.
const PARKED: i32 = -20_000;

fn park_card(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(DROP_LABEL) {
        let _ = win.set_position(PhysicalPosition::new(PARKED, PARKED));
    }
}

fn hide_card(app: &AppHandle) {
    park_card(app);
    app.state::<Island>().drop_active.store(false, SeqCst);
    // Tells the card page that the next show starts from nothing: it stays unpainted until a
    // real file drag is reported over it.
    let _ = app.emit_to(DROP_LABEL, "shelf:drop-hidden", ());
}

/// How long the button must stay down before the card is put under the cursor. A plain click,
/// however close to the top edge, is always shorter than this.
const ARM_AFTER: Duration = Duration::from_millis(120);

/// Watches the cursor while a mouse button is held. When a drag reaches the very top edge of a
/// monitor, the card window is slipped under the cursor there so it can be dropped on; the page
/// inside stays unpainted (and so invisible) until the webview reports a real file drag over it,
/// which is what keeps moving a window or a desktop selection from summoning it. Once a drag has
/// been accepted the card stays up until the button is released or the drop is handled.
pub fn start_watch(app: AppHandle) {
    std::thread::spawn(move || {
        // Keep the window composited, and its drop target registered, from the very first moment.
        park_card(&app);
        let mut shown = false;
        let mut held_since: Option<Instant> = None;
        loop {
            std::thread::sleep(Duration::from_millis(16));
            let island = app.state::<Island>();
            let mut pt = POINT::default();
            if unsafe { GetCursorPos(&mut pt) }.is_err() {
                continue;
            }
            let down = unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) } < 0;
            if down {
                held_since.get_or_insert_with(Instant::now);
            } else {
                held_since = None;
            }

            if shown {
                // The island being open (e.g. the Shelf tab) means the in-panel drop wins.
                if !down || island.expanded.load(SeqCst) {
                    hide_card(&app);
                    shown = false;
                }
                continue;
            }
            if !down || island.expanded.load(SeqCst) {
                continue;
            }
            // A held button is not yet a drag: a click, a title-bar window move and a desktop
            // selection rectangle all keep it down without carrying anything.
            match held_since {
                Some(t) if t.elapsed() >= ARM_AFTER => {}
                _ => continue,
            }

            let monitor = app
                .monitor_from_point(pt.x as f64, pt.y as f64)
                .ok()
                .flatten()
                .or_else(|| app.primary_monitor().ok().flatten());
            let Some(monitor) = monitor else { continue };
            let scale = monitor.scale_factor();
            let edge = (DROP_EDGE * scale).round() as i32;
            if (pt.y - monitor.position().y).abs() > edge {
                continue;
            }
            let Some(win) = app.get_webview_window(DROP_LABEL) else { continue };
            let width = win
                .outer_size()
                .map(|s| s.width as i32)
                .unwrap_or((680.0 * scale).round() as i32);
            let x = monitor.position().x + (monitor.size().width as i32 - width) / 2;
            let _ = win.set_position(PhysicalPosition::new(x, monitor.position().y));
            island.drop_active.store(true, SeqCst);
            let _ = win.show();
            // The island is top-most too: put the card at the very top of the z-order
            // without taking focus away from the drag.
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
            let _ = app.emit_to(DROP_LABEL, "shelf:drop-shown", ());
            shown = true;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(path: &str, at: u64) -> ShelfItem {
        ShelfItem {
            path: path.into(),
            name: path.into(),
            kind: "file".into(),
            category: "other".into(),
            pinned: false,
            added_at: at,
            missing: false,
        }
    }

    #[test]
    fn common_types_land_in_sensible_categories() {
        assert_eq!(category_of_ext("JPG"), "images");
        assert_eq!(category_of_ext("mkv"), "video");
        assert_eq!(category_of_ext("flac"), "audio");
        assert_eq!(category_of_ext("pdf"), "docs");
        assert_eq!(category_of_ext("7z"), "archives");
        assert_eq!(category_of_ext("tsx"), "code");
        assert_eq!(category_of_ext("exe"), "apps");
        assert_eq!(category_of_ext("woff2"), "fonts");
        // Unknown, extension-less and exotic files stay usable.
        assert_eq!(category_of_ext("blend"), "other");
        assert_eq!(category_of_ext(""), "other");
    }

    #[test]
    fn adding_the_same_path_keeps_one_entry_at_the_front() {
        let mut items = vec![item(r"C:\a\one.txt", 1), item(r"C:\a\two.txt", 2)];
        push_unique(&mut items, item(r"c:\A\ONE.TXT", 9));
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].path, r"C:\a\one.txt");
        assert_eq!(items[0].added_at, 9);
    }

    #[test]
    fn rename_rejects_separators_and_reserved_names() {
        assert!(valid_name("Holiday photo.jpg"));
        assert!(valid_name("no-extension"));
        assert!(!valid_name(""));
        assert!(!valid_name("   "));
        assert!(!valid_name(".."));
        assert!(!valid_name(r"sub\file.txt"));
        assert!(!valid_name("a/b"));
        assert!(!valid_name("what?.txt"));
        assert!(!valid_name("trailing."));
    }

    #[test]
    fn copy_names_avoid_clashes() {
        let dir = std::env::temp_dir().join(format!("wi-shelf-test-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("report.pdf"), b"x").unwrap();
        let target = free_target(&dir, "report.pdf");
        assert_eq!(target.file_name().unwrap().to_string_lossy(), "report (2).pdf");
        std::fs::write(&target, b"y").unwrap();
        let third = free_target(&dir, "report.pdf");
        assert_eq!(third.file_name().unwrap().to_string_lossy(), "report (3).pdf");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
