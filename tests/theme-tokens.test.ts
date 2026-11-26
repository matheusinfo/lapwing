// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Layers added to the fake map, to read the route colours from. */
const h = vi.hoisted(() => ({ layers: [] as { id: string; paint: Record<string, unknown> }[] }));

vi.mock('../src/map/base', () => ({
  maplibregl: { GeolocateControl: class {} },
  createBaseMap: () => ({
    addControl() {},
    on() {},
    once(_event: string, fn: () => void) {
      fn();
    },
    addSource() {},
    addLayer(layer: { id: string; paint: Record<string, unknown> }) {
      h.layers.push(layer);
    },
  }),
  whenLoaded: () => Promise.resolve(),
}));

const { chartColors } = await import('../src/ui/chart-theme');
const { RAMPS } = await import('../src/screens/activity/report-map');
const { createRouteMap } = await import('../src/screens/routes/map');

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/style.css'), 'utf8');

/** The custom properties declared in the first `selector { … }` block of style.css. */
function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('\n}', start));
  return new Map([...body.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));
}
const light = tokens(':root');
const dark = tokens(":root[data-theme='dark']");

/** Puts one theme's tokens on <html>, as the stylesheet would (jsdom doesn't load it). */
function applyTokens(set: Map<string, string>) {
  const style = document.documentElement.style;
  style.cssText = '';
  set.forEach((value, name) => style.setProperty(name, value));
}

const range = (prefix: string) => [1, 2, 3, 4, 5].map((i) => `${prefix}${i}`);
const routeColors = () => {
  h.layers.length = 0;
  createRouteMap(document.createElement('div'));
  const dashed = h.layers.find((l) => l.id === 'route-dashed')!.paint['line-color'] as string[];
  return [h.layers.find((l) => l.id === 'route-line')!.paint['line-color'], dashed[3], dashed[4]];
};

beforeEach(() => {
  document.documentElement.style.cssText = '';
});

describe('theme tokens', () => {
  it('keeps the light values of the tokens that replaced fixed colours', () => {
    expect(Object.fromEntries([...light].filter(([k]) => /^--(zone|map-route|map-pace|map-hr|chart-planned|toast-ink)/.test(k)))).toEqual({
      '--toast-ink': '#ffffff',
      '--chart-planned': '#2a78d6',
      '--zone-1': '#74c0fc',
      '--zone-2': '#69db7c',
      '--zone-3': '#ffd43b',
      '--zone-4': '#ffa94d',
      '--zone-5': '#ff6b6b',
      '--map-route': '#e8590c',
      '--map-route-pending': '#7c8691',
      '--map-pace-1': '#a5d8ff',
      '--map-pace-2': '#74c0fc',
      '--map-pace-3': '#339af0',
      '--map-pace-4': '#1c7ed6',
      '--map-pace-5': '#1864ab',
      '--map-hr-1': '#ffc9c9',
      '--map-hr-2': '#ffa8a8',
      '--map-hr-3': '#ff6b6b',
      '--map-hr-4': '#f03e3e',
      '--map-hr-5': '#c92a2a',
    });
    expect(css).toMatch(/#toast \{[^}]*color: var\(--toast-ink\);/);
  });

  it('declares every light token for the dark theme too', () => {
    const layout = ['--radius', '--nav-width', '--nav-height'];
    expect([...light.keys()].filter((k) => !dark.has(k) && !layout.includes(k))).toEqual([]);
  });

  it.each([
    ['light', light],
    ['dark', dark],
  ] as const)('chart and map colours resolve from the %s tokens', (_name, set) => {
    applyTokens(set);
    expect(chartColors.zones).toEqual(range('--zone-').map((k) => set.get(k)));
    expect(chartColors.planned).toBe(set.get('--chart-planned'));
    expect(RAMPS.pace).toEqual(range('--map-pace-').map((k) => set.get(k)));
    expect(RAMPS.hr).toEqual(range('--map-hr-').map((k) => set.get(k)));
    expect(routeColors()).toEqual(['--map-route', '--map-route', '--map-route-pending'].map((k) => set.get(k)));
  });

  it('reads every colour from its own token, after the modules were loaded', () => {
    // A unique value per token, so a misspelt name (which falls back to the light colour) fails.
    const names = [...range('--zone-'), '--chart-planned', ...range('--map-pace-'), ...range('--map-hr-'), '--map-route', '--map-route-pending'];
    const sentinel = new Map(names.map((k, i) => [k, `#0000${String(i + 10).padStart(2, '0')}`]));
    applyTokens(sentinel);
    expect(chartColors.zones).toEqual(range('--zone-').map((k) => sentinel.get(k)));
    expect(chartColors.planned).toBe(sentinel.get('--chart-planned'));
    expect(RAMPS.pace).toEqual(range('--map-pace-').map((k) => sentinel.get(k)));
    expect(RAMPS.hr).toEqual(range('--map-hr-').map((k) => sentinel.get(k)));
    expect(routeColors()).toEqual(['--map-route', '--map-route', '--map-route-pending'].map((k) => sentinel.get(k)));
  });
});
