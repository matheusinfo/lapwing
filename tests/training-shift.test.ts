import { describe, expect, it } from 'vitest';
import type { Activity } from '../src/data/types';
import { matchWorkouts } from '../src/screens/training/matching';
import { sameRecord } from '../src/data/same-record';
import {
  applyShift,
  DEFAULT_UNFIT,
  hasRecords,
  isMovable,
  moveWorkout,
  planMove,
  planShift,
  raceDayOf,
  recordsAfter,
  recordsBefore,
  type ShiftItem,
} from '../src/screens/training/shift';
import type { PlannedWorkout, TrainingPlan } from '../src/screens/training/types';

const wo = (id: string, date: string, kind: PlannedWorkout['kind'], extra: Partial<PlannedWorkout> = {}): PlannedWorkout => ({
  id, planId: 'p', date, kind, title: '', distance: kind === 'rest' ? undefined : 6000, ...extra,
});

function run(id: string, date: string, km: number): Activity {
  const [y, m, d] = date.split('-').map(Number);
  return {
    id,
    name: 'Run',
    type: 'run',
    startTime: new Date(y, m - 1, d, 7).getTime(),
    hasStartTime: true,
    fileName: 'x.gpx',
    importedAt: 0,
    summary: {
      distance: km * 1000,
      elapsedTime: km * 360,
      movingTime: km * 360,
      avgPace: 360,
      elevationGain: 0,
      elevationLoss: 0,
      has: { time: true, ele: false, hr: false, cad: false, temp: false, power: false },
      bounds: [[0, 0], [0, 0]],
    },
  };
}

/** The plan's workouts as the week sees them (matched against the runs). */
const itemsOf = (workouts: PlannedWorkout[], runs: Activity[] = []): ShiftItem[] => {
  const match = matchWorkouts(workouts, runs, '2026-11-26');
  return workouts.map((w) => match.byWorkout.get(w.id)!);
};
const ids = (list: { workout: PlannedWorkout }[]) => list.map((m) => m.workout.id);

// Race on Sunday 22 Nov 2026. Shifting from Tuesday 17.
const plan: Pick<TrainingPlan, 'raceDate'> = { raceDate: '2026-11-22' };
const week = [
  wo('mon', '2026-11-16', 'easy'), // before the start: never moves
  wo('tue', '2026-11-17', 'easy'),
  wo('wed', '2026-11-18', 'rest'),
  wo('thu', '2026-11-19', 'tempo', { status: 'done' }), // marked done by hand
  wo('fri', '2026-11-20', 'easy'), // a run that day matches it automatically
  wo('sat', '2026-11-21', 'recovery'),
  wo('race', '2026-11-22', 'race', { distance: 21100 }),
  wo('after', '2026-11-23', 'recovery'), // recovery after the race
];
const runs = [run('fri-run', '2026-11-20', 6)];

describe('isMovable', () => {
  it('only moves workouts with nothing recorded, and never races', () => {
    const items = itemsOf(
      [
        ...week,
        wo('linked', '2026-11-17', 'easy', { linkedActivityId: 'fri-run' }),
        wo('skipped', '2026-11-17', 'easy', { status: 'skipped' }),
        wo('unlinked', '2026-11-17', 'easy', { unlinked: true }),
      ],
      runs,
    );
    const movable = Object.fromEntries(items.map((r) => [r.workout.id, isMovable(r)]));
    expect(movable).toMatchObject({
      tue: true,
      wed: true, // Rest days move too.
      thu: false, // Done by hand.
      skipped: false,
      linked: false, // Run linked by hand (it wins over Friday's automatic match)…
      fri: true, // …so Friday has no run any more.
      unlinked: true,
      race: false,
      sat: true,
    });
    // With the run matched automatically on its day, Friday is done and stays.
    expect(isMovable(itemsOf(week, runs).find((r) => r.workout.id === 'fri')!)).toBe(false);
  });
});

