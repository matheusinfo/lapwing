import { newId } from '../../data/db';
import { buildRoute, deleteRoute, routeQualifies, saveRoute, setOpenRouteId } from '../../data/routes';
import type { SavedRoute, Segment } from '../../data/types';
import type { LngLat } from '../../types';

/** What the editor holds for the open route. */
export interface RouteContent {
  name: string;
  waypoints: LngLat[];
  segments: Segment[];
}

const signature = (c: RouteContent) => JSON.stringify([c.name.trim(), c.waypoints, c.segments]);
const EMPTY = signature({ name: '', waypoints: [], segments: [] });

/**
 * The route open in the editor and its record in the `routes` store. One
 * instance per opened route: switching routes makes a new one, while the old
 * one finishes its last save on its own.
 *
 * A route is written only once it qualifies (a name or 2+ waypoints) and
 * only when its content differs from what was last loaded or written, so
 * opening a route (or a change made on another device) never writes it back.
 */
export class OpenRoute {
  /** `updatedAt` of the version last loaded or written; 0 while not stored. */
  updatedAt = 0;
  private sig: string;
  private writing = 0;
  /** The last write (or delete) sent to the store; earlier ones land before it. */
  private lastWrite: Promise<unknown> = Promise.resolve();

  private constructor(
    readonly id: string,
    readonly createdAt: number,
    private stored: boolean,
    sig: string,
  ) {
    this.sig = sig;
  }

  /** A new route, not stored until it qualifies. */
  static fresh(now = Date.now()): OpenRoute {
    return new OpenRoute(newId(), now, false, EMPTY);
  }

  /** A route opened from the store. */
  static from(route: SavedRoute): OpenRoute {
    const open = new OpenRoute(route.id, route.createdAt, true, signature(route));
    open.updatedAt = route.updatedAt;
    return open;
  }

  /** Whether the route has a record in the store. */
  get saved(): boolean {
    return this.stored;
  }

  /** A write is on its way to the store. */
  get busy(): boolean {
    return this.writing > 0;
  }

  /** Resolves once every write started so far has landed in the store (or failed). */
  settled(): Promise<void> {
    return this.lastWrite.then(() => undefined);
  }

  /** Whether the content has edits not written yet (for a stored route). */
  isDirty(content: RouteContent): boolean {
    return signature(content) !== this.sig;
  }

  /**
   * Writes the content when the route qualifies (or is already stored) and
   * changed. Returns whether it wrote. The first write also makes it the
   * device's open route (`lapwing:route-id`).
   */
  async save(content: RouteContent, now = Date.now()): Promise<boolean> {
    if (!this.stored && !routeQualifies(content.name, content.waypoints.length)) return false;
    const sig = signature(content);
    if (sig === this.sig) return false;
    const updatedAt = Math.max(now, this.updatedAt + 1);
    const record = buildRoute({ id: this.id, createdAt: this.createdAt, updatedAt, ...content, name: content.name.trim() });
    const first = !this.stored;
    const prev = { sig: this.sig, updatedAt: this.updatedAt };
    // Set before writing: the change notification for this write must look like our own.
    this.sig = sig;
    this.updatedAt = updatedAt;
    this.stored = true;
    this.writing++;
    // Right away, so a screen mounted meanwhile (e.g. a theme change) reopens this route.
    if (first) setOpenRouteId(this.id);
    const write = saveRoute(record);
    this.lastWrite = write.catch(() => undefined);
    try {
      await write;
    } catch (err) {
      // Written again on the next save.
      if (this.sig === sig) {
        this.sig = prev.sig;
        this.updatedAt = prev.updatedAt;
        if (first) this.stored = false;
      }
      throw err;
    } finally {
      this.writing--;
    }
    return true;
  }

  /**
   * Called when the editor switches to another route: saves the last edits,
   * or removes the record when the route no longer qualifies (an unnamed
   * route with fewer than 2 points has nothing worth keeping).
   */
  async leave(content: RouteContent, now = Date.now()): Promise<void> {
    if (this.stored && !routeQualifies(content.name, content.waypoints.length)) {
      this.stored = false;
      const removal = deleteRoute(this.id);
      this.lastWrite = removal.catch(() => undefined);
      await removal;
      return;
    }
    await this.save(content, now);
  }
}
