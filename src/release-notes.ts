/**
 * What's new for this build. Written by scripts/release.ps1 from the commits in this release;
 * reword it by hand if a line reads badly, it is only regenerated on the next release. The
 * panel prefers it over the hand-written CHANGELOG in changelog.ts.
 */
export const RELEASE_NOTES: { version: string; items: string[] } = {
  version: "0.5.8",
  items: [
    "Animate the sun dot from sunrise to now when the Today tab opens",
    "Add year progress line to the This week card and keep the week row under the heading",
    "Remove the calendar not connected banner from the Today week card",
    "Rename Minimal 'Controls style' to 'Island Style' and 'Filled' to 'Legacy'",
    "Restyle Today clock with a real sun path, sunrise and sunset times",
    "Remove temporary drag-out diagnostics",
    "Run shelf drag-out on its own STA thread so the island stays responsive",
    "Minimize the island at the drop moment during shelf drag-out",
  ],
};
