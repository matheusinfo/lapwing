// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RouteState } from '../src/screens/routes/route/state';
import type { SavedRoute, Segment } from '../src/data/types';
import type { LngLat } from '../src/types';

const mem = vi.hoisted(() => ({
  routes: new Map<string, Record<string, unknown> & { id: string }>(),
  listeners: new Set<(store: string) => void>(),
  ids: 0,
  state: null as RouteState | null,
  maps: [] as { remove: ReturnType<typeof vi.fn>; fitBounds: ReturnType<typeof vi.fn> }[],
}));

vi.mock('../src/data/db', () => {
  const notify = () => mem.listeners.forEach((fn) => fn('routes'));
  return {
    newId: () => `new${++mem.ids}`,
    get: async (_s: string, id: string) => structuredClone(mem.routes.get(id)),
    getAll: async () => [...mem.routes.values()].map((r) => structuredClone(r)),
    put: async (_s: string, value: { id: string }) => {
      mem.routes.set(value.id, structuredClone(value) as never);
      notify();
    },
    remove: async (_s: string, id: string) => {
      mem.routes.delete(id);
      notify();
    },
    onDataChange: (fn: (store: string) => void) => {
      mem.listeners.add(fn);
      return () => mem.listeners.delete(fn);
    },
  };
});

// No MapLibre, BRouter or Chart.js in these tests: the editor's state is driven directly.
vi.mock('../src/screens/routes/map', () => ({
  createRouteMap: () => {
    const map = { remove: vi.fn(), fitBounds: vi.fn() };
    mem.maps.push(map);
    return { map, ready: Promise.resolve() };
  },
}));
vi.mock('../src/screens/routes/route/editor', () => ({
  RouteEditor: class {
    constructor(_map: unknown, state: RouteState) {
      mem.state = state;
    }
    render() {}
    isLoop() {
      return false;
    }
    reverse() {}
    closeLoop() {}
    clear() {}
  },
}));
vi.mock('../src/screens/routes/route/router', () => ({
  RoutingQueue: class {
    busy = false;
    sync() {}
    cancel() {}
  },
}));
// Routing in the background has its own tests (routes-background.test.ts): here, only when it starts.
vi.mock('../src/screens/routes/background', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/screens/routes/background')>()),
  finishRouting: vi.fn(async () => false),
  cancelFinishing: vi.fn(),
  resumeFinishing: vi.fn(),
}));
vi.mock('../src/screens/routes/profile-panel', () => ({
  createProfilePanel: () => ({ update() {}, destroy() {} }),
}));
vi.mock('../src/ui/toast', () => ({ showToast: vi.fn() }));

const { mount } = await import('../src/screens/routes');
const { buildRoute } = await import('../src/data/routes');
const { showToast } = await import('../src/ui/toast');
const background = await import('../src/screens/routes/background');
const { answerConfirm } = await import('./helpers/confirm');

const A: LngLat = [-51.93, -23.42];
const B: LngLat = [-51.93, -23.41];
const C: LngLat = [-51.92, -23.41];
const seg = (from: LngLat, to: LngLat): Segment => ({
  from,
  to,
  kind: 'routed',
  status: 'ready',
  coords: [
    [from[0], from[1], 550],
    [to[0], to[1], 560],
  ],
});
/** A segment still waiting for BRouter: a straight placeholder. */
const pendingSeg = (from: LngLat, to: LngLat): Segment => ({ from, to, kind: 'routed', status: 'pending', coords: [from, to] });
const stored = (id: string, name: string, updatedAt: number, waypoints: LngLat[] = [A, B]): SavedRoute =>
  buildRoute({
    id,
    name,
    waypoints,
    segments: waypoints.slice(1).map((p, i) => seg(waypoints[i], p)),
    createdAt: 1,
    updatedAt,
  });

const record = (id: string) => mem.routes.get(id) as unknown as SavedRoute | undefined;
const nameInput = () => document.querySelector<HTMLInputElement>('#route-name')!;
const state = () => mem.state!;
const draw = (...points: LngLat[]) =>
  state().change(() => {
    for (const p of points) {
      const last = state().waypoints[state().waypoints.length - 1];
      if (last) state().segments.push(seg(last, p));
      state().waypoints.push(p);
    }
  });
