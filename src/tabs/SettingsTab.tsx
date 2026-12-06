import { useEffect, useState, type CSSProperties } from "react";
import { api, onSettings, FullscreenMode, SizeKey, UpdateInfo, UpdaterStatus, Visibility } from "../api";
import { isOnlineAppIconsEnabled, setOnlineAppIcons } from "../appIcons";
import { formatTime, useHour24 } from "../hooks";
import {
  DARK_TEXT,
  DEFAULT_APPEARANCE,
  LIGHT_TEXT,
  MAX_LIGHTNESS,
  MIN_OPACITY,
  hexToHsl,
  hslToHex,
  accentFor,
  isDefaultAppearance,
  resetAppearance,
  setAppearance,
  setTheme,
  themeValues,
  useAppearance,
  type Hsl,
} from "../appearance";
import { THEMES, previewColors } from "../themes";
import ThemeOptions from "./ThemeOptions";
import type { TabProps } from "../App";

const SIZES: { key: SizeKey; label: string }[] = [
  { key: "small", label: "Small" },
  { key: "medium", label: "Medium" },
  { key: "large", label: "Large" },
];

const SWATCHES: { name: string; hex: string }[] = [
  { name: "Default", hex: DEFAULT_APPEARANCE.color },
  { name: "Graphite", hex: "#16171a" },
  { name: "Midnight", hex: "#0b1426" },
  { name: "Ocean", hex: "#0a2029" },
  { name: "Forest", hex: "#0e1f14" },
  { name: "Plum", hex: "#21112b" },
  { name: "Wine", hex: "#2a0f16" },
  { name: "Slate", hex: "#232830" },
];

type Props = TabProps & {
  update: UpdateInfo | null;
  installing: boolean;
  updatePct: number | null;
  onInstall: () => void;
};

