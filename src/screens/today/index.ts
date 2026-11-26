import '../training/training.css';
import './today.css';
import type { ScreenMount } from '../../app/screen';
import { get, getAll, getSettings, listActivities, onDataChange } from '../../data/db';
import { retireWarnings } from '../../data/shoes';
import { DEFAULT_SETTINGS, type Activity, type AthleteSettings, type SavedRoute, type Shoe } from '../../data/types';
import { onLangChange } from '../../i18n';
import type { Goal } from '../insights/goals';
import { loadActivePlan } from '../training/active-plan';
import { todayDate } from '../training/dates';
import { downloadFile, exportWorkoutFit, fileSlug } from '../training/export';
import { routeLookup, sameRoutes, type RouteLookup } from '../training/route-link';
import type { PlannedWorkout, TrainingPlan } from '../training/types';
import { workoutTitle } from '../training/view';
import { goalsToday, lastRun, planDay, readiness, routeIdsAhead } from './calc';
import { t } from './i18n';
import { goalsCard, header, lastRunCard, readinessCard, shoesCard, welcome, workoutCard } from './view';

/** How often to check whether the day changed while the screen stays open. */
const DAY_CHECK_MS = 60_000;
const STORES = new Set(['activities', 'settings', 'plans', 'workouts', 'goals', 'shoes']);

/** Home screen: today's workout, how training is going, goals and the last run. */
export const mount: ScreenMount = (root) => {
  root.classList.add('tdy-root');

  let activities: Activity[] = [];
  let settings: AthleteSettings = { ...DEFAULT_SETTINGS };
  let plans: TrainingPlan[] = [];
  let workouts: PlannedWorkout[] = [];
  let goals: Goal[] = [];
  let shoes: Shoe[] = [];
  /** Saved routes of the workouts ahead (only those: Today reads them by id). */
  let routes: RouteLookup = new Map();
  let routesLoadId = 0;
  let loaded = false;
  let failed = false;
  let disposed = false;
  let loadId = 0;
  let renderedDay = '';

  async function load(): Promise<void> {
    const id = ++loadId;
    try {
      const [a, s, p, w, g, sh] = await Promise.all([
        listActivities(),
        getSettings(),
        getAll<TrainingPlan>('plans'),
        getAll<PlannedWorkout>('workouts'),
        getAll<Goal>('goals'),
        // Optional: the shoe warning must never keep the screen from loading.
        getAll<Shoe>('shoes').catch((err) => {
          console.warn('Today: could not load shoes', err);
          return [] as Shoe[];
        }),
      ]);
      if (disposed || id !== loadId) return;
      [activities, settings, plans, workouts, goals, shoes] = [a, s, p, w, g, sh];
      failed = false;
      await loadRoutes();
      if (disposed || id !== loadId) return;
    } catch (err) {
      console.error('Today: could not load data', err);
      if (disposed || id !== loadId) return;
      failed = true;
    }
    loaded = true;
    render();
  }

  /**
   * Reads the saved routes of the workouts ahead, by id (never the whole
   * store). Optional: a failure only hides the route links. Returns whether
   * what is shown changed.
   */
  async function loadRoutes(): Promise<boolean> {
    const id = ++routesLoadId;
    const ids = routeIdsAhead(workouts, todayDate());
    let found: RouteLookup = new Map();
    if (ids.length) {
      try {
        const list = await Promise.all(ids.map((routeId) => get<SavedRoute>('routes', routeId)));
        found = routeLookup(list.filter((r): r is SavedRoute => !!r));
      } catch (err) {
        console.warn('Today: could not load saved routes', err);
      }
    }
    if (disposed || id !== routesLoadId || sameRoutes(found, routes)) return false;
    routes = found;
    return true;
  }

  function render(): void {
    const now = Date.now();
    const today = todayDate();
    renderedDay = today;
    if (!loaded || failed) {
      root.innerHTML = `<div class="page tdy-page"><p class="muted">${failed ? t('loadFailed') : t('loading')}</p></div>`;
      return;
    }
    const plan = planDay(plans, loadActivePlan(), workouts, activities, today);
    if (!activities.length && !plan && !goals.length) {
      root.innerHTML = `<div class="page tdy-page">${header(now, undefined)}${welcome()}</div>`;
      return;
    }
    const run = lastRun(activities, now);
    root.innerHTML = `
      <div class="page tdy-page">
        ${header(now, plan)}
        <div class="tdy-grid">
          ${workoutCard(plan, today, routes)}
          <div class="tdy-side">
            ${readinessCard(readiness(activities, settings, now))}
            ${goalsCard(goalsToday(goals, activities, now))}
            ${lastRunCard(run, run && plan?.workoutOfRun.get(run.id), settings, today)}
            ${shoesCard(retireWarnings(shoes, activities, now))}
          </div>
        </div>
      </div>`;
  }

  root.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-action="fit"]');
    if (!btn) return;
    const w = workouts.find((x) => x.id === btn.dataset.id);
    if (!w) return;
    const name = `${w.date}-${fileSlug(workoutTitle(w), 'workout')}`;
    downloadFile(exportWorkoutFit(w), `${name}.fit`, 'application/vnd.ant.fit');
  });

  // A screen left open (e.g. on a wall display) moves to the next day by itself.
  const dayTimer = setInterval(() => {
    if (loaded && todayDate() !== renderedDay) render();
  }, DAY_CHECK_MS);
  const stopData = onDataChange((store) => {
    if (STORES.has(store)) void load();
    // A route renamed or deleted: only the route links change.
    else if (store === 'routes' && loaded && !failed) {
      void loadRoutes().then((changed) => {
        if (changed) render();
      });
    }
  });
  const stopLang = onLangChange(render);

  render();
  void load();

  return () => {
    disposed = true;
    clearInterval(dayTimer);
    stopData();
    stopLang();
    root.classList.remove('tdy-root');
  };
};
