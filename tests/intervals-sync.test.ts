import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createIntervalsHandler } from '../intervals/app';
import {
  intervalsStreamsToPoints,
  IntervalsError,
  IntervalsSyncer,
  isIntervalsDuplicate,
  mapIntervalsSport,
  oldestDateParam,
  parseStravaId,
  type IntervalsActivity,
  type IntervalsStream,
} from '../intervals/sync';
import type { Activity, Shoe, TrackPoint } from '../src/data/types';
import { FitBuilder, fitTime, semi } from './helpers/fit-builder';

function sampleFit(startMs: number, count = 4): Uint8Array {
  const b = new FitBuilder();
  b.define(0, 20, [
    { num: 253, type: 'uint32' }, // timestamp
    { num: 0, type: 'sint32' }, // lat
    { num: 1, type: 'sint32' }, // lon
    { num: 2, type: 'uint16' }, // altitude (500m offset, scale 5)
    { num: 3, type: 'uint8' }, // hr
    { num: 4, type: 'uint8' }, // cadence (1 foot)
  ]);
  for (let i = 0; i < count; i++) {
    b.data(0, [
      fitTime(startMs + i * 10_000),
      semi(-23.38 + i * 0.0005),
      semi(-51.95),
      (600 + i + 500) * 5,
      150 + i,
      85,
    ]);
  }
  return b.build();
}

