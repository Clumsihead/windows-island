import type { CSSProperties } from "react";
import { isDefaultTheme, resetTheme, setThemeOpts, themeValues, type Appearance } from "../appearance";
import { themeDef, type ThemeId } from "../themes";

/** Colours, sliders and palettes of one non-Minimal theme, built from the theme's option list in themes.ts. */
export default function ThemeOptions({ id, look }: { id: ThemeId; look: Appearance }) {
  const def = themeDef(id);
  const vals = themeValues(look, id);
  const colors = def.options.filter((o) => o.kind === "color");
  const ranges = def.options.filter((o) => o.kind === "range");
  const choices = def.options.filter((o) => o.kind === "choice");
  const sameAs = (v: Record<string, string | number>) => Object.keys(v).every((k) => String(vals[k]).toLowerCase() === String(v[k]).toLowerCase());

  return (
    <div className="sgroup">
      <h4>{def.name.toUpperCase()}</h4>
      <div className="srow">
        <div>
          Palette
          <small>Ready-made colours; change any of them below</small>
        </div>
        <div className="presets-row" role="group" aria-label="Palettes">
          {def.presets.map((p) => {
            const dots = Object.values(p.values).filter((x) => typeof x === "string") as string[];
            return (
              <button key={p.name} className={`palette${sameAs(p.values) ? " on" : ""}`} aria-pressed={sameAs(p.values)}
                onClick={() => setThemeOpts(id, { ...p.values, text: "auto" })}>
                <span className="dots">
                  {dots.map((c, i) => <i key={i} style={{ background: c }} />)}
                </span>
                {p.name}
              </button>
            );
          })}
        </div>
      </div>
      <div className="srow">
        <div>
          Colours
          <small>Click a circle to pick your own</small>
        </div>
        <div className="colorpicks">
          {colors.map((o) => (
            <label key={o.key} className="cpick" title={String(vals[o.key])}>
              <input type="color" value={String(vals[o.key])} aria-label={o.label}
                onChange={(e) => setThemeOpts(id, { [o.key]: e.target.value })} />
              {o.label}
            </label>
          ))}
        </div>
      </div>
      {ranges.map((o) =>
        o.kind === "range" ? (
          <div className="srow tight" key={o.key}>
            <span>{o.label}</span>
            <div className="rng-wrap">
              <input className="rng" type="range" min={o.min} max={o.max} step={o.step} value={Number(vals[o.key])}
                aria-label={o.label}
                style={{ ["--track" as string]: "linear-gradient(90deg,#ffffff1f,#ffffffb0)" } as CSSProperties}
                onChange={(e) => setThemeOpts(id, { [o.key]: +e.target.value })} />
              <span className="rng-val">{Number(vals[o.key])}{o.unit}</span>
            </div>
          </div>
        ) : null
      )}
      {choices.map((o) =>
        o.kind === "choice" ? (
          <div className="srow" key={o.key}>
            <div>
              {o.label}
              {o.key === "text" && <small>Auto switches between light and dark to stay readable</small>}
            </div>
            <div className="seg" role="group" aria-label={o.label}>
              {o.choices.map(([k, label]) => (
                <button key={k} className={vals[o.key] === k ? "on" : ""} aria-pressed={vals[o.key] === k}
                  onClick={() => setThemeOpts(id, { [o.key]: k })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null
      )}
      {!isDefaultTheme(look, id) && (
        <div className="srow tight">
          <span>Back to this theme's own look</span>
          <button className="pillbtn" onClick={() => resetTheme(id)}>Reset</button>
        </div>
      )}
    </div>
  );
}
