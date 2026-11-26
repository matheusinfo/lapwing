// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity, SavedRoute } from '../src/data/types';
import type { PlannedWorkout, TrainingPlan } from '../src/screens/training/types';
import { answerConfirm } from './helpers/confirm';

// ---- In-memory stand-ins for IndexedDB, Chart.js and toasts ----

const store: Record<string, { id: string }[]> = {};
const dataListeners = new Set<(s: string) => void>();

vi.mock('../src/data/db', () => ({
  listActivities: async () => [...(store.activities ?? [])],
  getAll: async (name: string) => structuredClone(store[name] ?? []),
  get: async (name: string, id: string) => structuredClone((store[name] ?? []).find((x) => x.id === id)),
  put: async (name: string, value: { id: string }) => {
    const list = store[name] ?? (store[name] = []);
    const i = list.findIndex((x) => x.id === value.id);
    if (i >= 0) list[i] = value;
    else list.push(value);
    dataListeners.forEach((fn) => fn(name));
  },
  putMany: async () => {},
  remove: async () => {},
  newId: () => 'new',
  onDataChange: (fn: (s: string) => void) => {
    dataListeners.add(fn);
    return () => dataListeners.delete(fn);
  },
}));
vi.mock('../src/screens/training/chart', () => ({ weeklyChart: () => ({ destroy() {} }) }));
vi.mock('../src/ui/toast', () => ({ showToast: () => {} }));

const { mount } = await import('../src/screens/training');
const { setLang } = await import('../src/i18n');
const { exportIcs, exportTcx, workoutDetails } = await import('../src/screens/training/export');
const { exportPlanCsv, exportPlanJson, parsePlanCsv, parsePlanFile, parsePlanJson } = await import('../src/screens/training/csv');
const { routeIdsOf, routeLookup, routeOf, routeText, sameRoutes } = await import('../src/screens/training/route-link');
const { applyShift, moveWorkout, planMove, planShift } = await import('../src/screens/training/shift');
const { matchWorkouts } = await import('../src/screens/training/matching');

// ---- Fixtures: week of Mon 12 Oct 2026 ----

const WEEK = '2026-10-12';
const route = (id: string, name: string, distance: number, updatedAt: number): SavedRoute => ({
  id, name, waypoints: [], segments: [], distance, elevationGain: 0, createdAt: 1, updatedAt,
});
const plan: TrainingPlan = { id: 'p', name: 'Half', goal: 'half', createdAt: 1 };
const wo = (id: string, date: string, extra: Partial<PlannedWorkout> = {}): PlannedWorkout => ({
  id, planId: 'p', date, kind: 'easy', title: '', ...extra,
});
const saved = (id: string) => store.workouts.find((w) => w.id === id) as PlannedWorkout;
const flush = () => new Promise((r) => setTimeout(r, 0));
const changed = async (name: string) => {
  dataListeners.forEach((fn) => fn(name));
  await flush();
};

let root: HTMLElement;
let cleanup: (() => void) | void;

beforeAll(() => {
  setLang('en');
  // jsdom has no modal dialogs.
  const proto = HTMLDialogElement.prototype as unknown as { showModal?: () => void; close?: () => void };
  if (typeof proto.showModal !== 'function') {
    proto.showModal = function (this: HTMLDialogElement) {
      this.open = true;
    };
  }
  if (typeof proto.close !== 'function') {
    proto.close = function (this: HTMLDialogElement) {
      this.open = false;
    };
  }
});
beforeEach(async () => {
  localStorage.clear();
  store.plans = [plan];
  store.activities = [];
  store.routes = [route('lake', 'Lake loop', 10234, 10), route('hills', 'Hill | repeats', 6000, 20), route('anon', '  ', 3000, 5)];
  store.workouts = [
    wo('tue', '2026-10-13', { routeId: 'lake' }),
    wo('thu', '2026-10-15', { distance: 8000 }),
    wo('sat', '2026-10-17', { routeId: 'gone', distance: 12000 }),
  ];
  location.hash = `#/training?week=${WEEK}`;
  root = document.createElement('div');
  document.body.append(root);
  cleanup = mount(root, {});
  await flush();
});
afterEach(() => {
  if (typeof cleanup === 'function') cleanup();
  root.remove();
});

const chip = (id: string) => root.querySelector<HTMLElement>(`.trn-wo [data-id="${id}"]`)!.closest<HTMLElement>('.trn-wo')!;
const openWorkout = (id: string) => {
  root.querySelector<HTMLElement>(`[data-action="edit-workout"][data-id="${id}"]`)!.click();
  return root.querySelector<HTMLFormElement>('.trn-dialog form')!;
};
const select = (form: HTMLFormElement, value: string) => {
  const sel = form.elements.namedItem('route') as HTMLSelectElement;
  sel.value = value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
};
const input = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;

