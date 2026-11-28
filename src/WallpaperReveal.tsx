import { useEffect, useRef } from "react";
import { api } from "./api";

const DURATION = 950; // ms

/**
 * The circular wallpaper reveal. This page runs in a transparent, click-through window that covers the screen:
 * the new picture grows from the centre as a circle until it fills the display, then the real wallpaper
 * is set underneath it and the window is closed.
 */
export default function WallpaperReveal() {
  const ref = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // React's dev double-run must not start it twice
    started.current = true;
    (async () => {
      try {
        const path = await api.wallpaperRevealTarget();
        if (!path) return void (await api.wallpaperRevealDone(false));
        const size = Math.round(Math.max(window.innerWidth, window.innerHeight) * (window.devicePixelRatio || 1));
        const src = await api.wallpaperImage(path, size);
        const el = ref.current;
        if (!src || !el) return void (await api.wallpaperRevealDone(true)); // no picture to animate: just change it
        const img = new Image();
        img.src = src;
        await img.decode();
        el.style.backgroundImage = `url("${src}")`;
        const radius = Math.hypot(window.innerWidth, window.innerHeight) / 2 + 4; // reaches the corners
        const anim = el.animate(
          [{ clipPath: "circle(0px at 50% 50%)" }, { clipPath: `circle(${radius}px at 50% 50%)` }],
          { duration: DURATION, easing: "cubic-bezier(0.65, 0, 0.35, 1)", fill: "forwards" }
        );
        await anim.finished;
        await api.wallpaperRevealDone(true);
      } catch {
        api.wallpaperRevealDone(true).catch(() => {});
      }
    })();
  }, []);

  return <div ref={ref} className="reveal" />;
}
