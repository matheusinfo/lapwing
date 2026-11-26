/**
 * Pure logic of the service worker (`sw.ts`), shared with the page and with
 * the build plugin (`scripts/sw-plugin.ts`), so it can be tested in Node.
 *
 * Every URL is relative to the app's base (the service worker's scope), so
 * the same build works at the domain root and under a sub-path.
 */

/** Where the manifest's `share_target` posts shared files, relative to the scope. */
export const SHARE_PATH = 'share-target';

/** Page → worker: "which build is this page?" (answered on the message port), also registers the page. */
export const MSG_HELLO = 'lapwing:hello';
/** Page → waiting worker: take over now. */
export const MSG_SKIP_WAITING = 'lapwing:skip-waiting';

export interface HelloReply {
  type: typeof MSG_HELLO;
  build: string;
  /** The page runs this worker's build (all its scripts and styles are in its precache). */
  current: boolean;
}

/** How the worker answers a request. `pass` leaves it to the browser (no `respondWith`). */
export type Strategy = 'navigate' | 'precache' | 'share' | 'pass';

export interface RequestFacts {
  url: string;
  method: string;
  mode: string;
}

/**
 * The strategy for a request:
 * - `navigate`: opening the app (scope root or `index.html`, any query string): network first, cached `index.html` offline;
 * - `precache`: `assets/` and the other precached files (manifest, icons): cache first;
 * - `share`: the share target's POST;
 * - `pass`: everything else, untouched: other origins (map tiles, BRouter, Strava),
 *   `api/` (sync and coach servers, at the domain root or under the base), other methods.
 */
export function routeRequest(req: RequestFacts, scope: string, precached: ReadonlySet<string>): Strategy {
  const url = new URL(req.url);
  const base = new URL(scope);
  if (url.origin !== base.origin) return 'pass';
  if (url.pathname.startsWith('/api/')) return 'pass';
  if (!url.pathname.startsWith(base.pathname)) return 'pass';
  const path = url.pathname.slice(base.pathname.length);
  if (path.startsWith('api/')) return 'pass';
  if (req.method === 'POST' && path === SHARE_PATH) return 'share';
  if (req.method !== 'GET') return 'pass';
  if (req.mode === 'navigate') return path === '' || path === 'index.html' ? 'navigate' : 'pass';
  if (path.startsWith('assets/') || (precached.has(path) && path !== 'index.html')) return 'precache';
  return 'pass';
}

/** A network answer to a navigation that can be shown; otherwise the cached `index.html` is used (offline, or a deploy in progress). */
export const usableNavigation = (res: { ok: boolean; type: string } | undefined): boolean =>
  !!res && (res.ok || res.type === 'opaqueredirect');

/** Cache names of one installation of the app (per base path, so two copies on one domain don't clash). */
export function cacheNames(scope: string) {
  const path = new URL(scope).pathname;
  return {
    /** Prefix of the precache of each build: `<prefix><build id>`. */
    precache: `lapwing-precache:${path}:`,
    /** Bookkeeping of the worker: install times and the pages that are open. */
    meta: `lapwing-meta:${path}`,
    /** Files shared to the app, waiting for the Analysis screen. */
    shared: `lapwing-shared:${path}`,
  };
}

export type MetaRecord = { kind: 'installed'; name: string } | { kind: 'page'; id: string };

/** URL of a bookkeeping entry in the meta cache. */
export function metaUrl(scope: string, rec: MetaRecord): string {
  const id = rec.kind === 'installed' ? rec.name : rec.id;
  return new URL(`__lapwing/${rec.kind}/${encodeURIComponent(id)}`, scope).href;
}

export function parseMetaUrl(url: string, scope: string): MetaRecord | undefined {
  const prefix = new URL('__lapwing/', scope).href;
  if (!url.startsWith(prefix)) return undefined;
  const m = /^(installed|page)\/([^/]+)$/.exec(url.slice(prefix.length));
  if (!m) return undefined;
  const id = decodeURIComponent(m[2]);
  return m[1] === 'installed' ? { kind: 'installed', name: id } : { kind: 'page', id };
}

/**
 * Precaches to delete when a build activates: those of this base path except
 * the current one, the ones an open page still runs (`keep`), and any
 * installed after the current one (a newer worker may be filling it).
 */
export function cachesToDelete(
  names: readonly string[],
  opts: { prefix: string; current: string; keep: ReadonlySet<string>; installedAt: ReadonlyMap<string, number> },
): string[] {
  const mine = opts.installedAt.get(opts.current) ?? Infinity;
  return names.filter(
    (name) =>
      name.startsWith(opts.prefix) &&
      name !== opts.current &&
      !opts.keep.has(name) &&
      (opts.installedAt.get(name) ?? 0) <= mine,
  );
}

/** Whether a page runs a build: all its scripts and styles (absolute URLs) are in that build's precache. */
export const pageIsCurrent = (assets: readonly string[], precacheUrls: ReadonlySet<string>): boolean =>
  assets.length > 0 && assets.every((url) => precacheUrls.has(url));

/** Absolute URLs of the `assets/` files an `index.html` loads (scripts, styles, preloads). */
export function indexAssets(html: string, scope: string): string[] {
  const assets = new URL('assets/', scope).href;
  const urls: string[] = [];
  for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const url = new URL(m[1], scope).href;
    if (url.startsWith(assets)) urls.push(url);
  }
  return urls;
}

/**
 * The files to precache from the build output (paths relative to it, with
 * `/`): everything but the worker itself, sorted.
 */
export function precacheEntries(files: readonly string[]): string[] {
  return files
    .map((f) => f.replace(/\\/g, '/').replace(/^\.?\//, ''))
    .filter((f) => f !== 'sw.js' && !f.endsWith('.map') && !f.split('/').some((part) => part.startsWith('.')))
    .sort();
}

/** The files of a share (any field), without empty entries and plain text. */
export function sharedFiles(entries: Iterable<[string, FormDataEntryValue]>): File[] {
  const files: File[] = [];
  for (const [, value] of entries) {
    if (typeof value !== 'string' && value.size > 0) files.push(value);
  }
  return files;
}

/** Where the share target sends the app (relative to the scope): the Analysis screen, which imports them. */
export const shareRedirect = (count: number): string => `./#/activity?shared=${count > 0 ? 1 : 0}`;
