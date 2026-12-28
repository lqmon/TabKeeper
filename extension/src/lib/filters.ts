// Which tabs are worth recording, and which look broken. Pure functions, tested in test/filters.test.ts.

const INTERNAL_PREFIXES = [
  "chrome://",
  "chrome-extension://",
  "chrome-search://",
  "chrome-untrusted://",
  "edge://",
  "brave://",
  "opera://",
  "vivaldi://",
  "arc://",
  "devtools://",
  "view-source:",
  "about:",
  "moz-extension://",
  "resource://",
];

const NEW_TAB_URLS = new Set([
  "chrome://newtab/",
  "chrome://new-tab-page/",
  "edge://newtab/",
  "brave://newtab/",
  "about:newtab",
  "about:home",
  "about:blank",
]);

export interface FilterOptions {
  includeInternalPages: boolean;
}

/** False for empty URLs, new-tab pages and browser-internal pages (unless the setting allows them). */
export function isTrackableUrl(url: string | undefined, opts: FilterOptions): url is string {
  if (!url || !url.trim()) return false;
  if (NEW_TAB_URLS.has(url)) return false;
  // Error pages are kept: they are exactly the tabs recovery needs to see.
  if (isErrorPageUrl(url)) return true;
  if (!opts.includeInternalPages && INTERNAL_PREFIXES.some((p) => url.startsWith(p))) return false;
  return true;
}

export function isErrorPageUrl(url: string): boolean {
  return url.startsWith("chrome-error://") || url.startsWith("about:neterror") || url.startsWith("about:certerror");
}

// Titles of the browsers' built-in network error pages (English; other locales fall back to the
// URL and empty-title checks).
const ERROR_TITLES = [
  /^this site can.t be reached$/i,
  /^this page isn.t working$/i,
  /^server not found$/i,
  /^unable to connect$/i,
  /^problem loading page$/i,
  /^hmm[.,] we can.t reach this page/i,
  /^no internet$/i,
  /^your connection was interrupted$/i,
];

export interface TabLike {
  url?: string;
  pendingUrl?: string;
  title?: string;
  status?: string;
  discarded?: boolean;
}

/**
 * A tab is broken when it shows a browser error page, or sits on about:blank (or an empty title
 * after loading) although a real URL was recorded for it before. Discarded tabs are not broken.
 */
export function isBrokenTab(tab: TabLike, previousRealUrl?: string): boolean {
  const url = tab.url ?? "";
  if (isErrorPageUrl(url)) return true;
  const title = (tab.title ?? "").trim();
  if (ERROR_TITLES.some((re) => re.test(title))) return true;
  if (url === "about:blank" && previousRealUrl && previousRealUrl !== "about:blank") return true;
  if (!tab.discarded && tab.status === "complete" && title === "" && previousRealUrl !== undefined) return true;
  return false;
}

/** At most `max` characters, counted like the app does. Never cuts an emoji in half, which the app would refuse. */
export function clip(s: string, max: number): string {
  return s.length > max ? [...s].slice(0, max).join("") : s;
}
