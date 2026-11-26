/**
 * Rescheduling a plan after missed days: shift the rest of it by a number of
 * days, or move one workout to another day. Pure logic, no DOM or storage.
 */
import { sameRecord } from '../../data/same-record';
import { addDays } from './dates';
import { canMatchAutomatically, type WorkoutResult } from './matching';
import type { PlannedWorkout, TrainingPlan } from './types';

/** The part of a match result the rules need. */
export type ShiftItem = Pick<WorkoutResult, 'workout' | 'activity' | 'manual'>;

/**
 * Whether a workout can change day (dragged in the week, or shifted): only
 * while nothing is recorded for it, so no run (linked by hand or matched on
 * its day), no manual "done" or "skipped", and it is not a race.
 */
export function isMovable(r: Pick<ShiftItem, 'workout' | 'activity'>): boolean {
  const w = r.workout;
  return !r.activity && !w.status && w.kind !== 'race';
}

/** A workout whose automatically matched run gets linked by hand. */
export interface RunPin {
  workout: PlannedWorkout;
  activityId: string;
}

/**
 * Workouts whose run was matched automatically, on the days where moved
 * workouts that could match a run land. Automatic matching gives a day's run
 * to the workout with the closest target, so the newcomer could take it;
 * linking the run by hand (which always wins) keeps it where it was.
 */
export function runPins(items: ShiftItem[], moved: { workout: PlannedWorkout; to: string }[]): RunPin[] {
  const days = new Set(moved.filter((m) => canMatchAutomatically(m.workout)).map((m) => m.to));
  const moving = new Set(moved.map((m) => m.workout.id));
  return items
    .filter((r) => r.activity && !r.manual && days.has(r.workout.date) && !moving.has(r.workout.id))
    .map((r) => ({ workout: r.workout, activityId: r.activity!.id }));
}

const pinRun = (p: RunPin): PlannedWorkout => ({ ...p.workout, linkedActivityId: p.activityId });

/** Race day: the plan's race date, else the date of its last race workout. */
export function raceDayOf(plan: Pick<TrainingPlan, 'raceDate'>, workouts: Pick<PlannedWorkout, 'kind' | 'date'>[]): string | undefined {
  if (plan.raceDate) return plan.raceDate;
  let last: string | undefined;
  for (const w of workouts) if (w.kind === 'race' && (!last || w.date > last)) last = w.date;
  return last;
}

/** What to do with the workouts that would reach race day. */
export type UnfitChoice = 'skip' | 'remove' | 'keep';
export const UNFIT_CHOICES: UnfitChoice[] = ['skip', 'remove', 'keep'];
export const DEFAULT_UNFIT: UnfitChoice = 'skip';

export interface ShiftMove {
  workout: PlannedWorkout;
  /** New date (for an unfit workout: where it would have gone). */
  to: string;
}

export interface ShiftPlan {
  from: string;
  days: number;
  raceDay?: string;
  /** Workouts that change day, by date. */
  moves: ShiftMove[];
  /** Workouts that would land on race day or cross it, by date. */
  unfit: ShiftMove[];
  /** Workouts in the range that stay: done, skipped, with a run, races and anything on race day. */
  fixed: PlannedWorkout[];
  /** Workouts on the new days whose run must not go to a moved workout (see runPins). */
  pins: RunPin[];
}

const byDate = (a: { workout: PlannedWorkout }, b: { workout: PlannedWorkout }) => a.workout.date.localeCompare(b.workout.date);

/**
 * Shifts the workouts of a plan dated `from` or later by `days` (negative
 * brings them earlier). Rules:
 *  - Workouts that are not movable (see isMovable) stay, and so does
 *    anything on race day.
 *  - Race day is a wall: a workout never lands on it or crosses it; those
 *    that would are "unfit" (see applyShift).
 *  - Starting before race day, only the workouts before it shift; workouts
 *    after the race (if any) stay with it.
 *  - Rest days shift like any other workout.
 *  - A run already counted for a workout stays with it (see runPins).
 */
