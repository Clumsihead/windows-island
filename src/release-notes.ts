/**
 * What's new for this build. Written by scripts/release.ps1 from the commits in this release;
 * reword it by hand if a line reads badly, it is only regenerated on the next release. The
 * panel prefers it over the hand-written CHANGELOG in changelog.ts.
 */
export const RELEASE_NOTES: { version: string; items: string[] } = {
  version: "0.5.6",
  items: [
    "Add Neobrutalism and Skeuomorphism themes",
    "Keep launch at login across updates",
  ],
};
