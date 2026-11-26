/**
 * Activity files handed to the app by the system: shared from another app
 * (Android share sheet → the service worker's share target) or opened with
 * the installed app on a desktop (`launchQueue`). The Analysis screen takes
 * them and runs the normal import.
 *
 * Shared files wait in the Cache API (`cacheNames(scope).shared`), written by
 * the service worker and read here; not in the app's `lapwing` database.
 */
import { cacheNames } from './sw-core';

const NAME_HEADER = 'x-lapwing-name';
const MODIFIED_HEADER = 'x-lapwing-modified';

/** The app's base URL (the service worker's scope). */
export const appScope = (): string => new URL(import.meta.env.BASE_URL, location.href).href;

/** Stores shared files until the page takes them (used by the service worker). */
export async function storeSharedFiles(files: readonly File[], scope: string): Promise<void> {
  if (!files.length) return;
  const cache = await caches.open(cacheNames(scope).shared);
  const batch = Date.now().toString(36);
  await Promise.all(
    files.map((file, i) =>
      cache.put(
        new URL(`__lapwing/shared/${batch}-${i}`, scope).href,
        new Response(file, {
          headers: {
            'content-type': file.type || 'application/octet-stream',
            [NAME_HEADER]: encodeURIComponent(file.name || `shared-${i + 1}`),
            [MODIFIED_HEADER]: String(file.lastModified || Date.now()),
          },
        }),
      ),
    ),
  );
}

/** Files opened with the app (desktop "Open with"), kept in memory for the Analysis screen. */
const launched: File[] = [];
const listeners = new Set<() => void>();

/**
 * Hands files opened with the app to the Analysis screen: to the open one,
 * or by going there (`#/activity?shared=1`).
 */
export function addLaunchedFiles(files: readonly File[]): void {
  if (!files.length) return;
  launched.push(...files);
  if (listeners.size) listeners.forEach((fn) => fn());
  else location.hash = '#/activity?shared=1';
}

/** Runs `fn` when files are opened with the app while the Analysis screen is open. Returns a function that stops it. */
export function onLaunchedFiles(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export interface PendingShare {
  files: File[];
  /** Forgets the files (call when the import is over, whatever its outcome). */
  clear: () => Promise<void>;
}

/** Whether the URL says files were just shared to the app (`#/activity?shared=…`). */
export const isShareLaunch = (hash = location.hash): boolean =>
  new URLSearchParams(hash.split('?')[1] ?? '').has('shared');

/** Removes `?shared=…` from the address, so reloading the page doesn't look for them again. */
export function dropShareFlag(): void {
  try {
    history.replaceState(history.state, '', '#/activity');
  } catch {
    // Not important if this fails.
  }
}

/** The files waiting for an import: opened with the app, then shared through the service worker. */
export async function takeSharedFiles(scope = appScope()): Promise<PendingShare> {
  const files = launched.splice(0);
  const none: PendingShare = { files, clear: async () => {} };
  if (typeof caches === 'undefined') return none; // No Cache API (plain http, tests): nothing was shared.
  try {
    const name = cacheNames(scope).shared;
    if (!(await caches.has(name))) return none;
    const cache = await caches.open(name);
    const keys = await cache.keys();
    for (const key of keys) {
      const res = await cache.match(key);
      if (!res) continue;
      const fileName = decodeURIComponent(res.headers.get(NAME_HEADER) ?? '') || 'shared';
      files.push(
        new File([await res.blob()], fileName, {
          type: res.headers.get('content-type') ?? '',
          lastModified: Number(res.headers.get(MODIFIED_HEADER)) || Date.now(),
        }),
      );
    }
    return {
      files,
      clear: async () => {
        await Promise.all(keys.map((key) => cache.delete(key)));
      },
    };
  } catch (err) {
    console.warn('Could not read the shared files:', err);
    return none;
  }
}
