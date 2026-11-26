/**
 * Lapwing's service worker. Bundled on its own by `scripts/sw-plugin.ts` into
 * `dist/sw.js`, which first sets `self.__LAPWING_SW__ = { build, precache }`:
 * the build id and every file of the build (relative to the base).
 *
 * - install: precaches the whole build (index.html, every chunk, CSS, the
 *   MapLibre worker, manifest and icons) in `lapwing-precache:<base>:<build>`;
 * - activate: deletes old precaches, except those a still-open page runs
 *   (pages say which build they run with MSG_HELLO), then controls the open
 *   pages. It never activates by itself while an older version runs: the page
 *   asks for it (MSG_SKIP_WAITING), see `update.ts`;
 * - fetch: `routeRequest` in `sw-core.ts` decides; the share target's POST
 *   stores the files and sends the app to the Analysis screen.
 *
 * The DOM lib has no service worker types, so the few used are declared here.
 */
import { storeSharedFiles } from './shared-files';
import {
  cacheNames,
  cachesToDelete,
  indexAssets,
  metaUrl,
  MSG_HELLO,
  MSG_SKIP_WAITING,
  pageIsCurrent,
  parseMetaUrl,
  routeRequest,
  shareRedirect,
  sharedFiles,
  usableNavigation,
  type HelloReply,
} from './sw-core';

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface SwFetchEvent extends SwExtendableEvent {
  readonly request: Request;
  respondWith(response: Response | Promise<Response>): void;
}
interface SwMessageEvent extends SwExtendableEvent {
  readonly data: unknown;
  readonly source: { readonly id: string } | null;
  readonly ports: readonly MessagePort[];
}
interface SwScope {
  readonly registration: ServiceWorkerRegistration;
  readonly clients: { get(id: string): Promise<unknown>; claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', fn: (event: SwExtendableEvent) => void): void;
  addEventListener(type: 'fetch', fn: (event: SwFetchEvent) => void): void;
  addEventListener(type: 'message', fn: (event: SwMessageEvent) => void): void;
}

const sw = self as unknown as SwScope;
const { build: BUILD, precache: PRECACHE } = (self as unknown as { __LAPWING_SW__: { build: string; precache: string[] } })
  .__LAPWING_SW__;

/** Waiting longer than this for the network on a navigation opens the cached app instead. */
const NAVIGATION_TIMEOUT_MS = 5000;

const SCOPE = sw.registration.scope;
const NAMES = cacheNames(SCOPE);
const CURRENT = NAMES.precache + BUILD;
const PRECACHED = new Set(PRECACHE);
const PRECACHE_URLS = new Set(PRECACHE.map((path) => new URL(path, SCOPE).href));
const INDEX_URL = new URL('index.html', SCOPE).href;

async function writeMeta(url: string, body: string): Promise<void> {
  await (await caches.open(NAMES.meta)).put(url, new Response(body));
}

sw.addEventListener('install', (event) => event.waitUntil(install()));

async function install(): Promise<void> {
  const cache = await caches.open(CURRENT);
  // `no-cache`: revalidate with the server, never take an older copy from the HTTP cache.
  await cache.addAll(PRECACHE.map((path) => new Request(new URL(path, SCOPE).href, { cache: 'no-cache' })));
  // A deploy during the install could have brought another build's index.html.
  const html = await (await cache.match(INDEX_URL, { ignoreVary: true }))?.text();
  if (!html || !indexAssets(html, SCOPE).every((url) => PRECACHE_URLS.has(url))) {
    await caches.delete(CURRENT);
    throw new Error('Lapwing: index.html belongs to another build, install cancelled');
  }
  await writeMeta(metaUrl(SCOPE, { kind: 'installed', name: CURRENT }), String(Date.now()));
}

sw.addEventListener('activate', (event) =>
  event.waitUntil(
    // Pages that weren't controlled (the first visit) start using this worker.
    // Pages of an older build keep their precache (see cleanUp), so nothing changes under them.
    cleanUp()
      .catch((err) => console.warn('Lapwing: could not delete old caches', err))
      .then(() => sw.clients.claim()),
  ),
);

function parseAssets(body: string): string[] {
  try {
    const list: unknown = JSON.parse(body);
    return Array.isArray(list) ? list.filter((a): a is string => typeof a === 'string') : [];
  } catch {
    return [];
  }
}

/** Deletes old precaches that no open page runs. */
async function cleanUp(): Promise<void> {
  const meta = await caches.open(NAMES.meta);
  const installedAt = new Map<string, number>();
  const pages: string[][] = [];
  for (const req of await meta.keys()) {
    const rec = parseMetaUrl(req.url, SCOPE);
    if (!rec) continue;
    const body = (await (await meta.match(req))?.text()) ?? '';
    if (rec.kind === 'installed') installedAt.set(rec.name, Number(body));
    else if (await sw.clients.get(rec.id)) pages.push(parseAssets(body));
    else await meta.delete(req);
  }
  const names = await caches.keys();
  const keep = new Set<string>();
  for (const name of names) {
    if (!name.startsWith(NAMES.precache) || name === CURRENT) continue;
    const cache = await caches.open(name);
    for (const assets of pages) {
      if (!assets.length) continue;
      const hits = await Promise.all(assets.map((url) => cache.match(url, { ignoreVary: true })));
      if (hits.every(Boolean)) {
        keep.add(name);
        break;
      }
    }
  }
  for (const name of cachesToDelete(names, { prefix: NAMES.precache, current: CURRENT, keep, installedAt })) {
    await caches.delete(name);
    await meta.delete(metaUrl(SCOPE, { kind: 'installed', name }));
  }
}

sw.addEventListener('message', (event) => {
  const msg = event.data as { type?: unknown; assets?: unknown } | null;
  if (msg?.type === MSG_SKIP_WAITING) {
    event.waitUntil(sw.skipWaiting());
  } else if (msg?.type === MSG_HELLO && Array.isArray(msg.assets)) {
    const assets = msg.assets.filter((a): a is string => typeof a === 'string');
    const reply: HelloReply = { type: MSG_HELLO, build: BUILD, current: pageIsCurrent(assets, PRECACHE_URLS) };
    event.ports[0]?.postMessage(reply);
    // Remember which build this page runs, so its precache is kept while it is open.
    if (event.source && assets.length) {
      event.waitUntil(writeMeta(metaUrl(SCOPE, { kind: 'page', id: event.source.id }), JSON.stringify(assets)));
    }
  }
});

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  switch (routeRequest(request, SCOPE, PRECACHED)) {
    case 'navigate':
      event.respondWith(navigate(request));
      break;
    case 'precache':
      event.respondWith(fromPrecache(request));
      break;
    case 'share':
      event.respondWith(receiveShare(request));
      break;
    // 'pass': not answered here, the browser fetches it as usual.
  }
});

