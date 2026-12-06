/**
 * Visual themes of the island.
 *
 * "Minimal" is the original look and lives entirely in styles.css + appearance.ts (island colour,
 * transparency, Controls style). Every other theme is described here as DATA: a list of options the
 * user can change (colours, sliders, a text-colour choice) and a set of ready-made palettes.
 *
 * `themeVars()` turns a theme's option values into CSS variables. They are set on <html> together
 * with `data-theme="…"`, and themes.css does the actual drawing with them. Nothing in here touches
 * the DOM, so the Settings screen can reuse the same functions to draw its previews.
 */

export type ThemeId = "minimal" | "neobrutalism" | "skeuomorphism";
export type Values = Record<string, string | number>;

export type ColorOpt = { kind: "color"; key: string; label: string };
export type RangeOpt = { kind: "range"; key: string; label: string; min: number; max: number; step: number; unit: string };
export type ChoiceOpt = { kind: "choice"; key: string; label: string; choices: readonly (readonly [string, string])[] };
export type Opt = ColorOpt | RangeOpt | ChoiceOpt;

export type Preset = { name: string; values: Values };

export type ThemeDef = {
  id: ThemeId;
  name: string;
  blurb: string;
  options: Opt[];
  presets: Preset[];
  /** Every option with its starting value (the first preset plus the slider defaults). */
  defaults: Values;
};

const TEXT_CHOICE: ChoiceOpt = {
  kind: "choice",
  key: "text",
  label: "Text colour",
  choices: [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]],
};

const color = (key: string, label: string): ColorOpt => ({ kind: "color", key, label });
const range = (key: string, label: string, min: number, max: number, step: number, unit: string): RangeOpt => ({
  kind: "range", key, label, min, max, step, unit,
});

export const THEMES: ThemeDef[] = [
  {
    id: "minimal",
    name: "Minimal",
    blurb: "The original look: quiet, dark and rounded",
    options: [],
    presets: [],
    defaults: {},
  },
  {
    id: "neobrutalism",
    name: "Neobrutalism",
    blurb: "Flat colour blocks, thick outlines, hard offset shadows",
    options: [
      color("surface", "Surface"),
      color("accent", "Accent"),
      color("pop", "Pop"),
      color("ink", "Outline"),
      range("border", "Outline width", 1, 6, 1, "px"),
      range("shadow", "Shadow offset", 0, 12, 1, "px"),
      range("round", "Roundness", 0, 100, 1, "%"),
      TEXT_CHOICE,
    ],
    presets: [
      { name: "Banana", values: { surface: "#fff4cc", accent: "#ffd23f", pop: "#ff6b9d", ink: "#111111" } },
      { name: "Bubblegum", values: { surface: "#ffe3f1", accent: "#ff7ab8", pop: "#5ce1ff", ink: "#1a1020" } },
      { name: "Mint", values: { surface: "#dcfbe8", accent: "#3ddc97", pop: "#ffd23f", ink: "#0d1f17" } },
      { name: "Sky", values: { surface: "#dff0ff", accent: "#4d9fff", pop: "#ff8a3d", ink: "#0b1630" } },
      { name: "Night", values: { surface: "#1d1d22", accent: "#c6ff3d", pop: "#ff5c8a", ink: "#f5f5f0" } },
    ],
    defaults: { surface: "#fff4cc", accent: "#ffd23f", pop: "#ff6b9d", ink: "#111111", border: 3, shadow: 5, round: 35, text: "auto" },
  },
  {
    id: "skeuomorphism",
    name: "Skeuomorphism",
    blurb: "Real materials: brushed metal, leather, glossy buttons, glowing LEDs",
    options: [
      color("material", "Material"),
      color("accent", "LED / accent"),
      range("depth", "Depth", 0, 100, 1, "%"),
      range("gloss", "Gloss", 0, 100, 1, "%"),
      range("grain", "Texture", 0, 100, 1, "%"),
      TEXT_CHOICE,
    ],
    presets: [
      { name: "Gunmetal", values: { material: "#34363b", accent: "#ffa41c" } },
      { name: "Leather", values: { material: "#4b3225", accent: "#e8b04a" } },
      { name: "Silver", values: { material: "#c9ccd1", accent: "#2f7bff" } },
      { name: "Navy", values: { material: "#1f2a44", accent: "#5ec8ff" } },
      { name: "Forest", values: { material: "#1e3a2d", accent: "#ffd24d" } },
    ],
    defaults: { material: "#34363b", accent: "#ffa41c", depth: 65, gloss: 45, grain: 40, text: "auto" },
  },
];

