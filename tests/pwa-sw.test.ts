import { describe, expect, it } from 'vitest';
import {
  cacheNames,
  cachesToDelete,
  indexAssets,
  metaUrl,
  pageIsCurrent,
  parseMetaUrl,
  precacheEntries,
  routeRequest,
  shareRedirect,
  sharedFiles,
  usableNavigation,
  type RequestFacts,
} from '../src/pwa/sw-core';

const ROOT = 'https://run.example/';
const SUB = 'https://run.example/lapwing/';
const PRECACHED = new Set(['index.html', 'manifest.webmanifest', 'icons/icon-192.png', 'assets/index-abc.js']);

const get = (url: string, mode = 'cors'): RequestFacts => ({ url, method: 'GET', mode });
const nav = (url: string): RequestFacts => ({ url, method: 'GET', mode: 'navigate' });

describe('routeRequest', () => {
  it.each([ROOT, SUB])('handles the app under %s', (scope) => {
    const at = (path: string) => new URL(path, scope).href;
    expect(routeRequest(nav(at('')), scope, PRECACHED)).toBe('navigate');
    expect(routeRequest(nav(at('index.html')), scope, PRECACHED)).toBe('navigate');
    // Strava's sign-in comes back with a query string; the share target sends to a hash.
    expect(routeRequest(nav(at('?state=abc&code=123')), scope, PRECACHED)).toBe('navigate');
    expect(routeRequest(nav(at('#/activity?shared=1')), scope, PRECACHED)).toBe('navigate');
    expect(routeRequest(get(at('assets/index-abc.js')), scope, PRECACHED)).toBe('precache');
    // A chunk of a newer build than this worker's: still cache first (then the network).
    expect(routeRequest(get(at('assets/today-new.js')), scope, PRECACHED)).toBe('precache');
    expect(routeRequest(get(at('assets/maplibre-gl-worker-x.mjs')), scope, PRECACHED)).toBe('precache');
    expect(routeRequest(get(at('manifest.webmanifest')), scope, PRECACHED)).toBe('precache');
    expect(routeRequest(get(at('icons/icon-192.png')), scope, PRECACHED)).toBe('precache');
    expect(routeRequest({ url: at('share-target'), method: 'POST', mode: 'navigate' }, scope, PRECACHED)).toBe('share');
  });

  it.each([ROOT, SUB])('passes through what is not the app under %s', (scope) => {
    const at = (path: string) => new URL(path, scope).href;
    // Sync server at the domain root, coach server relative to the page (both shapes, both bases).
    expect(routeRequest(get('https://run.example/api/sync/status'), scope, PRECACHED)).toBe('pass');
    expect(routeRequest({ url: 'https://run.example/api/sync/push', method: 'POST', mode: 'cors' }, scope, PRECACHED)).toBe('pass');
    expect(routeRequest(get(at('api/coach/status')), scope, PRECACHED)).toBe('pass');
    expect(routeRequest({ url: at('api/coach/chat'), method: 'POST', mode: 'cors' }, scope, PRECACHED)).toBe('pass');
    expect(routeRequest(nav(at('api/coach/status')), scope, PRECACHED)).toBe('pass');
    // Other origins: map tiles, BRouter, Strava.
    expect(routeRequest(get('https://tiles.openfreemap.org/styles/liberty'), scope, PRECACHED)).toBe('pass');
    expect(routeRequest(get('https://brouter.de/brouter?lonlats=1,2|3,4'), scope, PRECACHED)).toBe('pass');
    expect(routeRequest(nav('https://www.strava.com/oauth/authorize'), scope, PRECACHED)).toBe('pass');
    // Other methods, other paths, the worker itself, index.html fetched by script.
    expect(routeRequest({ url: at('assets/index-abc.js'), method: 'HEAD', mode: 'cors' }, scope, PRECACHED)).toBe('pass');
    expect(routeRequest({ url: at(''), method: 'POST', mode: 'navigate' }, scope, PRECACHED)).toBe('pass');
    expect(routeRequest(get(at('sw.js')), scope, PRECACHED)).toBe('pass');
    expect(routeRequest(nav(at('docs/whatever')), scope, PRECACHED)).toBe('pass');
    expect(routeRequest(get(at('index.html')), scope, PRECACHED)).toBe('pass');
  });

  it('ignores requests outside a sub-path scope', () => {
    expect(routeRequest(nav('https://run.example/'), SUB, PRECACHED)).toBe('pass');
    expect(routeRequest(get('https://run.example/assets/index-abc.js'), SUB, PRECACHED)).toBe('pass');
    expect(routeRequest({ url: 'https://run.example/share-target', method: 'POST', mode: 'navigate' }, SUB, PRECACHED)).toBe('pass');
  });
});

describe('usableNavigation', () => {
  it('falls back to the cached app offline or when the server has no page', () => {
    expect(usableNavigation({ ok: true, type: 'basic' })).toBe(true);
    expect(usableNavigation({ ok: false, type: 'opaqueredirect' })).toBe(true);
    expect(usableNavigation({ ok: false, type: 'basic' })).toBe(false); // 404 while a deploy empties dist/, 502…
    expect(usableNavigation(undefined)).toBe(false); // offline
  });
});