describe('route-link helpers', () => {
  it('names a route, falls back to the default name and skips missing routes', () => {
    const routes = routeLookup(store.routes as SavedRoute[]);
    expect([...routes.keys()]).toEqual(['lake', 'hills', 'anon']);
    expect(routes.get('lake')).toEqual({ id: 'lake', name: 'Lake loop', distance: 10234 });
    expect(routeText(routes.get('lake')!)).toBe('Lake loop · 10.23 km');
    expect(routeText(routes.get('anon')!)).toBe('Running route · 3.00 km');
    expect(routeOf({ routeId: 'gone' }, routes)).toBeUndefined();
    expect(routeOf({}, routes)).toBeUndefined();
    expect(routeOf({ routeId: 'lake' }, undefined)).toBeUndefined();
    expect(routeIdsOf([{ routeId: 'a' }, {}, { routeId: 'b' }, { routeId: 'a' }])).toEqual(['a', 'b']);
    // Only a change in what is shown counts (not the geometry or the save time).
    const again = routeLookup((store.routes as SavedRoute[]).map((r) => ({ ...r, updatedAt: r.updatedAt + 1, waypoints: [[0, 0]] })));
    expect(sameRoutes(routes, again)).toBe(true);
    expect(sameRoutes(routes, routeLookup([...(store.routes as SavedRoute[])].reverse()))).toBe(false);
    expect(sameRoutes(routes, routeLookup((store.routes as SavedRoute[]).map((r) => ({ ...r, name: `${r.name}!` }))))).toBe(false);
    expect(sameRoutes(routes, new Map())).toBe(false);
  });
});

describe('week view', () => {
  it('marks workouts linked to a saved route, and follows renames and deletions', async () => {
    const marker = () => chip('tue').querySelector<HTMLElement>('.trn-wo-route');
    expect(marker()!.title).toBe('Route: Lake loop · 10.23 km');
    expect(chip('thu').querySelector('.trn-wo-route')).toBeNull();
    // A deleted route shows nothing.
    expect(chip('sat').querySelector('.trn-wo-route')).toBeNull();

    (store.routes[0] as SavedRoute).name = 'Lake <b>loop</b>';
    await changed('routes');
    expect(marker()!.title).toBe('Route: Lake <b>loop</b> · 10.23 km');
    expect(marker()!.querySelector('b')).toBeNull();

    store.routes = store.routes.filter((r) => r.id !== 'lake');
    await changed('routes');
    expect(marker()).toBeNull();
  });
});

describe('workout dialog', () => {
  it('lists saved routes newest first and links to the chosen one', () => {
    const form = openWorkout('tue');
    const options = [...(form.elements.namedItem('route') as HTMLSelectElement).options].map((o) => [o.value, o.textContent]);
    expect(options).toEqual([
      ['', 'None'],
      ['hills', 'Hill | repeats · 6.00 km'],
      ['lake', 'Lake loop · 10.23 km'],
      ['anon', 'Running route · 3.00 km'],
    ]);
    expect((form.elements.namedItem('route') as HTMLSelectElement).value).toBe('lake');
    const link = form.querySelector<HTMLAnchorElement>('.trn-route-open')!;
    expect(link.hidden).toBe(false);
    expect(link.getAttribute('href')).toBe('#/routes?id=lake');

    select(form, '');
    expect(link.hidden).toBe(true);
    select(form, 'hills');
    expect(link.getAttribute('href')).toBe('#/routes?id=hills');
  });

  it('fills an empty distance from the route, never one the user typed', async () => {
    const form = openWorkout('tue');
    select(form, 'hills');
    expect(input(form, 'distance').value).toBe('6');
    // Another route replaces the distance the last one put in.
    select(form, 'lake');
    expect(input(form, 'distance').value).toBe('10.23');
    input(form, 'distance').value = '11';
    select(form, 'hills');
    expect(input(form, 'distance').value).toBe('11');

    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(saved('tue')).toMatchObject({ routeId: 'hills', distance: 11000 });

    // A workout that already has a distance keeps it.
    const f2 = openWorkout('thu');
    select(f2, 'lake');
    expect(input(f2, 'distance').value).toBe('8');
  });

  it('removes the link with None', async () => {
    const form = openWorkout('tue');
    select(form, '');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect('routeId' in saved('tue')).toBe(false);
  });

  it('keeps the link to a deleted route until it is changed', async () => {
    const form = openWorkout('sat');
    const sel = form.elements.namedItem('route') as HTMLSelectElement;
    expect(sel.value).toBe('gone');
    expect(sel.selectedOptions[0].textContent).toBe('Deleted route');
    expect(form.querySelector<HTMLAnchorElement>('.trn-route-open')!.hidden).toBe(true);
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(saved('sat').routeId).toBe('gone');
  });

  it('shows the route as a link in a completed plan', async () => {
    store.plans = [{ ...plan, completedAt: 1 } as TrainingPlan];
    await changed('plans');
    const form = openWorkout('tue');
    expect((form.elements.namedItem('route') as HTMLSelectElement).disabled).toBe(true);
    const link = form.querySelector<HTMLAnchorElement>('.trn-route-open')!;
    expect(link.hidden).toBe(false);
    expect(link.getAttribute('href')).toBe('#/routes?id=lake');
  });

  it('says how to get routes when there are none', async () => {
    store.routes = [];
    await changed('routes');
    const form = openWorkout('thu');
    expect(form.querySelector('.trn-route-field small')!.textContent).toBe('No saved routes yet: draw one in Routes.');
  });
});

