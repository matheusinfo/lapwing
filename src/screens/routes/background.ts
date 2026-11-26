import { buildRoute, getRoute, isValidRoute, replaceRoute } from '../../data/routes';
import { sameRecord } from '../../data/same-record';
import type { SavedRoute, Segment } from '../../data/types';
import type { LngLat } from '../../types';
import { RoutingQueue } from './route/router';
import { RouteState } from './route/state';

/**
 * Routes left while a path was still being found ("Finding path…": another
 * route opened, a new one started, the screen closed). Their pending
 * segments are routed here, outside the editor and like it (geometry
 * choice and snapping included), and the result is written into the
 * route's record, as if the editor had stayed on it.
 *
 * - The job starts once the leaving route's last write has landed, and
 *   routes the record as stored.
 * - The record is written only while its waypoints and segments are still
 *   the ones that were routed, checked and written in one transaction
 *   (`replaceRoute`): an edit made meanwhile here, in another tab or on
 *   another device is never overwritten, a rename is kept, and a deleted
 *   route doesn't come back.
 * - `updatedAt` moves by 1 ms only: it stays the time of the user's edit, so
 *   My routes keeps its order and date, yet other tabs see a new version.
 * - Failures are silent (nobody is looking at that route) and leave the
 *   segment pending, so opening the route tries again.
 * - Opening the route in the editor cancels its job (`cancelFinishing`):
 *   the editor routes what is still pending itself.
 * - Jobs belong to the page, not to the mounted screen, and are remembered
 *   in sessionStorage: a reload in the middle of one resumes it
 *   (`resumeFinishing`).
 */

/** Ids of the routes with a job, kept for the tab's lifetime (sessionStorage, outside backups). */
const JOBS_KEY = 'lapwing:route-jobs';

const running = new Map<string, AbortController>();

/** `written`; `done`: nothing (left) to do, or the record changed; `failed`: no path found, or an error. */
type Outcome = 'written' | 'done' | 'failed';

/**
 * A reload cuts the page's requests while its scripts still run (during
 * `pagehide`), and the job then fails like a real BRouter failure. A failed
 * job is only forgotten a moment later: a timer never runs in an unloaded
 * page, so after a reload the id is still there for the next page to resume.
 */
const FORGET_FAILED_MS = 1000;

/** Whether some segments are still waiting for their path. */
export const needsRouting = (segments: Segment[]): boolean =>
  segments.some((s) => s.kind === 'routed' && s.status === 'pending');

/**
 * Routes the pending segments of the saved route `id` once `after` settles
 * (the leaving route's writes), and writes them into its record. Replaces a
 * job already running for that route. Resolves to whether it wrote.
 */
export function finishRouting(id: string, after: Promise<unknown> = Promise.resolve()): Promise<boolean> {
  running.get(id)?.abort();
  const ctrl = new AbortController();
  running.set(id, ctrl);
  remember(id, true);
  return run(id, after, ctrl.signal)
    .catch((err): Outcome => {
      console.warn('Could not finish routing a route in the background:', err);
      return 'failed';
    })
    .then((outcome) => {
      if (running.get(id) === ctrl) {
        running.delete(id);
        if (outcome !== 'failed') remember(id, false);
        else setTimeout(() => running.has(id) || remember(id, false), FORGET_FAILED_MS);
      }
      return outcome === 'written';
    });
}

/** Stops the job of route `id`, if any (the route was opened in the editor). */
export function cancelFinishing(id: string): void {
  running.get(id)?.abort();
  running.delete(id);
  remember(id, false);
}

/** Starts again the jobs a reload interrupted, except for the route open in the editor. */
export function resumeFinishing(openId: string | null): void {
  for (const id of remembered()) {
    if (id === openId) cancelFinishing(id);
    else if (!running.has(id)) void finishRouting(id);
  }
}

async function run(id: string, after: Promise<unknown>, signal: AbortSignal): Promise<Outcome> {
  await after.catch(() => undefined);
  if (signal.aborted) return 'done';
  const start = await getRoute(id);
  if (signal.aborted || !start || !isValidRoute(start) || !needsRouting(start.segments)) return 'done';
  // Routed on a copy: `start` stays as read, to compare the record with before writing.
  const { waypoints, segments } = structuredClone({ waypoints: start.waypoints, segments: start.segments });
  const routed = await routeAll(waypoints, segments, signal);
  if (routed !== 'routed') return routed;
  // A few tries, in case another write lands between the read and the write.
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await getRoute(id);
    if (signal.aborted || !current) return 'done';
    // The geometry was edited meanwhile: that edit wins.
    if (!sameRecord(current.waypoints, start.waypoints) || !sameRecord(current.segments, start.segments)) return 'done';
    const next: SavedRoute = {
      ...current,
      ...buildRoute({
        id,
        name: current.name,
        waypoints,
        segments,
        createdAt: current.createdAt,
        updatedAt: current.updatedAt + 1,
      }),
    };
    if (await replaceRoute(current, next)) return 'written';
  }
  return 'done';
}

/**
 * Routes every pending segment, like the editor (up to 4 requests at a
 * time). Failed segments go back to pending. Resolves to `routed` when some
 * segment got its path, `failed` when none did, `done` when cancelled.
 */
function routeAll(waypoints: LngLat[], segments: Segment[], signal: AbortSignal): Promise<'routed' | Outcome> {
  const todo = segments.filter((s) => s.kind === 'routed' && s.status === 'pending');
  const state = new RouteState();
  state.load(waypoints, segments);
  const queue = new RoutingQueue(state, (err) => console.warn('Routing failed (route finished in the background):', err));
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      off();
      signal.removeEventListener('abort', cancel);
      for (const s of todo) {
        if (s.status !== 'failed') continue;
        s.status = 'pending';
        s.coords = [s.from, s.to];
      }
      resolve(signal.aborted ? 'done' : todo.some((s) => s.status === 'ready') ? 'routed' : 'failed');
    };
    const cancel = () => {
      queue.cancel();
      finish();
    };
    // Every finished request emits: start the next segments, or stop when all are done.
    const off = state.onChange(() => {
      queue.sync();
      if (!queue.busy) finish();
    });
    signal.addEventListener('abort', cancel, { once: true });
    queue.sync();
    if (!queue.busy) finish();
  });
}

function remembered(): string[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(JOBS_KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function remember(id: string, on: boolean): void {
  try {
    const ids = remembered().filter((x) => x !== id);
    if (on) ids.push(id);
    if (ids.length) sessionStorage.setItem(JOBS_KEY, JSON.stringify(ids));
    else sessionStorage.removeItem(JOBS_KEY);
  } catch {
    // Not important: the route is routed again when it is opened.
  }
}