function fakeEcosystem(opts: {
  athlete?: { id: string; name: string };
  activities?: IntervalsActivity[];
  fits?: Record<string, Uint8Array>;
  streams?: Record<string, IntervalsStream[]>;
  initialSync?: { store: string; id: string; data: unknown }[];
  intervalsStatus?: number;
} = {}) {
  const syncRows = new Map<string, { store: string; id: string; seq: number; device: string; deleted: boolean; data?: unknown }>();
  let seq = 0;
  let epoch = 'epoch-1';
  const pushed: { store: string; id: string; data?: unknown }[] = [];

  for (const r of opts.initialSync ?? []) {
    syncRows.set(`${r.store}|${r.id}`, { store: r.store, id: r.id, seq: ++seq, device: 'phone', deleted: false, data: r.data });
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    // Fake Lapwing sync server
    if (url.origin === 'http://sync.test') {
      if (url.pathname === '/api/sync/changes') {
        const since = Number(url.searchParams.get('since') ?? 0);
        const rows = [...syncRows.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq);
        return json({
          epoch,
          changes: rows.map((r) => (r.deleted ? { store: r.store, id: r.id, deleted: true } : { store: r.store, id: r.id, deleted: false, data: r.data })),
          next: rows.length ? rows[rows.length - 1].seq : since,
          more: false,
        });
      }
      if (url.pathname === '/api/sync/push' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          device: string;
          changes: { store: string; id: string; deleted: boolean; data?: unknown }[];
        };
        for (const c of body.changes) {
          syncRows.set(`${c.store}|${c.id}`, { ...c, seq: ++seq, device: body.device });
          pushed.push({ store: c.store, id: c.id, data: c.data });
        }
        return json({ seq });
      }
      return json({ error: 'not found' }, 404);
    }

    // Fake Intervals.icu API
    if (url.origin === 'https://intervals.test') {
      if (opts.intervalsStatus) return json({ error: 'forced' }, opts.intervalsStatus);
      const auth = new Headers(init?.headers).get('authorization');
      if (auth !== `Basic ${Buffer.from('API_KEY:secret-key').toString('base64')}`) {
        return json({ error: 'unauthorized' }, 401);
      }
      if (url.pathname === '/api/v1/athlete/0') {
        return json(opts.athlete ?? { id: 'i100', name: 'Runner' });
      }
      if (url.pathname === '/api/v1/athlete/0/activities') {
        return json(opts.activities ?? []);
      }
      const fitMatch = /^\/api\/v1\/activity\/([^/]+)\/fit-file$/.exec(url.pathname);
      if (fitMatch) {
        const fit = opts.fits?.[decodeURIComponent(fitMatch[1])];
        if (!fit) return new Response('not found', { status: 404 });
        return new Response(new Uint8Array(fit), { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
      }
      const streamMatch = /^\/api\/v1\/activity\/([^/]+)\/streams\.json$/.exec(url.pathname);
      if (streamMatch) {
        const st = opts.streams?.[decodeURIComponent(streamMatch[1])];
        if (!st) return new Response('not found', { status: 404 });
        return json(st);
      }
    }
    return json({ error: 'unexpected url' }, 404);
  };

  return {
    fetchFn,
    pushed,
    syncRows,
    deleteActivity(id: string) {
      syncRows.set(`activities|${id}`, { store: 'activities', id, seq: ++seq, device: 'phone', deleted: true });
    },
    resetSync(nextEpoch: string) {
      syncRows.clear();
      seq = 0;
      epoch = nextEpoch;
    },
  };
}

describe('Intervals.icu pure helpers', () => {
  it('maps running and walking sports and ignores others', () => {
    expect(mapIntervalsSport('Run')).toBe('run');
    expect(mapIntervalsSport('VirtualRun')).toBe('run');
    expect(mapIntervalsSport('TrailRun')).toBe('trail-run');
    expect(mapIntervalsSport('Walk')).toBe('walk');
    expect(mapIntervalsSport('Hike')).toBe('walk');
    expect(mapIntervalsSport('Ride')).toBeNull();
    expect(mapIntervalsSport(undefined)).toBeNull();
  });

  it('parses numeric and string Strava IDs', () => {
    expect(parseStravaId(12345)).toBe(12345);
    expect(parseStravaId('987654')).toBe(987654);
    expect(parseStravaId('abc')).toBeUndefined();
    expect(parseStravaId(null)).toBeUndefined();
  });

  it('converts Intervals.icu split latlng streams (data + data2) and doubles single-foot cadence', () => {
    const start = Date.UTC(2026, 11, 16, 22, 0, 0);
    const pts = intervalsStreamsToPoints(
      [
        { type: 'latlng', data: [null, -23.38, -23.381], data2: [null, -51.95, -51.951] },
        { type: 'time', data: [0, 5, 10] },
        { type: 'altitude', data: [null, 550, 552] },
        { type: 'heartrate', data: [0, 145, 152] },
        { type: 'cadence', data: [null, 84, 170] },
        { type: 'watts', data: [null, 240, 255] },
      ],
      start,
    );
    expect(pts).toEqual([
      { lat: -23.38, lon: -51.95, ele: 550, time: start + 5_000, hr: 145, cad: 168, power: 240 },
      { lat: -23.381, lon: -51.951, ele: 552, time: start + 10_000, hr: 152, cad: 170, power: 255 },
    ]);
  });

  it('computes oldestDateParam for lookback days and full history', () => {
    const now = Date.UTC(2026, 11, 18, 12, 0, 0);
    expect(oldestDateParam(30, now)).toBe('2026-11-18');
    expect(oldestDateParam(0, now)).toBe('2000-01-01');
  });

  it('matches duplicates by intervalsId, stravaId, or start+distance', () => {
    const base: Activity = {
      id: 'a1',
      name: 'Run',
      type: 'run',
      startTime: Date.UTC(2026, 11, 16, 22, 0, 0),
      hasStartTime: true,
      fileName: 'run.fit',
      importedAt: Date.now(),
      summary: {
        distance: 5000,
        elapsedTime: 1500,
        movingTime: 1500,
        elevationGain: 20,
        elevationLoss: 20,
        has: { time: true, ele: true, hr: false, cad: false, temp: false, power: false },
        bounds: [[-51.95, -23.38], [-51.94, -23.37]],
      },
      intervalsId: 'i1',
      stravaId: 777,
    };
    expect(isIntervalsDuplicate({ intervalsId: 'i1', startTime: 0, distance: 0 }, [base])?.id).toBe('a1');
    expect(isIntervalsDuplicate({ intervalsId: 'i2', stravaId: 777, startTime: 0, distance: 0 }, [base])?.id).toBe('a1');
    expect(
      isIntervalsDuplicate({ intervalsId: 'i2', startTime: base.startTime + 30_000, distance: 5040 }, [base])?.id,
    ).toBe('a1');
    expect(
      isIntervalsDuplicate({ intervalsId: 'i2', startTime: base.startTime + 120_000, distance: 5000 }, [base]),
    ).toBeUndefined();
  });
});

describe('IntervalsSyncer', () => {
  it('imports new Huawei FIT runs, tags the default shoe, falls back to streams, and skips duplicates/non-runs', async () => {
    const t1 = Date.UTC(2026, 11, 15, 22, 0, 0);
    const t2 = Date.UTC(2026, 11, 16, 22, 0, 0);
    const tExisting = Date.UTC(2026, 11, 14, 22, 0, 0);

    const shoe: Shoe = {
      id: 'shoe-1',
      name: 'Pegasus',
      startDistance: 0,
      retireDistance: 700_000,
      isDefault: true,
      inUseSince: '2026-12-01',
      createdAt: Date.UTC(2026, 11, 1),
    };
    const existingAct: Activity = {
      id: 'existing-1',
      name: 'Corrida ao ar livre',
      type: 'run',
      startTime: tExisting,
      hasStartTime: true,
      fileName: 'old.fit',
      importedAt: tExisting,
      summary: {
        distance: 3565,
        elapsedTime: 1500,
        movingTime: 1500,
        elevationGain: 10,
        elevationLoss: 10,
        has: { time: true, ele: true, hr: true, cad: true, temp: false, power: false },
        bounds: [[-51.95, -23.38], [-51.94, -23.37]],
      },
    };

    const eco = fakeEcosystem({
      athlete: { id: 'i852885', name: 'matheusinfo' },
      initialSync: [
        { store: 'shoes', id: shoe.id, data: shoe },
        { store: 'activities', id: existingAct.id, data: existingAct },
      ],
      activities: [
        // Already in Lapwing (within 1s and 2% distance)
        { id: 'i-dup', name: 'Evening Run', type: 'Run', start_date: new Date(tExisting + 1000).toISOString(), distance: 3590, stream_types: ['latlng', 'time'] },
        // New run with FIT file
        { id: 'i-fit', name: 'Evening Run', type: 'Run', start_date: new Date(t1).toISOString(), distance: 200, stream_types: ['latlng', 'time'] },
        // New trail run without FIT (uses streams fallback)
        { id: 'i-stream', name: 'Trail Morning', type: 'TrailRun', start_date: new Date(t2).toISOString(), distance: 300, stream_types: ['latlng', 'time'] },
        // Treadmill without GPS
        { id: 'i-indoor', name: 'Treadmill', type: 'Run', start_date: new Date(t2 + 3600_000).toISOString(), distance: 5000, stream_types: ['time', 'heartrate'] },
        // Other sport
        { id: 'i-ride', name: 'Bike', type: 'Ride', start_date: new Date(t2 + 7200_000).toISOString(), distance: 20_000, stream_types: ['latlng'] },
      ],
      fits: {
        'i-fit': sampleFit(t1),
      },
      streams: {
        'i-stream': [
          { type: 'latlng', data: [-23.38, -23.381, -23.382], data2: [-51.95, -51.95, -51.95] },
          { type: 'time', data: [0, 30, 60] },
          { type: 'heartrate', data: [140, 148, 155] },
        ],
      },
    });

    let seqId = 0;
    const syncer = new IntervalsSyncer({
      apiKey: 'secret-key',
      syncUrl: 'http://sync.test',
      apiBase: 'https://intervals.test/api/v1',
      lookbackDays: 30,
      pollMinutes: 15,
      fetch: eco.fetchFn,
      now: () => Date.UTC(2026, 11, 18, 12, 0, 0),
      newId: () => `id-${++seqId}`,
    });

    const res = await syncer.sync();
    expect(res).toEqual({
      imported: 2,
      duplicates: 1,
      skipped: 1,
      ignored: 1,
      failed: 0,
      importedNames: ['Evening Run', 'Trail Morning'],
    });

    // Two activities + two tracks pushed
    expect(eco.pushed.map((p) => `${p.store}:${p.id}`)).toEqual([
      'activities:id-1',
      'tracks:id-1',
      'activities:id-2',
      'tracks:id-2',
    ]);
    const act1 = eco.pushed[0].data as Activity;
    expect(act1).toMatchObject({
      id: 'id-1',
      name: 'Evening Run',
      type: 'run',
      source: 'intervals',
      intervalsId: 'i-fit',
      shoeId: 'shoe-1',
    });
    expect((eco.pushed[1].data as { points: TrackPoint[] }).points).toHaveLength(4);
    const act2 = eco.pushed[2].data as Activity;
    expect(act2).toMatchObject({
      id: 'id-2',
      name: 'Trail Morning',
      type: 'trail-run',
      source: 'intervals',
      intervalsId: 'i-stream',
      shoeId: 'shoe-1',
    });

    // Second automatic poll skips everything cleanly.
    const second = await syncer.sync();
    expect(second.imported).toBe(0);
    expect(second.duplicates).toBe(3);
  });

  it('remembers deleted runs across restarts via stateFile, and resets when sync epoch changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lapwing-iv-'));
    const stateFile = join(dir, 'state.json');
    try {
      const t1 = Date.UTC(2026, 11, 16, 22, 0, 0);
      const eco = fakeEcosystem({
        activities: [{ id: 'i-one', name: 'One', type: 'Run', start_date: new Date(t1).toISOString(), distance: 200, stream_types: ['latlng'] }],
        fits: { 'i-one': sampleFit(t1) },
      });

      const make = () =>
        new IntervalsSyncer({
          apiKey: 'secret-key',
          syncUrl: 'http://sync.test',
          apiBase: 'https://intervals.test/api/v1',
          lookbackDays: 30,
          pollMinutes: 15,
          stateFile,
          fetch: eco.fetchFn,
          now: () => Date.UTC(2026, 11, 18),
          newId: () => 'run-1',
        });

      const s1 = make();
      expect((await s1.sync()).imported).toBe(1);

      // User deletes the run in Lapwing; container restarts.
      eco.deleteActivity('run-1');
      const s2 = make();
      // Auto poll does NOT re-import the deleted run.
      expect((await s2.sync()).imported).toBe(0);
      // Manual sync (force: true) CAN re-import it if user asks.
      expect((await s2.sync({ force: true })).imported).toBe(1);

      // Sync server database reset (new epoch): auto poll re-imports cleanly.
      eco.resetSync('epoch-2');
      expect((await s2.sync()).imported).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('surfaces authentication failures cleanly', async () => {
    const eco = fakeEcosystem({ intervalsStatus: 401 });
    const syncer = new IntervalsSyncer({
      apiKey: 'secret-key',
      syncUrl: 'http://sync.test',
      apiBase: 'https://intervals.test/api/v1',
      lookbackDays: 30,
      pollMinutes: 15,
      fetch: eco.fetchFn,
    });
    await expect(syncer.sync()).rejects.toBeInstanceOf(IntervalsError);
    expect(syncer.status().lastError).toContain('401');
  });
});

describe('Intervals HTTP handler', () => {
  it('serves /healthz, /api/intervals/status and POST /api/intervals/sync', async () => {
    const t1 = Date.UTC(2026, 11, 16, 22, 0, 0);
    const eco = fakeEcosystem({
      athlete: { id: 'i852885', name: 'matheusinfo' },
      activities: [{ id: 'i-1', name: 'Morning Run', type: 'Run', start_date: new Date(t1).toISOString(), distance: 200, stream_types: ['latlng'] }],
      fits: { 'i-1': sampleFit(t1) },
    });
    const syncer = new IntervalsSyncer({
      apiKey: 'secret-key',
      syncUrl: 'http://sync.test',
      apiBase: 'https://intervals.test/api/v1',
      lookbackDays: 30,
      pollMinutes: 15,
      fetch: eco.fetchFn,
      now: () => Date.UTC(2026, 11, 18),
    });

    const srv = createServer((req, res) => void createIntervalsHandler(syncer)(req, res));
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const addr = srv.address();
    const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
    try {
      const hz = await fetch(`${base}/healthz`);
      expect(hz.status).toBe(200);
      expect(await hz.text()).toBe('ok\n');

      const st = await fetch(`${base}/api/intervals/status`);
      expect(st.status).toBe(200);
      expect(await st.json()).toMatchObject({ app: 'lapwing-intervals', configured: true, pollMinutes: 15 });

      const syncRes = await fetch(`${base}/api/intervals/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: 30 }),
      });
      expect(syncRes.status).toBe(200);
      const payload = (await syncRes.json()) as { athlete: { name: string }; result: { imported: number } };
      expect(payload.athlete.name).toBe('matheusinfo');
      expect(payload.result.imported).toBe(1);

      const bad = await fetch(`${base}/api/intervals/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: -5 }),
      });
      expect(bad.status).toBe(400);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