/** Network first (with the request as is, query string included), else this build's index.html. */
async function navigate(request: Request): Promise<Response> {
  const network = fetch(request).catch(() => undefined);
  const timeout = new Promise<'timeout'>((resolve) => setTimeout(resolve, NAVIGATION_TIMEOUT_MS, 'timeout'));
  const first = await Promise.race([network, timeout]);
  if (first !== 'timeout' && usableNavigation(first)) return first!;
  const cached = await caches.match(INDEX_URL, { cacheName: CURRENT, ignoreVary: true });
  if (cached) return cached;
  return (await network) ?? Response.error();
}

/** This build's precache, then an older one still kept for an open page, then the network. */
async function fromPrecache(request: Request): Promise<Response> {
  // Precache entries are unique URLs: a `Vary` header (e.g. `Vary: Origin` from the host)
  // must not make the page's crossorigin requests miss them offline.
  const own = await caches.match(request, { cacheName: CURRENT, ignoreVary: true });
  if (own) return own;
  for (const name of await caches.keys()) {
    if (!name.startsWith(NAMES.precache) || name === CURRENT) continue;
    const hit = await caches.match(request, { cacheName: name, ignoreVary: true });
    if (hit) return hit;
  }
  return fetch(request);
}

/** Share target: keeps the files for the Analysis screen and sends the app there (303 → GET). */
async function receiveShare(request: Request): Promise<Response> {
  let count = 0;
  try {
    const files = sharedFiles(await request.formData());
    await storeSharedFiles(files, SCOPE);
    count = files.length;
  } catch (err) {
    console.error('Lapwing: could not receive the shared files', err);
  }
  return Response.redirect(new URL(shareRedirect(count), SCOPE).href, 303);
}
