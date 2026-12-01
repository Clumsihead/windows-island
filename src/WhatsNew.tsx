import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { api } from "./api";
import { notesFor } from "./changelog";
import { RELEASE_NOTES } from "./release-notes";

/** How long the slide-up takes. Must match the `wn-out` animation in styles.css. */
const LEAVE_MS = 260;

/**
 * The panel that drops out of the island the first time a new version runs. It lives in its own
 * window (`whatsnew`); Rust decides whether to show it and records the version it showed for, so it
 * comes up once per update and never again for the same one.
 */
export default function WhatsNew() {
  const [version, setVersion] = useState("");
  // Dismissing plays the panel back up and out before the window is hidden, rather than cutting it.
  const [leaving, setLeaving] = useState(false);
  const closing = useRef(false);
  useEffect(() => {
    getVersion().then(setVersion).catch(() => {});
  }, []);

  // Notes written for this build win: they come from the release itself. The hand-written
  // changelog covers dev builds and releases tagged without the script.
  const written =
    version && RELEASE_NOTES.version === version && RELEASE_NOTES.items.length > 0
      ? { title: `What's new in v${version}`, items: RELEASE_NOTES.items }
      : null;
  const notes = version ? written ?? notesFor(version) : null;
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    setLeaving(true);
    window.setTimeout(() => api.whatsNewClose().catch(() => {}), LEAVE_MS);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="wnwrap">
      <div className={`wncard${leaving ? " leaving" : ""}`}>
        <header className="wnhead">
          <span className="wnbadge">
            <Sparkles size={20} strokeWidth={1.7} />
          </span>
          <div className="wntitle">
            <b>{notes?.title ?? "This is the newest version"}</b>
            <small>
              Windows Island <span className="wnver">v{version || "…"}</span>
            </small>
          </div>
        </header>

        {notes ? (
          <ul className="wnlist">
            {notes.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : (
          <p className="wnplain">
            There are no notes written for this version. The releases page on GitHub has the full
            history.
          </p>
        )}

        <footer className="wnfoot">
          <button className="wnok" onClick={close}>
            Got it
          </button>
        </footer>
      </div>
    </div>
  );
}
