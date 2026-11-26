/**
 * Saved routes: the route editor's library, in the `routes` store (so they
 * are in backups and reach other devices through sync).
 *
 * Save model (the editor in screens/routes follows it):
 * - a route is stored once it has a name or at least 2 waypoints
 *   (`routeQualifies`); after that every edit is saved to the same record;
 * - the route open in the editor is remembered per device in
 *   `lapwing:route-id` (the coach's `get_current_route` reads it too).
 *
 * Before saved routes, the editor kept one draft in localStorage
 * (`lapwing:route` + `lapwing:name`); `migrateLegacyDraft` turns it into a
 * saved route.
 */
import { get, getAll, newId, put, remove, writeIfUnchanged } from './db';
import type { SavedRoute, Segment } from './types';
import { elevationGainLoss, trackDistance } from '../geo';
import type { Coord, LngLat } from '../types';

const STORE = 'routes';
/** Id of the route open in the editor on this device. */
export const OPEN_ROUTE_KEY = 'lapwing:route-id';
/** The single draft kept before saved routes existed: `{ waypoints, segments }` and its name (JSON string). */
export const LEGACY_ROUTE_KEY = 'lapwing:route';
export const LEGACY_NAME_KEY = 'lapwing:name';
/** Id picked for the draft being moved, so a retry after a crash reuses it instead of making a copy. */
const MIGRATION_ID_KEY = 'lapwing:route-migration';

// ---- Pure helpers ----

/** The whole route as one list of points, without repeated points at the joins. */
export function joinSegments(segments: { coords: Coord[] }[]): Coord[] {
  const out: Coord[] = [];
  for (const seg of segments) {
    for (const c of seg.coords) {
      const last = out[out.length - 1];
      if (last && last[0] === c[0] && last[1] === c[1]) continue;
      out.push(c);
    }
  }
  return out;
}

/** Whether a route is worth keeping in the store: it has a name or at least 2 waypoints. */
export const routeQualifies = (name: string, waypointCount: number): boolean =>
  name.trim() !== '' || waypointCount >= 2;

const isLngLat = (p: unknown): p is LngLat =>
  Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Checks the editor's invariant: `segments[i]` connects `waypoints[i]` and `waypoints[i + 1]`. */
export function isValidGeometry(waypoints: unknown, segments: unknown): waypoints is LngLat[] {
  if (!Array.isArray(waypoints) || !Array.isArray(segments) || !waypoints.every(isLngLat)) return false;
  if (segments.length !== Math.max(0, waypoints.length - 1)) return false;
  return segments.every(
    (s) => typeof s === 'object' && s !== null && Array.isArray((s as Segment).coords) && isLngLat((s as Segment).from) && isLngLat((s as Segment).to),
  );
}

/** A stored record the editor can open. */
export const isValidRoute = (r: unknown): r is SavedRoute =>
  typeof r === 'object' && r !== null && typeof (r as SavedRoute).id === 'string' &&
  isValidGeometry((r as SavedRoute).waypoints, (r as SavedRoute).segments);

/** Distance (m) and climb (m) of the segments, as cached in a SavedRoute. */
export function routeStats(segments: Segment[]): { distance: number; elevationGain: number } {
  const track = joinSegments(segments);
  return { distance: trackDistance(track), elevationGain: elevationGainLoss(track).gain };
}

/** A record ready to store. The geometry is copied, so later edits in the editor don't leak into it. */
export function buildRoute(fields: {
  id: string;
  name: string;
  waypoints: LngLat[];
  segments: Segment[];
  createdAt: number;
  updatedAt: number;
}): SavedRoute {
  const { waypoints, segments } = structuredClone({ waypoints: fields.waypoints, segments: fields.segments });
  return {
    id: fields.id,
    name: fields.name,
    waypoints,
    segments,
    ...routeStats(segments),
    createdAt: fields.createdAt,
    updatedAt: fields.updatedAt,
  };
}

// ---- Store access ----

