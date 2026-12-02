/**
 * What's new for this build. Written by scripts/release.ps1 from the commits in this release;
 * reword it by hand if a line reads badly, it is only regenerated on the next release. The
 * panel prefers it over the hand-written CHANGELOG in changelog.ts.
 */
export const RELEASE_NOTES: { version: string; items: string[] } = {
  version: "0.5.4",
  items: [
    "The notch shows the song's cover or the video's poster itself, with the player — or, in a browser, the site's favicon — in the corner",
    "The level bars take their colour from the artwork, so they match the media card's glow instead of staying orange",
    "Media cards carry the site's favicon, and a browser page with no artwork shows it instead of a bare note",
    "Shelf: Delete, F2 and Ctrl+C work on the tiles again, removing something no longer paints a focus ring, and dropping files on the notch opens the island on the Shelf tab so you can confirm what landed",
    "What's new now reaches people updating from an older version, instead of being taken for a fresh install and staying out of sight",
  ],
};
