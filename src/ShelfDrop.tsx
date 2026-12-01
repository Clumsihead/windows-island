import { useEffect, useState } from "react";
import { Folder } from "lucide-react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { useIcons } from "./hooks";

type Phase = "idle" | "over" | "adding" | "done";

/**
 * The card that slides in at the top of the screen while a file is being dragged. This page runs in
 * its own always-on-top window (`shelfdrop`); Rust shows it when the drag reaches the top edge and
 * hides it again after the drop.
 */
export default function ShelfDrop() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [count, setCount] = useState(0);
  // Bumped on every show so the card remounts and its slide-down animation replays. The window
  // itself is created once at startup (parked off-screen), so a mount-only animation never runs
  // again after the first time.
  const [shown, setShown] = useState(0);
  // Rust slips this window under the cursor as soon as the button is held near the top edge,
  // because only a window that is actually there can be dropped on. Most of those moments are
  // not file drags (moving a window, painting a selection, a long click), so the card is only
  // painted once the webview reports a real file drag over it.
  const [overFiles, setOverFiles] = useState(false);
  // The items being carried and where the cursor is. WebView2's drop target claims the drag and
  // hides the picture the source (Explorer) was drawing, so the card paints its own: the item's
  // real icon, centred on the pointer exactly where Windows would have put it.
  const [carried, setCarried] = useState<string[]>([]);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const icon = useIcons(carried.slice(0, 1), 96);

  useEffect(() => {
    let alive = true;
    // Event positions are physical pixels from the webview's top-left corner; the page works in
    // CSS pixels.
    const at = (position: { x: number; y: number }) => {
      const dpr = window.devicePixelRatio || 1;
      return { x: position.x / dpr, y: position.y / dpr };
    };
    const offDrop = getCurrentWebview().onDragDropEvent((event) => {
      if (!alive) return;
      const p = event.payload;
      if (p.type === "leave") {
        setCarried([]);
        setGhost(null);
        setPhase((s) => (s === "adding" || s === "done" ? s : "idle"));
        return;
      }
      setOverFiles(true);
      setGhost(at(p.position));
      if (p.type === "enter") setCarried(p.paths ?? []);
      if (p.type === "drop") {
        const paths = p.paths ?? [];
        // The file is on the card now; nothing is being carried any more.
        setCarried([]);
        setGhost(null);
        setCount(paths.length);
        setPhase("adding");
        api
          .shelfAdd(paths)
          .then(() => {
            if (!alive) return;
            setPhase("done");
            window.setTimeout(() => {
              if (alive) api.shelfDropDone().catch(() => {});
            }, 700);
          })
          .catch(() => {
            if (alive) setPhase("idle");
          });
        return;
      }
      setPhase((s) => (s === "adding" || s === "done" ? s : "over"));
    });
    // Each time Rust brings the card to the top edge, start from the resting state and replay
    // the entrance: it slides down from above the screen edge while fading in.
    const offShown = listen("shelf:drop-shown", () => {
      setPhase("idle");
      setCount(0);
      setShown((n) => n + 1);
    });
    // The window went back to its parking spot, so nothing is under a drag any more.
    const offHidden = listen("shelf:drop-hidden", () => {
      setOverFiles(false);
      setPhase("idle");
      setCount(0);
    });
    return () => {
      alive = false;
      offDrop.then((f) => f());
      offShown.then((f) => f());
      offHidden.then((f) => f());
    };
  }, []);

  const ghostIcon = icon(carried[0]);

  return (
    <div className="dropwrap">
      {overFiles && (
        <div
          key={shown}
          className={`dropcard ${phase === "over" || phase === "adding" ? "over" : ""}`}
        >
          <Folder size={56} className="drop-folder" strokeWidth={1.3} />
          <div className="drop-line">
            {phase === "adding" ? (
              <b>
                Adding {count} item{count === 1 ? "" : "s"}…
              </b>
            ) : phase === "done" ? (
              <b>On the shelf</b>
            ) : (
              <span>Drop here</span>
            )}
          </div>
        </div>
      )}
      {overFiles && ghost && (
        <div className="dropghost" style={{ left: ghost.x, top: ghost.y }}>
          {ghostIcon ? (
            <img src={ghostIcon} alt="" draggable={false} />
          ) : (
            <Folder size={72} strokeWidth={1.2} />
          )}
        </div>
      )}
    </div>
  );
}
