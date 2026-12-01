/**
 * What's new for this build. Written by scripts/release.ps1 from the commits in this release;
 * reword it by hand if a line reads badly, it is only regenerated on the next release. The
 * panel prefers it over the hand-written CHANGELOG in changelog.ts.
 */
export const RELEASE_NOTES: { version: string; items: string[] } = {
  version: "0.5.3",
  items: [
    "Make the weather card survive a rate-limited location lookup",
    "Show a What's new panel once per version",
    "Polish drag and drop, add a startup switch, drop night light",
    "Add the Shelf, appearance settings, wallpaper reveal and updater",
  ],
};
