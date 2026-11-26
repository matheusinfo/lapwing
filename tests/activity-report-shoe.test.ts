// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity, Shoe, TrackPoint } from '../src/data/types';

// The report's shoe picker: an in-memory database, and stubs for the map and charts.
const mem = vi.hoisted(() => ({
  activity: undefined as Activity | undefined,
  shoes: [] as Shoe[],
  saved: [] as Activity[],
  listeners: new Set<(store: string) => void>(),
  failShoes: false,
}));

vi.mock('../src/data/db', () => ({
  getActivity: async () => structuredClone(mem.activity),
  getTrack: async () =>
    Array.from({ length: 200 }, (_, i): TrackPoint => ({ lat: -23.5 + i * 0.00005, lon: -46.6, time: 1_700_000_000_000 + i * 3000 })),
  getSettings: async () => ({ maxHr: 190, restingHr: 60, hrZoneBounds: [0.6, 0.7, 0.8, 0.9] }),
  getAll: async (store: string) => {
    if (store !== 'shoes') return [];
    if (mem.failShoes) throw new Error('blocked');
    return structuredClone(mem.shoes);
  },
  saveActivity: async (a: Activity) => {
    mem.saved.push(structuredClone(a));
    mem.activity = structuredClone(a);
  },
  deleteActivity: async () => {},
  onDataChange: (fn: (store: string) => void) => {
    mem.listeners.add(fn);
    return () => mem.listeners.delete(fn);
  },
}));
vi.mock('../src/screens/activity/report-map', () => ({
  createReportMap: () => ({ destroy() {}, setMode: () => null, highlight() {} }),
}));
vi.mock('../src/screens/activity/charts', () => ({
  createStreamCharts: () => ({ destroy() {} }),
  createZonesChart: () => ({ destroy() {} }),
}));
vi.mock('../src/ui/chart-theme', () => ({
  Chart: class {},
  chartColors: { pace: '#00f', hr: '#f00', ele: '#888', cad: '#80f', power: '#f80', grid: '#eee' },
}));
vi.mock('../src/ui/toast', () => ({ showToast: () => {} }));

const { mountReportPage } = await import('../src/screens/activity/report-page');
const { setLang } = await import('../src/i18n');

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

const shoe = (id: string, extra: Partial<Shoe> = {}): Shoe => ({
  id,
  name: id,
  startDistance: 0,
  retireDistance: 700_000,
  createdAt: 0,
  ...extra,
});

function activity(extra: Partial<Activity> = {}): Activity {
  return {
    id: 'a1',
    name: 'Morning run',
    type: 'run',
    startTime: 1_700_000_000_000,
    hasStartTime: true,
    fileName: 'run.gpx',
    importedAt: 0,
    summary: {
      distance: 1100,
      elapsedTime: 597,
      movingTime: 597,
      avgPace: 540,
      elevationGain: 0,
      elevationLoss: 0,
      has: { time: true, ele: false, hr: false, cad: false, temp: false, power: false },
      bounds: [[-46.6, -23.5], [-46.6, -23.49]],
    },
    ...extra,
  };
}

let root: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  setLang('en');
  mem.shoes = [];
  mem.saved = [];
  mem.listeners.clear();
  mem.failShoes = false;
  document.body.innerHTML = '<main></main>';
  root = document.querySelector('main')!;
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
});

const picker = () => root.querySelector<HTMLSelectElement>('.act-shoe select');

describe('report shoe picker', () => {
  it('shows the run shoe, lists shoes in use then retired ones, and saves a change', async () => {
    mem.activity = activity({ shoeId: 'old' });
    mem.shoes = [shoe('b-pair'), shoe('a-default', { isDefault: true }), shoe('old', { name: 'Old <pair>', retiredAt: 1 })];
    unmount = mountReportPage(root, 'a1');
    await flush();

    const select = picker()!;
    expect(select.value).toBe('old');
    expect([...select.options].map((o) => o.value)).toEqual(['', 'a-default', 'b-pair', 'old']);
    expect(select.querySelector('optgroup')!.label).toBe('Retired');
    expect(select.querySelector('option[value="old"]')!.textContent).toBe('Old <pair>'); // Escaped.

    select.value = 'b-pair';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(mem.saved.at(-1)!.shoeId).toBe('b-pair');

    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(mem.saved.at(-1)!.shoeId).toBeUndefined();
  });

  it('keeps a deleted shoe visible and rebuilds only the field when shoes change', async () => {
    mem.activity = activity({ shoeId: 'gone' });
    mem.shoes = [shoe('s1')];
    unmount = mountReportPage(root, 'a1');
    await flush();
    expect(picker()!.value).toBe('gone');
    expect(picker()!.selectedOptions[0].textContent).toBe('Deleted shoe');

    const notes = root.querySelector('.act-notes textarea')!;
    mem.shoes = [shoe('s1'), shoe('s2', { name: 'New pair' })];
    mem.listeners.forEach((fn) => fn('shoes'));
    await flush();
    expect([...picker()!.options].map((o) => o.textContent)).toContain('New pair');
    expect(root.querySelector('.act-notes textarea')).toBe(notes); // The rest of the report stays.
  });

  it('saves an edit on top of changes made elsewhere, and follows them', async () => {
    mem.activity = activity({ shoeId: 's1' });
    mem.shoes = [shoe('s1')];
    unmount = mountReportPage(root, 'a1');
    await flush();

    // Another tab removes the shoe from the run; this page hasn't heard yet.
    mem.activity = activity();
    const rpe = root.querySelector<HTMLSelectElement>('select[name="rpe"]')!;
    rpe.value = '7';
    rpe.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(mem.saved.at(-1)!.rpe).toBe(7);
    expect(mem.saved.at(-1)!.shoeId).toBeUndefined();

    // A change notification updates the picker.
    mem.activity = { ...mem.activity!, shoeId: 's1' };
    mem.listeners.forEach((fn) => fn('activities'));
    await flush();
    expect(picker()!.value).toBe('s1');
  });

  it('does not bring back a run deleted elsewhere', async () => {
    mem.activity = activity();
    unmount = mountReportPage(root, 'a1');
    await flush();
    mem.activity = undefined;
    const rpe = root.querySelector<HTMLSelectElement>('select[name="rpe"]')!;
    rpe.value = '5';
    rpe.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(mem.saved).toEqual([]);
  });

  it('is only for runs and trail runs, and links to the shoes screen when there are none', async () => {
    mem.activity = activity({ type: 'walk' });
    mem.shoes = [shoe('s1')];
    unmount = mountReportPage(root, 'a1');
    await flush();
    expect(root.querySelector('.act-shoe')).toBeNull();
    unmount();

    mem.activity = activity({ type: 'trail-run' });
    mem.shoes = [];
    unmount = mountReportPage(root, 'a1');
    await flush();
    expect(picker()).toBeNull();
    expect(root.querySelector<HTMLAnchorElement>('.act-shoe a')!.getAttribute('href')).toBe('#/gear');
  });

  it('still opens the report when the shoes cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mem.activity = activity();
    mem.failShoes = true;
    unmount = mountReportPage(root, 'a1');
    await flush();
    expect(root.querySelector('.act-name')).not.toBeNull();
    expect(root.querySelector('.act-shoe a')).not.toBeNull();
  });
});
