import { FOLDER_MAIN, FOLDER_SIDE } from "./folderArt";
import { useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

/** Where the active item of a row sits, so a single element can slide to it instead of a highlight
 * popping in. `selector` picks that item (`.on` unless the row names it differently). The row has to
 * be `position: relative`. Re-measured when the active item changes, when the row or its children
 * resize (a late extra chip, a shorter list) and when web fonts finish loading. */
export function useActivePill(
  row: RefObject<HTMLElement | null>,
  active: unknown,
  selector = ".on"
) {
  const [pill, setPill] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const on = el.querySelector<HTMLElement>(selector);
      setPill(
        on
          ? { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight }
          : null
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    Array.from(el.children).forEach((child) => ro.observe(child));
    document.fonts?.ready.then(measure).catch(() => {});
    return () => ro.disconnect();
  }, [row, active, selector]);
  return pill;
}

export function Ring({
  pct, color, size = 120, stroke = 12, children,
}: { pct: number; color: string; size?: number; stroke?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, pct));
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} />
        <circle
          className="ring-fill" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} stroke={color}
          strokeLinecap="round" strokeDasharray={`${(c * p) / 100} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="ring-center">{children}</div>
    </div>
  );
}

/** Flat bar slider: the row splits into two tones at the handle, icon on the left, reading right. */
export function PillSlider({
  icon, value, onChange, disabled, label, hint, onDragStart,
}: {
  icon: ReactNode; value: number; onChange: (v: number) => void; disabled?: boolean; label: string; hint?: string;
  onDragStart?: () => void;
}) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <label
      className={`bslider ${disabled ? "disabled" : ""} ${v < 14 ? "lo" : ""} ${v > 84 ? "hi" : ""} ${v < 5 ? "zero" : ""} ${v > 94 ? "max" : ""}`}
      title={hint}
      onPointerDown={onDragStart}
      style={{ ["--v" as string]: `${v}%`, ["--vn" as string]: v } as CSSProperties}
    >
      <span className="bs-ico">{icon}</span>
      <span className="bs-fill" aria-hidden />
      <span className="bs-track">
        <i className="bs-tick" aria-hidden />
      </span>
      <b className="bs-val">{disabled ? "n/a" : `${v}%`}</b>
      <input
        type="range" min={0} max={100} value={value} disabled={disabled} aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

/** The Shelf's folder artwork: `main` for the big grid tiles, `side` for the sidebar tree and the
 *  folder shortcuts (see folderArt.ts). */
export function FolderIcon({
  size = 18,
  variant = "side",
  className = "",
}: {
  size?: number;
  variant?: "main" | "side";
  className?: string;
}) {
  return (
    <img
      className={`folder-ico ${className}`}
      src={variant === "main" ? FOLDER_MAIN : FOLDER_SIDE}
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}
