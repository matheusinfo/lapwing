// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sameRecord } from '../src/data/same-record';
import type { Activity } from '../src/data/types';
import type { PlannedWorkout, TrainingPlan } from '../src/screens/training/types';

// ---- In-memory stand-ins for IndexedDB, Chart.js and toasts ----

const store: Record<string, { id: string }[]> = {};
const dataListeners = new Set<(s: string) => void>();
const toasts: string[] = [];
/** While set, reads wait for it: the screen's reload is still running. */
let readGate: Promise<void> | null = null;
/** Every write, to check that a change is made in one. */
const writes: { fn: string; puts: string[]; removes: string[] }[] = [];

const putInto = (name: string, values: { id: string }[]) => {
  const list = store[name] ?? (store[name] = []);
  for (const v of values) {
    const i = list.findIndex((x) => x.id === v.id);
    if (i >= 0) list[i] = structuredClone(v);
    else list.push(structuredClone(v));
  }
};

vi.mock('../src/data/db', () => ({
  listActivities: async () => [...((store.activities ?? []) as Activity[])],
  getAll: async (name: string) => {
    if (readGate) await readGate;
    return structuredClone(store[name] ?? []);
  },
  putMany: async (name: string, values: { id: string }[]) => {
    writes.push({ fn: 'putMany', puts: values.map((v) => v.id), removes: [] });
    putInto(name, values);
    dataListeners.forEach((fn) => fn(name));
  },
  putAndRemove: async (name: string, values: { id: string }[], ids: string[]) => {
    writes.push({ fn: 'putAndRemove', puts: values.map((v) => v.id), removes: ids });
    putInto(name, values);
    store[name] = store[name].filter((x) => !ids.includes(x.id));
    dataListeners.forEach((fn) => fn(name));
  },
  writeIfUnchanged: async (name: string, expected: Map<string, unknown>, values: { id: string }[], ids: string[] = []) => {
    const list = store[name] ?? [];
    if (![...expected].every(([id, want]) => sameRecord(list.find((x) => x.id === id), want))) return false;
    writes.push({ fn: 'writeIfUnchanged', puts: values.map((v) => v.id), removes: ids });
    putInto(name, values);
    store[name] = store[name].filter((x) => !ids.includes(x.id));
    dataListeners.forEach((fn) => fn(name));
    return true;
  },
  put: async (name: string, value: { id: string }) => {
    putInto(name, [value]);
    dataListeners.forEach((fn) => fn(name));
  },
  remove: async () => {},
  newId: () => 'new',
  onDataChange: (fn: (s: string) => void) => {
    dataListeners.add(fn);
    return () => dataListeners.delete(fn);
  },
}));
vi.mock('../src/screens/training/chart', () => ({ weeklyChart: () => ({ destroy() {} }) }));
vi.mock('../src/ui/toast', () => ({ showToast: (m: string) => toasts.push(m) }));
vi.mock('../src/ui/confirm', () => ({ confirmDialog: async () => true }));

const { mount } = await import('../src/screens/training');
const { needsYear } = await import('../src/screens/training/shift-dialog');
const { singleStop } = await import('../src/screens/training/view');
const { setLang } = await import('../src/i18n');

// ---- Fixtures: week of Mon 12 Oct 2026, race on Sunday 18 ----

