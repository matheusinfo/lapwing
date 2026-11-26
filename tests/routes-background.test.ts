// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedRoute, Segment } from '../src/data/types';
import type { LngLat } from '../src/types';

// In-memory `routes` store; `writeIfUnchanged` compares records like the real one.
const mem = vi.hoisted(() => ({
  routes: new Map<string, { id: string } & Record<string, unknown>>(),
  puts: 0,
}));

vi.mock('../src/data/db', async () => {
  const { sameRecord } = await import('../src/data/same-record');
  return {
    newId: () => 'unused',
    get: async (_store: string, id: string) => structuredClone(mem.routes.get(id)),
    getAll: async () => [...mem.routes.values()].map((r) => structuredClone(r)),
    put: async (_store: string, value: { id: string }) => {
      mem.puts++;
      mem.routes.set(value.id, structuredClone(value));
    },
    remove: async (_store: string, id: string) => void mem.routes.delete(id),
    writeIfUnchanged: async (_store: string, expected: Map<string, unknown>, values: { id: string }[]) => {
      for (const [id, record] of expected) if (!sameRecord(mem.routes.get(id), record)) return false;
      for (const value of values) {
        mem.puts++;
        mem.routes.set(value.id, structuredClone(value));
      }
      return true;
    },
  };
});

const { buildRoute, listRoutes, renameRoute } = await import('../src/data/routes');
const { cancelFinishing, finishRouting, resumeFinishing } = await import('../src/screens/routes/background');

// BRouter, answered by hand: each request waits until the test resolves or fails it.
interface Call {
  url: string;
  signal?: AbortSignal;
  answer: (coords: number[][]) => void;
  fail: () => void;
}
let calls: Call[] = [];
beforeEach(() => {
  mem.routes.clear();
  mem.puts = 0;
  sessionStorage.clear();
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (url: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          calls.push({
            url,
            signal: init?.signal ?? undefined,
            answer: (coords) => resolve(new Response(JSON.stringify({ features: [{ geometry: { coordinates: coords } }] }))),
            fail: () => resolve(new Response('boom', { status: 500 })),
          });
        }),
    ),
  );
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// BRouter answers are cached per pair of points for the page's life: every test uses its own places.
let lat = 0;
/** Two points ~222 m apart, never used before. */
function place(): [LngLat, LngLat] {
  lat += 0.01;
  return [
    [0, lat],
    [0, lat + 0.002],
  ];
}
/** A path that goes around (three times the straight line), so the editor keeps it. */
const detour = (a: LngLat, b: LngLat) => [
  [a[0], a[1], 10],
  [a[0] + 0.002, a[1], 12],
  [b[0] + 0.002, b[1], 14],
  [b[0], b[1], 11],
];
const pending = (from: LngLat, to: LngLat): Segment => ({ from, to, kind: 'routed', status: 'pending', coords: [from, to] });

function store(id: string, waypoints: LngLat[], segments: Segment[], updatedAt: number, name = 'Volta'): SavedRoute {
  const route = buildRoute({ id, name, waypoints, segments, createdAt: 1, updatedAt });
  mem.routes.set(id, structuredClone(route) as never);
  return route;
}
const record = (id: string) => mem.routes.get(id) as unknown as SavedRoute | undefined;
/** Waits for the next request to BRouter (number `n`, from 1). */
const request = async (n: number) => {
  await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(n));
  return calls[n - 1];
};
const jobs = () => sessionStorage.getItem('lapwing:route-jobs');