describe('leaving the workout dialog through a link', () => {
  const dialog = () => root.querySelector<HTMLDialogElement>('.trn-dialog')!;
  const routeLink = (form: HTMLFormElement) => form.querySelector<HTMLAnchorElement>('.trn-route-open')!;

  it('opens the route right away when nothing changed', async () => {
    const form = openWorkout('tue');
    routeLink(form).click();
    expect(document.querySelector('.confirm-modal')).toBeNull();
    expect(dialog().open).toBe(false);
    await flush(); // The link is followed as usual.
    expect(location.hash).toBe('#/routes?id=lake');
  });

  it('asks before discarding a new workout that was typed in', async () => {
    root.querySelector<HTMLElement>('[data-action="add-workout"]')!.click();
    const form = root.querySelector<HTMLFormElement>('.trn-dialog form')!;
    input(form, 'title').value = 'Tempo by the lake';
    select(form, 'lake');
    routeLink(form).click();
    const asked = await answerConfirm(false);
    expect(asked.title).toBe('Discard changes?');
    expect(asked.message).toContain('not saved');
    // Cancel: the form stays as it was, and nothing is opened.
    expect(dialog().open).toBe(true);
    expect(input(form, 'title').value).toBe('Tempo by the lake');
    expect(location.hash).toBe(`#/training?week=${WEEK}`);

    routeLink(form).click();
    await answerConfirm(true);
    await flush();
    expect(dialog().open).toBe(false);
    expect(location.hash).toBe('#/routes?id=lake');
  });

  it('opens a structured workout directly when nothing changed', async () => {
    store.workouts.push(
      wo('sun', '2026-10-18', {
        kind: 'intervals',
        routeId: 'hills',
        distance: 7200,
        duration: 2400,
        steps: [
          { type: 'step', id: 's1', kind: 'warmup', duration: { type: 'time', seconds: 600 } },
          {
            type: 'repeat',
            id: 'r1',
            times: 6,
            steps: [
              { type: 'step', id: 's2', kind: 'active', duration: { type: 'distance', meters: 800 }, target: { type: 'pace', min: 240, max: 250 } },
              { type: 'step', id: 's3', kind: 'recovery', duration: { type: 'distance', meters: 200 } },
            ],
          },
          { type: 'step', id: 's4', kind: 'cooldown', duration: { type: 'time', seconds: 600 } },
        ],
      }),
    );
    await changed('workouts');
    const form = openWorkout('sun');
    expect((form.elements.namedItem('structured') as HTMLInputElement).checked).toBe(true);
    routeLink(form).click();
    expect(document.querySelector('.confirm-modal')).toBeNull();
    expect(dialog().open).toBe(false);
    await flush();
    expect(location.hash).toBe('#/routes?id=hills');
  });

  it('opens directly when a change was undone by hand', async () => {
    const form = openWorkout('tue');
    input(form, 'title').value = 'Changed';
    input(form, 'title').value = '';
    routeLink(form).click();
    expect(document.querySelector('.confirm-modal')).toBeNull();
    expect(dialog().open).toBe(false);
    await flush();
    expect(location.hash).toBe('#/routes?id=lake');
  });

  it('asks the same on the link to the run report', async () => {
    const run = {
      id: 'thu-run',
      name: 'Run',
      type: 'run',
      startTime: new Date(2026, 9, 15, 7).getTime(),
      hasStartTime: true,
      fileName: 'x.gpx',
      importedAt: 0,
      summary: { distance: 8000, elapsedTime: 2880, movingTime: 2880, avgPace: 360, elevationGain: 0, elevationLoss: 0, has: { time: true, ele: false, hr: false, cad: false, temp: false, power: false }, bounds: [[0, 0], [0, 0]] },
    } as Activity;
    store.activities = [run as unknown as { id: string }];
    await changed('activities');
    const form = openWorkout('thu');
    const runLink = form.querySelector<HTMLAnchorElement>('a[href="#/activity/thu-run"]')!;
    form.querySelector<HTMLTextAreaElement>('[name="description"]')!.value = 'Felt good';
    runLink.click();
    await answerConfirm(true);
    await flush();
    expect(dialog().open).toBe(false);
    expect(location.hash).toBe('#/activity/thu-run');
  });

  it('leaves the form open when the link opens in a new tab', async () => {
    const form = openWorkout('tue');
    input(form, 'title').value = 'Changed';
    routeLink(form).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    expect(document.querySelector('.confirm-modal')).toBeNull();
    expect(dialog().open).toBe(true);
    expect(input(form, 'title').value).toBe('Changed');
    await flush(); // jsdom follows the link in this window.
  });
});