describe('raceDayOf', () => {
  it('is the plan race date, else the last race workout', () => {
    expect(raceDayOf(plan, week)).toBe('2026-11-22');
    expect(raceDayOf({}, [wo('a', '2026-10-04', 'race'), wo('b', '2026-11-29', 'race'), wo('c', '2026-12-01', 'easy')])).toBe('2026-11-29');
    expect(raceDayOf({}, [wo('c', '2026-12-01', 'easy')])).toBeUndefined();
  });
});

describe('planShift', () => {
  it('moves what is still to do, keeps what is done and stops at race day', () => {
    const shift = planShift(itemsOf(week, runs), plan, '2026-11-17', 2);
    expect(shift.raceDay).toBe('2026-11-22');
    expect(shift.moves.map((m) => [m.workout.id, m.to])).toEqual([
      ['tue', '2026-11-19'],
      ['wed', '2026-11-20'],
    ]);
    // Saturday would land on Monday, past the race.
    expect(shift.unfit.map((m) => [m.workout.id, m.to])).toEqual([['sat', '2026-11-23']]);
    // Done by hand, or with a run matched on its day.
    expect(shift.fixed.map((w) => w.id)).toEqual(['thu', 'fri']);
    // Workouts before the start, the race and after it are left alone.
    const touched = [...ids(shift.moves), ...ids(shift.unfit), ...shift.fixed.map((w) => w.id)];
    expect(touched).not.toContain('mon');
    expect(touched).not.toContain('race');
    expect(touched).not.toContain('after');
  });

  it('never lands on race day itself', () => {
    const shift = planShift(itemsOf(week, runs), plan, '2026-11-17', 1);
    expect(ids(shift.moves)).toEqual(['tue', 'wed']);
    expect(shift.unfit.map((m) => [m.workout.id, m.to])).toEqual([['sat', '2026-11-22']]);
  });

  it('brings workouts earlier with a negative number of days', () => {
    const shift = planShift(itemsOf(week, runs), plan, '2026-11-17', -1);
    expect(shift.moves.map((m) => [m.workout.id, m.to])).toEqual([
      ['tue', '2026-11-16'],
      ['wed', '2026-11-17'],
      ['sat', '2026-11-20'],
    ]);
    expect(shift.unfit).toEqual([]);
  });

  it('after the race, keeps workouts from crossing back over it', () => {
    expect(planShift(itemsOf(week, runs), plan, '2026-11-23', -1).unfit.map((m) => m.workout.id)).toEqual(['after']);
    expect(planShift(itemsOf(week, runs), plan, '2026-11-23', 3).moves.map((m) => m.to)).toEqual(['2026-11-26']);
    // Starting on race day: whatever is on that day stays.
    const fromRace = planShift(itemsOf([...week, wo('shake', '2026-11-22', 'easy')], runs), plan, '2026-11-22', 1);
    expect(fromRace.fixed.map((w) => w.id).sort()).toEqual(['race', 'shake']);
    expect(ids(fromRace.moves)).toEqual(['after']);
  });

  it('uses the last race workout when the plan has no race date, and keeps earlier races in place', () => {
    const ws = [wo('tune', '2026-11-08', 'race'), wo('easy', '2026-11-10', 'easy'), wo('long', '2026-11-14', 'long'), wo('final', '2026-11-15', 'race')];
    const shift = planShift(itemsOf(ws), {}, '2026-11-01', 2);
    expect(shift.raceDay).toBe('2026-11-15');
    expect(shift.fixed.map((w) => w.id)).toEqual(['tune']);
    expect(shift.moves.map((m) => [m.workout.id, m.to])).toEqual([['easy', '2026-11-12']]);
    expect(ids(shift.unfit)).toEqual(['long']);
  });

  it('shifts everything from the start when there is no race', () => {
    const ws = [wo('a', '2026-11-10', 'easy'), wo('b', '2026-12-31', 'long')];
    const shift = planShift(itemsOf(ws), {}, '2026-11-01', 7);
    expect(shift.raceDay).toBeUndefined();
    expect(shift.moves.map((m) => m.to)).toEqual(['2026-11-17', '2027-01-07']);
  });

  it('changes nothing with 0 days', () => {
    const shift = planShift(itemsOf(week, runs), plan, '2026-11-17', 0);
    expect(shift.moves).toEqual([]);
    expect(shift.unfit).toEqual([]);
  });
});

