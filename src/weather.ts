import { useCallback, useEffect, useRef, useState } from "react";
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun } from "lucide-react";

export type Weather = { temp: number; code: number; city: string; at: number };
export type Place = { lat: number; lon: number; city: string; at: number };

const KEY = "island.weather";
const PLACE_KEY = "island.weather-place";
const MAX_AGE = 30 * 60 * 1000;
const PLACE_MAX_AGE = 24 * 60 * 60 * 1000;
const TIMEOUT = 8000;

export function describe(code: number): { text: string; icon: typeof Sun } {
  if (code === 0) return { text: "Clear sky", icon: Sun };
  if (code <= 2) return { text: "Partly cloudy", icon: CloudSun };
  if (code === 3) return { text: "Overcast", icon: Cloud };
  if (code === 45 || code === 48) return { text: "Fog", icon: CloudFog };
  if (code >= 51 && code <= 57) return { text: "Drizzle", icon: CloudDrizzle };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { text: "Rain", icon: CloudRain };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { text: "Snow", icon: CloudSnow };
  if (code >= 95) return { text: "Thunderstorm", icon: CloudLightning };
  return { text: "Cloudy", icon: Cloud };
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

function coord(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** JSON from a URL: anything but a 2xx answer is an error, and nothing is allowed to hang. */
async function json(url: string): Promise<any> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { signal: stop.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`${res.status} from ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Rough location from the IP address, with no account needed. Each of these rate-limits by IP, and
 * on a shared connection someone else's traffic can use the allowance up, so they are tried in
 * turn: one refusing us must not take the weather card down with it.
 */
const LOOKUPS: { url: string; pick: (d: any) => { lat: number | null; lon: number | null; city: string } | null }[] = [
  {
    url: "https://get.geojs.io/v1/ip/geo.json",
    pick: (d) => ({ lat: coord(d?.latitude), lon: coord(d?.longitude), city: String(d?.city ?? "") }),
  },
  {
    url: "https://ipinfo.io/json",
    pick: (d) => {
      const [lat, lon] = String(d?.loc ?? "").split(",");
      return { lat: coord(lat), lon: coord(lon), city: String(d?.city ?? "") };
    },
  },
  {
    url: "https://ipwho.is/",
    pick: (d) => (d?.success ? { lat: coord(d?.latitude), lon: coord(d?.longitude), city: String(d?.city ?? "") } : null),
  },
];

async function locate(): Promise<Place> {
  for (const source of LOOKUPS) {
    try {
      const hit = source.pick(await json(source.url));
      if (hit && hit.lat !== null && hit.lon !== null) {
        return { lat: hit.lat, lon: hit.lon, city: hit.city, at: Date.now() };
      }
    } catch {
      /* try the next one */
    }
  }
  throw new Error("no location provider answered");
}

const PLACE_EVENT = "island:place";

/** The location is kept for a day: it rarely changes, and looking it up is the fragile part. */
let pendingPlace: Promise<Place> | null = null;
async function getPlace(): Promise<Place> {
  const known = read<Place>(PLACE_KEY);
  if (known && typeof known.lat === "number" && Date.now() - known.at < PLACE_MAX_AGE) return known;
  if (!pendingPlace) {
    pendingPlace = locate()
      .then((found) => {
        write(PLACE_KEY, found);
        window.dispatchEvent(new Event(PLACE_EVENT));
        return found;
      })
      .finally(() => {
        pendingPlace = null;
      });
  }
  return pendingPlace;
}

/**
 * The rough location the weather card already uses, shared with the sun path on the clock card.
 * Nothing new is requested: it reads the cached place, and only looks it up when there is none.
 */
export function usePlace(): { place: Place | null; failed: boolean } {
  const cached = (): Place | null => {
    const p = read<Place>(PLACE_KEY);
    return p && typeof p.lat === "number" && typeof p.lon === "number" ? p : null;
  };
  const [place, setPlace] = useState<Place | null>(cached);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const onPlace = () => {
      const p = cached();
      if (alive && p) {
        setPlace(p);
        setFailed(false);
      }
    };
    window.addEventListener(PLACE_EVENT, onPlace);
    getPlace()
      .then((p) => {
        if (alive) {
          setPlace(p);
          setFailed(false);
        }
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      window.removeEventListener(PLACE_EVENT, onPlace);
    };
  }, []);
  return { place, failed };
}

async function current(p: Place): Promise<Weather> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&current=temperature_2m,weather_code`;
  const now = (await json(url))?.current;
  if (typeof now?.temperature_2m !== "number") throw new Error("no reading in the weather answer");
  return { temp: Math.round(now.temperature_2m), code: coord(now.weather_code) ?? 0, city: p.city, at: Date.now() };
}

/**
 * Current weather from Open-Meteo for a rough location from the IP address. Neither needs an
 * account. Nothing is requested until the Today tab is opened; a reading is reused for 30 minutes
 * and the location for a day.
 *
 * A failed refresh keeps the last reading on screen and reports `failed`, so the card can still
 * show the temperature and offer a retry instead of going blank over one rate-limited lookup.
 */
export function useWeather(): { weather: Weather | null; failed: boolean; loading: boolean; refresh: () => void } {
  const [weather, setWeather] = useState<Weather | null>(() => read<Weather>(KEY));
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);

  const load = useCallback(async (force: boolean) => {
    if (busy.current) return;
    const have = read<Weather>(KEY);
    if (!force && have && Date.now() - have.at < MAX_AGE) {
      setWeather(have);
      return;
    }
    busy.current = true;
    setLoading(true);
    try {
      const next = await current(await getPlace());
      write(KEY, next);
      setWeather(next);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const refresh = useCallback(() => void load(true), [load]);

  return { weather, failed, loading, refresh };
}
