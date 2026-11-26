/**
 * A planned workout linked to a saved route (`PlannedWorkout.routeId`, store
 * `routes`). The screens keep only what they show of each route; a link to a
 * route that doesn't exist (deleted, or not synced here yet) shows nothing.
 * No DOM and no database: Today imports this too.
 */
import type { SavedRoute } from '../../data/types';
import { formatDistance } from '../../format';
import { t } from '../../i18n';
import type { PlannedWorkout } from './types';

/** What the training screens show of a saved route. */
export type RouteRef = Pick<SavedRoute, 'id' | 'name' | 'distance'>;
/** Saved routes by id. */
export type RouteLookup = ReadonlyMap<string, RouteRef>;

export const routeRef = (r: Pick<SavedRoute, 'id' | 'name' | 'distance'>): RouteRef => ({ id: r.id, name: r.name, distance: r.distance });

/** Routes by id, keeping only what is shown (not the geometry). */
export const routeLookup = (routes: Pick<SavedRoute, 'id' | 'name' | 'distance'>[]): Map<string, RouteRef> =>
  new Map(routes.map((r) => [r.id, routeRef(r)]));

/** The saved route of a workout, or undefined (no route, or a route that no longer exists). */
export const routeOf = (w: Pick<PlannedWorkout, 'routeId'>, routes: RouteLookup | undefined): RouteRef | undefined =>
  w.routeId ? routes?.get(w.routeId) : undefined;

/** Opens the route in the route editor. */
export const routeHref = (id: string) => `#/routes?id=${encodeURIComponent(id)}`;

/** The route's name, or the editor's default name when it has none. */
export const routeName = (r: Pick<RouteRef, 'name'>) => r.name.trim() || t('defaultRouteName');

/** "Volta do parque · 10,2 km". */
export const routeText = (r: RouteRef) => `${routeName(r)} · ${formatDistance(r.distance)}`;

/**
 * Whether two lookups show the same (ids, order, names and distances): a
 * route being edited elsewhere saves often, and only some saves change what
 * the screens show.
 */
export function sameRoutes(a: RouteLookup, b: RouteLookup): boolean {
  if (a.size !== b.size) return false;
  const bs = [...b.values()];
  return [...a.values()].every((r, i) => r.id === bs[i].id && r.name === bs[i].name && r.distance === bs[i].distance);
}

/** Route ids worth looking up to show these workouts (no duplicates). */
export const routeIdsOf = (workouts: Pick<PlannedWorkout, 'routeId'>[]): string[] => [
  ...new Set(workouts.map((w) => w.routeId).filter((id): id is string => !!id)),
];
