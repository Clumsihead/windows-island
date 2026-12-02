/**
 * Brand icons for the Apps tab, fetched once and kept on this PC.
 *
 * Where they come from: the `logos` set of Iconify (https://iconify.design, full-colour brand logos).
 * How it works, and why it is built this way:
 *  - The catalogue of logo NAMES is downloaded once (a few KB) and cached. Installed apps are matched
 *    against it here on the PC, so no app name is ever sent to a server and nothing is looked up per app.
 *  - Only the logos that matched are then downloaded, in one batched request, and stored for good.
 *  - Matching is deliberately strict (exact name after tidying). A wrong logo is worse than the real
 *    Windows icon, so anything uncertain keeps its Windows icon, which is also what offline shows.
 *  - The sync runs once per launch of the island (it starts at login, so that is once per PC start),
 *    shortly after startup so it never competes with opening the island, and again if the connection
 *    comes back. Apps installed since last time are picked up; apps that were uninstalled are dropped.
 */
import { useSyncExternalStore } from "react";
import { api } from "./api";

const STORE_KEY = "island.appicons.v1";
const ENABLED_KEY = "island.onlineAppIcons";
const API = "https://api.iconify.design";
const CATALOG_MAX_AGE = 14 * 24 * 3600 * 1000;
const START_DELAY = 4000;
const BATCH = 40;

type Stored = { logo: string; url: string };
type Store = { catalog: { names: string[]; at: number } | null; icons: Record<string, Stored> };

function load(): Store {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const j = JSON.parse(raw) as Store;
      return { catalog: j.catalog ?? null, icons: j.icons ?? {} };
    }
  } catch {
    /* start empty */
  }
  return { catalog: null, icons: {} };
}

let store = load();
let version = 0;
const listeners = new Set<() => void>();

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* storage full or unavailable: the icons simply stay in memory this run */
  }
  version += 1;
  listeners.forEach((l) => l());
}

export const isOnlineAppIconsEnabled = () => {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "false";
  } catch {
    return true;
  }
};

export function setOnlineAppIcons(on: boolean) {
  try {
    localStorage.setItem(ENABLED_KEY, String(on));
  } catch {
    /* ignore */
  }
  version += 1;
  listeners.forEach((l) => l());
  if (on) void sync();
}

// ---- name matching ------------------------------------------------------------------------------

const VENDORS = new Set(["microsoft", "google", "mozilla", "jetbrains", "apple", "oracle", "valve"]);
const FILLER = new Set(["launcher", "desktop", "app", "client", "installer", "setup", "preview", "beta", "for", "windows", "media", "player"]);
// Names that are generic Windows tools or common words, never a brand: they keep their own icon.
const GENERIC = new Set([
  "settings", "calculator", "notepad", "paint", "terminal", "console", "store", "camera", "clock", "mail",
  "calendar", "photos", "maps", "news", "weather", "files", "explorer", "security", "update", "help", "tips",
  "game", "games", "music", "video", "movies", "tv", "browser", "player", "editor", "viewer", "tools", "manager",
  "control", "panel", "system", "windows", "office", "word", "excel", "installer", "launcher", "client",
]);

function words(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/\b(x64|x86|amd64|arm64|64-?bit|32-?bit)\b/g, " ")
    .replace(/(?<=\s|^)v?\d+(\.\d+)*(?=\s|$)/g, " ") // versions and years, but not the 7 in "7-Zip"
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** The key an app is stored and looked up under. */
export const nameKey = (name: string) => words(name).join("");

function candidates(name: string): string[] {
  const w = words(name);
  const noVendor = w.length > 1 && VENDORS.has(w[0]) ? w.slice(1) : w;
  const strip = (list: string[]) => {
    const out = [...list];
    while (out.length > 1 && FILLER.has(out[out.length - 1])) out.pop();
    return out;
  };
  const set = new Set([w.join(""), noVendor.join(""), strip(w).join(""), strip(noVendor).join("")]);
  return [...set].filter((c) => c.length >= 3 && !GENERIC.has(c));
}

const BAD_VARIANT = /(wordmark|text|horizontal|vertical|-word|-ar$|-tw$)/;

