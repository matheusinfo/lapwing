// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = vi.hoisted(() => ({
  routes: new Map<string, { id: string } & Record<string, unknown>>(),
  plans: [] as unknown[],
  workouts: [] as unknown[],
  ids: 0,
}));

vi.mock('../src/data/db', () => ({
  newId: () => `new${++mem.ids}`,
  get: async (_s: string, id: string) => structuredClone(mem.routes.get(id)),
  getAll: async (store: string) =>
    store === 'routes'
      ? [...mem.routes.values()].map((r) => structuredClone(r))
      : store === 'plans'
        ? structuredClone(mem.plans)
        : store === 'workouts'
          ? structuredClone(mem.workouts)
          : [],
  put: async (_s: string, value: { id: string }) => void mem.routes.set(value.id, structuredClone(value)),
  remove: async (_s: string, id: string) => void mem.routes.delete(id),
  listActivities: async () => [],
  getActivity: async () => undefined,
  getTrack: async () => [],
  getSettings: async () => ({ maxHr: 190, restingHr: 60, hrZoneBounds: [0.6, 0.7, 0.8, 0.9] }),
}));

import { COACH_TOOLS } from '../coach/prompt';
import { buildRoute } from '../src/data/routes';
import type { Segment } from '../src/data/types';
import { runTool } from '../src/screens/coach/tools';
import type { LngLat } from '../src/types';

// A straight course north, ~111 m per point, climbing 2 m per point.
const course = (points: number): { waypoints: LngLat[]; segments: Segment[] } => {
  const coords = Array.from({ length: points }, (_, i) => [-51.93, -23.42 + i * 0.001, 500 + i * 2] as [number, number, number]);
  const from: LngLat = [coords[0][0], coords[0][1]];
  const to: LngLat = [coords[points - 1][0], coords[points - 1][1]];
  return { waypoints: [from, to], segments: [{ from, to, kind: 'imported', status: 'ready', coords }] };
};
const save = (id: string, name: string, updatedAt: number, points = 30) =>
  mem.routes.set(id, buildRoute({ id, name, ...course(points), createdAt: 1, updatedAt }) as never);

beforeEach(() => {
  mem.routes.clear();
  mem.plans = [];
  mem.workouts = [];
  localStorage.clear();
});

describe('coach route tools', () => {
  it('declares only tools the browser can run', async () => {
    for (const tool of COACH_TOOLS) {
      const res = await runTool(tool.name, {});
      expect(res.content).not.toMatch(/^Unknown tool/);
    }
  });

  it('lists the saved routes, newest first, marking the one open in the editor', async () => {
    expect((await runTool('list_saved_routes', {})).content).toMatch(/no saved routes/);
    save('r1', 'Meia de Maringá', 10);
    save('r2', 'Volta | do Ingá', 20, 10);
    localStorage.setItem('lapwing:route-id', 'r1');
    const { content, isError } = await runTool('list_saved_routes', {});
    expect(isError).toBeUndefined();
    expect(content).toContain('2 saved routes');
    const rows = content.split('\n').filter((l) => l.startsWith('| r'));
    expect(rows[0]).toMatch(/^\| r2 \| Volta \/ do Ingá \| 1\.00 km \| \+18 m \|/);
    expect(rows[1]).toMatch(/^\| r1 \| Meia de Maringá \| 3\.2\d km \| \+58 m \| \d{4}-\d\d-\d\d \| yes \|$/);
  });

  it('gives one saved route with its km-by-km elevation', async () => {
    save('r1', 'Meia de Maringá', 10);
    const { content } = await runTool('get_saved_route', { id: 'r1' });
    expect(content).toMatch(/^Route "Meia de Maringá" \(id r1\): 3\.2\d km\./);
    expect(content).toContain('Total climb +58 m');
    expect(content).toContain('| km | elevation | gain | loss | avg grade |');
    expect(content).toContain('| 0–1 |');

    expect(await runTool('get_saved_route', {})).toEqual({ content: 'id is required.', isError: true });
    const missing = await runTool('get_saved_route', { id: 'nope' });
    expect(missing.isError).toBe(true);
    expect(missing.content).toContain('list_saved_routes');
  });

  it('reads the route open in the editor, moving an old draft first', async () => {
    expect((await runTool('get_current_route', {})).content).toMatch(/^No route is open/);

    const { waypoints, segments } = course(12);
    localStorage.setItem('lapwing:route', JSON.stringify({ waypoints, segments }));
    localStorage.setItem('lapwing:name', JSON.stringify('Treino na pista'));
    const res = await runTool('get_current_route', {});
    expect(res.content).toMatch(/^Route "Treino na pista" \(id new1\): 1\.22 km\./);
    expect(localStorage.getItem('lapwing:route')).toBeNull();
    expect(localStorage.getItem('lapwing:route-id')).toBe('new1');

    save('r9', 'Outra', 30);
    localStorage.setItem('lapwing:route-id', 'r9');
    expect((await runTool('get_current_route', {})).content).toMatch(/^Route "Outra" \(id r9\)/);
    localStorage.setItem('lapwing:route-id', 'deleted');
    expect((await runTool('get_current_route', {})).content).toMatch(/^No route is open/);
  });

  it('warns when some legs are still straight placeholders', async () => {
    const { waypoints, segments } = course(5);
    segments[0].status = 'failed';
    mem.routes.set('r1', buildRoute({ id: 'r1', name: '', waypoints, segments, createdAt: 1, updatedAt: 1 }) as never);
    const { content } = await runTool('get_saved_route', { id: 'r1' });
    expect(content).toMatch(/^Route "unnamed"/);
    expect(content).toContain('straight lines');
  });
  it('names the saved route of each plan workout, so its id can be looked up', async () => {
    save('r1', 'Meia | de Maringá', 10);
    mem.plans = [{ id: 'p1', name: 'Meia', goal: 'half', raceDate: '2026-12-06', createdAt: 0 }];
    mem.workouts = [
      { id: 'w1', planId: 'p1', date: '2026-12-06', kind: 'race', title: 'Prova', distance: 21100, routeId: 'r1' },
      { id: 'w2', planId: 'p1', date: '2026-11-29', kind: 'long', title: '', distance: 16000, routeId: 'deleted' },
    ];
    const { content } = await runTool('get_training_plan', {}, '2026-11-26');
    const lines = content.split('\n');
    expect(lines.find((l) => l.startsWith('- 2026-12-06'))).toMatch(/· route "Meia \| de Maringá" \(id r1, 3\.2\d km\) ·/);
    // A route deleted since is left out.
    expect(lines.find((l) => l.startsWith('- 2026-11-29'))).not.toContain('route');
    expect(content).toContain('call get_saved_route with its id');

    mem.workouts = [{ id: 'w3', planId: 'p1', date: '2026-11-29', kind: 'easy', title: '' }];
    expect((await runTool('get_training_plan', {}, '2026-11-26')).content).not.toContain('get_saved_route');
  });
});
