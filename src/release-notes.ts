/**
 * What's new *for this build*.
 *
 * `scripts/release.ps1` rewrites this file as part of a release, using the commit subjects in that
 * release. The panel prefers it over the hand-written `CHANGELOG` in `changelog.ts`, so a normal
 * release always has real notes for its own version without anyone editing anything by hand.
 *
 * The version has to match the running app exactly (no leading `v`). When it does not — a dev
 * build, or a tag pushed without the script — the panel falls back to `CHANGELOG`, then to a short
 * "no notes for this version" line.
 *
 * You can edit the list after the script writes it; it is only regenerated on the next release.
 */
export const RELEASE_NOTES: { version: string; items: string[] } = {
  version: "",
  items: [],
};