const items = () => [...document.querySelectorAll<HTMLElement>('.rm-lib-item')];
const itemNamed = (name: string) => items().find((li) => li.querySelector('.rm-lib-name')?.textContent === name)!;

let root: HTMLElement;
let unmount: (() => void) | void;
function start(hash = '#/routes') {
  history.replaceState(null, '', hash);
  root = document.createElement('div');
  document.body.append(root);
  unmount = mount(root, {});
}

beforeEach(() => {
  mem.routes.clear();
  mem.ids = 0;
  mem.state = null;
  mem.maps.length = 0;
  localStorage.clear();
  vi.mocked(showToast).mockClear();
  vi.mocked(background.finishRouting).mockClear();
  vi.mocked(background.cancelFinishing).mockClear();
  vi.mocked(background.resumeFinishing).mockClear();
});
afterEach(() => {
  if (typeof unmount === 'function') unmount();
  unmount = undefined;
  root.remove();
  expect(mem.listeners.size).toBe(0);
});

describe('routes screen: saved routes', () => {
  it('turns the old single draft into a saved route and opens it', async () => {
    localStorage.setItem('lapwing:route', JSON.stringify({ waypoints: [A, B], segments: [seg(A, B)] }));
    localStorage.setItem('lapwing:name', JSON.stringify('Prova'));
    start();
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));
    const [id] = mem.routes.keys();
    expect(record(id)).toMatchObject({ name: 'Prova', waypoints: [A, B] });
    expect(state().waypoints).toEqual([A, B]);
    expect(location.hash).toBe(`#/routes?id=${id}`);
    expect(localStorage.getItem('lapwing:route')).toBeNull();
    expect(localStorage.getItem('lapwing:name')).toBeNull();
    // Undo can't go back past the opened route.
    expect(state().canUndo).toBe(false);
  });

  it('stores a new route once it has 2 points and saves every edit', async () => {
    start();
    await vi.waitFor(() => expect(mem.state).not.toBeNull());
    await vi.waitFor(() => expect(location.hash).toBe('#/routes'));
    draw(A);
    await new Promise((r) => setTimeout(r, 400));
    expect(mem.routes.size).toBe(0);

    draw(B);
    await vi.waitFor(() => expect(mem.routes.size).toBe(1));
    const [id] = mem.routes.keys();
    expect(record(id)!.waypoints).toEqual([A, B]);
    expect(record(id)!.distance).toBeGreaterThan(1000);
    expect(localStorage.getItem('lapwing:route-id')).toBe(id);
    await vi.waitFor(() => expect(location.hash).toBe(`#/routes?id=${id}`));

    nameInput().value = 'Volta';
    nameInput().dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(record(id)!.name).toBe('Volta'));
    state().undo();
    await vi.waitFor(() => expect(record(id)!.waypoints).toEqual([A]));
  });

  it('starts a new route and keeps the previous one in My routes', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    localStorage.setItem('lapwing:route-id', 'r1');
    start();
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));
    expect(mem.maps[0].fitBounds).not.toHaveBeenCalled(); // The map keeps its last view.

    draw(C); // An edit still waiting to be saved when the user moves on.
    document.querySelector<HTMLButtonElement>('#btn-new')!.click();
    expect(nameInput().value).toBe('');
    expect(state().waypoints).toEqual([]);
    expect(state().canUndo).toBe(false);
    expect(location.hash).toBe('#/routes');
    await vi.waitFor(() => expect(record('r1')!.waypoints).toEqual([A, B, C]));

    draw(B, C);
    await vi.waitFor(() => expect(mem.routes.size).toBe(2));
    document.querySelector<HTMLButtonElement>('#btn-library')!.click();
    await vi.waitFor(() => expect(items()).toHaveLength(2));
    expect(itemNamed('Running route').classList.contains('is-open')).toBe(true);
    expect(itemNamed('Prova').classList.contains('is-open')).toBe(false);
  });

  it('opens, renames and deletes routes from My routes', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    mem.routes.set('r2', stored('r2', 'Longão <b>', 20, [A, C]) as never);
    localStorage.setItem('lapwing:route-id', 'r1');
    start();
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));

    document.querySelector<HTMLButtonElement>('#btn-library')!.click();
    await vi.waitFor(() => expect(items()).toHaveLength(2));
    expect(document.querySelector('.rm-lib-list b')).toBeNull(); // Names are escaped.
    expect(items()[0].querySelector('.rm-lib-name')!.textContent).toBe('Longão <b>'); // Newest first.

    itemNamed('Longão <b>').querySelector<HTMLButtonElement>('[data-action="open"]')!.click();
    await vi.waitFor(() => expect(nameInput().value).toBe('Longão <b>'));
    expect(state().waypoints).toEqual([A, C]);
    expect(location.hash).toBe('#/routes?id=r2');
    expect(localStorage.getItem('lapwing:route-id')).toBe('r2');
    expect(mem.maps[0].fitBounds).toHaveBeenCalled();
    expect(document.querySelector<HTMLElement>('.rm-library')!.hidden).toBe(true);

    // Rename another route.
    document.querySelector<HTMLButtonElement>('#btn-library')!.click();
    await vi.waitFor(() => expect(items()).toHaveLength(2));
    itemNamed('Prova').querySelector<HTMLButtonElement>('[data-action="rename"]')!.click();
    const input = document.querySelector<HTMLInputElement>('.rm-lib-input')!;
    input.value = 'Prova de 10K';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() => expect(record('r1')!.name).toBe('Prova de 10K'));
    await vi.waitFor(() => expect(itemNamed('Prova de 10K')).toBeTruthy());

    // Delete the open route: the editor starts a new one.
    itemNamed('Longão <b>').querySelector<HTMLButtonElement>('[data-action="delete"]')!.click();
    const shown = await answerConfirm(true);
    expect(shown.title).toBe('Delete route');
    expect(shown.message).toContain('Longão <b>');
    await vi.waitFor(() => expect(mem.routes.has('r2')).toBe(false));
    expect(nameInput().value).toBe('');
    expect(state().waypoints).toEqual([]);
    expect(location.hash).toBe('#/routes');
    await vi.waitFor(() => expect(items()).toHaveLength(1));
    // The deleted route's content never comes back, under its id or a new one.
    await new Promise((r) => setTimeout(r, 400));
    expect([...mem.routes.keys()]).toEqual(['r1']);
  });

  it('opens deep links and follows changes made on other devices', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    mem.routes.set('r2', stored('r2', 'Longão', 20, [A, C]) as never);
    start('#/routes?id=r2');
    await vi.waitFor(() => expect(nameInput().value).toBe('Longão'));
    expect(mem.maps[0].fitBounds).toHaveBeenCalled();

    // The router doesn't remount for a new query: the screen follows hashchange.
    history.replaceState(null, '', '#/routes?id=r1');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));

    // A menu click (no id) keeps the open route.
    history.replaceState(null, '', '#/routes');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(location.hash).toBe('#/routes?id=r1');

    // A link to a route that no longer exists.
    history.replaceState(null, '', '#/routes?id=gone');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith('That route doesn’t exist anymore.', 'warn'));
    expect(location.hash).toBe('#/routes?id=r1');

    // Another device renamed and extended the open route.
    mem.routes.set('r1', stored('r1', 'Prova (nova)', 30, [A, B, C]) as never);
    mem.listeners.forEach((fn) => fn('routes'));
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova (nova)'));
    expect(state().waypoints).toEqual([A, B, C]);

    // ...and then deleted it.
    mem.routes.delete('r1');
    mem.listeners.forEach((fn) => fn('routes'));
    await vi.waitFor(() => expect(nameInput().value).toBe(''));
    expect(showToast).toHaveBeenCalledWith('This route was deleted on another device or tab.', 'warn');
    await new Promise((r) => setTimeout(r, 400));
    expect([...mem.routes.keys()]).toEqual(['r2']);
  });

  it('opens a GPX file as a new saved route', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    localStorage.setItem('lapwing:route-id', 'r1');
    start();
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));
    const gpx = `<?xml version="1.0"?><gpx><trk><name>Meia de Maringá</name><trkseg>
      <trkpt lat="${A[1]}" lon="${A[0]}"><ele>550</ele></trkpt>
      <trkpt lat="${C[1]}" lon="${C[0]}"><ele>570</ele></trkpt>
    </trkseg></trk></gpx>`;
    const input = document.querySelector<HTMLInputElement>('#file-input')!;
    Object.defineProperty(input, 'files', { value: [new File([gpx], 'meia.gpx')], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(mem.routes.size).toBe(2));
    const created = [...mem.routes.values()].find((r) => r.id !== 'r1') as unknown as SavedRoute;
    expect(created).toMatchObject({ name: 'Meia de Maringá', elevationGain: 20 });
    expect(created.segments[0].kind).toBe('imported');
    expect(nameInput().value).toBe('Meia de Maringá');
    expect(state().canUndo).toBe(false);
    expect(record('r1')!.name).toBe('Prova');
  });

  it('saves a pending edit when the screen is left', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    localStorage.setItem('lapwing:route-id', 'r1');
    start();
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));
    draw(C);
    (unmount as () => void)();
    unmount = undefined;
    await vi.waitFor(() => expect(record('r1')!.waypoints).toEqual([A, B, C]));
    expect(mem.maps[0].remove).toHaveBeenCalled();
  });
});

