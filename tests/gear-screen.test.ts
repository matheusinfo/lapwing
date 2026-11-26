// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity, Shoe } from '../src/data/types';
import { answerConfirm } from './helpers/confirm';

// In-memory replacement for the IndexedDB layer, with change notifications.
const mem = vi.hoisted(() => {
  const stores = new Map<string, Map<string, { id: string }>>();
  const listeners = new Set<(store: string) => void>();
  const store = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
  const notify = (name: string) => listeners.forEach((fn) => fn(name));
  return { stores, listeners, store, clone, notify };
});

vi.mock('../src/data/db', () => ({
  getAll: async (name: string) => [...mem.store(name).values()].map(mem.clone),
  get: async (name: string, id: string) => {
    const v = mem.store(name).get(id);
    return v ? mem.clone(v) : undefined;
  },
  put: async (name: string, v: { id: string }) => {
    mem.store(name).set(v.id, mem.clone(v));
    mem.notify(name);
  },
  putMany: async (name: string, vs: { id: string }[]) => {
    vs.forEach((v) => mem.store(name).set(v.id, mem.clone(v)));
    mem.notify(name);
  },
  remove: async (name: string, id: string) => {
    mem.store(name).delete(id);
    mem.notify(name);
  },
  listActivities: async () => [...mem.store('activities').values()].map(mem.clone),
  saveActivity: async (a: { id: string }) => {
    mem.store('activities').set(a.id, mem.clone(a));
    mem.notify('activities');
  },
  onDataChange: (fn: (store: string) => void) => {
    mem.listeners.add(fn);
    return () => mem.listeners.delete(fn);
  },
  newId: () => `id-${Math.random().toString(36).slice(2)}`,
}));

const { mount } = await import('../src/screens/gear/index');
const { setLang } = await import('../src/i18n');
const { kmInput, kmValue } = await import('../src/screens/gear/dialogs');
const { shoeKm } = await import('../src/screens/gear/warnings');

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

const run = (id: string, km: number, extra: Partial<Activity> = {}): Activity => ({
  id,
  name: 'Run',
  type: 'run',
  startTime: Date.now() - 86_400_000,
  hasStartTime: true,
  fileName: 'x.gpx',
  importedAt: 0,
  summary: {
    distance: km * 1000,
    elapsedTime: km * 330,
    movingTime: km * 300,
    avgPace: 300,
    elevationGain: 0,
    elevationLoss: 0,
    has: { time: true, ele: false, hr: false, cad: false, temp: false, power: false },
    bounds: [[0, 0], [0, 0]],
  },
  ...extra,
});

const addShoe = (s: Partial<Shoe> & { id: string }) =>
  mem.store('shoes').set(s.id, { name: s.id, startDistance: 0, retireDistance: 700_000, createdAt: 1, ...s });

let root: HTMLElement;
let unmount: void | (() => void);

beforeEach(() => {
  setLang('en');
  mem.stores.clear();
  mem.listeners.clear();
  document.body.innerHTML = '<div id="toast"></div><main></main>';
  root = document.querySelector('main')!;
});

afterEach(() => {
  if (unmount) unmount();
  unmount = undefined;
  vi.restoreAllMocks();
});

