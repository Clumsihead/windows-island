import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Grid2x2,
  Pin,
  Plus,
  Search,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api, onGoto, onShelf, ShelfData, ShelfEntry, ShelfFolder } from "../api";
import { bytes, useIcons } from "../hooks";
import { FolderIcon, useActivePill } from "../ui";
import { CATEGORY_LABEL, CHIPS, type Category } from "../shelf";
import {
  chainFrom,
  backLabel,
  currentView,
  parentView,
  popView,
  pushView,
  type NavView as View,
} from "../shelfNav";
import type { TabProps } from "../App";

type Row = {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  category: Category | "folder";
  missing: boolean;
  pinned: boolean;
};
type Filter = "all" | Category;

/** A file drag that has reached this window while a folder is open. `paths` are the items being
 * carried, so the overlay can show their real icons instead of a generic folder glyph. */
type Incoming = { paths: string[]; phase: "over" | "copying" | "done" };

const sep = (base: string) => (base.endsWith("\\") || base.endsWith("/") ? base : base + "\\");

/** True when `path` is `base` itself or somewhere inside it. */
const sameOrInside = (path: string, base: string) => {
  const p = path.toLowerCase();
  const b = base.toLowerCase();
  return p === b || p.startsWith(sep(b).toLowerCase());
};

const rootFor = (folders: ShelfFolder[], path: string) => folders.find((f) => sameOrInside(path, f.path));