describe('cache names and bookkeeping', () => {
  it('separates copies of the app on one domain', () => {
    expect(cacheNames(ROOT)).toEqual({ precache: 'lapwing-precache:/:', meta: 'lapwing-meta:/', shared: 'lapwing-shared:/' });
    expect(cacheNames(SUB).precache).toBe('lapwing-precache:/lapwing/:');
  });

  it('round-trips meta entries', () => {
    const installed = { kind: 'installed', name: 'lapwing-precache:/lapwing/:abc' } as const;
    const page = { kind: 'page', id: '7f1c-ab/cd' } as const;
    expect(parseMetaUrl(metaUrl(SUB, installed), SUB)).toEqual(installed);
    expect(parseMetaUrl(metaUrl(SUB, page), SUB)).toEqual(page);
    expect(metaUrl(SUB, page).startsWith(SUB)).toBe(true);
    expect(parseMetaUrl('https://run.example/lapwing/__lapwing/shared/x-0', SUB)).toBeUndefined();
    expect(parseMetaUrl(metaUrl(ROOT, page), SUB)).toBeUndefined();
  });
});

describe('cachesToDelete', () => {
  const P = 'lapwing-precache:/:';
  const names = [`${P}old`, `${P}open`, `${P}cur`, `${P}newer`, 'lapwing-shared:/', 'lapwing-meta:/', 'lapwing-precache:/other/:x', 'other-app'];
  const installedAt = new Map([
    [`${P}old`, 1],
    [`${P}open`, 2],
    [`${P}cur`, 3],
    [`${P}newer`, 4],
  ]);

  it('keeps the current build, builds still open in a page and newer installs', () => {
    expect(cachesToDelete(names, { prefix: P, current: `${P}cur`, keep: new Set([`${P}open`]), installedAt })).toEqual([`${P}old`]);
  });

  it('never touches shared files, bookkeeping, another base path or other caches', () => {
    const all = cachesToDelete(names, { prefix: P, current: `${P}newer`, keep: new Set(), installedAt });
    expect(all).toEqual([`${P}old`, `${P}open`, `${P}cur`]);
  });

  it('treats caches without an install time as old', () => {
    expect(cachesToDelete([`${P}a`, `${P}b`], { prefix: P, current: `${P}b`, keep: new Set(), installedAt: new Map() })).toEqual([`${P}a`]);
  });
});

describe('page builds', () => {
  const precache = new Set(['https://run.example/assets/index-abc.js', 'https://run.example/assets/index-def.css']);

  it('matches a page whose scripts and styles are all in the precache', () => {
    expect(pageIsCurrent(['https://run.example/assets/index-abc.js', 'https://run.example/assets/index-def.css'], precache)).toBe(true);
    expect(pageIsCurrent(['https://run.example/assets/index-abc.js', 'https://run.example/assets/index-new.css'], precache)).toBe(false);
    expect(pageIsCurrent([], precache)).toBe(false);
  });

  it('finds the assets of an index.html, relative to the base', () => {
    const html = `<link rel="icon" href="data:image/svg+xml,<svg/>"><link rel="manifest" href="/lapwing/manifest.webmanifest">
      <script type="module" crossorigin src="/lapwing/assets/index-abc.js"></script>
      <link rel="stylesheet" crossorigin href="/lapwing/assets/index-def.css"><a href="#/today">`;
    expect(indexAssets(html, SUB)).toEqual([
      'https://run.example/lapwing/assets/index-abc.js',
      'https://run.example/lapwing/assets/index-def.css',
    ]);
  });
});

describe('precacheEntries', () => {
  it('lists every file of the build but the worker, sorted, with forward slashes', () => {
    expect(
      precacheEntries(['sw.js', 'index.html', 'assets\\b.js', './assets/a.css', 'icons/icon-192.png', 'assets/a.js.map', '.DS_Store', 'manifest.webmanifest']),
    ).toEqual(['assets/a.css', 'assets/b.js', 'icons/icon-192.png', 'index.html', 'manifest.webmanifest']);
  });
});

describe('share target', () => {
  it('keeps only the files of the form', () => {
    const form = new FormData();
    form.append('files', new File(['<gpx/>'], 'run.gpx', { type: 'application/gpx+xml' }));
    form.append('files', new File([new Uint8Array([1, 2, 3])], '1234567', { type: 'application/octet-stream' }));
    form.append('files', new File([], 'empty.fit'));
    form.append('title', 'Morning run');
    const files = sharedFiles(form);
    expect(files.map((f) => f.name)).toEqual(['run.gpx', '1234567']);
    expect(sharedFiles(new FormData())).toEqual([]);
  });

  it('sends the app to the Analysis screen, relative to the base', () => {
    expect(new URL(shareRedirect(2), SUB).href).toBe('https://run.example/lapwing/#/activity?shared=1');
    expect(new URL(shareRedirect(0), ROOT).href).toBe('https://run.example/#/activity?shared=0');
  });
});
