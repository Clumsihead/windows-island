import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Music2, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { api, Media } from "./api";
import { mmss } from "./hooks";
import { faviconUrl, isBrowser, siteOf } from "./source";

type Tint = { h: number; s: number; sa: number };

/** The most prominent colour of the artwork: the hue that carries the most saturated, mid-light pixels. */
function dominantTint(img: HTMLImageElement): Tint | null {
  const N = 32;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = N;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, N, N);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, N, N).data;
  } catch {
    return null;
  }
  const B = 24; // hue buckets of 15 degrees
  const w = new Array(B).fill(0);
  const hw = new Array(B).fill(0);
  const sw = new Array(B).fill(0);
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (l < 0.1 || l > 0.92 || d === 0) continue; // near-black, near-white and grey pixels carry no colour
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
    const weight = s * (1 - Math.abs(2 * l - 1));
    const k = Math.floor(h / 15) % B;
    w[k] += weight;
    hw[k] += h * weight;
    sw[k] += s * weight;
    total += weight;
  }
  if (total < 8) return { h: 0, s: 0, sa: 0 }; // black-and-white artwork: a neutral glow
  let best = 0;
  for (let k = 1; k < B; k++) if (w[k] > w[best]) best = k;
  const sat = (sw[best] / w[best]) * 100;
  return {
    h: Math.round(hw[best] / w[best]),
    s: Math.round(Math.min(75, Math.max(35, sat))),
    sa: Math.round(Math.min(100, Math.max(55, sat + 10))),
  };
}

let lastTint: { art: string; tint: Tint | null } | null = null;

/** Card colours taken from the artwork. Without artwork the card keeps its default orange. */
function useArtTint(art: string | null): CSSProperties | undefined {
  const [tint, setTint] = useState<Tint | null>(lastTint && lastTint.art === art ? lastTint.tint : null);
  useEffect(() => {
    if (!art) return setTint(null);
    if (lastTint && lastTint.art === art) return setTint(lastTint.tint);
    let alive = true;
    const img = new Image();
    img.onload = () => {
      const t = dominantTint(img);
      lastTint = { art, tint: t };
      if (alive) setTint(t);
    };
    img.onerror = () => alive && setTint(null);
    img.src = art;
    return () => {
      alive = false;
    };
  }, [art]);
  return tint
    ? ({ ["--mc-h" as string]: tint.h, ["--mc-s" as string]: `${tint.s}%`, ["--mc-sa" as string]: `${tint.sa}%` } as CSSProperties)
    : undefined;
}

/** Playback position, advanced locally between the once-a-second polls. */
function usePosition(m: Media) {
  const [, tick] = useState(0);
  const stamp = useRef(performance.now());
  useEffect(() => {
    stamp.current = performance.now();
  }, [m]);
  useEffect(() => {
    if (!m.playing) return;
    const id = setInterval(() => tick((t) => t + 1), 400);
    return () => clearInterval(id);
  }, [m.playing]);
  const pos = m.playing ? m.position + (performance.now() - stamp.current) / 1000 : m.position;
  return m.duration > 0 ? Math.min(pos, m.duration) : pos;
}

/** The progress line is a wave: half a wavelength per segment, peaks 2.4px off the centre. */
const WAVE_H = 16;
const WAVE_HALF = 18; // 36px per full wave
const WAVE_AMP = 2.8;
const WAVE_PERIOD = WAVE_HALF * 2;

/** A wave from x = `from` to x = `w`. It repeats every WAVE_PERIOD, so sliding it by one period looks identical. */
function wavePath(w: number, from = 0) {
  const mid = WAVE_H / 2;
  const n = Math.max(1, Math.ceil((w - from) / WAVE_HALF));
  let d = `M${from} ${mid} Q ${from + WAVE_HALF / 2} ${mid - WAVE_AMP * 2} ${from + WAVE_HALF} ${mid}`;
  for (let i = 1; i < n; i++) d += ` T${from + WAVE_HALF * (i + 1)} ${mid}`;
  return d;
}