export const THEME_IDS = THEMES.map((t) => t.id);
export const themeDef = (id: ThemeId): ThemeDef => THEMES.find((t) => t.id === id) ?? THEMES[0];
export const isThemeId = (v: unknown): v is ThemeId => typeof v === "string" && THEME_IDS.includes(v as ThemeId);

const HEX = /^#[0-9a-f]{6}$/i;

/** A theme's saved overrides, checked against its options and merged over the defaults. */
export function resolveValues(id: ThemeId, saved?: Values | null): Values {
  const def = themeDef(id);
  const out: Values = { ...def.defaults };
  if (!saved || typeof saved !== "object") return out;
  for (const o of def.options) {
    const v = saved[o.key];
    if (o.kind === "color" && typeof v === "string" && HEX.test(v)) out[o.key] = v.toLowerCase();
    else if (o.kind === "range" && typeof v === "number" && isFinite(v)) out[o.key] = Math.min(o.max, Math.max(o.min, v));
    else if (o.kind === "choice" && typeof v === "string" && o.choices.some(([k]) => k === v)) out[o.key] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// colour helpers (kept local so this file has no imports)

type RGB = [number, number, number];

function toRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = ([r, g, b]: RGB) =>
  "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

/** `a` toward `b` by t (0..1). */
export function mix(a: string, b: string, t: number): string {
  const x = toRgb(a);
  const y = toRgb(b);
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = toRgb(hex);
  return `rgba(${r},${g},${b},${+a.toFixed(3)})`;
}

function lum(hex: string): number {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const LIGHT_FG = "#f7f6f1";
const DARK_FG = "#15140f";
const isLight = (hex: string) => lum(hex) > 0.4;

/** Text colour for a background: the user's choice, else `prefer` when it reads well, else white or near-black. */
function textOn(bg: string, mode: string, prefer?: string): string {
  // A forced Light/Dark only counts while it stays readable: after switching to a palette of the other
  // brightness (Banana -> Night) a leftover "dark" would put near-black text on a dark surface.
  if (mode === "light" && contrast(bg, LIGHT_FG) >= 3) return LIGHT_FG;
  if (mode === "dark" && contrast(bg, DARK_FG) >= 3) return DARK_FG;
  if (prefer && contrast(bg, prefer) >= 4.5) return prefer;
  return contrast(bg, LIGHT_FG) >= contrast(bg, DARK_FG) ? LIGHT_FG : DARK_FG;
}

const num = (v: string | number | undefined, d: number) => (typeof v === "number" ? v : d);
const str = (v: string | number | undefined, d: string) => (typeof v === "string" ? v : d);

// ---------------------------------------------------------------------------------------------

export type ThemeVars = Record<string, string>;

/**
 * Every CSS variable a theme sets on <html>. The stylesheet's own variables (--bg, --card, --text,
 * --olive …) are overridden too, so everything that already used them follows the theme; the rest
 * (--ink, --tb, --b1 …) are read by themes.css only.
 */
export function themeVars(id: ThemeId, values: Values): ThemeVars {
  if (id === "neobrutalism") return neo(values);
  if (id === "skeuomorphism") return skeuo(values);
  return {};
}

/** The variables every theme shares, from a handful of resolved colours. */
function common(o: {
  bg: string;
  card: string; card2: string; card3: string;
  tile: string; tile2: string; tileFill: string; chipOff: string; selBg: string;
  fg: string; muted: string;
  accent: string; onAccent: string; accentDim: string;
  /** Colour the accent is judged against when it is used as text. */
  cardSolid: string;
  /** An opaque colour for pop-ups and small plates, whatever the card colour's transparency. */
  solid: string;
}): ThemeVars {
  const link = contrast(o.accent, o.cardSolid) >= 3 ? o.accent : o.fg;
  return {
    "--bg": o.bg,
    "--card": o.card,
    "--card2": o.card2,
    "--card3": o.card3,
    "--tile": o.tile,
    "--tile2": o.tile2,
    "--tile-fill": o.tileFill,
    "--chip-off": o.chipOff,
    "--sel-bg": o.selBg,
    "--text": o.fg,
    "--muted": o.muted,
    "--olive": o.accent,
    "--olive-dim": o.accentDim,
    "--on-olive": o.onAccent,
    "--accent": o.accent,
    "--on-accent": o.onAccent,
    "--link": link,
    "--solid": o.solid,
    "--fg": o.fg,
    "--fg-dim": o.muted,
    "--veil": rgba(o.fg, 0.08),
    "--veil2": rgba(o.fg, 0.16),
    "--line": rgba(o.fg, 0.18),
  };
}

function neo(v: Values): ThemeVars {
  const S = str(v.surface, "#fff4cc");
  const A = str(v.accent, "#ffd23f");
  const P = str(v.pop, "#ff6b9d");
  const I = str(v.ink, "#111111");
  const light = isLight(S);
  const fg = textOn(S, str(v.text, "auto"), I);
  const card = light ? mix(S, "#ffffff", 0.6) : mix(S, "#ffffff", 0.07);
  const card2 = light ? mix(S, "#ffffff", 0.35) : mix(S, "#ffffff", 0.12);
  const card3 = light ? mix(S, "#000000", 0.07) : mix(S, "#ffffff", 0.18);
  const onA = textOn(A, "auto", I);
  return {
    ...common({
      bg: S, card, card2, card3, tile: card, tile2: card2, tileFill: A, chipOff: card3,
      selBg: mix(A, S, 0.55), fg, muted: mix(fg, S, 0.4), accent: A, onAccent: onA, accentDim: I, cardSolid: card, solid: card,
    }),
    "--lit": light ? "1" : "0",
    "--ink": I,
    "--pop": P,
    "--on-pop": textOn(P, "auto", I),
    "--tb": `${num(v.border, 3)}px`,
    "--ts": `${num(v.shadow, 5)}px`,
    "--tr": String(+(0.1 + (num(v.round, 35) / 100) * 1.1).toFixed(3)),
  };
}

function skeuo(v: Values): ThemeVars {
  const M = str(v.material, "#34363b");
  const A = str(v.accent, "#ffa41c");
  const light = isLight(M);
  const fg = textOn(M, str(v.text, "auto"));
  const well = light ? mix(M, "#000000", 0.1) : mix(M, "#000000", 0.32);
  return {
    ...common({
      bg: M,
      card: well,
      card2: light ? mix(M, "#000000", 0.16) : mix(M, "#000000", 0.2),
      card3: mix(M, "#ffffff", 0.1),
      tile: mix(M, "#ffffff", 0.06),
      tile2: mix(M, "#ffffff", 0.13),
      tileFill: A,
      chipOff: mix(M, "#000000", 0.38),
      selBg: mix(M, A, 0.32),
      fg, muted: mix(fg, M, 0.42),
      accent: A, onAccent: textOn(A, "auto"), accentDim: mix(A, "#000000", 0.35), cardSolid: well, solid: mix(M, "#ffffff", 0.1),
    }),
    "--m-hi": mix(M, "#ffffff", light ? 0.35 : 0.16),
    "--m-lo": mix(M, "#000000", light ? 0.2 : 0.3),
    "--sd": String(+(num(v.depth, 65) / 100).toFixed(3)),
    "--gl": String(+(num(v.gloss, 45) / 100).toFixed(3)),
    "--gr": String(+(num(v.grain, 40) / 100).toFixed(3)),
    "--lit": light ? "1" : "0",
  };
}

/** Four colours that stand for a theme, for the little previews in Settings. */
export function previewColors(id: ThemeId, v: Values, minimal: { color: string; accent: string }): [string, string, string, string] {
  switch (id) {
    case "neobrutalism":
      return [str(v.surface, "#fff"), str(v.accent, "#fc0"), str(v.pop, "#f6a"), str(v.ink, "#111")];
    case "skeuomorphism": {
      const M = str(v.material, "#34363b");
      return [M, str(v.accent, "#fa1"), mix(M, "#ffffff", 0.2), mix(M, "#000000", 0.35)];
    }
    default:
      return [minimal.color, minimal.accent, mix(minimal.color, "#ffffff", 0.1), mix(minimal.color, "#ffffff", 0.2)];
  }
}
