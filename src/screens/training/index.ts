import './training.css';
import type { ScreenMount } from '../../app/screen';
import { currentQuery } from '../../app/router';
import { getAll, listActivities, onDataChange, putMany, remove, writeIfUnchanged } from '../../data/db';
import { listRoutes } from '../../data/routes';
import type { Activity } from '../../data/types';
import { onLangChange, t as tg } from '../../i18n';
import { showToast } from '../../ui/toast';
import type { Chart } from '../../ui/chart-theme';
import { weeklyChart } from './chart';
import { csvTemplate, exportPlanCsv, jsonTemplate } from './csv';
import { loadActivePlan, pickActivePlan, saveActivePlan } from './active-plan';
import { addDays, isDateStr, localDateOf, todayDate, weekStart } from './dates';
import { openExportDialog, openGeneratorDialog, openImportDialog, openPlanDialog, openWorkoutDialog, type DialogContext } from './dialogs';
import { t } from './i18n';
import { activitiesForPlan, linkRunTo, matchWorkouts, setManualDone } from './matching';
import { computeProgress } from './progress';
import { routeLookup, sameRoutes, type RouteLookup } from './route-link';
import { hasRecords, planMove, recordsAfter, recordsBefore, type ShiftWrite } from './shift';
import { openShiftDialog, type ShiftDialog, type ShiftSource } from './shift-dialog';
import { easyPaceOf } from './structure';
import type { PlannedWorkout, TrainingPlan } from './types';
import { chartCard, compareCard, emptyState, header, planCard, shortDate, singleStop, WEEK_SPANS, weekCard, workoutTitle, type WeekSpan } from './view';
import { confirmDialog } from '../../ui/confirm';

const WEEK_SPAN_KEY = 'lapwing:training:week-span';
/** dataTransfer type of a run dragged in the week view. */
const RUN_MIME = 'application/x-lapwing-run';
/** dataTransfer type of a workout dragged to another day. */
const WORKOUT_MIME = 'application/x-lapwing-workout';
/** How long "Undo" stays offered after moving workouts (ms). */
const UNDO_MS = 8000;