export function planShift(items: ShiftItem[], plan: Pick<TrainingPlan, 'raceDate'>, from: string, days: number): ShiftPlan {
  const raceDay = raceDayOf(plan, items.map((r) => r.workout));
  const before = raceDay !== undefined && from < raceDay;
  const shift: ShiftPlan = { from, days, raceDay, moves: [], unfit: [], fixed: [], pins: [] };
  const sorted = [...items].sort(byDate);
  for (const r of sorted) {
    const w = r.workout;
    if (w.date < from || (before && w.date >= raceDay!)) continue;
    if (!isMovable(r) || w.date === raceDay) {
      shift.fixed.push(w);
      continue;
    }
    if (!days) continue;
    const to = addDays(w.date, days);
    const fits = raceDay === undefined || (before ? to < raceDay : to > raceDay);
    (fits ? shift.moves : shift.unfit).push({ workout: w, to });
  }
  shift.pins = runPins(items, shift.moves);
  return shift;
}

export interface ShiftWrite {
  /** Workouts to save (moved, marked skipped, or with their run pinned). */
  put: PlannedWorkout[];
  /** Ids of workouts to delete. */
  remove: string[];
  /** The workouts as they were before, to undo the change in one write. */
  before: PlannedWorkout[];
}

/**
 * The records a shift writes. Unfit workouts are marked skipped and stay on
 * their day ("skip"), are deleted ("remove"), or stay as they are ("keep").
 */
export function applyShift(shift: ShiftPlan, choice: UnfitChoice): ShiftWrite {
  const put = shift.moves.map((m) => moveWorkout(m.workout, m.to));
  const before = shift.moves.map((m) => m.workout);
  const remove: string[] = [];
  if (choice !== 'keep') {
    for (const { workout } of shift.unfit) {
      before.push(workout);
      if (choice === 'remove') remove.push(workout.id);
      else put.push({ ...workout, status: 'skipped' });
    }
  }
  for (const p of shift.pins) {
    put.push(pinRun(p));
    before.push(p.workout);
  }
  return { put, remove, before };
}

/** What a write expects to find, to be made: each workout as it was (see writeIfUnchanged in data/db.ts). */
export const recordsBefore = (write: ShiftWrite): Map<string, PlannedWorkout | undefined> =>
  new Map(write.before.map((w) => [w.id, w]));

/**
 * What a write left: each workout it saved, and nothing where it deleted one.
 * Undo puts `before` back only over exactly this, so it never overwrites a
 * change made since (in this tab, another one, or by sync).
 */
export const recordsAfter = (write: ShiftWrite): Map<string, PlannedWorkout | undefined> =>
  new Map<string, PlannedWorkout | undefined>([
    ...write.put.map((w) => [w.id, w] as const),
    ...write.remove.map((id) => [id, undefined] as const),
  ]);

/** Whether the workouts hold exactly the expected records (undefined: no workout with that id). */
export function hasRecords(workouts: PlannedWorkout[], expected: ReadonlyMap<string, PlannedWorkout | undefined>): boolean {
  const byId = new Map(workouts.map((w) => [w.id, w]));
  return [...expected].every(([id, w]) => sameRecord(byId.get(id), w));
}

/** The workout on another day; everything else (links, "unlinked", steps) is kept. */
export const moveWorkout = (w: PlannedWorkout, date: string): PlannedWorkout => ({ ...w, date });

/**
 * The records written when one workout is dragged to another day, or null
 * when it can't move there (not movable, or already on that day). Runs
 * matched automatically on the new day stay with their workouts.
 */
export function planMove(items: ShiftItem[], workoutId: string, date: string): ShiftWrite | null {
  const r = items.find((x) => x.workout.id === workoutId);
  if (!r || r.workout.date === date || !isMovable(r)) return null;
  const pins = runPins(items, [{ workout: r.workout, to: date }]);
  return {
    put: [moveWorkout(r.workout, date), ...pins.map(pinRun)],
    remove: [],
    before: [r.workout, ...pins.map((p) => p.workout)],
  };
}
