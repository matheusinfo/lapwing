// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity, TrackPoint } from '../src/data/types';

// The report's map colour mode (pace / heart rate) across remounts: the shell
// remounts the screen when the theme changes. Stubs for the database, map and charts.
const mem = vi.hoisted(() => ({
  activities: new Map<string, Activity>(),
  /** Every mode the map was coloured with, in order. */
  modes: [] as string[],
}));

vi.mock('../src/data/db', () => ({
  getActivity: async (id: string) => structuredClone(mem.activities.get(id)),
  getTrack: async () =>
    Array.from({ length: 200 }, (_, i): TrackPoint => ({
      lat: -23.5 + i * 0.00005,
      lon: -46.6,
      time: 1_700_000_000_000 + i * 3000,
      hr: 140 + (i % 20),
    })),
  getSettings: async () => ({ maxHr: 190, restingHr: 60, hrZoneBounds: [0.6, 0.7, 0.8, 0.9] }),
  getAll: async () => [],
  saveActivity: async () => {},
  deleteActivity: async () => {},
  onDataChange: () => () => {},
}));
vi.mock('../src/screens/activity/report-map', () => ({
  createReportMap: () => ({
    destroy() {},
    setMode: (mode: string) => {
      mem.modes.push(mode);
      return { colors: ['#111', '#222', '#333', '#444', '#555'], from: 140, to: 159 };
    },
    highlight() {},
  }),
}));
vi.mock('../src/screens/activity/charts', () => ({
  createStreamCharts: () => ({ destroy() {} }),
  createZonesChart: () => ({ destroy() {} }),
}));
vi.mock('../src/ui/chart-theme', () => ({
  Chart: class {},
  chartColors: {
    pace: '#00f',
    hr: '#f00',
    ele: '#888',
    cad: '#80f',
    power: '#f80',
    grid: '#eee',
    zones: ['#1', '#2', '#3', '#4', '#5'],
  },
}));
vi.mock('../src/ui/toast', () => ({ showToast: () => {} }));

const { mountReportPage } = await import('../src/screens/activity/report-page');
const { setLang } = await import('../src/i18n');

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

function activity(id: string, has: Partial<Activity['summary']['has']> = {}): Activity {
  return {
    id,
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
      avgHr: 150,
      maxHr: 159,
      elevationGain: 0,
      elevationLoss: 0,
      has: { time: true, ele: false, hr: true, cad: false, temp: false, power: false, ...has },
      bounds: [[-46.6, -23.5], [-46.6, -23.49]],
    },
  };
}

let root: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  setLang('en');
  mem.activities.clear();
  mem.modes = [];
  document.body.innerHTML = '<main></main>';
  root = document.querySelector('main')!;
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
});

async function mount(id: string) {
  unmount?.();
  unmount = mountReportPage(root, id);
  await flush();
}

const pressed = () => root.querySelector<HTMLButtonElement>('.act-toggle button[aria-pressed="true"]')?.dataset.mode;
const button = (mode: string) => root.querySelector<HTMLButtonElement>(`.act-toggle button[data-mode="${mode}"]`)!;

// Module state persists between tests: each test uses its own run ids.
describe('report map colour mode', () => {
  it('keeps the chosen mode when the screen is remounted (e.g. a theme change)', async () => {
    mem.activities.set('keep', activity('keep'));
    await mount('keep');
    expect(pressed()).toBe('pace');

    button('hr').click();
    expect(pressed()).toBe('hr');
    expect(root.querySelector('.act-legend')!.textContent).toMatch(/bpm/);

    await mount('keep');
    expect(pressed()).toBe('hr');
    expect(mem.modes.at(-1)).toBe('hr');
    expect(root.querySelector('.act-legend')!.textContent).toMatch(/bpm/);

    // Also across a language change (re-render without remount).
    setLang('pt-BR');
    expect(pressed()).toBe('hr');
    expect(mem.modes.at(-1)).toBe('hr');
  });

  it('does not carry the mode over to another run', async () => {
    mem.activities.set('first', activity('first'));
    mem.activities.set('second', activity('second'));
    await mount('first');
    button('hr').click();

    await mount('second');
    expect(pressed()).toBe('pace');
    expect(mem.modes.at(-1)).toBe('pace');

    // Back on the first run (same page load), its own choice is still there.
    await mount('first');
    expect(pressed()).toBe('hr');
  });

  it('goes back to pace once the user picks it again', async () => {
    mem.activities.set('back', activity('back'));
    await mount('back');
    button('hr').click();
    button('pace').click();
    await mount('back');
    expect(pressed()).toBe('pace');
  });

  it('falls back to a mode the run has', async () => {
    mem.activities.set('no-time', activity('no-time', { time: false }));
    await mount('no-time');
    expect(pressed()).toBe('hr');
    expect(button('pace')).toBeNull();
  });
});
