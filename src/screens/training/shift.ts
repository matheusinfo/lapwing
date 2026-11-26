/**
 * Rescheduling a plan after missed days: shift the rest of it by a number of
 * days, or move one workout to another day. Pure logic, no DOM or storage.
 */
import { addDays } from './dates';
import type { WorkoutResult } from './matching';
import type { PlannedWorkout, TrainingPlan } from './types';

/** The part of a match result the rules need. */
export type ShiftItem = Pick<WorkoutResult, 'workout' | 'activity'>;

/**
 * Whether a workout can change day (dragged in the week, or shifted): only
 * while nothing is recorded for it, so no run (linked by hand or matched on
 * its day), no manual "done" or "skipped", and it is not a race.
 */
export function isMovable(r: ShiftItem): boolean {
  const w = r.workout;
  return !r.activity && !w.status && w.kind !== 'race';
}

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
 */
export function planShift(items: ShiftItem[], plan: Pick<TrainingPlan, 'raceDate'>, from: string, days: number): ShiftPlan {
  const raceDay = raceDayOf(plan, items.map((r) => r.workout));
  const before = raceDay !== undefined && from < raceDay;
  const shift: ShiftPlan = { from, days, raceDay, moves: [], unfit: [], fixed: [] };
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
  return shift;
}

export interface ShiftWrite {
  /** Workouts to save (moved, or marked skipped). */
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
  return { put, remove, before };
}

/** The workout on another day; everything else (links, "unlinked", steps) is kept. */
export const moveWorkout = (w: PlannedWorkout, date: string): PlannedWorkout => ({ ...w, date });