describe('applyShift', () => {
  const shift = planShift(itemsOf(week, runs), plan, '2026-11-17', 2);

  it('marks the workouts that do not fit as skipped by default', () => {
    expect(DEFAULT_UNFIT).toBe('skip');
    const write = applyShift(shift, 'skip');
    expect(write.put.map((w) => [w.id, w.date, w.status])).toEqual([
      ['tue', '2026-11-19', undefined],
      ['wed', '2026-11-20', undefined],
      ['sat', '2026-11-21', 'skipped'],
    ]);
    expect(write.remove).toEqual([]);
    // The originals, to undo in one write.
    expect(write.before).toEqual([week[1], week[2], week[5]]);
  });

  it('removes them, or keeps them as they are', () => {
    const removed = applyShift(shift, 'remove');
    expect(removed.put.map((w) => w.id)).toEqual(['tue', 'wed']);
    expect(removed.remove).toEqual(['sat']);
    expect(removed.before.map((w) => w.id)).toEqual(['tue', 'wed', 'sat']);

    const kept = applyShift(shift, 'keep');
    expect(kept.put.map((w) => w.id)).toEqual(['tue', 'wed']);
    expect(kept.remove).toEqual([]);
    expect(kept.before.map((w) => w.id)).toEqual(['tue', 'wed']);
  });

  it('never changes the workouts it was given', () => {
    applyShift(shift, 'skip');
    expect(week[1].date).toBe('2026-11-17');
    expect(week[5].status).toBeUndefined();
  });
});

describe('runs already counted stay with their workout', () => {
  // Missed Monday's tempo (6 km); ran Wednesday's easy run (5 km) with a 6 km run.
  const ws = [wo('tempo', '2026-11-16', 'tempo'), wo('rest', '2026-11-17', 'rest'), wo('easy', '2026-11-18', 'easy', { distance: 5000 })];
  const wedRun = run('wed-run', '2026-11-18', 6);
  /** Who gets each run after saving the write. */
  const owners = (write: { put: PlannedWorkout[] }) => {
    const after = ws.map((w) => write.put.find((p) => p.id === w.id) ?? w);
    const match = matchWorkouts(after, [wedRun], '2026-11-26');
    return { run: match.byActivity.get('wed-run'), statuses: after.map((w) => match.byWorkout.get(w.id)!.status) };
  };

  it('would lose the run to a closer workout moved onto its day without a pin', () => {
    // The automatic match gives a day's run to the closest target: here the tempo.
    const moved = ws.map((w) => (w.id === 'tempo' ? moveWorkout(w, '2026-11-18') : w));
    expect(matchWorkouts(moved, [wedRun], '2026-11-26').byActivity.get('wed-run')).toBe('tempo');
  });

  it('links it by hand when a shift lands on its day, and undo unlinks it', () => {
    const shift = planShift(itemsOf(ws, [wedRun]), {}, '2026-11-16', 2);
    expect(shift.moves.map((m) => [m.workout.id, m.to])).toEqual([
      ['tempo', '2026-11-18'],
      ['rest', '2026-11-19'],
    ]);
    expect(shift.fixed.map((w) => w.id)).toEqual(['easy']);
    expect(shift.pins).toEqual([{ workout: ws[2], activityId: 'wed-run' }]);
    const write = applyShift(shift, DEFAULT_UNFIT);
    expect(write.put.find((w) => w.id === 'easy')!.linkedActivityId).toBe('wed-run');
    expect(write.before).toContain(ws[2]);
    expect(owners(write)).toEqual({ run: 'easy', statuses: ['missed', 'rest', 'done'] });
  });

  it('does the same when a workout is dragged onto its day', () => {
    const items = itemsOf(ws, [wedRun]);
    const write = planMove(items, 'tempo', '2026-11-18')!;
    expect(write.put.map((w) => [w.id, w.date, w.linkedActivityId])).toEqual([
      ['tempo', '2026-11-18', undefined],
      ['easy', '2026-11-18', 'wed-run'],
    ]);
    expect(write.before).toEqual([ws[0], ws[2]]);
    expect(owners(write).run).toBe('easy');
    // A rest day can't take a run: nothing to pin.
    expect(planMove(items, 'rest', '2026-11-18')!.put.map((w) => w.id)).toEqual(['rest']);
  });

  it('only moves what can move, to another day', () => {
    const items = itemsOf(ws, [wedRun]);
    expect(planMove(items, 'easy', '2026-11-19')).toBeNull(); // Has a run.
    expect(planMove(items, 'tempo', '2026-11-16')).toBeNull(); // Same day.
    expect(planMove(items, 'nope', '2026-11-19')).toBeNull();
  });
});

