// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory stand-in for the `routes` store (no fake-indexeddb here).
const mem = vi.hoisted(() => ({
  routes: new Map<string, { id: string } & Record<string, unknown>>(),
  failPut: false,
  puts: 0,
  ids: 0,
  /** Writes wait for this (a slow store). */
  gate: Promise.resolve(),
}));

vi.mock('../src/data/db', () => ({
  newId: () => `id${++mem.ids}`,
  get: async (_store: string, id: string) => structuredClone(mem.routes.get(id)),
  getAll: async () => [...mem.routes.values()].map((r) => structuredClone(r)),
  put: async (_store: string, value: { id: string }) => {
    await mem.gate;
    if (mem.failPut) throw new Error('quota');
    mem.puts++;
    mem.routes.set(value.id, structuredClone(value));
  },
  remove: async (_store: string, id: string) => void mem.routes.delete(id),
}));

import {
  buildRoute,
  getOpenRouteId,
  isValidGeometry,
  joinSegments,
  listRoutes,
  migrateLegacyDraft,
  renameRoute,
  routeQualifies,
  routeStats,
} from '../src/data/routes';
import type { SavedRoute, Segment } from '../src/data/types';
import { OpenRoute } from '../src/screens/routes/session';
import type { LngLat } from '../src/types';

const A: LngLat = [-51.93, -23.42];
const B: LngLat = [-51.93, -23.41]; // ~1.1 km north
const C: LngLat = [-51.92, -23.41];
const seg = (from: LngLat, to: LngLat, eles: [number, number] = [550, 560]): Segment => ({
  from,
  to,
  kind: 'routed',
  status: 'ready',
  coords: [
    [from[0], from[1], eles[0]],
    [to[0], to[1], eles[1]],
  ],
});
const DRAFT = { waypoints: [A, B, C], segments: [seg(A, B), seg(B, C, [560, 580])] };

beforeEach(() => {
  mem.routes.clear();
  mem.failPut = false;
  mem.puts = 0;
  mem.gate = Promise.resolve();
  localStorage.clear();
});

describe('route helpers', () => {
  it('joins segments without repeating the shared points', () => {
    expect(joinSegments(DRAFT.segments)).toEqual([
      [A[0], A[1], 550],
      [B[0], B[1], 560],
      [C[0], C[1], 580],
    ]);
  });

  it('stores a route once it has a name or two points', () => {
    expect(routeQualifies('', 0)).toBe(false);
    expect(routeQualifies('  ', 1)).toBe(false);
    expect(routeQualifies('Prova', 0)).toBe(true);
    expect(routeQualifies('', 2)).toBe(true);
  });

  it('checks the waypoint/segment invariant', () => {
    expect(isValidGeometry([], [])).toBe(true);
    expect(isValidGeometry([A], [])).toBe(true);
    expect(isValidGeometry(DRAFT.waypoints, DRAFT.segments)).toBe(true);
    expect(isValidGeometry([A, B], [])).toBe(false);
    expect(isValidGeometry([A, B], [{ coords: 'x' }])).toBe(false);
    expect(isValidGeometry('nope', [])).toBe(false);
  });

  it('builds a record with cached stats and its own copy of the geometry', () => {
    const waypoints = [...DRAFT.waypoints];
    const route = buildRoute({ id: 'r', name: 'Prova', waypoints, segments: DRAFT.segments, createdAt: 1, updatedAt: 2 });
    expect(route.distance).toBeGreaterThan(1500);
    expect(route.elevationGain).toBe(30);
    expect(route).toMatchObject(routeStats(DRAFT.segments));
    waypoints.push(A);
    expect(route.waypoints).toHaveLength(3);
    expect(route.segments[0]).not.toBe(DRAFT.segments[0]);
  });

  it('lists the most recently changed first and renames', async () => {
    mem.routes.set('old', buildRoute({ id: 'old', name: 'Old', waypoints: [], segments: [], createdAt: 1, updatedAt: 10 }) as never);
    mem.routes.set('new', buildRoute({ id: 'new', name: 'New', waypoints: [], segments: [], createdAt: 1, updatedAt: 20 }) as never);
    expect((await listRoutes()).map((r) => r.id)).toEqual(['new', 'old']);
    const renamed = await renameRoute('old', 'Renamed', 15);
    expect(renamed).toMatchObject({ name: 'Renamed', updatedAt: 15 });
    expect((await listRoutes()).map((r) => r.id)).toEqual(['new', 'old']);
    expect(await renameRoute('missing', 'x')).toBeUndefined();
  });
});

