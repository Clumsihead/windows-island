/**
 * Folder navigation history for the Shelf tab.
 *
 * Deliberately pure and immutable: the grid tiles, the sidebar tree, the breadcrumbs, the roots in
 * ON THIS PC and the Shelf entry itself all funnel through `pushView`, so "back" always returns to
 * exactly the view that was on screen before the jump — not merely one level up.
 */

export type NavView = { kind: "shelf" } | { kind: "folder"; path: string };

/** The view currently on screen; the first entry is the Shelf. */
export function currentView(history: NavView[]): NavView {
  return history.length ? history[history.length - 1] : { kind: "shelf" };
}

/** Short name used by the crumb row, the tree and the back button's tooltip. */
export function viewName(v: NavView): string {
  if (v.kind === "shelf") return "Shelf";
  const parts = v.path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? v.path;
}

export function sameView(a: NavView, b: NavView): boolean {
  if (a.kind === "shelf" || b.kind === "shelf") return a.kind === b.kind;
  return a.path.toLowerCase() === b.path.toLowerCase();
}

/** The history after opening `next`. Re-selecting the view already on screen changes nothing. */
export function pushView(history: NavView[], next: NavView): NavView[] {
  const current = history[history.length - 1];
  if (!current) return [next];
  if (sameView(current, next)) return history;
  return [...history, next];
}

/** The history after pressing back: unchanged when there is nowhere left to go. */
export function popView(history: NavView[]): NavView[] {
  return history.length > 1 ? history.slice(0, -1) : history;
}

/** What the back button would open, or `null` when it is inert. */
export function backLabel(history: NavView[]): string | null {
  return history.length > 1 ? viewName(history[history.length - 2]) : null;
}

/**
 * Target of the ↑ button: the parent folder, or the Shelf once the top of the root is reached. A
 * folder that was never added to ON THIS PC has no known root, so it still climbs to its parent.
 */
export function parentView(path: string, rootPath: string | null): NavView {
  const atRoot = rootPath !== null && path.toLowerCase() === rootPath.toLowerCase();
  if (!atRoot) {
    const cut = path.replace(/[\\/][^\\/]+[\\/]?$/, "");
    if (cut && cut !== path) return { kind: "folder", path: cut };
  }
  return { kind: "shelf" };
}