describe('gear screen', () => {
  it('shows an empty state and adds a first shoe as default', async () => {
    unmount = mount(root, {});
    await flush();
    expect(root.querySelector('.gear-empty')).not.toBeNull();

    root.querySelector<HTMLButtonElement>('[data-action="add"]')!.click();
    const form = root.querySelector<HTMLFormElement>('.gear-dialog form')!;
    expect((form.elements.namedItem('retire') as HTMLInputElement).value).toBe('700');
    expect((form.elements.namedItem('isDefault') as HTMLInputElement).checked).toBe(true);

    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(form.querySelector<HTMLElement>('.gear-form-error')!.hidden).toBe(false);

    (form.elements.namedItem('name') as HTMLInputElement).value = '<b>Pegasus</b>';
    (form.elements.namedItem('start') as HTMLInputElement).value = '50.5';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();

    const saved = [...mem.store('shoes').values()] as Shoe[];
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: '<b>Pegasus</b>', startDistance: 50_500, retireDistance: 700_000, isDefault: true });
    const card = root.querySelector('.gear-card')!;
    expect(card.querySelector('h2')!.textContent).toBe('<b>Pegasus</b>'); // Escaped, not markup.
    expect(card.textContent).toContain('Default');
  });

  it('renders wear status, retired section and deletes with unassignment', async () => {
    addShoe({ id: 'worn', name: 'Old pair', startDistance: 590_000, isDefault: true });
    addShoe({ id: 'old', name: 'Retired pair', retiredAt: Date.now() - 1000 });
    mem.store('activities').set('r1', run('r1', 10, { shoeId: 'worn' }));
    mem.store('activities').set('r2', run('r2', 5));
    unmount = mount(root, {});
    await flush();

    const card = root.querySelector<HTMLElement>('.gear-card[data-id="worn"]')!;
    expect(card.classList.contains('gear-worn')).toBe(true);
    expect(card.querySelector('.badge.warn')!.textContent).toBe('Wearing out');
    expect(card.textContent).toContain('600 km');
    expect(root.querySelector('.gear-retired .gear-card[data-id="old"]')).not.toBeNull();
    expect(root.querySelector('.gear-hint')!.textContent).toContain('1 run(s) since your shoes went into use have no shoe');

    card.querySelector<HTMLButtonElement>('[data-action="delete"]')!.click();
    const shown = await answerConfirm(true);
    expect(shown.title).toBe('Delete shoe');
    expect(shown.message).toContain('1 run(s)');
    expect(shown.dialog.querySelector('.btn.danger-solid')).not.toBeNull();
    await flush();
    expect(mem.store('shoes').has('worn')).toBe(false);
    expect((mem.store('activities').get('r1') as Activity).shoeId).toBeUndefined();
    expect(root.querySelector('.gear-card[data-id="worn"]')).toBeNull();
  });

  it('bulk-assigns a shoe to past runs with a count preview', async () => {
    addShoe({ id: 's1', name: 'Daily' });
    mem.store('activities').set('r1', run('r1', 10));
    mem.store('activities').set('r2', run('r2', 5, { shoeId: 'x' }));
    mem.store('activities').set('w1', run('w1', 3, { type: 'walk' }));
    unmount = mount(root, {});
    await flush();

    root.querySelector<HTMLButtonElement>('[data-action="assign-all"]')!.click();
    const form = root.querySelector<HTMLFormElement>('.gear-dialog form')!;
    const preview = form.querySelector('.gear-preview')!;
    expect(preview.textContent).toContain('1 run(s)');
    const only = form.elements.namedItem('onlyUnassigned') as HTMLInputElement;
    only.checked = false;
    only.dispatchEvent(new Event('change', { bubbles: true }));
    expect(preview.textContent).toContain('2 run(s)');

    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    const acts = mem.store('activities') as Map<string, Activity>;
    expect(acts.get('r1')!.shoeId).toBe('s1');
    expect(acts.get('r2')!.shoeId).toBe('s1');
    expect(acts.get('w1')!.shoeId).toBeUndefined();
  });

  it('switches the default and retires a shoe', async () => {
    addShoe({ id: 'a', name: 'A', isDefault: true });
    addShoe({ id: 'b', name: 'B' });
    unmount = mount(root, {});
    await flush();
    root.querySelector<HTMLButtonElement>('.gear-card[data-id="b"] [data-action="default"]')!.click();
    await flush();
    const shoes = mem.store('shoes') as Map<string, Shoe>;
    expect(shoes.get('a')!.isDefault).toBe(false);
    expect(shoes.get('b')!.isDefault).toBe(true);

    root.querySelector<HTMLButtonElement>('.gear-card[data-id="b"] [data-action="retire"]')!.click();
    await flush();
    expect(shoes.get('b')!.retiredAt).toBeTypeOf('number');
    expect(shoes.get('b')!.isDefault).toBe(false);
    expect(root.querySelector('.gear-retired .gear-card[data-id="b"]')).not.toBeNull();
  });

  it('sets the in-use day in the form (today for a new shoe) and validates it', async () => {
    addShoe({ id: 'a', name: 'A', createdAt: new Date(2026, 10, 20, 18).getTime() });
    unmount = mount(root, {});
    await flush();
    expect(root.querySelector('.gear-card[data-id="a"]')!.textContent).toContain('In use since');

    root.querySelector<HTMLButtonElement>('.gear-card[data-id="a"] [data-action="edit"]')!.click();
    let form = root.querySelector<HTMLFormElement>('.gear-dialog form')!;
    const since = form.elements.namedItem('since') as HTMLInputElement;
    expect(since.value).toBe('2026-11-20'); // From createdAt when never set.
    since.value = '2026-02-31';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(form.querySelector('.gear-form-error')!.textContent).toBe('Enter a valid date.');
    since.value = '2026-11-02';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect((mem.store('shoes').get('a') as Shoe).inUseSince).toBe('2026-11-02');

    root.querySelector<HTMLButtonElement>('[data-action="add"]')!.click();
    form = root.querySelector<HTMLFormElement>('.gear-dialog form')!;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect((form.elements.namedItem('since') as HTMLInputElement).value).toBe(today);
  });

  it('counts runs without a shoe only from the in-use day and starts the assign tool there', async () => {
    const DAY = 86_400_000;
    const ago = (n: number) => Date.now() - n * DAY;
    const day = (ms: number) => {
      const d = new Date(ms);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    addShoe({ id: 's1', name: 'New pair', isDefault: true, inUseSince: day(ago(10)) });
    addShoe({ id: 's2', name: 'Older pair', inUseSince: day(ago(100)) });
    mem.store('activities').set('old', run('old', 10, { startTime: ago(400) })); // Years of an archive…
    mem.store('activities').set('mid', run('mid', 8, { startTime: ago(50) }));
    mem.store('activities').set('new', run('new', 5, { startTime: ago(2) }));
    unmount = mount(root, {});
    await flush();
    expect(root.querySelector('.gear-hint')!.textContent).toContain('2 run(s)'); // Since the older pair.

    root.querySelector<HTMLButtonElement>('.gear-hint [data-action="assign-all"]')!.click();
    const form = root.querySelector<HTMLFormElement>('.gear-dialog form')!;
    const from = form.elements.namedItem('from') as HTMLInputElement;
    expect(from.value).toBe(day(ago(10))); // The default shoe comes first.
    expect(form.querySelector('.gear-preview')!.textContent).toContain('1 run(s)');

    const shoe = form.elements.namedItem('shoe') as HTMLSelectElement;
    shoe.value = 's2';
    shoe.dispatchEvent(new Event('change', { bubbles: true }));
    expect(from.value).toBe(day(ago(100)));
    expect(form.querySelector('.gear-preview')!.textContent).toContain('2 run(s)');
  });

  it('warns about shoes at or near their limit, retires from the warning and links to their runs', async () => {
    addShoe({ id: 'due', name: 'Worn <out>', startDistance: 695_000, isDefault: true });
    addShoe({ id: 'near', name: 'Almost', startDistance: 640_000 });
    addShoe({ id: 'fine', name: 'Fresh' });
    addShoe({ id: 'gone', name: 'Retired', startDistance: 900_000, retiredAt: Date.now() - 1000 });
    mem.store('activities').set('r1', run('r1', 10, { shoeId: 'due' }));
    unmount = mount(root, {});
    await flush();

    const alerts = [...root.querySelectorAll<HTMLElement>('.gear-alert')];
    expect(alerts.map((li) => li.dataset.id)).toEqual(['due', 'near']);
    expect(alerts[0].textContent).toContain('Worn <out> reached 705 km of 700 km: time to retire it.');
    expect(alerts[0].querySelector('.badge.bad')!.textContent).toBe('Replace');
    expect(alerts[1].textContent).toContain('Almost is at 640 km of 700 km: 60 km to go.');
    expect(alerts[1].querySelector('[data-action="retire"]')).toBeNull();
    expect(root.querySelector('.gear-card[data-id="due"]')!.classList.contains('gear-replace')).toBe(true);
    expect(root.querySelector<HTMLAnchorElement>('.gear-card[data-id="due"] a.btn')!.getAttribute('href')).toBe(
      '#/history?range=all&s=due',
    );
    expect(root.querySelector('.gear-card[data-id="fine"] a.btn')).toBeNull(); // No runs yet.

    alerts[0].querySelector<HTMLButtonElement>('[data-action="retire"]')!.click();
    await flush();
    expect((mem.store('shoes').get('due') as Shoe).retiredAt).toBeTypeOf('number');
    expect([...root.querySelectorAll<HTMLElement>('.gear-alert')].map((li) => li.dataset.id)).toEqual(['near']);
  });
});

