/**
 * Intervals.icu → Lapwing sync engine.
 *
 * Polls the athlete's Intervals.icu activities (e.g. synced automatically from
 * Huawei Health / Garmin / Coros / Polar) and pushes new runs directly to the
 * Lapwing sync server (`sync/server.py`), so every device gets them on its next
 * pull — even if the phone was closed when the run finished.
 *
 * Uses Lapwing's own FIT parser (`parseActivityFit`), summary calculation
 * (`computeSummary`) and shoe assignment (`shoeForImport`), with a fallback to
 * Intervals.icu JSON streams when an activity has no FIT file.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { computeSummary } from '../src/data/analysis';
import { parseActivityFit } from '../src/data/parse-fit';
import { shoeForImport } from '../src/data/shoes';
import type { Activity, ActivityType, Shoe, TrackPoint } from '../src/data/types';

export const INTERVALS_API = 'https://intervals.icu/api/v1';
export const SYNC_DEVICE = 'lapwing-intervals';
const DAY_MS = 86_400_000;
const STREAM_TYPES = 'latlng,time,altitude,fixed_altitude,heartrate,cadence,temp,watts,distance';

export interface IntervalsAthlete {
  id: string;
  name: string;
}

export interface IntervalsActivity {
  id: string;
  name?: string | null;
  type?: string | null;
  start_date?: string | null;
  start_date_local?: string | null;
  distance?: number | null;
  strava_id?: number | string | null;
  stream_types?: string[] | null;
  source?: string | null;
  device_name?: string | null;
}

export interface IntervalsStream {
  type: string;
  data?: (number | null)[] | null;
  data2?: (number | null)[] | null;
}

export interface IntervalsSyncResult {
  imported: number;
  duplicates: number;
  skipped: number;
  ignored: number;
  failed: number;
  importedNames: string[];
}

export interface IntervalsStatus {
  app: 'lapwing-intervals';
  configured: boolean;
  athlete: IntervalsAthlete | null;
  syncing: boolean;
  pollMinutes: number;
  lastSyncAt: number | null;
  lastResult: IntervalsSyncResult | null;
  lastError: string | null;
}

export interface IntervalsSyncerConfig {
  /** Personal Intervals.icu API key. When empty, sync stays unconfigured. */
  apiKey?: string;
  /** Athlete ID or "0" (default) for the athlete tied to the API key. */
  athleteId?: string;
  /** Base URL of the Lapwing sync server (e.g. "http://sync:8000"). */
  syncUrl: string;
  /** Default number of past days to check on each poll (0 = all history). */
  lookbackDays: number;
  /** Background poll interval in minutes (0 = manual only). */
  pollMinutes: number;
  /** Optional path to persist handled activity IDs across restarts. */
  stateFile?: string;
  /** Base URL of Intervals.icu API (overridable in tests). */
  apiBase?: string;
  fetch?: typeof fetch;
  now?: () => number;
  newId?: () => string;
}

export class IntervalsError extends Error {
  constructor(
    readonly code: 'auth' | 'rate_limit' | 'network' | 'http' | 'sync_server',
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'IntervalsError';
  }
}

// ---- Pure mapping helpers ----

/** Intervals.icu activity type → Lapwing ActivityType, or null for other sports. */
export function mapIntervalsSport(type: string | null | undefined): ActivityType | null {
  switch (type) {
    case 'Run':
    case 'VirtualRun':
      return 'run';
    case 'TrailRun':
      return 'trail-run';
    case 'Walk':
    case 'Hike':
      return 'walk';
    default:
      return null;
  }
}

