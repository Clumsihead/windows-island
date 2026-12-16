import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, Plus, Trash2 } from "lucide-react";
import { useClock, useHour24, useLocal } from "../hooks";
import { Ring } from "../ui";
import { timer, useTimer } from "../timer";
import { describe, usePlace, useWeather } from "../weather";
import { sunTimes } from "../sun";
import type { TabProps } from "../App";

const pad = (n: number) => String(n).padStart(2, "0");

// Geometry of the sun path arc, in SVG user units (viewBox 0 0 200 58).
const SUN = { w: 200, h: 58, cx: 100, cy: 50, rx: 92, ry: 38 };
// Opening the Today tab runs the sun dot from sunrise to now once, then it stays put.
const SUN_TRAVEL_MS = 850;
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/** Short time for the sunrise / sunset labels: "7:06 AM" in 12-hour mode. */
function sunTime(d: Date, h24: boolean): string {
  const text = d.toLocaleTimeString([], h24
    ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
    : { hour: "numeric", minute: "2-digit", hour12: true });
  return text.replace(/\s+/g, " ");
}

function timeLeft(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 60000));
  if (total < 1) return "<1 min";
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

function ClockCard({ active }: { active: boolean }) {
  const now = useClock();
  const [h24, toggle] = useHour24();
  const { place, failed } = usePlace();
  const hours = h24 ? now.getHours() : now.getHours() % 12 || 12;
  const date = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  // Sun path for today at the cached location. Before sunrise the dot waits at sunrise; after
  // sunset it waits at sunset, and the countdown points at the next sunrise.
  const sun = place ? sunTimes(now, place.lat, place.lon) : null;
  let progress = 0;
  let event: { kind: "sunrise" | "sunset"; at: Date } | null = null;
  if (sun && !sun.polar && sun.sunrise && sun.sunset) {
    const rise = sun.sunrise.getTime();
    const set = sun.sunset.getTime();
    const t = now.getTime();
    if (t < rise) {
      progress = 0;
      event = { kind: "sunrise", at: sun.sunrise };
    } else if (t >= set) {
      progress = 1;
      const tomorrow = new Date(now);
      tomorrow.setDate(now.getDate() + 1);
      const next = place ? sunTimes(tomorrow, place.lat, place.lon).sunrise : null;
      if (next) event = { kind: "sunrise", at: next };
    } else {
      progress = (t - rise) / (set - rise);
      event = { kind: "sunset", at: sun.sunset };
    }
  }
  // The opening travel: 0 at sunrise, eased up to the real current position, then null (static).
  const [animP, setAnimP] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const played = useRef(false);
  const targetP = useRef(progress);
  targetP.current = progress;
  const clipId = `sun-rest-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const sunReady = !!(place && sun && !sun.polar && sun.sunrise && sun.sunset);

  // Start once per visible spell, as soon as the sun path has real times. Ticks that only move the
  // clock leave it alone; hiding the panel resets it so the next open plays again.
  useLayoutEffect(() => {
    if (!active) {
      played.current = false;
      setRunning(false);
      setAnimP(null);
      return;
    }
    if (played.current || !sunReady) return;
    played.current = true;
    if (progress <= 0.0005) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    setAnimP(0);
    setRunning(true);
  }, [active, sunReady, progress]);

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let start: number | null = null;
    const tick = (t: number) => {
      if (start === null) start = t;
      const k = Math.min(1, (t - start) / SUN_TRAVEL_MS);
      if (k >= 1) {
        setAnimP(null);
        setRunning(false);
        return;
      }
      setAnimP(easeOutCubic(k) * targetP.current);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const shown = animP ?? progress;
  const theta = Math.PI * (1 - shown);
  const dotX = SUN.cx + SUN.rx * Math.cos(theta);
  const dotY = SUN.cy - SUN.ry * Math.sin(theta);
  const left = SUN.cx - SUN.rx;
  const right = SUN.cx + SUN.rx;
  const arc = `M ${left} ${SUN.cy} A ${SUN.rx} ${SUN.ry} 0 0 1 ${right} ${SUN.cy}`;
  const passed = `M ${left} ${SUN.cy} A ${SUN.rx} ${SUN.ry} 0 0 1 ${dotX.toFixed(2)} ${dotY.toFixed(2)}`;

  return (
    <button className="card clockcard" onClick={toggle} title={h24 ? "Switch to 12-hour" : "Switch to 24-hour"}>
      <span className="clock-time">
        <span className="clock-big">{pad(hours)}:{pad(now.getMinutes())}</span>
        {!h24 && <span className="clock-ampm">{now.getHours() < 12 ? "AM" : "PM"}</span>}
      </span>
      <span className="clock-date">{date}</span>
      {place && sun && !sun.polar ? (
        <>
          <svg className="sun" viewBox={`0 0 ${SUN.w} ${SUN.h}`} aria-hidden="true">
            {animP !== null && (
              <defs>
                <clipPath id={clipId}>
                  <rect x={dotX} y="0" width={Math.max(0, SUN.w - dotX)} height={SUN.h} />
                </clipPath>
              </defs>
            )}
            <line className="sun-horizon" x1="0" y1={SUN.cy} x2={SUN.w} y2={SUN.cy} />
            <path className="sun-arc" d={arc} clipPath={animP !== null ? `url(#${clipId})` : undefined} />
            {shown > 0.0005 && <path className="sun-passed" d={passed} />}
            <circle className="sun-halo" cx={dotX} cy={dotY} r="9" />
            <circle className="sun-dot" cx={dotX} cy={dotY} r="4.2" />
          </svg>
          <span className="sun-times">
            <span>{sun.sunrise ? sunTime(sun.sunrise, h24) : ""}</span>
            <span>{sun.sunset ? sunTime(sun.sunset, h24) : ""}</span>
          </span>
          {event && (
            <span className="sun-count">
              {event.kind === "sunset" ? "Sunset" : "Sunrise"} in {timeLeft(event.at.getTime() - now.getTime())}
            </span>
          )}
        </>
      ) : (
        <span className="sun-missing">
          {!place
            ? failed
              ? "Sun times unavailable"
              : "Loading sun times…"
            : sun?.polar === "day"
            ? "Sun up all day"
            : "Sun down all night"}
        </span>
      )}
    </button>
  );
}