describe('shoe km fields', () => {
  it('reads plain decimals with the language separator and refuses the rest', () => {
    expect(kmInput('50.5', 'en')).toBe(50_500);
    expect(kmInput('50,5', 'pt-BR')).toBe(50_500);
    expect(kmInput('50.5', 'pt-BR')).toBe(50_500);
    expect(kmInput(' 12 ', 'en')).toBe(12_000);
    expect(kmInput('', 'en')).toBe(0);
    // In English a comma groups thousands: refused rather than read as 1.2 km.
    expect(kmInput('1,200', 'en')).toBeNull();
    for (const bad of ['0x10', '1e3', '-5', '1.2345', '1.2.3', 'abc', '100001']) expect(kmInput(bad, 'en')).toBeNull();
  });

  it('shows the exact stored value, so saving unchanged keeps it', () => {
    expect(kmValue(123_456, 'en')).toBe('123.456');
    expect(kmValue(123_456, 'pt-BR')).toBe('123,456');
    expect(kmInput(kmValue(123_456, 'pt-BR'), 'pt-BR')).toBe(123_456);
    expect(kmValue(700_000, 'en')).toBe('700');
  });

  it('never shows a shoe below its limit as reaching it', () => {
    setLang('en');
    expect(shoeKm(599_960)).toBe('599 km');
    expect(shoeKm(600_000)).toBe('600 km');
    expect(shoeKm(40, 'up')).toBe('0.1 km');
    expect(shoeKm(50_550)).toBe('50.5 km');
  });
});