describe('moving workouts', () => {
  it('keeps the route when a workout changes day', () => {
    const w = wo('w', '2026-11-03', { routeId: 'lake', distance: 6000 });
    expect(moveWorkout(w, '2026-11-05').routeId).toBe('lake');
    const items = [w].map((x) => matchWorkouts([x], [], '2026-11-01').byWorkout.get(x.id)!);
    expect(planMove(items, 'w', '2026-11-04')!.put[0]).toMatchObject({ date: '2026-11-04', routeId: 'lake' });
    const shifted = applyShift(planShift(items, { raceDate: '2026-12-01' }, '2026-11-01', 2), 'skip');
    expect(shifted.put[0]).toMatchObject({ date: '2026-11-05', routeId: 'lake' });
  });
});

describe('plan files', () => {
  const routes = routeLookup([route('lake', 'Lake, loop', 10234, 1)]);
  const workouts = [
    wo('a', '2026-11-03', { routeId: 'lake', distance: 10000 }),
    wo('b', '2026-11-04', { routeId: 'gone' }),
    wo('c', '2026-11-05'),
  ];

  it('names the route in calendar and watch files', () => {
    expect(workoutDetails(workouts[0], routes)).toBe('Target: 10 km\nRoute: Lake, loop · 10.23 km');
    expect(workoutDetails(workouts[1], routes)).toBe('');
    expect(exportIcs('Plan', workouts, { routes, now: 0 })).toContain('DESCRIPTION:Target: 10 km\\nRoute: Lake\\, loop · 10.23 km');
    expect(exportTcx(workouts, { routes })).toContain('<Notes>Target: 10 km\nRoute: Lake, loop · 10.23 km</Notes>');
  });

  it('adds a route column to the CSV only when a workout has a route', () => {
    const csv = exportPlanCsv(workouts, routes).trim().split('\n');
    expect(csv[0]).toBe('date,kind,title,distance_km,duration,pace,description,route');
    expect(csv[1]).toBe('2026-11-03,easy,,10,,,,"Lake, loop"');
    expect(csv[2]).toBe('2026-11-04,easy,,,,,,');
    expect(exportPlanCsv(workouts).split('\n')[0]).toBe('date,kind,title,distance_km,duration,pace,description');
    // The column is for reading: importing it links nothing.
    const back = parsePlanCsv(csv.join('\n'));
    expect(back.errors).toEqual([]);
    expect(back.workouts.every((w) => w.routeId === undefined)).toBe(true);
  });

  it('links a route again on import only when it is saved here', () => {
    const json = exportPlanJson(plan, workouts, routes);
    const items = JSON.parse(json).workouts;
    expect(items[0]).toMatchObject({ routeId: 'lake', route: 'Lake, loop' });
    expect(items[1]).toMatchObject({ routeId: 'gone' });
    expect('route' in items[1]).toBe(false);
    expect('routeId' in items[2]).toBe(false);

    const here = parsePlanJson(json, { routeIds: new Set(['lake']) });
    expect(here.workouts.map((w) => w.routeId)).toEqual(['lake', undefined, undefined]);
    // Another install: no route ids known, no links.
    expect(parsePlanFile(json, 'plan.json').workouts.every((w) => !('routeId' in w))).toBe(true);
    expect(parsePlanJson(JSON.stringify([{ date: '2026-11-03', kind: 'easy', routeId: 7 }]), { routeIds: new Set(['7']) }).workouts[0].routeId).toBeUndefined();
  });
});