describe('migrateLegacyDraft', () => {
  const putDraft = (draft: unknown, name?: string) => {
    localStorage.setItem('lapwing:route', JSON.stringify(draft));
    if (name !== undefined) localStorage.setItem('lapwing:name', JSON.stringify(name));
  };

  it('moves the old draft into a saved route that is open in the editor', async () => {
    putDraft(DRAFT, 'Volta do Ingá');
    const id = await migrateLegacyDraft(localStorage, () => 1000);
    expect(id).toBeTruthy();
    const saved = mem.routes.get(id!) as unknown as SavedRoute;
    expect(saved).toMatchObject({ name: 'Volta do Ingá', waypoints: DRAFT.waypoints, segments: DRAFT.segments, createdAt: 1000, updatedAt: 1000 });
    expect(saved.distance).toBeGreaterThan(1500);
    expect(getOpenRouteId()).toBe(id);
    expect(localStorage.getItem('lapwing:route')).toBeNull();
    expect(localStorage.getItem('lapwing:name')).toBeNull();
    expect(localStorage.getItem('lapwing:route-migration')).toBeNull();
    // Nothing left to move.
    expect(await migrateLegacyDraft(localStorage)).toBeNull();
    expect(mem.routes.size).toBe(1);
  });

  it('keeps the draft when it cannot be stored and reuses the same id next time', async () => {
    putDraft(DRAFT, 'Prova');
    mem.failPut = true;
    expect(await migrateLegacyDraft(localStorage)).toBeNull();
    expect(localStorage.getItem('lapwing:route')).not.toBeNull();
    const picked = localStorage.getItem('lapwing:route-migration');
    expect(picked).toBeTruthy();
    mem.failPut = false;
    expect(await migrateLegacyDraft(localStorage)).toBe(picked);
    expect([...mem.routes.keys()]).toEqual([picked]);
  });

  it('does not make a copy when the keys survived a stored draft (e.g. a crash)', async () => {
    putDraft(DRAFT, 'Prova');
    localStorage.setItem('lapwing:route-migration', 'saved-before');
    mem.routes.set('saved-before', { id: 'saved-before', name: 'Prova, edited since' });
    expect(await migrateLegacyDraft(localStorage)).toBe('saved-before');
    expect(mem.puts).toBe(0);
    expect(mem.routes.get('saved-before')!.name).toBe('Prova, edited since');
    expect(localStorage.getItem('lapwing:route')).toBeNull();
  });

  it('keeps a named draft whose geometry the editor could not open, and drops an empty one', async () => {
    putDraft({ waypoints: [A, B], segments: [] }, 'Só o nome');
    const id = await migrateLegacyDraft(localStorage);
    expect(mem.routes.get(id!)).toMatchObject({ name: 'Só o nome', waypoints: [], segments: [] });

    putDraft({ waypoints: [], segments: [] }, '');
    expect(await migrateLegacyDraft(localStorage)).toBeNull();
    expect(mem.routes.size).toBe(1);
    expect(localStorage.getItem('lapwing:route')).toBeNull();
  });

  it('runs again for a draft brought back by an old backup, without changing the open route', async () => {
    localStorage.setItem('lapwing:route-id', 'current');
    putDraft({ waypoints: [A], segments: [] });
    const id = await migrateLegacyDraft(localStorage);
    expect(mem.routes.get(id!)).toMatchObject({ name: '', waypoints: [A] });
    expect(getOpenRouteId()).toBe('current');
  });

  it('reuses an identical saved route instead of copying it (the same old backup restored twice)', async () => {
    putDraft(DRAFT, 'Volta do Ingá');
    const first = await migrateLegacyDraft(localStorage);
    putDraft(DRAFT, 'Volta do Ingá');
    expect(await migrateLegacyDraft(localStorage)).toBe(first);
    expect(mem.routes.size).toBe(1);
    expect(localStorage.getItem('lapwing:route')).toBeNull();
  });

  it('lets windows opening at once take turns, so the draft is moved once', async () => {
    // A minimal Web Locks stand-in: one holder at a time, in order.
    let tail: Promise<unknown> = Promise.resolve();
    const request = (_name: string, fn: () => Promise<unknown>) => {
      const run = tail.then(fn);
      tail = run.catch(() => {});
      return run;
    };
    vi.stubGlobal('navigator', { ...navigator, locks: { request } });
    try {
      putDraft(DRAFT, 'Volta do Ingá');
      const ids = await Promise.all([migrateLegacyDraft(localStorage), migrateLegacyDraft(localStorage)]);
      expect(mem.routes.size).toBe(1);
      expect(ids.filter(Boolean)).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('OpenRoute', () => {
  const content = (name: string, waypoints: LngLat[], segments: Segment[] = []) => ({ name, waypoints, segments });

  it('is stored only once it qualifies, then on every change', async () => {
    const open = OpenRoute.fresh(100);
    expect(await open.save(content('', [A]), 200)).toBe(false);
    expect(open.saved).toBe(false);
    expect(mem.routes.size).toBe(0);

    expect(await open.save(content('', [A, B], [seg(A, B)]), 300)).toBe(true);
    expect(open.saved).toBe(true);
    expect(getOpenRouteId()).toBe(open.id);
    expect(mem.routes.get(open.id)).toMatchObject({ createdAt: 100, updatedAt: 300, name: '' });

    // Unchanged content is not written again.
    expect(await open.save(content('', [A, B], [seg(A, B)]), 400)).toBe(false);
    expect(await open.save(content(' Prova ', [A, B], [seg(A, B)]), 400)).toBe(true);
    expect(mem.routes.get(open.id)).toMatchObject({ name: 'Prova', updatedAt: 400 });
    expect(mem.puts).toBe(2);
  });

  it('never writes back a route it just opened', async () => {
    const route = buildRoute({ id: 'r', name: 'Prova', ...DRAFT, createdAt: 1, updatedAt: 50 });
    const open = OpenRoute.from(route);
    expect(open).toMatchObject({ id: 'r', saved: true, updatedAt: 50 });
    expect(await open.save(content('Prova', route.waypoints, route.segments))).toBe(false);
    expect(mem.puts).toBe(0);
  });

  it('removes a stored route left without a name and with fewer than 2 points', async () => {
    const open = OpenRoute.fresh();
    await open.save(content('', [A, B], [seg(A, B)]));
    await open.leave(content('', []));
    expect(mem.routes.size).toBe(0);

    const named = OpenRoute.fresh();
    await named.save(content('Prova', []));
    await named.leave(content('Prova', []));
    expect(mem.routes.has(named.id)).toBe(true);
  });

  it('tells when the writes already started have landed, even when leaving has nothing new to write', async () => {
    const open = OpenRoute.fresh();
    let land!: () => void;
    mem.gate = new Promise<void>((resolve) => (land = resolve));
    const saving = open.save(content('Prova', [A, B], [seg(A, B)]));
    // The same content: nothing to write, but the save above is still on its way.
    await open.leave(content('Prova', [A, B], [seg(A, B)]));
    let settled = false;
    const done = open.settled().then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);
    land();
    await done;
    expect(mem.routes.get(open.id)).toMatchObject({ name: 'Prova' });
    expect(await saving).toBe(true);
  });

  it('tries again after a failed write', async () => {
    const open = OpenRoute.fresh();
    mem.failPut = true;
    await expect(open.save(content('Prova', []))).rejects.toThrow('quota');
    expect(open.saved).toBe(false);
    mem.failPut = false;
    expect(await open.save(content('Prova', []))).toBe(true);
  });
});