export function parseStravaId(raw: number | string | null | undefined): number | undefined {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const n = Number(raw);
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  return undefined;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Builds Lapwing TrackPoints from Intervals.icu streams.json.
 * Note: Intervals.icu splits `latlng` into `data` (latitudes) and `data2` (longitudes).
 */
export function intervalsStreamsToPoints(streams: IntervalsStream[], startMs: number): TrackPoint[] {
  const byType = new Map<string, IntervalsStream>();
  for (const s of streams) byType.set(s.type, s);
  const latlng = byType.get('latlng');
  const lats = latlng?.data ?? [];
  const lons = latlng?.data2 ?? [];
  const len = Math.min(lats.length, lons.length);
  const time = byType.get('time')?.data;
  const ele = byType.get('altitude')?.data ?? byType.get('fixed_altitude')?.data;
  const hr = byType.get('heartrate')?.data;
  const cad = byType.get('cadence')?.data;
  const temp = byType.get('temp')?.data;
  const watts = byType.get('watts')?.data;

  const points: TrackPoint[] = [];
  for (let i = 0; i < len; i++) {
    const lat = lats[i];
    const lon = lons[i];
    if (!finite(lat) || !finite(lon)) continue;
    const p: TrackPoint = { lat, lon };
    const e = ele?.[i];
    const t = time?.[i];
    const h = hr?.[i];
    const c = cad?.[i];
    const tc = temp?.[i];
    const w = watts?.[i];
    if (finite(e)) p.ele = e;
    if (finite(t)) p.time = startMs + t * 1000;
    if (finite(h) && h > 0) p.hr = h;
    if (finite(c) && c > 0) p.cad = c < 130 ? c * 2 : c;
    if (finite(tc)) p.temp = tc;
    if (finite(w) && w >= 0) p.power = w;
    points.push(p);
  }
  return points;
}

/**
 * Same-run check used before and after downloading the full track.
 * Matches by Intervals.icu id, Strava id, or start within 60 s and distance within tolerance.
 */
export function isIntervalsDuplicate(
  candidate: { intervalsId: string; stravaId?: number; startTime: number; distance: number },
  existing: Iterable<Activity>,
  tolerance = 50,
): Activity | undefined {
  for (const a of existing) {
    if (a.intervalsId === candidate.intervalsId) return a;
    if (candidate.stravaId !== undefined && a.stravaId === candidate.stravaId) return a;
    if (
      a.hasStartTime &&
      Math.abs(a.startTime - candidate.startTime) <= 60_000 &&
      Math.abs(a.summary.distance - candidate.distance) < tolerance
    ) {
      return a;
    }
  }
  return undefined;
}

/** UTC YYYY-MM-DD for `oldest` query parameter (`days <= 0` fetches all history). */
export function oldestDateParam(days: number, now: number): string {
  if (days <= 0) return '2000-01-01';
  return new Date(now - days * DAY_MS).toISOString().slice(0, 10);
}

// ---- Persisted state ----

interface PersistedState {
  epoch: string | null;
  handledIds: string[];
  lastSyncAt: number | null;
  lastResult: IntervalsSyncResult | null;
}

interface SyncChangesPage {
  epoch: string;
  changes: { store: string; id: string | number; deleted: boolean; data?: unknown }[];
  next: number;
  more: boolean;
}

// ---- Syncer ----

export class IntervalsSyncer {
  private readonly apiKey: string;
  private readonly athleteId: string;
  private readonly syncUrl: string;
  private readonly apiBase: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly stateFile?: string;
  readonly lookbackDays: number;
  readonly pollMinutes: number;

  private athlete: IntervalsAthlete | null = null;
  private epoch: string | null = null;
  private cursor = 0;
  private activities = new Map<string, Activity>();
  private shoes = new Map<string, Shoe>();
  private handledIds = new Set<string>();
  private lastSyncAt: number | null = null;
  private lastResult: IntervalsSyncResult | null = null;
  private lastError: string | null = null;
  private running: Promise<IntervalsSyncResult> | null = null;

  constructor(config: IntervalsSyncerConfig) {
    this.apiKey = config.apiKey?.trim() ?? '';
    this.athleteId = config.athleteId?.trim() || '0';
    this.syncUrl = config.syncUrl.replace(/\/+$/, '');
    this.apiBase = (config.apiBase ?? INTERVALS_API).replace(/\/+$/, '');
    this.fetchFn = config.fetch ?? ((...args) => globalThis.fetch(...args));
    this.now = config.now ?? Date.now;
    this.newId = config.newId ?? randomUUID;
    this.stateFile = config.stateFile;
    this.lookbackDays = Math.max(0, Math.floor(config.lookbackDays));
    this.pollMinutes = Math.max(0, Math.floor(config.pollMinutes));
    this.loadState();
  }

  get configured(): boolean {
    return this.apiKey.length > 0;
  }

  status(): IntervalsStatus {
    return {
      app: 'lapwing-intervals',
      configured: this.configured,
      athlete: this.athlete,
      syncing: this.running !== null,
      pollMinutes: this.pollMinutes,
      lastSyncAt: this.lastSyncAt,
      lastResult: this.lastResult,
      lastError: this.lastError,
    };
  }

  private authHeader(): string {
    return `Basic ${Buffer.from(`API_KEY:${this.apiKey}`).toString('base64')}`;
  }

  private loadState(): void {
    if (!this.stateFile) return;
    try {
      const raw = JSON.parse(readFileSync(this.stateFile, 'utf8')) as Partial<PersistedState>;
      if (typeof raw.epoch === 'string') this.epoch = raw.epoch;
      if (Array.isArray(raw.handledIds)) {
        for (const id of raw.handledIds) if (typeof id === 'string') this.handledIds.add(id);
      }
      if (typeof raw.lastSyncAt === 'number') this.lastSyncAt = raw.lastSyncAt;
      if (raw.lastResult && typeof raw.lastResult === 'object') this.lastResult = raw.lastResult;
    } catch {
      // Missing or unreadable state file: start clean.
    }
  }

  private saveState(): void {
    if (!this.stateFile) return;
    const payload: PersistedState = {
      epoch: this.epoch,
      handledIds: [...this.handledIds],
      lastSyncAt: this.lastSyncAt,
      lastResult: this.lastResult,
    };
    try {
      mkdirSync(dirname(this.stateFile), { recursive: true });
      const tmp = `${this.stateFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      renameSync(tmp, this.stateFile);
    } catch (err) {
      console.warn('intervals: could not save state:', err instanceof Error ? err.message : err);
    }
  }

  // ---- Intervals.icu HTTP ----

  private async intervalsFetch(path: string): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.apiBase}${path}`, {
        headers: { Authorization: this.authHeader(), Accept: 'application/json' },
      });
    } catch (err) {
      throw new IntervalsError('network', err instanceof Error ? err.message : String(err));
    }
    if (res.status === 401 || res.status === 403) {
      throw new IntervalsError('auth', `Intervals.icu rejected API key (HTTP ${res.status})`, res.status);
    }
    if (res.status === 429) {
      throw new IntervalsError('rate_limit', 'Intervals.icu rate limit reached (HTTP 429)', 429);
    }
    return res;
  }

  private async intervalsJson<T>(path: string): Promise<T> {
    const res = await this.intervalsFetch(path);
    if (!res.ok) throw new IntervalsError('http', `Intervals.icu HTTP ${res.status}`, res.status);
    return (await res.json()) as T;
  }

  /** Fetches the athlete name once so the Settings card can display who is connected. */
  async ensureAthlete(): Promise<IntervalsAthlete | null> {
    if (!this.configured) return null;
    if (this.athlete) return this.athlete;
    try {
      const data = await this.intervalsJson<{ id?: string; name?: string }>(`/athlete/${encodeURIComponent(this.athleteId)}`);
      if (data?.id) {
        this.athlete = { id: String(data.id), name: (data.name || data.id).trim() };
      }
    } catch (err) {
      if (err instanceof IntervalsError && err.code === 'auth') throw err;
    }
    return this.athlete;
  }

  // ---- Lapwing sync server HTTP ----

  /** Reads incremental changes from `sync/server.py` to keep `activities` and `shoes` up to date. */
  private async refreshFromSyncServer(): Promise<void> {
    for (;;) {
      let res: Response;
      try {
        res = await this.fetchFn(
          `${this.syncUrl}/api/sync/changes?since=${this.cursor}&device=&stores=activities,shoes`,
          { cache: 'no-store' },
        );
      } catch (err) {
        throw new IntervalsError('sync_server', `Sync server unreachable: ${err instanceof Error ? err.message : err}`);
      }
      if (!res.ok) throw new IntervalsError('sync_server', `Sync server HTTP ${res.status}`, res.status);
      const page = (await res.json()) as SyncChangesPage;
      if (this.epoch !== page.epoch) {
        // First read or the sync database was reset: start from scratch.
        const wasReset = this.epoch !== null;
        this.epoch = page.epoch;
        this.cursor = 0;
        this.activities.clear();
        this.shoes.clear();
        if (wasReset) this.handledIds.clear();
        // If we started from a non-zero cursor on a reset, restart at 0.
        if (page.next > 0 && wasReset) continue;
      }
      for (const c of page.changes) {
        const id = String(c.id);
        if (c.store === 'activities') {
          if (c.deleted) this.activities.delete(id);
          else if (c.data) this.activities.set(id, c.data as Activity);
        } else if (c.store === 'shoes') {
          if (c.deleted) this.shoes.delete(id);
          else if (c.data) this.shoes.set(id, c.data as Shoe);
        }
      }
      this.cursor = page.next;
      if (!page.more) break;
    }
  }

  private async pushActivity(activity: Activity, points: TrackPoint[]): Promise<void> {
    const body = JSON.stringify({
      device: SYNC_DEVICE,
      changes: [
        { store: 'activities', id: activity.id, deleted: false, data: activity },
        { store: 'tracks', id: activity.id, deleted: false, data: { id: activity.id, points } },
      ],
    });
    let res: Response;
    try {
      res = await this.fetchFn(`${this.syncUrl}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    } catch (err) {
      throw new IntervalsError('sync_server', `Sync push failed: ${err instanceof Error ? err.message : err}`);
    }
    if (!res.ok) throw new IntervalsError('sync_server', `Sync push HTTP ${res.status}`, res.status);
    this.activities.set(activity.id, activity);
  }

  // ---- Activity download & conversion ----

  private async fetchPoints(id: string, startMs: number): Promise<TrackPoint[]> {
    // Prefer the FIT file: Lapwing's own parser handles Huawei's -1m altitude placeholders & cadence.
    const fitRes = await this.intervalsFetch(`/activity/${encodeURIComponent(id)}/fit-file`);
    if (fitRes.ok) {
      try {
        const bytes = new Uint8Array(await fitRes.arrayBuffer());
        const parsed = parseActivityFit(bytes);
        if (parsed.points.length >= 2) return parsed.points;
      } catch {
        // Fall through to streams.json if the FIT file cannot be parsed or lacks GPS.
      }
    } else if (fitRes.status !== 404) {
      throw new IntervalsError('http', `Intervals.icu FIT HTTP ${fitRes.status}`, fitRes.status);
    }

    const streamRes = await this.intervalsFetch(
      `/activity/${encodeURIComponent(id)}/streams.json?types=${STREAM_TYPES}`,
    );
    if (streamRes.status === 404) return [];
    if (!streamRes.ok) throw new IntervalsError('http', `Intervals.icu streams HTTP ${streamRes.status}`, streamRes.status);
    const streams = (await streamRes.json()) as IntervalsStream[];
    return Array.isArray(streams) ? intervalsStreamsToPoints(streams, startMs) : [];
  }

  private defaultShoe(): Shoe | undefined {
    for (const s of this.shoes.values()) {
      if (s.isDefault && !s.retiredAt) return s;
    }
    return undefined;
  }

  // ---- Main sync ----

  /**
   * Pulls new runs from Intervals.icu and pushes them to `sync/server.py`.
   * Concurrent calls share one run.
   */
  sync(opts: { days?: number; force?: boolean } = {}): Promise<IntervalsSyncResult> {
    if (this.running) return this.running;
    this.running = this.runSync(opts).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runSync(opts: { days?: number; force?: boolean }): Promise<IntervalsSyncResult> {
    if (!this.configured) {
      throw new IntervalsError('auth', 'Intervals.icu API key is not configured.');
    }
    const days = opts.days !== undefined ? Math.max(0, Math.floor(opts.days)) : this.lookbackDays;
    const force = opts.force === true;
    const result: IntervalsSyncResult = {
      imported: 0,
      duplicates: 0,
      skipped: 0,
      ignored: 0,
      failed: 0,
      importedNames: [],
    };

    try {
      await this.ensureAthlete();
      await this.refreshFromSyncServer();

      const oldest = oldestDateParam(days, this.now());
      const listed = await this.intervalsJson<IntervalsActivity[]>(
        `/athlete/${encodeURIComponent(this.athleteId)}/activities?oldest=${oldest}`,
      );
      if (!Array.isArray(listed)) throw new IntervalsError('http', 'Unexpected Intervals.icu activities response.');

      const runs: { a: IntervalsActivity; type: ActivityType; startMs: number }[] = [];
      for (const a of listed) {
        if (!a?.id) continue;
        const type = mapIntervalsSport(a.type);
        const startMs = Date.parse(a.start_date ?? a.start_date_local ?? '');
        if (!type || !Number.isFinite(startMs)) {
          result.ignored++;
          continue;
        }
        runs.push({ a, type, startMs });
      }
      runs.sort((x, y) => x.startMs - y.startMs);

      const shoe = this.defaultShoe();

      for (const { a, type, startMs } of runs) {
        if (Array.isArray(a.stream_types) && a.stream_types.length > 0 && !a.stream_types.includes('latlng')) {
          result.skipped++;
          this.handledIds.add(a.id);
          continue;
        }
        // Automatic polls skip runs already handled earlier (even if later deleted in Lapwing).
        if (!force && this.handledIds.has(a.id)) {
          result.duplicates++;
          continue;
        }
        const stravaId = parseStravaId(a.strava_id);
        const dist = finite(a.distance) ? a.distance : 0;
        const preTolerance = Math.max(50, dist * 0.02);
        if (isIntervalsDuplicate({ intervalsId: a.id, stravaId, startTime: startMs, distance: dist }, this.activities.values(), preTolerance)) {
          result.duplicates++;
          this.handledIds.add(a.id);
          continue;
        }

        let points: TrackPoint[];
        try {
          points = await this.fetchPoints(a.id, startMs);
        } catch (err) {
          // Fatal errors stop the whole run; a single bad activity only counts as failed.
          if (err instanceof IntervalsError && (err.code === 'auth' || err.code === 'rate_limit' || err.code === 'network')) {
            throw err;
          }
          result.failed++;
          continue;
        }
        if (points.length < 2) {
          result.skipped++;
          this.handledIds.add(a.id);
          continue;
        }

        const summary = computeSummary(points);
        const firstTime = points.find((p) => p.time !== undefined)?.time ?? startMs;
        if (isIntervalsDuplicate({ intervalsId: a.id, stravaId, startTime: firstTime, distance: summary.distance }, this.activities.values())) {
          result.duplicates++;
          this.handledIds.add(a.id);
          continue;
        }

        const activity: Activity = {
          id: this.newId(),
          name: a.name?.trim() || `Intervals ${a.id}`,
          type,
          startTime: firstTime,
          hasStartTime: true,
          fileName: `intervals-${a.id}.fit`,
          importedAt: this.now(),
          summary,
          source: 'intervals',
          intervalsId: a.id,
        };
        if (stravaId !== undefined) activity.stravaId = stravaId;
        const shoeId = shoeForImport(shoe, activity);
        if (shoeId) activity.shoeId = shoeId;

        await this.pushActivity(activity, points);
        this.handledIds.add(a.id);
        result.imported++;
        result.importedNames.push(activity.name);
      }

      this.lastSyncAt = this.now();
      this.lastResult = result;
      this.lastError = null;
      this.saveState();
      return result;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.saveState();
      throw err;
    }
  }
}