const WEEK = '2026-10-12';
const local = (date: string, hour: number) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, hour).getTime();
};
const monRun: Activity = {
  id: 'mon-run',
  name: 'Morning run',
  type: 'run',
  startTime: local('2026-10-12', 7),
  hasStartTime: true,
  fileName: 'x.gpx',
  importedAt: 0,
  summary: {
    distance: 8100,
    elapsedTime: 2900,
    movingTime: 2900,
    avgPace: 358,
    elevationGain: 0,
    elevationLoss: 0,
    has: { time: true, ele: false, hr: false, cad: false, temp: false, power: false },
    bounds: [[0, 0], [0, 0]],
  },
};
const plan: TrainingPlan = { id: 'p', name: 'Half', goal: 'half', createdAt: 1, raceDate: '2026-10-18' };
const wo = (id: string, date: string, kind: PlannedWorkout['kind'], km?: number): PlannedWorkout => ({
  id, planId: 'p', date, kind, title: '', ...(km ? { distance: km * 1000 } : {}),
});
const saved = (id: string) => store.workouts.find((w) => w.id === id) as PlannedWorkout | undefined;
/** A change made elsewhere (another tab, a sync pull), written before this tab hears of it. */
const editElsewhere = (id: string, change: Partial<PlannedWorkout>) => Object.assign(saved(id)!, change);

// jsdom has no DragEvent/DataTransfer: plain events with a fake dataTransfer.
function drag(type: string, target: Element): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const data = new Map<string, string>();
  Object.defineProperty(e, 'dataTransfer', {
    value: { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', effectAllowed: '', dropEffect: '' },
  });
  target.dispatchEvent(e);
  return e;
}
const flush = () => new Promise((r) => setTimeout(r, 0));

let root: HTMLElement;
let cleanup: (() => void) | void;