/** normalised catalogue key -> best logo name (the square "-icon" mark first, wordmarks never). */
function buildIndex(names: string[]): Map<string, string> {
  const best = new Map<string, { name: string; score: number }>();
  for (const n of names) {
    if (BAD_VARIANT.test(n)) continue;
    const isIcon = n.endsWith("-icon");
    const base = isIcon ? n.slice(0, -5) : n;
    const key = base.replace(/[^a-z0-9]/g, "");
    if (key.length < 3) continue;
    const score = isIcon ? 0 : 1;
    const cur = best.get(key);
    if (!cur || score < cur.score) best.set(key, { name: n, score });
  }
  return new Map([...best].map(([k, v]) => [k, v.name]));
}

// ---- network ------------------------------------------------------------------------------------

async function getJson(url: string): Promise<any> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally {
    window.clearTimeout(timer);
  }
}

async function catalogNames(): Promise<string[] | null> {
  const cached = store.catalog;
  if (cached && cached.names.length && Date.now() - cached.at < CATALOG_MAX_AGE) return cached.names;
  try {
    const j = await getJson(`${API}/collection?prefix=logos`);
    const names = new Set<string>();
    for (const n of j.uncategorized ?? []) names.add(String(n));
    for (const arr of Object.values(j.categories ?? {})) for (const n of arr as string[]) names.add(String(n));
    if (!names.size) return cached?.names ?? null;
    store.catalog = { names: [...names], at: Date.now() };
    save();
    return store.catalog.names;
  } catch {
    return cached?.names ?? null; // offline: an old catalogue is still good for matching
  }
}

const toDataUrl = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

async function fetchLogos(logos: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < logos.length; i += BATCH) {
    const chunk = logos.slice(i, i + BATCH);
    const j = await getJson(`${API}/logos.json?icons=${chunk.join(",")}`);
    const w0 = Number(j.width) || 16;
    const h0 = Number(j.height) || 16;
    for (const [name, icon] of Object.entries<any>(j.icons ?? {})) {
      if (!icon?.body) continue;
      const w = Number(icon.width) || w0;
      const h = Number(icon.height) || h0;
      out[name] = toDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${icon.body}</svg>`);
    }
  }
  return out;
}

// ---- the sync -----------------------------------------------------------------------------------

let running = false;

async function sync() {
  if (running || !isOnlineAppIconsEnabled()) return;
  running = true;
  try {
    const apps = await api.apps();
    if (!apps.length) return;

    // Drop icons of apps that are no longer installed.
    const installed = new Set(apps.map((a) => nameKey(a.name)));
    const stale = Object.keys(store.icons).filter((k) => !installed.has(k));
    if (stale.length) {
      stale.forEach((k) => delete store.icons[k]);
      save();
    }

    const names = await catalogNames();
    if (!names) return;
    const index = buildIndex(names);

    // Match locally; only apps without an icon yet are of interest.
    const wanted = new Map<string, string>(); // app key -> logo name
    for (const a of apps) {
      const key = nameKey(a.name);
      if (!key || store.icons[key] || wanted.has(key)) continue;
      for (const c of candidates(a.name)) {
        const logo = index.get(c);
        if (logo) {
          wanted.set(key, logo);
          break;
        }
      }
    }
    if (!wanted.size) return;

    const bodies = await fetchLogos([...new Set(wanted.values())]);
    let added = 0;
    for (const [key, logo] of wanted) {
      const url = bodies[logo];
      if (url) {
        store.icons[key] = { logo, url };
        added += 1;
      }
    }
    if (added) save();
  } catch {
    /* offline or the service is down: the Windows icons stay, and the next launch tries again */
  } finally {
    running = false;
  }
}

let started = false;

/** Call once when the island starts. */
export function startAppIconSync() {
  if (started) return;
  started = true;
  window.setTimeout(() => void sync(), START_DELAY);
  window.addEventListener("online", () => void sync());
}

// ---- reading ------------------------------------------------------------------------------------

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

const iconFor = (name: string): string | undefined =>
  isOnlineAppIconsEnabled() ? store.icons[nameKey(name)]?.url : undefined;

/** A lookup for an app's brand icon by its name; undefined means "use the Windows icon". */
export function useAppIcons(): (name: string) => string | undefined {
  useSyncExternalStore(subscribe, () => version);
  return iconFor;
}