describe('moveWorkout', () => {
  it('changes only the date', () => {
    const w = wo('x', '2026-11-17', 'intervals', { unlinked: true, description: 'hills', steps: [] });
    expect(moveWorkout(w, '2026-11-19')).toEqual({ ...w, date: '2026-11-19' });
    expect(w.date).toBe('2026-11-17');
  });
});

describe('undo only over what the change left', () => {
  const ws = [wo('a', '2026-11-17', 'easy'), wo('b', '2026-11-19', 'tempo'), wo('c', '2026-11-21', 'easy')];
  // a and b move a day; c doesn't fit before race day and is removed.
  const write = applyShift(planShift(itemsOf(ws), { raceDate: '2026-11-22' }, '2026-11-17', 1), 'remove');
  const after = [moveWorkout(ws[0], '2026-11-18'), moveWorkout(ws[1], '2026-11-20')];

  it('expects each record as it was, before the change', () => {
    expect([...recordsBefore(write)]).toEqual([['a', ws[0]], ['b', ws[1]], ['c', ws[2]]]);
    expect(hasRecords(ws, recordsBefore(write))).toBe(true);
    expect(hasRecords(after, recordsBefore(write))).toBe(false);
  });

  it('expects each record as the change saved it, and none where it deleted one', () => {
    const expected = recordsAfter(write);
    expect([...expected]).toEqual([['a', after[0]], ['b', after[1]], ['c', undefined]]);
    expect(hasRecords(after, expected)).toBe(true);
    // Unrelated workouts don't matter.
    expect(hasRecords([...after, wo('d', '2026-11-25', 'easy')], expected)).toBe(true);
    // Edited since (title, skipped), moved again, created again: undo would overwrite it.
    expect(hasRecords([{ ...after[0], title: 'Edited' }, after[1]], expected)).toBe(false);
    expect(hasRecords([after[0], { ...after[1], status: 'skipped' }], expected)).toBe(false);
    expect(hasRecords([moveWorkout(after[0], '2026-11-19'), after[1]], expected)).toBe(false);
    expect(hasRecords([...after, ws[2]], expected)).toBe(false);
    // Deleted since.
    expect(hasRecords([after[1]], expected)).toBe(false);
  });
});

describe('sameRecord', () => {
  it('compares stored data deeply, in any key order', () => {
    expect(sameRecord({ a: 1, b: [1, { c: 'x' }] }, { b: [1, { c: 'x' }], a: 1 })).toBe(true);
    expect(sameRecord({ a: 1, b: [1, { c: 'x' }] }, { a: 1, b: [1, { c: 'y' }] })).toBe(false);
    expect(sameRecord([1, 2], [2, 1])).toBe(false);
    expect(sameRecord({ a: [] }, { a: {} })).toBe(false);
    expect(sameRecord({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameRecord({ a: '1' }, { a: 1 })).toBe(false);
    expect(sameRecord(undefined, undefined)).toBe(true);
    expect(sameRecord(undefined, { a: 1 })).toBe(false);
    expect(sameRecord(null, {})).toBe(false);
    expect(sameRecord(NaN, NaN)).toBe(true);
  });

  it('treats a key set to undefined as absent (JSON drops it)', () => {
    expect(sameRecord({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameRecord({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(sameRecord({ a: undefined }, { b: undefined })).toBe(true);
    expect(sameRecord({ a: undefined }, { a: null })).toBe(false);
  });
});