export function WaveProgress({ media }: { media: Media }) {
  const livePos = usePosition(media);
  const trackRef = useRef<HTMLDivElement>(null);
  // The wave is drawn at the track's real pixel width, so it keeps its shape (not stretched) in both cards.
  const [trackW, setTrackW] = useState(0);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const read = () => setTrackW(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [drag, setDrag] = useState<number | null>(null); // 0..1 while the bar is being dragged
  const [seeked, setSeeked] = useState<{ pos: number; at: number } | null>(null);
  const [, tick] = useState(0);
  const canSeek = media.canSeek && media.duration > 0;

  // Tracked in a ref, not just state, so a very quick click or tap (down and up before the next
  // render) is never missed.
  const dragging = useRef(false);
  // While you drag, hold the island open: overshooting the bar a little would otherwise move the
  // cursor off the island and make it close mid-drag.
  const pinned = useRef(false);
  const setHold = (on: boolean) => {
    if (pinned.current === on) return;
    pinned.current = on;
    api.setPinned(on).catch(() => {});
  };
  useEffect(() => () => { if (pinned.current) api.setPinned(false).catch(() => {}); }, []);

  // After a seek, keep showing the new spot until the player has caught up and reported it.
  useEffect(() => {
    if (!seeked) return;
    const id = setTimeout(() => setSeeked(null), 2000);
    return () => clearTimeout(id);
  }, [seeked]);
  useEffect(() => {
    if (!seeked || !media.playing) return;
    const id = setInterval(() => tick((t) => t + 1), 400);
    return () => clearInterval(id);
  }, [seeked, media.playing]);

  const fractionAt = (clientX: number) => {
    const r = trackRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  };
  const jumpTo = (seconds: number) => {
    const sec = Math.min(media.duration, Math.max(0, seconds));
    setSeeked({ pos: sec, at: performance.now() });
    // if the player refuses, drop the guess and show the real position again
    api.mediaSeek(sec).catch(() => setSeeked(null));
  };

  const pos =
    drag !== null
      ? drag * media.duration
      : seeked
      ? seeked.pos + (media.playing ? (performance.now() - seeked.at) / 1000 : 0)
      : livePos;
  const pct = media.duration > 0 ? Math.min(100, Math.max(0, (pos / media.duration) * 100)) : 0;
  // The played part is a copy of the wave that slides forward inside a clip that ends at the play head.
  const flowD = wavePath(trackW + WAVE_PERIOD, -WAVE_PERIOD);
  const clipId = `wpc${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div className={`wp ${canSeek ? "can-seek" : ""} ${drag !== null ? "dragging" : ""} ${media.playing ? "" : "paused"}`}>
      <span className="wp-t">{mmss(pos)}</span>
      <div
        ref={trackRef}
        className="wp-track"
        role="slider"
        aria-label="Song position"
        aria-valuemin={0}
        aria-valuemax={Math.round(media.duration)}
        aria-valuenow={Math.round(pos)}
        tabIndex={canSeek ? 0 : -1}
        onPointerDown={(e) => {
          if (!canSeek) return;
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId); // keep following the mouse outside the bar
          } catch {
            /* not supported: dragging still works inside the bar */
          }
          dragging.current = true;
          setHold(true);
          setDrag(fractionAt(e.clientX));
        }}
        onPointerMove={(e) => {
          if (dragging.current) setDrag(fractionAt(e.clientX));
        }}
        onPointerUp={(e) => {
          if (!dragging.current) return;
          dragging.current = false;
          const f = fractionAt(e.clientX);
          setDrag(null);
          setHold(false);
          jumpTo(f * media.duration);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          setDrag(null);
          setHold(false);
        }}
        onKeyDown={(e) => {
          if (!canSeek || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
          e.preventDefault();
          jumpTo(pos + (e.key === "ArrowRight" ? 5 : -5));
        }}
      >
        <svg className="wp-wave" width={trackW} height={WAVE_H} aria-hidden>
          <defs>
            <clipPath id={clipId}>
              <rect
                x={0} y={0} height={WAVE_H}
                style={{ width: (pct / 100) * trackW, transition: drag !== null ? "none" : "width 300ms linear" }}
              />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            <g className="wp-flow" style={{ ["--p" as string]: `${WAVE_PERIOD}px` } as CSSProperties}>
              <path className="wp-fill" d={flowD} />
            </g>
          </g>
        </svg>
        {/* the part still to play is a plain straight line that starts at the handle */}
        <i className="wp-rest" style={{ left: `${pct}%`, transition: drag !== null ? "none" : "left 300ms linear" }} />
        <i className="wp-dot" style={{ left: `${pct}%` }} />
      </div>
      <span className="wp-t">{media.duration > 0 ? mmss(media.duration) : "--:--"}</span>
    </div>
  );
}

function Buttons({ media, big }: { media: Media; big?: boolean }) {
  return (
    <div className={`mc-btns ${big ? "big" : ""}`}>
      <button className="mc-side" onClick={() => api.mediaControl("prev")} aria-label="Previous">
        <SkipBack size={16} fill="currentColor" />
      </button>
      <button className="mc-play" onClick={() => api.mediaControl("toggle")} aria-label="Play or pause">
        {media.playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}
      </button>
      <button className="mc-side" onClick={() => api.mediaControl("next")} aria-label="Next">
        <SkipForward size={16} fill="currentColor" />
      </button>
    </div>
  );
}

/** The artwork, with the site's favicon in the corner when a browser is playing one of its pages. */
function Art({ media, art }: { media: Media; art: string | null }) {
  const site = siteOf(media);
  const [favFailed, setFavFailed] = useState(false);
  useEffect(() => setFavFailed(false), [site]);
  const fav = site && !favFailed ? faviconUrl(site) : null;
  const fail = () => setFavFailed(true);
  if (art) {
    return (
      <div className="mc-art">
        <img src={art} alt="" />
        {fav && <img className="mc-fav" src={fav} alt="" title={site ?? undefined} onError={fail} />}
      </div>
    );
  }
  // No artwork: the site's favicon is still better than a bare note, and it names where it plays from.
  return <div className="mc-art">{fav ? <img className="ico" src={fav} alt="" onError={fail} /> : <Music2 size={26} />}</div>;
}

function Text({ media }: { media: Media }) {
  const site = siteOf(media);
  // browsers: "site · Brave", or "channel · Brave" when the page sets its own artist (YouTube)
  const sub = site
    ? `${site} · ${media.app}`
    : media.artist && isBrowser(media.app)
    ? `${media.artist} · ${media.app}`
    : media.artist || media.app || "—";
  return (
    <div className="mc-text">
      <div className="mc-title">{media.available ? media.title || "Unknown track" : "Nothing playing"}</div>
      <div className="mc-sub">
        {media.available ? sub : "Play something in any media app"}
      </div>
    </div>
  );
}

/** layout "wide": the Controls tab card.  layout "peek": the small card shown when you hover the island. */
export default function MediaCard({
  media, art, device, layout,
}: { media: Media; art: string | null; device?: string | null; layout: "wide" | "peek" }) {
  const tint = useArtTint(art);
  if (layout === "peek") {
    return (
      <div className="mcard peek" style={tint}>
        <div className="mc-row">
          <Art media={media} art={art} />
          <Text media={media} />
        </div>
        <WaveProgress media={media} />
        <Buttons media={media} />
      </div>
    );
  }
  return (
    <div className="mcard wide" style={tint}>
      {device && <div className="mc-device">{device}</div>}
      <div className="mc-row">
        <Art media={media} art={art} />
        <Text media={media} />
        <Buttons media={media} big />
      </div>
      <WaveProgress media={media} />
    </div>
  );
}
