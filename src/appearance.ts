import { useSyncExternalStore } from "react";
import { isThemeId, resolveValues, themeDef, themeVars, type ThemeId, type Values } from "./themes";

/** The island's own colour and see-through-ness, remembered across restarts. */
export type Appearance = {
  /** Island colour, "#rrggbb". */
  color: string;
  /** Opacity in percent: 100 is solid, lower lets the desktop show through. */
  opacity: number;
  /** Island Style: "classic" (grey tiles, white chips) or "filled" (shown as "Legacy": tiles filled with an accent colour). */
  panel: PanelStyle;
  /** Text colour on the filled tiles and slider bars, "#rrggbb"; null picks white or dark automatically. */
  textColor: string | null;
  /** Which theme is drawn. "minimal" is the original look; the others are in themes.ts / themes.css. */
  theme: ThemeId;
  /** What the user changed in each of the other themes (colours, sliders). Missing keys use the theme's defaults. */
  themeOpts: Partial<Record<ThemeId, Values>>;
};

export type PanelStyle = "classic" | "filled";

export const DEFAULT_APPEARANCE: Appearance = {
  color: "#0e0d09",
  opacity: 100,
  panel: "classic",
  textColor: null,
  theme: "minimal",
  themeOpts: {},
};
/** Accent of the filled style while the island colour is the default one. */
export const DEFAULT_ACCENT = "#5e592c";
export const LIGHT_TEXT = "#ffffff";
export const DARK_TEXT = "#15140a";
export const MIN_OPACITY = 30;
/** Brightest the colour picker goes (HSL lightness, %). Keeps the light text readable. */
export const MAX_LIGHTNESS = 40;

const KEY = "island.appearance";

export type Hsl = { h: number; s: number; l: number };

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0x0e0d09;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function hexToHsl(hex: string): Hsl {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d > 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 1000) / 10 };
}

export function hslToHex({ h, s, l }: Hsl): string {
  const sat = s / 100;
  const lig = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const hex = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}

const clampOpacity = (v: number) => Math.min(100, Math.max(MIN_OPACITY, Math.round(v)));

function load(): Appearance {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const j = JSON.parse(raw) as Partial<Appearance>;
      const color = typeof j.color === "string" && /^#[0-9a-f]{6}$/i.test(j.color) ? j.color.toLowerCase() : DEFAULT_APPEARANCE.color;
      const opacity = typeof j.opacity === "number" ? clampOpacity(j.opacity) : DEFAULT_APPEARANCE.opacity;
      const panel: PanelStyle = j.panel === "filled" ? "filled" : "classic";
      const textColor = typeof j.textColor === "string" && /^#[0-9a-f]{6}$/i.test(j.textColor) ? j.textColor.toLowerCase() : null;
      const theme: ThemeId = isThemeId(j.theme) ? j.theme : "minimal";
      const themeOpts: Partial<Record<ThemeId, Values>> = {};
      if (j.themeOpts && typeof j.themeOpts === "object") {
        for (const id of Object.keys(j.themeOpts)) {
          if (isThemeId(id) && id !== "minimal") themeOpts[id] = resolveValues(id, j.themeOpts[id]);
        }
      }
      return { color, opacity, panel, textColor, theme, themeOpts };
    }
  } catch {
    /* storage unavailable or corrupt: fall back to the default look */
  }
  return DEFAULT_APPEARANCE;
}

export const isDefaultAppearance = (a: Appearance) =>
  a.opacity >= 100 && a.color.toLowerCase() === DEFAULT_APPEARANCE.color;

// Every surface variable the stylesheet defines, so a reset can remove exactly what we set.
const SURFACES: Record<string, string> = {
  "--card": "rgba(255,255,255,0.055)",
  "--card2": "rgba(255,255,255,0.087)",
  "--card3": "rgba(255,255,255,0.115)",
  "--tile": "rgba(255,255,255,0.08)",
  "--tile2": "rgba(255,255,255,0.12)",
  "--tile-fill": "rgba(255,255,255,0.13)",
  "--chip-off": "rgba(255,255,255,0.1)",
  "--sel-bg": "rgba(189,181,90,0.2)",
};

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/**
 * The filled style's colour, taken from the island colour: same hue, only a notch brighter than the
 * island so the tiles blend in with the theme instead of shouting. The default island gets a deep olive.
 */
export function accentFor(color: string): string {
  if (color.toLowerCase() === DEFAULT_APPEARANCE.color) return DEFAULT_ACCENT;
  const { h, s, l } = hexToHsl(color);
  const sat = s < 15 ? s * 1.5 : Math.min(60, Math.max(30, s));
  return hslToHex({ h, s: sat, l: Math.min(44, Math.max(22, Math.min(l, MAX_LIGHTNESS) + 15)) });
}

