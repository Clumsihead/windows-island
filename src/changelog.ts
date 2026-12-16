/**
 * Release notes, one entry per published version.
 *
 * The "What's new" panel drops out of the island once for each version the app starts with, and
 * shows the entry matching that version. Add the entry here as part of a release: the version has
 * to match `package.json` / `Cargo.toml` / `tauri.conf.json` exactly (no leading `v`).
 *
 * A version with no entry still shows the panel, with a short note instead of a list, so a release
 * can never break it.
 */
export type Release = {
  /** Headline: what this update is about, in a few words. */
  title: string;
  /** One line per change. Keep them short; they are read at a glance. */
  items: string[];
};

export const CHANGELOG: Record<string, Release> = {
  "0.5.1": {
    title: "The shelf, a fresh look, and updates that install themselves",
    items: [
      "Shelf: park files and folders at the top edge, browse them in a grid or the folder tree, then drag them back out — the item's own icon travels with the cursor",
      "Drop files straight into an open folder to copy them in",
      "A second Island Style, Legacy, with filled tiles, plus island colour, hue, intensity, brightness, transparency and text colour",
      "Wallpaper changes now play a short reveal animation",
      "Updates check themselves, install in one click, and say what changed here",
    ],
  },
};

/** The notes for a version, or null when nothing was written for it. */
export function notesFor(version: string): Release | null {
  return CHANGELOG[version] ?? null;
}