export default function ShelfTab({ flash }: TabProps) {
  const [data, setData] = useState<ShelfData>({ items: [], folders: [] });
  // Every folder jump (grid, tree, crumbs, ON THIS PC, Shelf) is a step in this history.
  const [nav, setNav] = useState<View[]>([{ kind: "shelf" }]);
  const view = currentView(nav);
  const backTo = backLabel(nav);
  const [listing, setListing] = useState<ShelfEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sel, setSel] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const gridRef = useRef<HTMLDivElement>(null);
  // Focus target for the panel's shortcut keys (see the container below).
  const shelfEl = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number; paths: string[]; fired: boolean } | null>(null);
  // What is being dragged in over the open folder, and when its "copied" note goes away.
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const incomingTimer = useRef<number | null>(null);
  // The inline rename input can fire Enter and then blur; the ref makes the second one a no-op.
  const renamingRef = useRef<string | null>(null);
  // Sidebar tree: which folders are unfolded, and their subfolders (listed lazily, then cached).
  const [treeOpen, setTreeOpen] = useState<string[]>([]);
  // A folder opened straight off the shelf (not inside an added folder) stays the top of the tree
  // for as long as you browse inside it, so its tree does not vanish when you enter a subfolder.
  // Folders whose subtree is playing its slide-up/fade-out; they leave `treeOpen` once it ends.
  const [treeClosing, setTreeClosing] = useState<string[]>([]);
  const closingRef = useRef<Set<string>>(new Set());
  const [looseRoot, setLooseRoot] = useState<string | null>(null);
  const [treeKids, setTreeKids] = useState<Record<string, { name: string; path: string }[]>>({});
  const treeCache = useRef<Record<string, { name: string; path: string }[]>>({});
  const treeRef = useRef<HTMLDivElement>(null);
  // Folder to scroll into view in the sidebar, set only when the open folder changes.
  const pendingScroll = useRef<string | null>(null);
  const treePending = useRef<Set<string>>(new Set());
  /** The only way the view changes: one entry per jump, duplicates ignored. */
  const openView = (next: View) => setNav((history) => pushView(history, next));

  const goBack = () => setNav((history) => popView(history));

  const refresh = useCallback(() => {
    api.shelfList().then(setData).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const off = onShelf(setData);
    return () => {
      off.then((f) => f());
    };
  }, [refresh]);

  // A drop opens the island on this tab to confirm what was added; the new items are at the shelf
  // root, so the view comes back there even if a folder was open the last time round.
  useEffect(() => {
    const off = onGoto((t) => {
      if (t === "Shelf") setNav([{ kind: "shelf" }]);
    });
    return () => {
      off.then((f) => f());
    };
  }, []);

  const loadDir = useCallback((path: string) => {
    setLoading(true);
    api
      .shelfDir(path)
      .then(setListing)
      .catch(() => setListing([]))
      .finally(() => setLoading(false));
  }, []);

  const loadKids = useCallback((path: string, force = false) => {
    const key = path.toLowerCase();
    if ((!force && treeCache.current[key]) || treePending.current.has(key)) return;
    treePending.current.add(key);
    api
      .shelfDir(path)
      .then((entries) => {
        const dirs = entries.filter((e) => e.isDir).map((e) => ({ name: e.name, path: e.path }));
        treeCache.current[key] = dirs;
        setTreeKids((p) => ({ ...p, [key]: dirs }));
      })
      .catch(() => {})
      .finally(() => treePending.current.delete(key));
  }, []);

  // Unfolding never navigates; every unfold re-reads the folder so new subfolders show up.
  // Folding keeps the subtree mounted for the length of its exit animation, then drops it.
  const toggleNode = (path: string) => {
    const key = path.toLowerCase();
    const isOpen = treeOpen.includes(key) && !closingRef.current.has(key);
    if (isOpen) {
      closingRef.current.add(key);
      setTreeClosing((prev) => [...prev, key]);
      window.setTimeout(() => {
        // Opened again in the meantime: nothing to finish.
        if (!closingRef.current.delete(key)) return;
        setTreeClosing((prev) => prev.filter((k) => k !== key));
        setTreeOpen((prev) => prev.filter((k) => k !== key));
      }, 230);
      return;
    }
    if (closingRef.current.delete(key)) setTreeClosing((prev) => prev.filter((k) => k !== key));
    setTreeOpen((prev) => (prev.includes(key) ? prev : [...prev, key]));
    loadKids(path, true);
  };

  useEffect(() => {
    if (view.kind === "folder") loadDir(view.path);
    else {
      setListing([]);
      setLoading(false);
    }
    setSel([]);
    setAnchor(null);
    renamingRef.current = null;
    setRenaming(null);
  }, [view, loadDir]);

  const rows = useMemo<Row[]>(() => {
    if (view.kind === "shelf") {
      return data.items.map((i) => ({
        path: i.path,
        name: i.name,
        isDir: i.kind === "folder",
        size: 0,
        category: i.category,
        missing: i.missing,
        pinned: i.pinned,
      }));
    }
    const onShelfPaths = new Set(data.items.map((i) => i.path.toLowerCase()));
    return listing.map((e) => ({
      path: e.path,
      name: e.name,
      isDir: e.isDir,
      size: e.size,
      category: e.isDir ? "folder" : e.category,
      missing: false,
      pinned: onShelfPaths.has(e.path.toLowerCase()),
    }));
  }, [view, data, listing]);

  const needle = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      rows.filter((r) => {
        if (needle && !r.name.toLowerCase().includes(needle)) return false;
        if (filter !== "all" && !r.isDir && r.category !== filter) return false;
        return true;
      }),
    [rows, needle, filter]
  );

  // Folders are drawn with the Shelf's own folder artwork, so only files ask Windows for an icon.
  const icon = useIcons(
    shown.filter((r) => !r.isDir).map((r) => r.path),
    96
  );
  // Separate lookup: the dragged-in paths are not on the shelf yet (and not in `shown`).
  const incomingIcon = useIcons(incoming?.paths ?? [], 96);
  // One pill slides to the active filter chip, the same way the tab bar's does.
  const filtersRef = useRef<HTMLDivElement>(null);
  const chipPill = useActivePill(filtersRef, filter);

  const hasOther = rows.some((r) => !r.isDir && r.category === "other");
  const chips = hasOther ? [...CHIPS, { id: "other" as const, label: "Other" }] : CHIPS;

  const activeRow = shown.find((r) => sel.length === 1 && r.path === sel[0]);

  const pick = (row: Row, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    if (e.shiftKey && anchor) {
      const a = shown.findIndex((r) => r.path === anchor);
      const b = shown.findIndex((r) => r.path === row.path);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSel(shown.slice(lo, hi + 1).map((r) => r.path));
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setSel((p) => (p.includes(row.path) ? p.filter((x) => x !== row.path) : [...p, row.path]));
      setAnchor(row.path);
      return;
    }
    setSel([row.path]);
    setAnchor(row.path);
  };

  const openRow = (row: Row) => {
    if (row.isDir) {
      openView({ kind: "folder", path: row.path });
      return;
    }
    api.shelfOpen(row.path).catch((e) => flash(String(e)));
  };

  const targetPaths = shown.filter((r) => sel.includes(r.path)).map((r) => r.path);

  const copy = () => {
    if (!targetPaths.length) return;
    api
      .shelfCopyFiles(targetPaths)
      .then(() => flash(`Copied ${targetPaths.length} item${targetPaths.length === 1 ? "" : "s"}`))
      .catch((e) => flash(String(e)));
  };

  const pin = () => {
    const path = targetPaths[0];
    if (!path) return;
    const onShelf = data.items.some((i) => i.path.toLowerCase() === path.toLowerCase());
    if (!onShelf) {
      api
        .shelfAdd([path])
        .then(() => flash("Added to the shelf"))
        .catch((e) => flash(String(e)));
      return;
    }
    api
      .shelfPin(path)
      .then((pinned) => {
        refresh();
        flash(pinned ? "Pinned" : "Unpinned");
      })
      .catch((e) => flash(String(e)));
  };

  const remove = () => {
    if (!targetPaths.length) return;
    if (view.kind === "shelf") {
      api
        .shelfRemove(targetPaths)
        .then(() => {
          setSel([]);
        })
        .catch((e) => flash(String(e)));
      return;
    }
    const dir = view.path;
    api
      .shelfRecycle(targetPaths)
      .then(() => {
        setSel([]);
        loadDir(dir);
        flash(`Moved ${targetPaths.length} item${targetPaths.length === 1 ? "" : "s"} to the Recycle Bin`);
      })
      .catch((e) => flash(String(e)));
  };

  const startRename = (row?: Row) => {
    const r = row ?? activeRow;
    if (!r) return;
    setSel([r.path]);
    renamingRef.current = r.path;
    setRenaming(r.path);
    setDraft(r.name);
  };

  const cancelRename = () => {
    renamingRef.current = null;
    setRenaming(null);
    // The rename box took the focus; give it back so the next F2 / Delete works straight away.
    shelfEl.current?.focus();
  };

  const commitRename = () => {
    const path = renamingRef.current;
    const name = draft.trim();
    renamingRef.current = null;
    setRenaming(null);
    shelfEl.current?.focus();
    if (!path || !name) return;
    api
      .shelfRename(path, name)
      .then((next) => {
        setSel([next]);
        refresh();
        if (view.kind === "folder") loadDir(view.path);
      })
      .catch((e) => flash(String(e)));
  };

  /** The tree's top folder for `path`: an added folder, or the folder opened off the shelf. */
  const findRoot = useCallback(
    (path: string): { name: string; path: string } | null => {
      const added = rootFor(data.folders, path);
      if (added) return { name: added.name, path: added.path };
      if (looseRoot && sameOrInside(path, looseRoot)) {
        const name = looseRoot.split(/[\\/]/).filter(Boolean).pop() ?? looseRoot;
        return { name, path: looseRoot };
      }
      return null;
    },
    [data.folders, looseRoot]
  );

  useEffect(() => {
    if (view.kind !== "folder") {
      setLooseRoot(null);
      return;
    }
    if (rootFor(data.folders, view.path)) return;
    setLooseRoot((cur) => (cur && sameOrInside(view.path, cur) ? cur : view.path));
  }, [view, data.folders]);

  // The top of what can be browsed: the added folder the open one sits in, or the open folder
  // itself when it came straight off the shelf. Nothing above it is ever reachable.
  const topFolder = view.kind === "folder" ? findRoot(view.path)?.path ?? view.path : "";
  const atTop = view.kind === "folder" && view.path.toLowerCase() === topFolder.toLowerCase();

  const goUp = () => {
    if (view.kind !== "folder") return;
    const up = parentView(view.path, topFolder);
    if (up) openView(up);
  };

  const breadcrumbs = useMemo(() => {
    if (view.kind !== "folder") return [] as { name: string; path: string }[];
    const root = findRoot(view.path);
    if (!root) {
      const name = view.path.split(/[\\/]/).filter(Boolean).pop() ?? view.path;
      return [{ name, path: view.path }];
    }
    const rest = view.path.slice(root.path.length).split(/[\\/]/).filter(Boolean);
    const out = [{ name: root.name, path: root.path }];
    let acc = root.path;
    for (const part of rest) {
      acc = sep(acc) + part;
      out.push({ name: part, path: acc });
    }
    return out;
  }, [view, findRoot]);

  const title = breadcrumbs[breadcrumbs.length - 1]?.name ?? "Shelf";

  // The open folder's listing is already in hand, so its node starts expanded without a round trip.
  useEffect(() => {
    if (view.kind !== "folder") return;
    const key = view.path.toLowerCase();
    const dirs = listing.filter((e) => e.isDir).map((e) => ({ name: e.name, path: e.path }));
    treeCache.current[key] = dirs;
    setTreeKids((p) => ({ ...p, [key]: dirs }));
  }, [view, listing]);

  // Unfold every folder from the top folder down to the open one, so the folder you entered shows
  // up open in place. Only ever adds: folders you folded elsewhere stay folded.
  useEffect(() => {
    if (view.kind !== "folder") return;
    const base = findRoot(view.path)?.path ?? view.path;
    const chain = chainFrom(base, view.path);
    const keys = chain.map((c) => c.toLowerCase());
    if (keys.some((k) => closingRef.current.has(k))) {
      keys.forEach((k) => closingRef.current.delete(k));
      setTreeClosing((prev) => prev.filter((k) => !keys.includes(k)));
    }
    setTreeOpen((prev) => {
      const next = [...prev];
      let changed = false;
      for (const c of chain) {
        const k = c.toLowerCase();
        if (!next.includes(k)) {
          next.push(k);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    // Every ancestor has to hold its subfolder list before the open branch can be drawn.
    for (const c of chain.slice(0, -1)) loadKids(c);
  }, [view, findRoot, loadKids]);

  // Only a change of the open folder asks the sidebar to scroll; a caret toggle never does.
  useEffect(() => {
    if (view.kind === "folder") pendingScroll.current = view.path.toLowerCase();
  }, [view]);

  // Keep the open folder visible instead of leaving the tree scrolled to the root.
  useEffect(() => {
    const target = pendingScroll.current;
    if (!target) return;
    const rows = treeRef.current?.querySelectorAll<HTMLElement>(".tree-row");
    const row = rows ? Array.from(rows).find((r) => r.dataset.treeKey === target) : undefined;
    // The branch may still be loading; this effect runs again when its rows arrive.
    if (!row) return;
    pendingScroll.current = null;
    row.scrollIntoView({ block: "nearest" });
  }, [view, treeOpen, treeKids]);

  // One tree per added folder, so every added folder can be unfolded at once. A folder opened
  // straight off the shelf (not inside any added folder) gets its own tree while it is open.
  const treeRoots = useMemo(() => {
    const out = data.folders.map((f) => ({ name: f.name, path: f.path }));
    const top = view.kind === "folder" ? findRoot(view.path) : null;
    if (top && !out.some((r) => r.path.toLowerCase() === top.path.toLowerCase())) out.push(top);
    return out;
  }, [view, data.folders, findRoot]);

  const renderNode = (node: { name: string; path: string }, depth: number): React.ReactElement | null => {
    if (depth > 16) return null;
    const key = node.path.toLowerCase();
    const closing = treeClosing.includes(key);
    const mounted = treeOpen.includes(key);
    const open = mounted && !closing;
    const kids = treeKids[key];
    const active = view.kind === "folder" && view.path.toLowerCase() === key;
    const pad = 4 + depth * 13;
    return (
      <div key={key}>
        <div className={`tree-row ${active ? "on" : ""}`} style={{ paddingLeft: pad }} data-tree-key={key}>
          <button
            className="tree-caret"
            onClick={() => toggleNode(node.path)}
            aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`}
          >
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <button
            className="tree-name"
            onClick={() => {
              openView({ kind: "folder", path: node.path });
              if (!open) toggleNode(node.path);
            }}
            title={node.path}
          >
            <FolderIcon variant="side" size={20} />
            <span>{node.name}</span>
          </button>
        </div>
        {mounted && (
          // Mounts when the folder unfolds (fade + slide down) and stays until its exit ends.
          <div className={`tree-kids ${closing ? "closing" : ""}`}>
            <div className="tree-kids-in">
              {kids === undefined ? (
                <div className="tree-hint" style={{ paddingLeft: pad + 26 }}>
                  …
                </div>
              ) : kids.length === 0 ? (
                <div className="tree-hint" style={{ paddingLeft: pad + 26 }}>
                  No subfolders
                </div>
              ) : (
                kids.map((k) => renderNode(k, depth + 1))
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const columns = () => {
    const tiles = gridRef.current ? (Array.from(gridRef.current.children) as HTMLElement[]) : [];
    if (tiles.length < 2) return 1;
    const top = tiles[0].offsetTop;
    const i = tiles.findIndex((t) => t.offsetTop !== top);
    return i === -1 ? tiles.length : i;
  };

  const move = (delta: number) => {
    if (!shown.length) return;
    const cur = sel.length ? shown.findIndex((r) => r.path === sel[sel.length - 1]) : -1;
    const next = Math.max(0, Math.min(shown.length - 1, cur + delta));
    setSel([shown[next].path]);
    setAnchor(shown[next].path);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (renaming) return;
    if (e.key === "F2") {
      e.preventDefault();
      startRename();
    } else if (e.key === "Delete") {
      e.preventDefault();
      remove();
    } else if (e.key === "Backspace") {
      if (view.kind === "folder") {
        e.preventDefault();
        if (backTo) goBack();
        else goUp();
      }
    } else if (e.altKey && e.key === "ArrowLeft") {
      e.preventDefault();
      goBack();
    } else if (e.altKey && e.key === "ArrowUp") {
      e.preventDefault();
      goUp();
    } else if (e.key === "Enter") {
      const r = activeRow ?? shown[0];
      if (r) {
        e.preventDefault();
        openRow(r);
      }
    } else if (e.ctrlKey && e.key.toLowerCase() === "c" && !window.getSelection()?.toString()) {
      e.preventDefault();
      copy();
    } else if (e.ctrlKey && e.key.toLowerCase() === "p") {
      e.preventDefault();
      pin();
    } else if (e.ctrlKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSel(shown.map((r) => r.path));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      move(columns());
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-columns());
    }
  };

  // Native drag-out: a short pointer move starts a real Windows drag of the selected items.
  const onTilePointerDown = (row: Row, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    pointer.current = {
      x: e.clientX,
      y: e.clientY,
      paths: sel.includes(row.path) ? sel : [row.path],
      fired: false,
    };
  };
  const onTilePointerMove = (e: React.PointerEvent) => {
    const p = pointer.current;
    if (!p || p.fired) return;
    if (!(e.buttons & 1)) {
      pointer.current = null; // button already released: not a drag
      return;
    }
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) return;
    p.fired = true;
    api.shelfDragOut(p.paths).catch((err) => flash(String(err)));
  };

  // Dropping files on an open folder copies them in (any type, name clashes get a suffix). While
  // the drag is over the window, an overlay shows the icons of the items being carried, so the
  // folder is never a drop into the dark.
  useEffect(() => {
    if (view.kind !== "folder") {
      setIncoming(null);
      return;
    }
    const dir = view.path;
    const off = getCurrentWebview().onDragDropEvent((event) => {
      const p = event.payload;
      if (p.type === "leave") {
        // A drag that left takes the overlay with it; "copying"/"done" stay for their moment.
        setIncoming((cur) => (cur && cur.phase !== "over" ? cur : null));
        return;
      }
      if (p.type === "drop") {
        const paths = p.paths ?? [];
        if (!paths.length) return;
        setIncoming({ paths, phase: "copying" });
        api
          .shelfCopyInto(dir, paths)
          .then((n) => {
            setIncoming({ paths, phase: "done" });
            flash(`Copied ${n} item${n === 1 ? "" : "s"} here`);
            loadDir(dir);
            if (incomingTimer.current) window.clearTimeout(incomingTimer.current);
            incomingTimer.current = window.setTimeout(() => setIncoming(null), 900);
          })
          .catch((e) => {
            setIncoming(null);
            flash(String(e));
          });
        return;
      }
      if (p.type === "enter" && p.paths?.length) setIncoming({ paths: p.paths, phase: "over" });
    });
    return () => {
      off.then((f) => f());
      if (incomingTimer.current) window.clearTimeout(incomingTimer.current);
    };
  }, [view, loadDir, flash]);

  const addFolder = async () => {
    try {
      const picked = await open({ directory: true, multiple: false, title: "Add a folder to the shelf" });
      if (typeof picked !== "string") return;
      await api.shelfFoldersAdd(picked);
    } catch (e) {
      flash(String(e));
    }
  };

  const dropFolder = (path: string) => {
    api
      .shelfFoldersRemove(path)
      .then(() => {
        if (view.kind === "folder" && sameOrInside(view.path, path)) setNav([{ kind: "shelf" }]);
      })
      .catch((e) => flash(String(e)));
  };

  return (
    <div
      className="shelf"
      ref={shelfEl}
      // The tiles are plain divs, so a click on one would otherwise leave the focus on the document
      // and the panel would stop seeing F2, Delete and Ctrl+C. Focus lands here instead, while
      // clicks inside real text fields (search, rename) keep their own focus.
      tabIndex={-1}
      onPointerDown={(e) => {
        const el = e.target as HTMLElement;
        if (el.closest("input, textarea")) return;
        shelfEl.current?.focus();
      }}
      onKeyDown={onKeyDown}
    >
      <div className="searchbar">
        <Search size={20} />
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={view.kind === "folder" ? `Search ${title}` : "Search the shelf"}
        />
        <div className="filters shelf-filters" ref={filtersRef}>
          {chipPill && (
            <span
              className="tabpill"
              style={{ width: chipPill.w, height: chipPill.h, transform: `translate(${chipPill.x}px, ${chipPill.y}px)` }}
            />
          )}
          {chips.map((c) => (
            <button key={c.id} className={filter === c.id ? "on" : ""} onClick={() => setFilter(c.id)}>
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="shelf-body">
        <aside className="shelf-side">
          <div className="shelf-sec">ON THE SHELF</div>
          <button
            className={`shelf-nav ${view.kind === "shelf" ? "on" : ""}`}
            onClick={() => openView({ kind: "shelf" })}
          >
            <Grid2x2 size={18} />
            <span>Shelf</span>
            {data.items.length > 0 && <small>{data.items.length}</small>}
          </button>

          <div className="shelf-sec">ON THIS PC</div>
          {data.folders.map((f) => (
            <button
              key={f.path}
              className={`shelf-nav ${view.kind === "folder" && view.path.toLowerCase() === f.path.toLowerCase() ? "on" : ""}`}
              onClick={() => openView({ kind: "folder", path: f.path })}
              title={f.path}
            >
              <FolderIcon variant="side" size={22} />
              <span>{f.name}</span>
              <i
                className="shelf-x"
                role="button"
                aria-label={`Remove ${f.name}`}
                title="Remove from the sidebar"
                onClick={(e) => {
                  e.stopPropagation();
                  dropFolder(f.path);
                }}
              >
                <X size={14} />
              </i>
            </button>
          ))}
          <button className="shelf-add" onClick={addFolder}>
            <Plus size={16} /> Add folder
          </button>

          {treeRoots.length > 0 && (
            <>
              <div className="shelf-sec">FOLDERS</div>
              <div className="shelf-tree" ref={treeRef}>
                {treeRoots.map((r) => renderNode(r, 0))}
              </div>
            </>
          )}
        </aside>

        <section className="shelf-main">
          {incoming && view.kind === "folder" && (
            <div className={`folderdrop ${incoming.phase === "over" ? "over" : ""}`}>
              <div className="folderdrop-icons">
                {incoming.paths.slice(0, 4).map((p) => {
                  const img = incomingIcon(p);
                  return (
                    <span key={p} className="folderdrop-ico">
                      {img ? (
                        <img src={img} alt="" draggable={false} />
                      ) : (
                        <FolderIcon variant="main" size={52} />
                      )}
                    </span>
                  );
                })}
                {incoming.paths.length > 4 && (
                  <span className="folderdrop-more">+{incoming.paths.length - 4}</span>
                )}
              </div>
              <div className="drop-line">
                {incoming.phase === "copying" ? (
                  <b>
                    Copying {incoming.paths.length} item{incoming.paths.length === 1 ? "" : "s"}…
                  </b>
                ) : incoming.phase === "done" ? (
                  <b>Copied here</b>
                ) : (
                  <span>
                    Drop to copy into <b>{title}</b>
                  </span>
                )}
              </div>
            </div>
          )}
          <div className="shelf-crumbs">
            {view.kind !== "shelf" && (
              <>
                <button
                  className="shelf-back"
                  onClick={goBack}
                  disabled={!backTo}
                  aria-label="Back"
                  title={backTo ? `Back to ${backTo}` : "Nothing to go back to"}
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  className="shelf-back"
                  onClick={goUp}
                  disabled={atTop}
                  aria-label="Up"
                  title={atTop ? "Already at the top of this folder" : "Up one level"}
                >
                  <ArrowUp size={17} />
                </button>
              </>
            )}
            <button onClick={() => openView({ kind: "shelf" })} className={view.kind === "shelf" ? "cur" : ""}>
              Shelf
            </button>
            {breadcrumbs.map((c, i) => (
              <span key={c.path} className="crumb">
                <span className="sep">›</span>
                <button
                  className={i === breadcrumbs.length - 1 ? "cur" : ""}
                  onClick={() => openView({ kind: "folder", path: c.path })}
                  title={c.path}
                >
                  {c.name}
                </button>
              </span>
            ))}
            {view.kind === "folder" && (
              <button
                className="shelf-explorer"
                onClick={() => api.shelfReveal(view.path).catch((e) => flash(String(e)))}
              >
                <FolderIcon variant="side" size={20} /> Open in Explorer
              </button>
            )}
          </div>

          <div
            className="shelf-grid"
            ref={gridRef}
            data-scroll
            onPointerUp={() => (pointer.current = null)}
            onPointerCancel={() => (pointer.current = null)}
          >
            {shown.map((r, i) => {
              const img = icon(r.path);
              const isSel = sel.includes(r.path);
              return (
                <div
                  key={r.path}
                  className={`tile ${isSel ? "sel" : ""} ${r.missing ? "missing" : ""}`}
                  style={{ animationDelay: `${Math.min(i, 18) * 18}ms` }}
                  onPointerDown={(e) => onTilePointerDown(r, e)}
                  onPointerMove={onTilePointerMove}
                  onClick={(e) => pick(r, e)}
                  onDoubleClick={() => openRow(r)}
                  draggable={false}
                  title={r.path}
                >
                  <span className="tile-ico">
                    {r.missing ? (
                      <AlertTriangle size={40} className="tile-miss" />
                    ) : r.isDir ? (
                      <FolderIcon variant="main" size={88} className="tile-folder" />
                    ) : img ? (
                      <img src={img} alt="" draggable={false} />
                    ) : (
                      <span className="letter">{r.name.slice(0, 1).toUpperCase()}</span>
                    )}
                  </span>
                  {renaming === r.path ? (
                    <input
                      className="tile-rename"
                      autoFocus
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onFocus={(e) => e.target.select()}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitRename();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          cancelRename();
                        }
                        e.stopPropagation();
                      }}
                    />
                  ) : (
                    <span className="tile-name">{r.name}</span>
                  )}
                  {renaming !== r.path && (
                    <span className="tile-meta">
                      {r.missing
                        ? "missing"
                        : r.isDir
                        ? "Folder"
                        : `${CATEGORY_LABEL[r.category as Category] ?? "File"}${r.size ? ` · ${bytes(r.size)}` : ""}`}
                    </span>
                  )}
                  {r.pinned && <Pin size={13} className="tile-pin" fill="currentColor" />}
                </div>
              );
            })}
            {!loading && shown.length === 0 && (
              <div className="shelf-empty">
                {needle || filter !== "all" ? (
                  <p>Nothing matches{needle ? ` “${q.trim()}”` : ""}.</p>
                ) : view.kind === "shelf" ? (
                  <>
                    <p>Your shelf is empty.</p>
                    <span>Drag files to the top of the screen, or add a folder from this PC.</span>
                  </>
                ) : (
                  <p>This folder is empty.</p>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <div className="keys">
        <span>
          <kbd>↵</kbd> Open
        </span>
        <span>
          <kbd>Ctrl C</kbd> Copy
        </span>
        <span>
          <kbd>F2</kbd> Rename
        </span>
        {view.kind === "shelf" && (
          <span>
            <kbd>Ctrl P</kbd> Pin
          </span>
        )}
        <span>
          <kbd>Del</kbd> {view.kind === "shelf" ? "Remove" : "Recycle Bin"}
        </span>
        <span className="keys-r">
          {view.kind === "folder"
            ? "Drop files here to copy them in · Backspace Back · Alt + ← Previous folder"
            : "Drag out to any app · Ctrl/Shift pick several"}
        </span>
      </div>
    </div>
  );
}