describe('routes screen: paths still being found when the route is left', () => {
  /** Adds C to the open route, with its segment still waiting for its path. */
  const drawPending = () =>
    state().change(() => {
      const last = state().waypoints[state().waypoints.length - 1];
      state().segments.push(pendingSeg(last, C));
      state().waypoints.push(C);
    });

  it('finishes them in the background once the route is saved, when a new route starts', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    localStorage.setItem('lapwing:route-id', 'r1');
    start();
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));
    await vi.waitFor(() => expect(background.resumeFinishing).toHaveBeenCalledWith('r1'));
    expect(background.cancelFinishing).toHaveBeenCalledWith('r1'); // Opened: the editor routes it.

    drawPending();
    document.querySelector<HTMLButtonElement>('#btn-new')!.click();
    expect(background.finishRouting).toHaveBeenCalledTimes(1);
    const [id, after] = vi.mocked(background.finishRouting).mock.calls[0];
    expect(id).toBe('r1');
    // The job starts after the left route's last edit has been written.
    await after;
    expect(record('r1')!.segments.map((s) => s.status)).toEqual(['ready', 'pending']);
  });

  it('finishes them when another route is opened, and only for the route left', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    mem.routes.set('r2', stored('r2', 'Longão', 20, [A, C]) as never);
    start('#/routes?id=r1');
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));
    // An edit already saved, still routing.
    drawPending();
    await vi.waitFor(() => expect(record('r1')!.waypoints).toHaveLength(3));

    history.replaceState(null, '', '#/routes?id=r2');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() => expect(nameInput().value).toBe('Longão'));
    expect(vi.mocked(background.finishRouting).mock.calls.map((c) => c[0])).toEqual(['r1']);
    expect(background.cancelFinishing).toHaveBeenLastCalledWith('r2');
  });

  it('finishes them when the screen is left', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    localStorage.setItem('lapwing:route-id', 'r1');
    start();
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));
    drawPending();
    (unmount as () => void)();
    unmount = undefined;
    expect(background.finishRouting).toHaveBeenCalledTimes(1);
    const [id, after] = vi.mocked(background.finishRouting).mock.calls[0];
    expect(id).toBe('r1');
    await after;
    expect(record('r1')!.segments.map((s) => s.status)).toEqual(['ready', 'pending']);
  });

  it('does nothing in the background when every path is there', async () => {
    mem.routes.set('r1', stored('r1', 'Prova', 10) as never);
    localStorage.setItem('lapwing:route-id', 'r1');
    start();
    await vi.waitFor(() => expect(nameInput().value).toBe('Prova'));
    draw(C);
    document.querySelector<HTMLButtonElement>('#btn-new')!.click();
    (unmount as () => void)();
    unmount = undefined;
    await new Promise((r) => setTimeout(r, 50));
    expect(background.finishRouting).not.toHaveBeenCalled();
  });
});