beforeAll(() => {
  setLang('en');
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
  readGate = null;
  toasts.length = 0;
  writes.length = 0;
  localStorage.clear();
  store.plans = [structuredClone(plan)];
  store.workouts = [
    wo('rest-mon', '2026-10-12', 'rest'),
    wo('easy-tue', '2026-10-13', 'easy', 8),
    wo('tempo-thu', '2026-10-15', 'tempo', 6),
    wo('easy-sat', '2026-10-17', 'easy', 5),
    wo('race-sun', '2026-10-18', 'race', 21.1),
  ];
  store.activities = [monRun];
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

const chip = (id: string) => root.querySelector<HTMLElement>(`.trn-wo[data-drop="${id}"]`)!;
const day = (date: string) => root.querySelector<HTMLElement>(`.trn-day[data-day="${date}"]`)!;
const undoBar = () => root.querySelector<HTMLElement>('.trn-undo')!;
const reload = async () => {
  dataListeners.forEach((fn) => fn('workouts'));
  await flush();
};

describe('drag a workout to another day', () => {
  it('moves it, and undo puts it back', async () => {
    const tue = chip('easy-tue');
    expect(tue.draggable).toBe(true);
    expect(tue.dataset.move).toBe('easy-tue');

    drag('dragstart', tue);
    expect(root.querySelector('.trn-page')!.classList.contains('trn-moving')).toBe(true);
    // Its own day is not a target; another day is, wherever the pointer is on it.
    expect(drag('dragover', day('2026-10-13')).defaultPrevented).toBe(false);
    const over = drag('dragover', day('2026-10-16').querySelector('.trn-day-head')!);
    expect(over.defaultPrevented).toBe(true);
    expect(day('2026-10-16').classList.contains('is-drop-target')).toBe(true);
    drag('drop', day('2026-10-16'));
    await flush();

    expect(saved('easy-tue')!.date).toBe('2026-10-16');
    expect(writes).toEqual([{ fn: 'writeIfUnchanged', puts: ['easy-tue'], removes: [] }]);
    expect(day('2026-10-16').querySelector('[data-move="easy-tue"]')).not.toBeNull();
    expect(root.querySelector('.trn-page')!.classList.contains('trn-moving')).toBe(false);
    expect(undoBar().hidden).toBe(false);
    expect(undoBar().querySelector('span')!.textContent).toBe('“Easy run” moved to Oct 16.');

    undoBar().querySelector('button')!.click();
    await flush();
    expect(saved('easy-tue')!.date).toBe('2026-10-13');
    expect(undoBar().hidden).toBe(true);
    expect(toasts.at(-1)).toBe('Change undone.');
  });

  it('drops onto the day even over another workout, without linking anything', async () => {
    drag('dragstart', chip('easy-tue'));
    drag('dragover', chip('tempo-thu').querySelector('.trn-wo-title')!);
    // The day is highlighted, not the workout under the pointer.
    expect(day('2026-10-15').classList.contains('is-drop-target')).toBe(true);
    expect(chip('tempo-thu').classList.contains('is-drop-target')).toBe(false);
    drag('drop', chip('tempo-thu'));
    await flush();
    expect(saved('easy-tue')!.date).toBe('2026-10-15');
    expect(saved('tempo-thu')).toEqual(wo('tempo-thu', '2026-10-15', 'tempo', 6));
  });

  it('matches a run on the new day automatically', async () => {
    // The easy run was done on Monday: move the workout there.
    drag('dragstart', chip('easy-tue'));
    drag('drop', day('2026-10-12'));
    await flush();
    expect(chip('easy-tue').classList.contains('trn-st-done')).toBe(true);
    expect(root.querySelector('.trn-extra')).toBeNull();
    // Done now, so it no longer moves.
    expect(chip('easy-tue').draggable).toBe(false);
  });

  it('only drags workouts with nothing recorded, and not the race', async () => {
    (store.workouts[1] as PlannedWorkout).status = 'done';
    (store.workouts[2] as PlannedWorkout).linkedActivityId = 'mon-run';
    await reload();
    for (const id of ['easy-tue', 'tempo-thu', 'race-sun']) expect(chip(id).hasAttribute('data-move'), id).toBe(false);
    expect(chip('easy-sat').dataset.move).toBe('easy-sat');
    // Rest days can be moved too.
    expect(root.querySelector('.trn-kind-rest')!.getAttribute('data-move')).toBe('rest-mon');
  });

  it('keeps runs and workouts apart', async () => {
    // A run dropped on an empty day links nothing and moves nothing.
    drag('dragstart', root.querySelector('.trn-extra[data-run="mon-run"]')!);
    expect(drag('dragover', day('2026-10-14')).defaultPrevented).toBe(false);
    drag('drop', day('2026-10-14'));
    await flush();
    expect(writes).toEqual([]);
    // A dragged workout never links a run, even dropped on a workout.
    drag('dragstart', chip('easy-sat'));
    drag('drop', chip('easy-tue'));
    await flush();
    expect(saved('easy-tue')!.linkedActivityId).toBeUndefined();
    expect(saved('easy-sat')!.date).toBe('2026-10-13');
  });

  it('ends the message with one period after an abbreviated month', async () => {
    setLang('pt-BR');
    try {
      drag('dragstart', chip('easy-tue'));
      drag('drop', day('2026-10-16'));
      await flush();
      const text = undoBar().querySelector('span')!.textContent!;
      expect(text).toMatch(/^“.+” movido para 16 de out/);
      expect(text).not.toContain('..');
      expect(text.endsWith('.')).toBe(true);
    } finally {
      setLang('en');
    }
    expect(singleStop('“C2” movido para 26 de nov..')).toBe('“C2” movido para 26 de nov.');
    expect(singleStop('“C2” moved to Nov 26.')).toBe('“C2” moved to Nov 26.');
  });

  it('moves a workout to the other week in the 2-week view', async () => {
    root.querySelector<HTMLElement>('[data-action="week-span"][data-span="2"]')!.click();
    drag('dragstart', chip('easy-sat'));
    drag('drop', day('2026-10-20'));
    await flush();
    expect(saved('easy-sat')!.date).toBe('2026-10-20');
    expect(day('2026-10-20').querySelector('[data-move="easy-sat"]')).not.toBeNull();
  });
});

describe('undo never overwrites a change made since', () => {
  const dialog = () => root.querySelector<HTMLDialogElement>('.trn-dialog')!;
  const undo = async () => {
    undoBar().querySelector('button')!.click();
    await flush();
  };
  const moveTue = async () => {
    drag('dragstart', chip('easy-tue'));
    drag('drop', day('2026-10-14'));
    await flush();
    expect(undoBar().hidden).toBe(false);
  };

  it('refuses when a moved workout changed before this tab heard of it', async () => {
    await moveTue();
    editElsewhere('easy-tue', { title: 'Edited in another tab' });
    await undo();
    expect(toasts.at(-1)).toBe('The workouts changed since then; can’t undo.');
    expect(saved('easy-tue')).toMatchObject({ date: '2026-10-14', title: 'Edited in another tab' });
    expect(writes).toHaveLength(1);
    expect(undoBar().hidden).toBe(true);
  });

  it('undoes right away, before the screen has reloaded after the move', async () => {
    let release!: () => void;
    readGate = new Promise((r) => (release = r));
    await moveTue();
    await undo();
    expect(toasts.at(-1)).toBe('Change undone.');
    expect(saved('easy-tue')!.date).toBe('2026-10-13');
    readGate = null;
    release();
    await flush();
    expect(chip('easy-tue').closest('.trn-day')!.getAttribute('data-day')).toBe('2026-10-13');
  });

  it('hides the undo bar as soon as a moved workout changes elsewhere', async () => {
    await moveTue();
    editElsewhere('easy-tue', { title: 'Edited' });
    await reload();
    expect(undoBar().hidden).toBe(true);
  });

  it('keeps it when only other workouts change, and puts back only its own', async () => {
    await moveTue();
    editElsewhere('tempo-thu', { title: 'Edited' });
    await reload();
    expect(undoBar().hidden).toBe(false);
    await undo();
    expect(toasts.at(-1)).toBe('Change undone.');
    expect(saved('easy-tue')!.date).toBe('2026-10-13');
    expect(saved('tempo-thu')!.title).toBe('Edited');
  });

  it('does the same after shifting workouts, removed ones included', async () => {
    root.querySelector<HTMLElement>('[data-action="shift-plan"]')!.click();
    dialog().querySelector<HTMLInputElement>('[name="from"]')!.value = '2026-10-13';
    const days = dialog().querySelector<HTMLInputElement>('[name="days"]')!;
    days.value = '1';
    days.dispatchEvent(new Event('input', { bubbles: true }));
    const remove = dialog().querySelector<HTMLInputElement>('input[name="unfit"][value="remove"]')!;
    remove.checked = true;
    remove.dispatchEvent(new Event('change', { bubbles: true }));
    dialog().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    await flush();
    expect(saved('easy-sat')).toBeUndefined();
    // Another device brings the removed workout back (sync).
    store.workouts.push(wo('easy-sat', '2026-10-17', 'easy', 6));
    await undo();
    expect(toasts.at(-1)).toBe('The workouts changed since then; can’t undo.');
    expect(saved('easy-sat')!.distance).toBe(6000);
    expect(saved('tempo-thu')!.date).not.toBe('2026-10-15');
  });

  it('is not offered for a drag that a change made elsewhere would overwrite', async () => {
    // The week still shows Tuesday's workout as it was.
    editElsewhere('easy-tue', { title: 'Edited' });
    drag('dragstart', chip('easy-tue'));
    drag('drop', day('2026-10-14'));
    await flush();
    expect(writes).toEqual([]);
    expect(saved('easy-tue')).toMatchObject({ date: '2026-10-13', title: 'Edited' });
    expect(toasts.at(-1)).toContain('changed meanwhile');
    expect(undoBar().hidden).toBe(true);
  });
});

describe('shift workouts', () => {
  const dialog = () => root.querySelector<HTMLDialogElement>('.trn-dialog')!;
  const input = (name: string) => dialog().querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  const setInputs = (from: string, days: string) => {
    input('from').value = from;
    input('days').value = days;
    input('days').dispatchEvent(new Event('input', { bubbles: true }));
  };
  const submit = async () => {
    dialog().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    await flush();
  };
  const open = () => root.querySelector<HTMLElement>('[data-action="shift-plan"]')!.click();

  it('previews the change, skips what no longer fits before the race and undoes it in one write', async () => {
    // Done by hand: stays where it is.
    (store.workouts[2] as PlannedWorkout).status = 'done';
    await reload();
    open();
    expect(dialog().open).toBe(true);
    expect(dialog().querySelector('h2')!.textContent).toBe('Shift workouts');

    setInputs('2026-10-13', '2');
    const preview = dialog().querySelector('.trn-shift-preview')!;
    const rows = [...preview.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!.trim()));
    // Moves: Tuesday → Thursday. Saturday would reach Monday, past the race.
    expect(rows).toHaveLength(2);
    expect(rows[0][0]).toBe('Easy run');
    expect(preview.querySelector('.trn-shift-unfit h3')!.textContent).toContain('Would reach race day');
    expect(preview.querySelector('.trn-shift-fixed')!.textContent).toContain('1');
    expect(preview.querySelector<HTMLInputElement>('input[name="unfit"]:checked')!.value).toBe('skip');

    await submit();
    expect(dialog().open).toBe(false);
    expect(writes).toEqual([{ fn: 'writeIfUnchanged', puts: ['easy-tue', 'easy-sat'], removes: [] }]);
    expect(saved('easy-tue')!.date).toBe('2026-10-15');
    expect(saved('easy-sat')).toMatchObject({ date: '2026-10-17', status: 'skipped' });
    expect(saved('tempo-thu')!.date).toBe('2026-10-15');
    expect(saved('race-sun')!.date).toBe('2026-10-18');
    expect(undoBar().textContent).toContain('Workouts moved: 1.');

    undoBar().querySelector('button')!.click();
    await flush();
    expect(writes).toHaveLength(2);
    expect(saved('easy-tue')!.date).toBe('2026-10-13');
    expect('status' in saved('easy-sat')!).toBe(false);
  });

  it('can remove the workouts that do not fit, atomically', async () => {
    open();
    setInputs('2026-10-13', '1');
    const remove = dialog().querySelector<HTMLInputElement>('input[name="unfit"][value="remove"]')!;
    remove.checked = true;
    remove.dispatchEvent(new Event('change', { bubbles: true }));
    await submit();
    // Rest Monday is before the start; Tue→Wed, Thu→Fri; Saturday would land on race day.
    expect(writes).toEqual([{ fn: 'writeIfUnchanged', puts: ['easy-tue', 'tempo-thu'], removes: ['easy-sat'] }]);
    expect(saved('easy-sat')).toBeUndefined();

    undoBar().querySelector('button')!.click();
    await flush();
    expect(saved('easy-sat')).toEqual(wo('easy-sat', '2026-10-17', 'easy', 5));
  });

  it('follows changes made elsewhere while it is open', async () => {
    open();
    setInputs('2026-10-13', '1');
    const head = () => dialog().querySelector('.trn-shift-head')!.textContent;
    expect(head()).toBe('Change day (2)');
    // Nothing shown changed: the preview is left alone (focus, scroll).
    const table = dialog().querySelector('.trn-shift-preview table');
    dataListeners.forEach((fn) => fn('activities'));
    await flush();
    expect(dialog().querySelector('.trn-shift-preview table')).toBe(table);
    // Another tab skips Thursday's tempo.
    editElsewhere('tempo-thu', { status: 'skipped' });
    await reload();
    expect(head()).toBe('Change day (1)');
    expect(dialog().querySelector('.trn-shift-fixed')!.textContent).toContain('1');
    await submit();
    expect(writes).toEqual([{ fn: 'writeIfUnchanged', puts: ['easy-tue', 'easy-sat'], removes: [] }]);
    expect(saved('tempo-thu')).toMatchObject({ date: '2026-10-15', status: 'skipped' });
  });

  it('asks again when the workouts changed before saving', async () => {
    open();
    setInputs('2026-10-13', '1');
    // Saved elsewhere, not heard of yet here: the preview still shows it moving.
    editElsewhere('tempo-thu', { status: 'skipped' });
    await submit();
    expect(writes).toEqual([]);
    expect(dialog().open).toBe(true);
    expect(dialog().querySelector('.trn-form-error')!.textContent).toBe(
      'The workouts changed meanwhile. Check the preview and click “Shift workouts” again.',
    );
    expect(dialog().querySelector('.trn-shift-head')!.textContent).toBe('Change day (1)');
    await submit();
    expect(writes).toEqual([{ fn: 'writeIfUnchanged', puts: ['easy-tue', 'easy-sat'], removes: [] }]);
    expect(dialog().open).toBe(false);
    expect(saved('tempo-thu')).toMatchObject({ date: '2026-10-15', status: 'skipped' });
  });

  it('saves the workouts as they are now when only what is not shown changed', async () => {
    open();
    setInputs('2026-10-13', '1');
    editElsewhere('easy-tue', { description: 'Hills' });
    await submit();
    expect(dialog().open).toBe(false);
    expect(saved('easy-tue')).toMatchObject({ date: '2026-10-14', description: 'Hills' });
  });

  it('closes when the plan is completed elsewhere', async () => {
    open();
    (store.plans[0] as TrainingPlan).completedAt = 1;
    dataListeners.forEach((fn) => fn('plans'));
    await flush();
    expect(dialog().open).toBe(false);
    expect(toasts.at(-1)).toBe('Plan “Half” was completed or deleted meanwhile.');
  });

  it('shows the year of dates in another year', () => {
    open();
    setInputs('2026-10-13', '-365');
    const rows = [...dialog().querySelectorAll('.trn-shift-preview tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!.trim()));
    expect(rows[0]).toEqual(['Easy run', 'Tue, Oct 13, 2026', 'Mon, Oct 13, 2025']);
    // Each date cell is labelled for the phone layout.
    expect([...dialog().querySelectorAll('.trn-shift-preview tbody tr:first-child td[data-label]')].map((td) => td.getAttribute('data-label'))).toEqual(['Date', 'New date']);
    expect(needsYear('2026-11-26', '2026-01-31', '2026-02-01')).toBe(false);
    expect(needsYear('2026-11-26', '2026-12-31', '2027-01-01')).toBe(true);
    expect(needsYear('2026-11-26', '2027-01-31', '2027-02-01')).toBe(true);
    expect(needsYear('2027-01-05', '2027-01-31', '2027-01-30')).toBe(false);
  });

  it('needs a whole number of days other than 0', () => {
    open();
    const submitBtn = dialog().querySelector<HTMLButtonElement>('button[type="submit"]')!;
    for (const days of ['0', '1.5', '']) {
      setInputs('2026-10-13', days);
      expect(submitBtn.disabled, days).toBe(true);
      expect(dialog().querySelector('.trn-shift-preview')!.textContent).toContain('whole number of days');
    }
    // Nothing left to move after the race.
    setInputs('2026-10-19', '3');
    expect(submitBtn.disabled).toBe(true);
    expect(dialog().querySelector('.trn-shift-preview')!.textContent).toContain('No workout to move');
  });

  it('is not offered on a completed plan, and nothing can be dragged there', async () => {
    (store.plans[0] as TrainingPlan).completedAt = Date.now();
    dataListeners.forEach((fn) => fn('plans'));
    await flush();
    expect(root.querySelector('[data-action="shift-plan"]')).toBeNull();
    expect(root.querySelector('[data-move]')).toBeNull();
    expect(root.querySelector('[data-day]')).toBeNull();
  });

  it('hides the undo bar on unmount', async () => {
    drag('dragstart', chip('easy-tue'));
    drag('drop', day('2026-10-14'));
    await flush();
    expect(undoBar().hidden).toBe(false);
    if (typeof cleanup === 'function') cleanup();
    cleanup = undefined;
    expect(undoBar().hidden).toBe(true);
  });
});