export default function SettingsTab({ flash, update, installing, updatePct, onInstall }: Props) {
  const [size, setSize] = useState<SizeKey>("medium");
  const [visibility, setVisibility] = useState<Visibility>("peek");
  const [fullscreen, setFullscreen] = useState<FullscreenMode>("visible");
  const [autoUpdate, setAutoUpdate] = useState(false);
  const [startup, setStartup] = useState(false);
  const [h24, toggleH24] = useHour24();
  const [brandIcons, setBrandIcons] = useState(isOnlineAppIconsEnabled);
  const [status, setStatus] = useState<UpdaterStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ text: string; bad: boolean } | null>(null);

  const look = useAppearance();
  // The sliders work in HSL, so keep that locally: round-tripping through hex on every tick would
  // snap the hue back to 0 whenever the colour is grey or black.
  const [hsl, setHsl] = useState<Hsl>(() => hexToHsl(look.color));
  useEffect(() => {
    // A swatch or Reset changed the colour from outside the sliders.
    if (hslToHex(hsl) !== look.color) setHsl(hexToHsl(look.color));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look.color]);
  const pickHsl = (patch: Partial<Hsl>) => {
    const next = { ...hsl, ...patch };
    setHsl(next);
    setAppearance({ color: hslToHex(next) });
  };

  const refreshStatus = () => api.updaterStatus().then(setStatus).catch(() => {});

  useEffect(() => {
    const apply = (s: { size: SizeKey; visibility: Visibility; fullscreen?: FullscreenMode; autoUpdate?: boolean }) => {
      setSize(s.size);
      setVisibility(s.visibility);
      setFullscreen(s.fullscreen === "hidden" ? "hidden" : "visible");
      setAutoUpdate(!!s.autoUpdate);
    };
    api.getSettings().then(apply).catch(() => {});
    api.autostartGet().then(setStartup).catch(() => {});
    const off = onSettings(apply);
    refreshStatus();
    return () => {
      off.then((f) => f());
    };
  }, []);

  const checkNow = async () => {
    setChecking(true);
    setResult(null);
    try {
      const info = await api.updateCheck();
      setResult({ text: info ? `Update v${info.version} found` : "You're up to date", bad: false });
    } catch (e) {
      setResult({ text: String(e), bad: true });
    } finally {
      setChecking(false);
      refreshStatus();
    }
  };

  const notSetUp = status !== null && !status.configured;
  let checkNote = "Checked automatically a few seconds after launch, then every few hours";
  let noteClass = "";
  if (notSetUp) {
    checkNote = "Auto-update isn't switched on in this build. Install the newest release from GitHub once to turn it on";
    noteClass = "warn";
  } else if (result) {
    checkNote = result.text;
    noteClass = result.bad ? "bad" : "";
  } else if (status?.lastResult) {
    checkNote = `${status.lastResult}${status.lastChecked ? ` at ${formatTime(new Date(status.lastChecked), h24)}` : ""}`;
    noteClass = status.lastResult.startsWith("Check failed") ? "bad" : "";
  }

  return (
    <div className="settings" data-scroll>
      <div className="sgroup">
        <h4>GENERAL</h4>
        <div className="srow">
          <div>
            Island size
            <small>How big it looks on screen, whatever your Windows display scaling is</small>
          </div>
          <div className="seg" role="group" aria-label="Island size">
            {SIZES.map((s) => (
              <button
                key={s.key}
                className={size === s.key ? "on" : ""}
                onClick={() => {
                  setSize(s.key);
                  api.setIslandSize(s.key).catch((e) => flash(String(e)));
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="srow">
          <div>
            Clock format
            <small>Used in the notch and on the Today tab</small>
          </div>
          <div className="seg" role="group" aria-label="Clock format">
            <button className={h24 ? "on" : ""} onClick={() => !h24 && toggleH24()}>24-hour</button>
            <button className={!h24 ? "on" : ""} onClick={() => h24 && toggleH24()}>12-hour</button>
          </div>
        </div>
        <div className="srow">
          <div>
            Brand icons for apps
            <small>
              {brandIcons
                ? "Fetched once per launch from Iconify and kept on this PC; app names never leave it. Offline, Windows icons are used"
                : "Apps use their Windows icons"}
            </small>
          </div>
          <div className="seg" role="group" aria-label="Brand icons for apps">
            <button
              className={brandIcons ? "on" : ""}
              onClick={() => {
                setBrandIcons(true);
                setOnlineAppIcons(true);
              }}
            >
              On
            </button>
            <button
              className={!brandIcons ? "on" : ""}
              onClick={() => {
                setBrandIcons(false);
                setOnlineAppIcons(false);
              }}
            >
              Off
            </button>
          </div>
        </div>
        <div className="srow">
          <div>
            Visibility
            <small>
              {visibility === "peek"
                ? "Over other apps only a thin edge shows at the top of the screen. Hover it to open"
                : "Hidden whenever an app is in front, shown on the desktop"}
            </small>
          </div>
          <div className="seg" role="group" aria-label="Visibility">
            <button
              className={visibility === "desktop" ? "on" : ""}
              onClick={() => {
                setVisibility("desktop");
                api.setVisibility("desktop").catch((e) => flash(String(e)));
              }}
            >
              Desktop only
            </button>
            <button
              className={visibility === "peek" ? "on" : ""}
              onClick={() => {
                setVisibility("peek");
                api.setVisibility("peek").catch((e) => flash(String(e)));
              }}
            >
              Everywhere
            </button>
          </div>
        </div>
        <div className="srow">
          <div>
            In full screen
            <small>
              {fullscreen === "hidden"
                ? "The notch is hidden while an app is full screen (F11, video, games). The shortcut still opens it"
                : "The notch with the clock stays visible while an app is full screen (F11, video, games)"}
            </small>
          </div>
          <div className="seg" role="group" aria-label="In full screen">
            <button
              className={fullscreen === "visible" ? "on" : ""}
              onClick={() => {
                setFullscreen("visible");
                api.setFullscreenMode("visible").catch((e) => flash(String(e)));
              }}
            >
              Visible
            </button>
            <button
              className={fullscreen === "hidden" ? "on" : ""}
              onClick={() => {
                setFullscreen("hidden");
                api.setFullscreenMode("hidden").catch((e) => flash(String(e)));
              }}
            >
              Hidden
            </button>
          </div>
        </div>
        <div className="srow">
          <div>
            Start with Windows
            <small>
              {startup
                ? "The island opens on its own when you sign in. The tray menu has the same switch"
                : "You start it yourself. Turn this on to have it open when you sign in"}
            </small>
          </div>
          <div className="seg" role="group" aria-label="Start with Windows">
            <button
              className={startup ? "on" : ""}
              onClick={() => {
                if (startup) return;
                setStartup(true);
                api.autostartSet(true).catch(() => {
                  api.autostartGet().then(setStartup).catch(() => {});
                  flash("Couldn't add the island to your startup apps");
                });
              }}
            >
              On
            </button>
            <button
              className={!startup ? "on" : ""}
              onClick={() => {
                if (!startup) return;
                setStartup(false);
                api.autostartSet(false).catch(() => {
                  api.autostartGet().then(setStartup).catch(() => {});
                  flash("Couldn't remove the island from your startup apps");
                });
              }}
            >
              Off
            </button>
          </div>
        </div>
      </div>

      <div className="sgroup">
        <h4>THEME</h4>
        <div className="themegrid" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => {
            const [p1, p2, p3, p4] = previewColors(t.id, themeValues(look, t.id), { color: look.color, accent: accentFor(look.color) });
            return (
              <button key={t.id} className={`themecard${look.theme === t.id ? " on" : ""}`} role="radio"
                aria-checked={look.theme === t.id} title={t.blurb} onClick={() => setTheme(t.id)}>
                <span className={`tp tp-${t.id}`}
                  style={{ ["--p1" as string]: p1, ["--p2" as string]: p2, ["--p3" as string]: p3, ["--p4" as string]: p4 } as CSSProperties}>
                  <i /><i /><i />
                </span>
                <b>{t.name}</b>
              </button>
            );
          })}
        </div>
        <div className="srow tight"><small>{THEMES.find((t) => t.id === look.theme)?.blurb}</small></div>
      </div>

      {look.theme !== "minimal" && <ThemeOptions id={look.theme} look={look} />}

      {look.theme === "minimal" && (
      <div className="sgroup">
        <h4>MINIMAL</h4>
        <div className="srow">
          <div>
            Controls style
            <small>{look.panel === "filled" ? "Tiles and bars filled with your island colour" : "The original grey tiles"}</small>
          </div>
          <div className="seg" role="group" aria-label="Controls style">
            {([["classic", "Classic"], ["filled", "Filled"]] as const).map(([key, label]) => (
              <button key={key} className={look.panel === key ? "on" : ""} aria-pressed={look.panel === key}
                onClick={() => setAppearance({ panel: key })}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="srow">
          <div>
            Island colour
            <small>Pick a preset, or fine-tune it below</small>
          </div>
          <div className="swatches" role="group" aria-label="Island colour presets">
            {SWATCHES.map((c) => (
              <button
                key={c.hex}
                className={`swatch${look.color === c.hex ? " on" : ""}`}
                style={{ ["--sw" as string]: c.hex } as CSSProperties}
                title={c.name}
                aria-label={c.name}
                aria-pressed={look.color === c.hex}
                onClick={() => setAppearance({ color: c.hex })}
              />
            ))}
          </div>
        </div>
        <div className="srow">
          <div>
            Custom colour
            <small>Darker shades keep the text easy to read</small>
          </div>
          <div className="sliders">
            <span>Hue</span>
            <input
              className="rng"
              type="range"
              min={0}
              max={360}
              step={1}
              value={hsl.h}
              aria-label="Hue"
              style={{ ["--track" as string]: "linear-gradient(90deg,#c0392b,#c9a227,#4f9d3a,#2a9d9d,#2f5fc4,#8e44ad,#c0392b)" } as CSSProperties}
              onChange={(e) => pickHsl({ h: +e.target.value })}
            />
            <span>Intensity</span>
            <input
              className="rng"
              type="range"
              min={0}
              max={100}
              step={1}
              value={hsl.s}
              aria-label="Colour intensity"
              style={{ ["--track" as string]: `linear-gradient(90deg,hsl(${hsl.h} 0% 30%),hsl(${hsl.h} 100% 30%))` } as CSSProperties}
              onChange={(e) => pickHsl({ s: +e.target.value })}
            />
            <span>Brightness</span>
            <input
              className="rng"
              type="range"
              min={0}
              max={MAX_LIGHTNESS}
              step={0.5}
              value={Math.min(hsl.l, MAX_LIGHTNESS)}
              aria-label="Brightness"
              style={{ ["--track" as string]: `linear-gradient(90deg,#000,hsl(${hsl.h} ${hsl.s}% ${MAX_LIGHTNESS}%))` } as CSSProperties}
              onChange={(e) => pickHsl({ l: +e.target.value })}
            />
          </div>
        </div>
        <div className="srow">
          <div>
            Transparency
            <small>{look.opacity >= 100 ? "Solid" : "Lower it to let the desktop show through"}</small>
          </div>
          <div className="rng-wrap">
            <input
              className="rng"
              type="range"
              min={MIN_OPACITY}
              max={100}
              step={1}
              value={look.opacity}
              aria-label="Island opacity"
              style={{ ["--track" as string]: "linear-gradient(90deg,#ffffff1f,#ffffffb0)" } as CSSProperties}
              onChange={(e) => setAppearance({ opacity: +e.target.value })}
            />
            <span className="rng-val">{look.opacity}%</span>
          </div>
        </div>
        {look.panel === "filled" && (
          <div className="srow">
            <div>
              Text on filled tiles
              <small>Auto switches between white and dark to stay readable</small>
            </div>
            <div className="seg" role="group" aria-label="Text colour on filled tiles">
              {([[null, "Auto"], [LIGHT_TEXT, "White"], [DARK_TEXT, "Dark"]] as const).map(([val, label]) => (
                <button key={label} className={look.textColor === val ? "on" : ""} aria-pressed={look.textColor === val}
                  onClick={() => setAppearance({ textColor: val })}>
                  {label}
                </button>
              ))}
              <input
                className={`txtpick${look.textColor && look.textColor !== LIGHT_TEXT && look.textColor !== DARK_TEXT ? " on" : ""}`}
                type="color"
                value={look.textColor ?? LIGHT_TEXT}
                title="Custom text colour"
                aria-label="Custom text colour"
                onChange={(e) => setAppearance({ textColor: e.target.value })}
              />
            </div>
          </div>
        )}
        {!isDefaultAppearance(look) && (
          <div className="srow tight">
            <span>Back to the original look</span>
            <button className="pillbtn" onClick={resetAppearance}>Reset</button>
          </div>
        )}
      </div>
      )}

      <div className="sgroup">
        <h4>UPDATES</h4>
        <div className="srow">
          <div>
            Windows Island
            <small>{status?.current ? `Version ${status.current}` : "Version unknown"}</small>
          </div>
          {update ? (
            <button className="update-btn" onClick={onInstall} disabled={installing}>
              {installing ? `Updating${updatePct !== null ? ` ${updatePct}%` : "…"}` : `Update to v${update.version}`}
            </button>
          ) : (
            <small>Up to date</small>
          )}
        </div>
        <div className="srow">
          <div>
            Install updates
            <small>
              {autoUpdate
                ? "New versions install themselves shortly after launch, then the app restarts"
                : "You'll be told when one is ready and can install it with one click"}
            </small>
          </div>
          <div className="seg" role="group" aria-label="Install updates">
            <button
              className={!autoUpdate ? "on" : ""}
              onClick={() => {
                setAutoUpdate(false);
                api.setAutoUpdate(false).catch((e) => flash(String(e)));
              }}
            >
              Ask me
            </button>
            <button
              className={autoUpdate ? "on" : ""}
              onClick={() => {
                setAutoUpdate(true);
                api.setAutoUpdate(true).catch((e) => flash(String(e)));
              }}
            >
              Automatically
            </button>
          </div>
        </div>
        <div className="srow">
          <div>
            Check for updates
            <small className={noteClass}>{checkNote}</small>
          </div>
          <button className="update-btn" onClick={checkNow} disabled={checking || notSetUp}>
            {checking ? "Checking…" : "Check now"}
          </button>
        </div>
      </div>

      <div className="sgroup">
        <h4>SHORTCUTS</h4>
        <div className="srow tight"><span>Open or close the island</span><kbd>Ctrl+Alt+Shift+I</kbd></div>
        <div className="srow tight"><span>Search apps and files</span><kbd>Ctrl+Alt+A</kbd></div>
        <div className="srow tight"><span>Close</span><kbd>Esc</kbd></div>
      </div>
    </div>
  );
}