/** Every saved route, most recently changed first. */
export async function listRoutes(): Promise<SavedRoute[]> {
  const all = await getAll<SavedRoute>(STORE);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export const getRoute = (id: string) => get<SavedRoute>(STORE, id);
export const saveRoute = (route: SavedRoute) => put(STORE, route);
export const deleteRoute = (id: string) => remove(STORE, id);

/**
 * Writes `next` only while the stored record is still exactly `expected`
 * (both checked and written in one transaction, see `writeIfUnchanged`), so
 * a change saved meanwhile (here, in another tab or by sync) is never
 * overwritten and a deleted route never comes back. Returns whether it wrote.
 */
export const replaceRoute = (expected: SavedRoute, next: SavedRoute): Promise<boolean> =>
  writeIfUnchanged(STORE, new Map([[expected.id, expected]]), [next]);

/** Renames a saved route. Returns the new record, or undefined when it doesn't exist. */
export async function renameRoute(id: string, name: string, now = Date.now()): Promise<SavedRoute | undefined> {
  const route = await getRoute(id);
  if (!route) return undefined;
  const next = { ...route, name, updatedAt: Math.max(now, route.updatedAt + 1) };
  await saveRoute(next);
  return next;
}

// ---- The route open in the editor (per device) ----

function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function getOpenRouteId(storage: Storage | null = defaultStorage()): string | null {
  try {
    return storage?.getItem(OPEN_ROUTE_KEY) || null;
  } catch {
    return null;
  }
}

export function setOpenRouteId(id: string | null, storage: Storage | null = defaultStorage()): void {
  try {
    if (id) storage?.setItem(OPEN_ROUTE_KEY, id);
    else storage?.removeItem(OPEN_ROUTE_KEY);
  } catch {
    // Not important: the editor then opens an empty route next time.
  }
}

// ---- Migration of the old single draft ----

/**
 * Moves the old localStorage draft (`lapwing:route` + `lapwing:name`) into the
 * `routes` store and stops using those keys. Runs whenever the keys exist, so
 * a draft that comes back with an old backup is moved too. A draft that can't
 * be stored stays where it is (tried again next time); an empty one (no name,
 * no waypoints) or one the editor couldn't open anyway is just removed.
 * Returns the saved route's id, or null when there was nothing to move.
 *
 * Windows opening at the same moment take turns (Web Locks), and a draft
 * identical to a saved route (e.g. the same old backup restored twice) reuses
 * that route instead of making a copy.
 */
export async function migrateLegacyDraft(
  storage: Storage | null = defaultStorage(),
  now: () => number = Date.now,
): Promise<string | null> {
  if (!storage) return null;
  try {
    if (storage.getItem(LEGACY_ROUTE_KEY) === null && storage.getItem(LEGACY_NAME_KEY) === null) return null;
  } catch {
    return null;
  }
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks?.request) return migrateDraft(storage, now);
  return locks.request('lapwing:route-migration', () => migrateDraft(storage, now));
}

/** Same JSON: the same name and geometry. */
const sameRoute = (r: SavedRoute, name: string, waypoints: LngLat[], segments: Segment[]) =>
  r.name === name &&
  JSON.stringify(r.waypoints) === JSON.stringify(waypoints) &&
  JSON.stringify(r.segments) === JSON.stringify(segments);

async function migrateDraft(storage: Storage, now: () => number): Promise<string | null> {
  let rawRoute: string | null;
  let rawName: string | null;
  try {
    rawRoute = storage.getItem(LEGACY_ROUTE_KEY);
    rawName = storage.getItem(LEGACY_NAME_KEY);
  } catch {
    return null;
  }
  if (rawRoute === null && rawName === null) return null;

  const parse = (raw: string | null): unknown => {
    try {
      return raw === null ? null : JSON.parse(raw);
    } catch {
      return null;
    }
  };
  const draft = parse(rawRoute) as { waypoints?: unknown; segments?: unknown } | null;
  const parsedName = parse(rawName);
  const name = typeof parsedName === 'string' ? parsedName.trim() : '';
  // The old editor ignored a draft that broke the invariant; so does this.
  const geometry =
    draft && isValidGeometry(draft.waypoints, draft.segments)
      ? { waypoints: draft.waypoints as LngLat[], segments: draft.segments as Segment[] }
      : { waypoints: [], segments: [] };

  const forget = () => {
    try {
      storage.removeItem(LEGACY_ROUTE_KEY);
      storage.removeItem(LEGACY_NAME_KEY);
      storage.removeItem(MIGRATION_ID_KEY);
    } catch {
      // Removed next time.
    }
  };
  if (!name && !geometry.waypoints.length) {
    forget();
    return null;
  }

  let id: string;
  try {
    const twin = (await listRoutes()).find((r) => sameRoute(r, name, geometry.waypoints, geometry.segments));
    if (twin) {
      if (!getOpenRouteId(storage)) setOpenRouteId(twin.id, storage);
      forget();
      return twin.id;
    }
  } catch {
    // Can't read the saved routes: go on, the id below still avoids copies on retries.
  }
  try {
    id = storage.getItem(MIGRATION_ID_KEY) || newId();
    storage.setItem(MIGRATION_ID_KEY, id);
  } catch {
    return null;
  }
  try {
    if (!(await getRoute(id))) {
      const time = now();
      await saveRoute(buildRoute({ id, name, ...geometry, createdAt: time, updatedAt: time }));
    }
  } catch (err) {
    console.warn('Could not move the route draft to saved routes:', err);
    return null;
  }
  // The draft was the route open in the editor.
  if (!getOpenRouteId(storage)) setOpenRouteId(id, storage);
  forget();
  return id;
}