/** Text on the accent: the user's own colour if they set one, otherwise whichever of white or dark reads better. */
export function onAccentFor(accent: string, override: string | null): string {
  if (override) return override;
  const dark = DARK_TEXT;
  return contrast(accent, LIGHT_TEXT) >= contrast(accent, dark) ? LIGHT_TEXT : dark;
}

function applyPanel(a: Appearance) {
  const root = document.documentElement;
  // The accent is worked out for both styles: only the "filled" one paints its tiles with it, but
  // anything that just wants to pick up the user's colour (the What's new panel, for one) can read
  // it too, instead of falling back to the olive default.
  const accent = accentFor(a.color);
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--on-accent", onAccentFor(accent, a.textColor));
  if (a.panel === "filled") root.setAttribute("data-panel", "filled");
  else root.removeAttribute("data-panel");
}

// The properties the current theme put on <html>, so switching theme (or back to Minimal) removes exactly those.
let themeProps: string[] = [];

function clearTheme() {
  const root = document.documentElement;
  themeProps.forEach((k) => root.style.removeProperty(k));
  themeProps = [];
  root.removeAttribute("data-theme");
}

function apply(a: Appearance) {
  const style = document.documentElement.style;
  clearTheme();
  if (a.theme !== "minimal") {
    const root = document.documentElement;
    const vars = themeVars(a.theme, resolveValues(a.theme, a.themeOpts[a.theme]));
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    themeProps = Object.keys(vars);
    root.removeAttribute("data-panel"); // the "filled" Island Style (Legacy) belongs to Minimal
    root.setAttribute("data-theme", a.theme);
    return;
  }
  applyPanel(a);
  if (isDefaultAppearance(a)) {
    // Untouched: let the stylesheet's own palette through, pixel for pixel.
    style.removeProperty("--bg");
    Object.keys(SURFACES).forEach((k) => style.removeProperty(k));
    return;
  }
  const [r, g, b] = hexToRgb(a.color);
  style.setProperty("--bg", `rgba(${r},${g},${b},${a.opacity / 100})`);
  // Cards and tiles become light veils over the island colour, so they follow whatever colour
  // and opacity is picked instead of staying the default olive-grey.
  for (const [k, v] of Object.entries(SURFACES)) style.setProperty(k, v);
}

let current: Appearance = DEFAULT_APPEARANCE;
const subs = new Set<() => void>();

export function initAppearance() {
  current = load();
  apply(current);
}

export function setAppearance(patch: Partial<Appearance>) {
  const next: Appearance = {
    color: (patch.color ?? current.color).toLowerCase(),
    opacity: clampOpacity(patch.opacity ?? current.opacity),
    panel: patch.panel ?? current.panel,
    textColor: patch.textColor === undefined ? current.textColor : patch.textColor,
    theme: patch.theme ?? current.theme,
    themeOpts: patch.themeOpts ?? current.themeOpts,
  };
  current = next;
  apply(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
  subs.forEach((f) => f());
}

/** Switch theme. Each theme remembers its own colours, so switching back finds them as they were. */
export const setTheme = (theme: ThemeId) => setAppearance({ theme });

/** Change one or more options (colours, sliders) of a theme. */
export function setThemeOpts(id: ThemeId, patch: Values) {
  setAppearance({
    themeOpts: { ...current.themeOpts, [id]: resolveValues(id, { ...resolveValues(id, current.themeOpts[id]), ...patch }) },
  });
}

/** One theme back to its own defaults. */
export function resetTheme(id: ThemeId) {
  const rest = { ...current.themeOpts };
  delete rest[id];
  setAppearance({ themeOpts: rest });
}

/** The theme's options as they are now: defaults with the user's changes on top. */
export const themeValues = (a: Appearance, id: ThemeId): Values => resolveValues(id, a.themeOpts[id]);

/** True while a theme's options are all at their defaults. */
export function isDefaultTheme(a: Appearance, id: ThemeId): boolean {
  const def = themeDef(id).defaults;
  const now = themeValues(a, id);
  return Object.keys(def).every((k) => now[k] === def[k]);
}

/** Back to the original colour and opacity; the chosen panel style and text colour stay. */
export const resetAppearance = () =>
  setAppearance({ color: DEFAULT_APPEARANCE.color, opacity: DEFAULT_APPEARANCE.opacity });

export function useAppearance(): Appearance {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => current
  );
}
