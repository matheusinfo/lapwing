import type { Coord, LngLat } from '../../../types';
import type { Segment } from '../../../data/types';
import { joinSegments } from '../../../data/routes';

// The segment types belong to the data layer (saved routes store them).
export type { Segment, SegmentKind, SegmentStatus } from '../../../data/types';

/** A route made of an imported track, kept exactly as it is (one `imported` segment). */
export function importedRoute(coords: Coord[]): { waypoints: LngLat[]; segments: Segment[] } {
  const from: LngLat = [coords[0][0], coords[0][1]];
  const to: LngLat = [coords[coords.length - 1][0], coords[coords.length - 1][1]];
  return { waypoints: [from, to], segments: [{ from, to, kind: 'imported', status: 'ready', coords }] };
}

interface Snapshot {
  waypoints: LngLat[];
  segments: Segment[];
}

const MAX_HISTORY = 100;

/**
 * The route being edited: `segments[i]` connects `waypoints[i]` and
 * `waypoints[i + 1]`.
 *
 * Segment objects are shared between the current state and undo history.
 * When a routing request finishes, the routing queue updates the segment in
 * place, so undo and redo never bring back a stale placeholder.
 */
export class RouteState {
  waypoints: LngLat[] = [];
  segments: Segment[] = [];

  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private listeners = new Set<() => void>();

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const fn of this.listeners) fn();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Saves the current state for undo, applies `mutate`, then notifies listeners. */
  change(mutate: () => void): void {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
    mutate();
    this.emit();
  }

  undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(this.snapshot());
    this.restore(prev);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.snapshot());
    this.restore(next);
  }

  /**
   * Replaces the route and forgets the undo history (opening another route:
   * undo must never bring back a different route's points).
   */
  load(waypoints: LngLat[], segments: Segment[]): void {
    this.waypoints = waypoints;
    this.segments = segments;
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
  }

  /** The whole route as one list of points, without repeated points at the joins. */
  track(): Coord[] {
    return joinSegments(this.segments);
  }

  private snapshot(): Snapshot {
    // Arrays are copied; waypoint tuples and segment objects are never
    // replaced in place by edits, so they can be shared.
    return { waypoints: [...this.waypoints], segments: [...this.segments] };
  }

  private restore(s: Snapshot): void {
    this.waypoints = s.waypoints;
    this.segments = s.segments;
    this.emit();
  }
}