describe('routing finished in the background', () => {
  it('writes the paths into the record, keeping its place and date in My routes', async () => {
    const [a, b] = place();
    store('left', [a, b], [pending(a, b)], 100);
    const [c, d] = place();
    store('newer', [c, d], [{ ...pending(c, d), status: 'ready' }], 200);

    const job = finishRouting('left');
    expect(jobs()).toBe('["left"]');
    (await request(1)).answer(detour(a, b));
    expect(await job).toBe(true);

    const left = record('left')!;
    expect(left.segments[0].status).toBe('ready');
    expect(left.segments[0].coords).toHaveLength(4);
    // The cached stats follow the path (the list showed the straight line's).
    expect(left.distance).toBeGreaterThan(600);
    expect(left.elevationGain).toBe(4);
    expect(left).toMatchObject({ name: 'Volta', createdAt: 1, updatedAt: 101 });
    expect((await listRoutes()).map((r) => r.id)).toEqual(['newer', 'left']);
    expect(jobs()).toBeNull();
  });

  it('routes every pending segment, more than the 4 requests at a time', async () => {
    const points: LngLat[] = [];
    for (let i = 0; i < 4; i++) points.push(...place());
    const segments = points.slice(1).map((p, i) => pending(points[i], p));
    store('long', points, segments, 100);

    const job = finishRouting('long');
    await vi.waitFor(() => expect(calls).toHaveLength(4));
    for (let n = 1; n <= segments.length; n++) {
      const call = await request(n);
      const [from, to] = new URL(call.url).searchParams.get('lonlats')!.split('|').map((p) => p.split(',').map(Number) as LngLat);
      call.answer(detour(from, to));
    }
    expect(await job).toBe(true);
    expect(record('long')!.segments.map((s) => s.status)).toEqual(Array(7).fill('ready'));
  });

  it('never overwrites an edit made meanwhile', async () => {
    const [a, b] = place();
    store('r', [a, b], [pending(a, b)], 100);
    const job = finishRouting('r');
    const call = await request(1);
    // Another tab added a point (still routing there too).
    const edit = store('r', [a, b, a], [pending(a, b), pending(b, a)], 150);
    call.answer(detour(a, b));
    expect(await job).toBe(false);
    expect(record('r')).toEqual(edit);
  });

  it('keeps a rename made meanwhile', async () => {
    const [a, b] = place();
    store('r', [a, b], [pending(a, b)], 100);
    const job = finishRouting('r');
    const call = await request(1);
    const renamed = await renameRoute('r', 'Longão', 300);
    call.answer(detour(a, b));
    expect(await job).toBe(true);
    expect(record('r')).toMatchObject({ name: 'Longão', updatedAt: renamed!.updatedAt + 1 });
    expect(record('r')!.segments[0].status).toBe('ready');
  });

  it('does not bring back a route deleted meanwhile', async () => {
    const [a, b] = place();
    store('r', [a, b], [pending(a, b)], 100);
    const job = finishRouting('r');
    const call = await request(1);
    mem.routes.delete('r');
    call.answer(detour(a, b));
    expect(await job).toBe(false);
    expect(mem.routes.has('r')).toBe(false);
  });

  it('leaves a segment pending when BRouter fails, so opening the route tries again', async () => {
    const [a, b] = place();
    const [, c] = place();
    store('r', [a, b, c], [pending(a, b), pending(b, c)], 100);
    const job = finishRouting('r');
    (await request(1)).fail();
    (await request(2)).answer(detour(b, c));
    expect(await job).toBe(true);
    const r = record('r')!;
    expect(r.segments.map((s) => s.status)).toEqual(['pending', 'ready']);
    expect(r.segments[0].coords).toEqual([a, b]);

    // Nothing found at all: nothing is written.
    const [d, e] = place();
    store('s', [d, e], [pending(d, e)], 100);
    const before = mem.puts;
    const second = finishRouting('s');
    (await request(3)).fail();
    expect(await second).toBe(false);
    expect(mem.puts).toBe(before);
    expect(record('s')!.segments[0].status).toBe('pending');
    // A reload makes requests fail too: the job is forgotten only once the page has lived on.
    expect(jobs()).toBe('["s"]');
    await vi.waitFor(() => expect(jobs()).toBeNull(), { timeout: 2000 });
  });

  it('stops when the route is opened in the editor', async () => {
    const [a, b] = place();
    const stored = store('r', [a, b], [pending(a, b)], 100);
    const job = finishRouting('r');
    const call = await request(1);
    cancelFinishing('r');
    expect(call.signal?.aborted).toBe(true);
    expect(await job).toBe(false);
    expect(record('r')).toEqual(stored);
    expect(jobs()).toBeNull();
  });

  it('starts only after the left route has been written', async () => {
    const [a, b] = place();
    let written!: () => void;
    const after = new Promise<void>((resolve) => (written = resolve));
    const job = finishRouting('r', after);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(0);
    store('r', [a, b], [pending(a, b)], 100);
    written();
    (await request(1)).answer(detour(a, b));
    expect(await job).toBe(true);
    expect(record('r')!.segments[0].status).toBe('ready');
  });

  it('resumes the jobs a reload stopped, except for the route open in the editor', async () => {
    const [a, b] = place();
    store('x', [a, b], [pending(a, b)], 100);
    const [c, d] = place();
    store('open', [c, d], [pending(c, d)], 100);
    sessionStorage.setItem('lapwing:route-jobs', JSON.stringify(['x', 'open']));

    resumeFinishing('open');
    expect(jobs()).toBe('["x"]');
    (await request(1)).answer(detour(a, b));
    await vi.waitFor(() => expect(record('x')!.segments[0].status).toBe('ready'));
    await vi.waitFor(() => expect(jobs()).toBeNull());
    expect(calls).toHaveLength(1);
    expect(record('open')!.segments[0].status).toBe('pending');
  });
});
