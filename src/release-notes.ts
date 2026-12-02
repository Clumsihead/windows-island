/**
 * What's new for this build. Written by scripts/release.ps1 from the commits in this release;
 * reword it by hand if a line reads badly, it is only regenerated on the next release. The
 * panel prefers it over the hand-written CHANGELOG in changelog.ts.
 */
export const RELEASE_NOTES: { version: string; items: string[] } = {
  version: "0.5.4",
  items: [
    "Show What's new to people updating from before the marker",
    "Tint the notch's level bars with the artwork's colour",
    "Share the site-favicon logic between the notch and the media card",
    "Show the artwork on the notch and the site's favicon on the cards",
    "Open the island on the Shelf tab when a drop adds items",
    "Fix the shelf's keyboard shortcuts and clean up its delete feedback",
  ],
};
