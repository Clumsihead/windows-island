import type { Media } from "./api";

/** Browsers show up in Windows' media controls only as "Brave", "Chrome"...; the site is not part of the app id. */
const BROWSER = /(brave|chrome|chromium|edge|msedge|opera|vivaldi|firefox|arc|zen|librewolf|waterfox|thorium|yandex|browser)/i;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i;

export const isBrowser = (app: string) => BROWSER.test(app);

/**
 * The website a browser is playing from, e.g. "megaplay.buzz".
 * Chromium browsers put the site's hostname in the "artist" slot of the media session when the page
 * doesn't set an artist itself; that is the only place Windows exposes it. Returns null for non-browsers
 * and for pages that set their own artist (then there is nothing reliable to read).
 */
export function siteOf(media: Media): string | null {
  if (!media.available || !isBrowser(media.app)) return null;
  const a = media.artist.trim().toLowerCase().replace(/^www\./, "");
  return DOMAIN.test(a) ? a : null;
}

export const faviconUrl = (site: string) =>
  `https://www.google.com/s2/favicons?domain=${encodeURIComponent(site)}&sz=64`;