function WeatherCard() {
  const { weather, failed, loading, refresh } = useWeather();
  if (!weather) {
    return (
      <button className="card weather" onClick={refresh} title="Try again">
        <small className="muted-note">{failed ? "Weather unavailable — click to retry" : "Loading weather…"}</small>
      </button>
    );
  }
  const { text, icon: Icon } = describe(weather.code);
  const stale = failed && !loading;
  return (
    <button className="card weather" onClick={refresh} title={stale ? "Could not refresh — click to try again" : "Click to refresh"}>
      <Icon size={34} className="wx-icon" />
      <b className="wx-temp">{weather.temp}°C</b>
      <small>{text}{weather.city ? ` • ${weather.city}` : ""}</small>
      {stale && <small className="wx-stale">Last known • click to refresh</small>}
    </button>
  );
}

function WeekCard() {
  const today = new Date();
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
  const last = days[6];
  const yearStart = new Date(today.getFullYear(), 0, 1);
  const yearEnd = new Date(today.getFullYear() + 1, 0, 1);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dayOfYear = Math.floor((midnight.getTime() - yearStart.getTime()) / 86400000) + 1;
  const daysInYear = Math.round((yearEnd.getTime() - yearStart.getTime()) / 86400000);
  const daysLeft = daysInYear - dayOfYear;
  const range =
    monday.getMonth() === last.getMonth()
      ? `${monday.toLocaleDateString(undefined, { month: "short" })} ${monday.getDate()} – ${last.getDate()}`
      : `${monday.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${last.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  return (
    <div className="card week">
      <div className="card-head"><b>This week</b><small>{range}</small></div>
      <div className="week-days">
        {days.map((d) => {
          const isToday = d.toDateString() === today.toDateString();
          return (
            <div key={d.toISOString()} className="wd">
              <small>{d.toLocaleDateString(undefined, { weekday: "short" })}</small>
              <span className={isToday ? "now" : ""}>{d.getDate()}</span>
            </div>
          );
        })}
      </div>
      <div className="year">
        <div className="year-line">
          <small>Day {dayOfYear} of {daysInYear}</small>
          <small>{daysLeft === 0 ? "Last day" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`}</small>
        </div>
        <div className="year-bar" aria-hidden="true">
          <i style={{ width: `${(dayOfYear / daysInYear) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}

function TimerCard() {
  const t = useTimer();
  const h = Math.floor(t.total / 3600);
  const m = Math.floor((t.total % 3600) / 60);
  const rh = Math.floor(t.remaining / 3600);
  const text = rh > 0 ? `${rh}:${pad(Math.floor((t.remaining % 3600) / 60))}:${pad(t.remaining % 60)}` : `${pad(Math.floor(t.remaining / 60))}:${pad(t.remaining % 60)}`;
  const setHM = (hh: number, mm: number) => timer.setTotal(hh * 3600 + mm * 60);
  const presets = [1, 5, 10, 15, 20];
  return (
    <div className="card timer">
      <Ring pct={(t.remaining / t.total) * 100} color="var(--orange)" size={132} stroke={8}>
        <span className="timer-text">{text}</span>
      </Ring>
      <div className="timer-side">
        <div className="timer-inputs">
          <label><input type="number" min={0} max={99} value={h} disabled={t.running}
            onChange={(e) => setHM(Math.max(0, Number(e.target.value) || 0), m)} /> <small>h</small></label>
          <label><input type="number" min={0} max={59} value={m} disabled={t.running}
            onChange={(e) => setHM(h, Math.min(59, Math.max(0, Number(e.target.value) || 0)))} /> <small>min</small></label>
        </div>
        <div className="presets">
          {presets.map((p) => (
            <button key={p} className={t.total === p * 60 ? "on" : ""} disabled={t.running} onClick={() => timer.setTotal(p * 60)}>{p}m</button>
          ))}
        </div>
        <div className="timer-btns">
          <button className="orange" onClick={() => (t.running ? timer.pause() : timer.start())}>
            {t.running ? "Pause" : t.remaining < t.total && t.remaining > 0 ? "Resume" : "Start"}
          </button>
          <button className="grey" onClick={() => timer.reset()}>Reset</button>
        </div>
      </div>
    </div>
  );
}

type Todo = { id: string; text: string; done: boolean };

function TodoCard() {
  const [todos, setTodos] = useLocal<Todo[]>("island.todos", []);
  const [text, setText] = useState("");
  const done = todos.filter((t) => t.done).length;
  const add = () => {
    const v = text.trim();
    if (!v) return;
    setTodos((p) => [...p, { id: String(Date.now()), text: v, done: false }]);
    setText("");
  };
  return (
    <div className="card todos">
      <div className="card-head">
        <b>Today</b>
        <Ring pct={todos.length ? (done / todos.length) * 100 : 0} color="var(--olive)" size={44} stroke={5}>
          <span className="todo-count">{done}/{todos.length}</span>
        </Ring>
      </div>
      <div className="todo-list" data-scroll>
        {todos.length === 0 && <div className="todo-empty">Nothing for today yet.<br />Add one below.</div>}
        {todos.map((t) => (
          <div key={t.id} className={`todo ${t.done ? "done" : ""}`}>
            <button className="check" aria-label="Toggle done"
              onClick={() => setTodos((p) => p.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)))}>{t.done ? "✓" : ""}</button>
            <span>{t.text}</span>
            <button className="del" aria-label="Delete" onClick={() => setTodos((p) => p.filter((x) => x.id !== t.id))}><Trash2 size={14} /></button>
          </div>
        ))}
      </div>
      <div className="todo-input">
        <Plus size={18} />
        <input value={text} placeholder="Add a to-do…" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <button onClick={add} aria-label="Add"><ArrowRight size={18} /></button>
      </div>
    </div>
  );
}

export default function Today({ active = true }: TabProps & { active?: boolean }) {
  return (
    <div className="today">
      <div className="col-left"><ClockCard active={active} /><WeatherCard /></div>
      <div className="col-mid"><WeekCard /><TimerCard /></div>
      <TodoCard />
    </div>
  );
}