function downloadText(text: string, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'plan';

function loadWeekSpan(): WeekSpan {
  try {
    const n = Number(localStorage.getItem(WEEK_SPAN_KEY));
    return (WEEK_SPANS as readonly number[]).includes(n) ? (n as WeekSpan) : 1;
  } catch {
    return 1;
  }
}
function saveWeekSpan(n: WeekSpan): void {
  try {
    localStorage.setItem(WEEK_SPAN_KEY, String(n));
  } catch {
    // Not important.
  }
}

/** Training plans: create, generate, import, and follow progress against imported runs. */
export const mount: ScreenMount = (root) => {
  root.classList.add('trn-root');
  root.innerHTML = `<div class="page trn-page"><p class="screen-message">…</p></div><dialog class="trn-dialog"></dialog>
    <div class="trn-undo" role="status" hidden><span></span><button class="btn small" type="button"></button></div>`;
  const page = root.querySelector<HTMLElement>('.trn-page')!;
  const dialog = root.querySelector<HTMLDialogElement>('.trn-dialog')!;
  const undoBar = root.querySelector<HTMLElement>('.trn-undo')!;
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close(); // Click on the backdrop.
  });

  let plans: TrainingPlan[] = [];
  let workouts: PlannedWorkout[] = [];
  let activities: Activity[] = [];
  /** Saved routes (most recently changed first), for workouts linked to one. */
  let routes: RouteLookup = new Map();
  let activePlanId = loadActivePlan();
  let weekSpan = loadWeekSpan();
  let chart: Chart | null = null;
  let loadId = 0;
  let routesLoadId = 0;
  let loaded = false;
  let disposed = false;
  /** The open "Shift workouts" dialog, told when the data under its preview changes. */
  let shiftDialog: ShiftDialog | null = null;

  const today = () => todayDate();
  const currentWeek = () => {
    const q = currentQuery().get('week');
    return q && isDateStr(q) ? weekStart(q) : weekStart(today());
  };
  const setWeek = (start: string | null) => {
    location.hash = start ? `#/training?week=${start}` : '#/training';
  };
  const activePlan = () => pickActivePlan(plans, activePlanId)!;
  const isCompleted = (plan: TrainingPlan) => plan.completedAt !== undefined;
  /** The plan's workouts with what was recorded for them (run, status), as the week shows them. */
  const planResults = (plan: TrainingPlan, all = workouts, runs = activities) => {
    const own = all.filter((w) => w.planId === plan.id);
    const match = matchWorkouts(own, activitiesForPlan(plan, runs), today());
    return own.map((w) => match.byWorkout.get(w.id)!);
  };
  /** A plan (undefined once deleted) and its workouts with their match, from these lists. */
  const shiftSource = (planId: string, ps = plans, all = workouts, runs = activities): ShiftSource => {
    const plan = ps.find((p) => p.id === planId);
    return { plan, items: plan ? planResults(plan, all, runs) : [] };
  };

  // ---- Undo bar: after moving workouts, put them back as they were with one write ----

  /** The last move, while it can be undone. */
  let undoWrite: ShiftWrite | null = null;
  let undoTimer: number | undefined;
  const hideUndo = () => {
    window.clearTimeout(undoTimer);
    undoWrite = null;
    undoBar.hidden = true;
  };
  const showUndo = (message: string, write: ShiftWrite) => {
    if (disposed || !write.before.length) return;
    undoWrite = write;
    undoBar.querySelector('span')!.textContent = message;
    undoBar.querySelector('button')!.textContent = t('undo');
    undoBar.hidden = false;
    window.clearTimeout(undoTimer);
    undoTimer = window.setTimeout(hideUndo, UNDO_MS);
  };
  /** Whether the data loaded still allow undoing the last move: its plan is open and its workouts are as it left them. */
  const canUndo = (write: ShiftWrite) => {
    const plan = plans.find((p) => p.id === write.before[0].planId);
    return !!plan && !isCompleted(plan) && hasRecords(workouts, recordsAfter(write));
  };
  undoBar.querySelector('button')!.addEventListener('click', () => {
    const write = undoWrite;
    hideUndo();
    // Not into a plan deleted or completed since.
    const plan = write && plans.find((p) => p.id === write.before[0].planId);
    if (!write || !plan || isCompleted(plan)) return;
    // Checked against the database as it is written, not the data loaded here: those may not
    // show the move yet (its reload still running) or a change made since in another tab or by sync.
    writeIfUnchanged('workouts', recordsAfter(write), write.before).then(
      (done) => (done ? showToast(t('undone')) : showToast(t('undoStale'), 'warn')),
      (err) => {
        console.error(err);
        showToast(String(err), 'error');
      },
    );
  });

  const ctx: DialogContext = {
    dialog,
    today,
    activities: () => activities,
    routes: () => routes,
    selectPlan: (id) => {
      activePlanId = id;
      saveActivePlan(id);
      setWeek(null);
      render();
    },
  };

  function render(): void {
    chart?.destroy();
    chart = null;
    if (!loaded) return;
    if (!plans.length) {
      page.innerHTML = emptyState();
      return;
    }
    const plan = activePlan();
    const now = today();
    const planWorkouts = workouts.filter((w) => w.planId === plan.id);
    // A completed plan ignores runs started after it was completed.
    const planActivities = activitiesForPlan(plan, activities);
    const match = matchWorkouts(planWorkouts, planActivities, now);
    const progress = computeProgress(plan, planWorkouts, planActivities, match, now);
    const week = currentWeek();
    const weekEnd = addDays(week, 7 * weekSpan - 1);
    const weekRuns = planActivities.filter((a) => {
      const d = localDateOf(a.startTime);
      return d >= week && d <= weekEnd && (a.type === 'run' || a.type === 'trail-run');
    });
    // An easier week in a generated plan: about 75 % of the previous week's planned km.
    const isDeload = (start: string) => {
      const idx = progress.weeks.findIndex((w) => w.start === start);
      return idx > 0 && progress.weeks[idx].planned > 0 && progress.weeks[idx].planned < 0.85 * progress.weeks[idx - 1].planned && !!plan.raceDate && start < weekStart(plan.raceDate) && idx < progress.weeks.length - 2;
    };
    const deload = Array.from({ length: weekSpan }, (_, i) => isDeload(addDays(week, 7 * i)));

    page.innerHTML = [
      header(),
      planCard(plans, plan, progress),
      weekCard({
        start: week,
        span: weekSpan,
        today: now,
        workouts: planWorkouts.filter((w) => w.date >= week && w.date <= weekEnd),
        match,
        runs: weekRuns,
        deload,
        readOnly: isCompleted(plan),
        routes,
      }),
      chartCard(progress.weeks),
      compareCard([...match.byWorkout.values()]),
    ].join('');

    const canvas = page.querySelector<HTMLCanvasElement>('#trn-chart');
    if (canvas) chart = weeklyChart(canvas, progress.weeks, week, setWeek);
  }

  /** Saved routes by id. Optional: a failure only hides the routes of workouts. */
  async function loadRoutes(): Promise<RouteLookup> {
    try {
      return routeLookup(await listRoutes());
    } catch (err) {
      console.warn('Training: could not load saved routes', err);
      return new Map();
    }
  }

  async function reload(): Promise<void> {
    const id = ++loadId;
    const routesId = ++routesLoadId;
    const [p, w, a, r] = await Promise.all([
      getAll<TrainingPlan>('plans'),
      getAll<PlannedWorkout>('workouts'),
      listActivities(),
      loadRoutes(),
    ]);
    if (disposed || id !== loadId) return;
    plans = p.sort((x, y) => y.createdAt - x.createdAt);
    workouts = w;
    activities = a;
    if (routesId === routesLoadId) routes = r;
    loaded = true;
    // Anything the last move changed was changed again (here, in another tab, by sync): undo would overwrite it.
    if (undoWrite && !canUndo(undoWrite)) hideUndo();
    render();
    shiftDialog?.refresh();
  }

  /** Only the routes changed (renamed, deleted, or edited in another tab). */
  async function reloadRoutes(): Promise<void> {
    const id = ++routesLoadId;
    const r = await loadRoutes();
    if (disposed || id !== routesLoadId || sameRoutes(r, routes)) return;
    routes = r;
    render();
  }

  // ---- Actions ----

  const actions: Record<string, (el: HTMLElement) => void | Promise<void>> = {
    generate: () => openGeneratorDialog(ctx),
    import: () => openImportDialog(ctx, { csv: downloadCsvTemplate, json: downloadJsonTemplate }),
    'new-plan': () => openPlanDialog(ctx),
    'edit-plan': () => {
      const plan = activePlan();
      if (!isCompleted(plan)) openPlanDialog(ctx, plan);
    },
    'complete-plan': async () => {
      const plan = activePlan();
      if (isCompleted(plan)) return;
      const ok = await confirmDialog({
        title: t('completePlanTitle'),
        message: t('confirmCompletePlan', { name: plan.name }),
        confirmLabel: t('completePlan'),
      });
      if (!ok) return;
      await putMany('plans', [{ ...plan, completedAt: Date.now() }]);
      showToast(t('planCompleted', { name: plan.name }));
    },
    'shift-plan': () => {
      const plan = activePlan();
      if (isCompleted(plan)) return;
      shiftDialog = openShiftDialog(ctx, plan, {
        current: () => shiftSource(plan.id),
        fresh: async () => {
          const [p, w, a] = await Promise.all([getAll<TrainingPlan>('plans'), getAll<PlannedWorkout>('workouts'), listActivities()]);
          return shiftSource(plan.id, p, w, a);
        },
        onShifted: (write, moved) => showUndo(moved ? t('shiftDone', { n: moved }) : t('shiftUpdated'), write),
      });
    },
    'reopen-plan': async () => {
      const plan = activePlan();
      if (!isCompleted(plan)) return;
      const next = { ...plan };
      delete next.completedAt;
      await putMany('plans', [next]);
      showToast(t('planReopened', { name: plan.name }));
    },
    'delete-plan': async () => {
      const plan = activePlan();
      const own = workouts.filter((w) => w.planId === plan.id);
      const ok = await confirmDialog({
        title: tg('dlgDeletePlan'),
        message: t('confirmDeletePlan', { name: plan.name, count: own.length }),
        confirmLabel: tg('dlgDelete'),
        tone: 'danger',
      });
      if (!ok) return;
      for (const w of own) await remove('workouts', w.id);
      await remove('plans', plan.id);
      showToast(t('planDeleted'));
    },
    export: () => {
      const plan = activePlan();
      openExportDialog(ctx, plan, workouts.filter((w) => w.planId === plan.id));
    },
    'export-csv': () => {
      const plan = activePlan();
      downloadText(exportPlanCsv(workouts.filter((w) => w.planId === plan.id), routes), `${slug(plan.name)}.csv`, 'text/csv');
    },
    'template-csv': () => downloadCsvTemplate(),
    'template-json': () => downloadJsonTemplate(),
    'week-prev': () => setWeek(addDays(currentWeek(), -7)),
    'week-next': () => setWeek(addDays(currentWeek(), 7)),
    'week-today': () => setWeek(null),
    'week-span': (el) => {
      const n = Number(el.dataset.span) as WeekSpan;
      if (!WEEK_SPANS.includes(n) || n === weekSpan) return;
      weekSpan = n;
      saveWeekSpan(n);
      render();
    },
    'add-workout': (el) => {
      if (isCompleted(activePlan())) return;
      const week = currentWeek();
      const now = today();
      const fallback = now >= week && now <= addDays(week, 7 * weekSpan - 1) ? now : week;
      const plan = activePlan();
      const easyPace = easyPaceOf(workouts.filter((w) => w.planId === plan.id));
      openWorkoutDialog(ctx, plan, { date: el.dataset.date ?? fallback, easyPace });
    },
    'edit-workout': (el) => {
      const w = workouts.find((x) => x.id === el.dataset.id);
      if (!w) return;
      const plan = activePlan();
      const planWorkouts = workouts.filter((x) => x.planId === plan.id);
      const match = matchWorkouts(planWorkouts, activitiesForPlan(plan, activities), today());
      openWorkoutDialog(ctx, plan, {
        workout: w,
        result: match.byWorkout.get(w.id),
        easyPace: easyPaceOf(planWorkouts),
        readOnly: isCompleted(plan),
      });
    },
    'toggle-done': async (el) => {
      const w = workouts.find((x) => x.id === el.dataset.id);
      if (!w || isCompleted(activePlan())) return;
      const done = w.status !== 'done';
      await putMany('workouts', [setManualDone(w, done)]);
      showToast(t(done ? 'markedDone' : 'unmarkedDone', { workout: workoutTitle(w) }));
    },
  };

  function downloadCsvTemplate() {
    downloadText(csvTemplate(today()), 'training-plan-template.csv', 'text/csv');
  }
  function downloadJsonTemplate() {
    downloadText(jsonTemplate(today()), 'training-plan-template.json', 'application/json');
  }

  page.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    const action = el && actions[el.dataset.action!];
    if (!action) return;
    // Undo is for the last change only; browsing the weeks keeps it.
    if (!el.dataset.action!.startsWith('week-')) hideUndo();
    Promise.resolve(action(el)).catch((err) => {
      console.error(err);
      showToast(String(err), 'error');
    });
  });
  page.addEventListener('change', (e) => {
    const target = e.target as HTMLElement;
    if (target.id === 'trn-plan') ctx.selectPlan((target as HTMLSelectElement).value);
    render();
  });

  // ---- Drag in the week (1 or 2 weeks shown) ----
  // A run onto a workout, of any day, links it; a workout onto another day moves it.
  // The two never mix: each has its own state, dataTransfer type and drop targets.

  let draggedRun: string | null = null;
  let draggedWorkout: { id: string; date: string } | null = null;
  let dropTarget: HTMLElement | null = null;
  const setDropTarget = (el: HTMLElement | null) => {
    if (el === dropTarget) return;
    dropTarget?.classList.remove('is-drop-target');
    dropTarget = el;
    dropTarget?.classList.add('is-drop-target');
  };
  /** Over a day, the workout of that day that will get the run. */
  const runTargetOf = (found: HTMLElement | null) =>
    found?.classList.contains('trn-day')
      ? [...found.querySelectorAll<HTMLElement>('.trn-wo[data-drop]')].find((c) => c.dataset.drop === found.dataset.drop) ?? found
      : found;
  /** The day a dragged workout would land on (not its own day). */
  const dayTargetOf = (el: HTMLElement) => {
    const day = el.closest<HTMLElement>('.trn-day[data-day]');
    return day && draggedWorkout && day.dataset.day !== draggedWorkout.date ? day : null;
  };
  const endDrag = () => {
    draggedRun = null;
    draggedWorkout = null;
    setDropTarget(null);
    page.classList.remove('trn-dragging', 'trn-moving');
    page.querySelector('.is-dragging')?.classList.remove('is-dragging');
  };

  async function linkRun(activityId: string, workoutId: string): Promise<void> {
    const plan = activePlan();
    if (isCompleted(plan)) return;
    const changed = linkRunTo(workouts.filter((w) => w.planId === plan.id), activityId, workoutId);
    if (!changed.length) return;
    await putMany('workouts', changed);
    const target = changed.find((w) => w.id === workoutId)!;
    showToast(t('runLinked', { workout: workoutTitle(target), date: shortDate(target.date) }));
  }

  async function moveTo(workoutId: string, date: string): Promise<void> {
    const plan = activePlan();
    if (isCompleted(plan)) return;
    // Checked again on current data: a run may have been matched meanwhile.
    const write = planMove(planResults(plan), workoutId, date);
    if (!write) return;
    // Only over the workouts as shown: a change made elsewhere that hasn't reached this tab yet is kept.
    if (!(await writeIfUnchanged('workouts', recordsBefore(write), write.put))) {
      showToast(t('changedMeanwhile'), 'warn');
      return;
    }
    showUndo(singleStop(t('workoutMoved', { workout: workoutTitle(write.before[0]), date: shortDate(date) })), write);
  }

  page.addEventListener('dragstart', (e) => {
    // The innermost draggable: a run, or a workout chip.
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-run], [data-move]');
    if (!el || !e.dataTransfer) return;
    hideUndo();
    e.dataTransfer.effectAllowed = 'move';
    el.classList.add('is-dragging');
    if (el.dataset.run) {
      draggedRun = el.dataset.run;
      e.dataTransfer.setData(RUN_MIME, draggedRun);
      page.classList.add('trn-dragging');
    } else {
      draggedWorkout = { id: el.dataset.move!, date: el.closest<HTMLElement>('.trn-day')?.dataset.day ?? '' };
      e.dataTransfer.setData(WORKOUT_MIME, draggedWorkout.id);
      page.classList.add('trn-moving');
    }
  });
  page.addEventListener('dragover', (e) => {
    const el = e.target as HTMLElement;
    let target: HTMLElement | null;
    if (draggedRun) {
      target = el.closest<HTMLElement>('[data-drop]');
      setDropTarget(runTargetOf(target));
    } else if (draggedWorkout) {
      target = dayTargetOf(el);
      setDropTarget(target);
    } else return;
    if (!target) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  });
  page.addEventListener('dragleave', (e) => {
    if (dropTarget && !dropTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
  });
  page.addEventListener('drop', (e) => {
    const el = e.target as HTMLElement;
    const run = draggedRun;
    const runTarget = el.closest<HTMLElement>('[data-drop]');
    const moved = draggedWorkout;
    const day = moved ? dayTargetOf(el) : null;
    endDrag();
    let done: Promise<void> | undefined;
    if (run && runTarget) done = linkRun(run, runTarget.dataset.drop!);
    else if (moved && day) done = moveTo(moved.id, day.dataset.day!);
    if (!done) return;
    e.preventDefault();
    done.catch((err) => {
      console.error(err);
      showToast(String(err), 'error');
    });
  });
  page.addEventListener('dragend', endDrag);

  const onHash = () => {
    if (location.hash.startsWith('#/training')) render();
  };
  window.addEventListener('hashchange', onHash);
  const offData = onDataChange((store) => {
    if (store === 'activities' || store === 'plans' || store === 'workouts') void reload();
    else if (store === 'routes') void reloadRoutes();
  });
  const offLang = onLangChange(render);

  void reload().catch((err) => {
    console.error(err);
    page.innerHTML = `<p class="screen-message">${t('readError')}</p>`;
  });

  return () => {
    disposed = true;
    hideUndo();
    window.removeEventListener('hashchange', onHash);
    offData();
    offLang();
    chart?.destroy();
    if (dialog.open) dialog.close();
    root.classList.remove('trn-root');
  };
};
