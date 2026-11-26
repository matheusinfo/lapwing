/** HTML builders for the training screen. All user text goes through esc(). */
import type { Activity } from '../../data/types';
import { formatDistance, formatDuration, formatNumber, formatPace } from '../../format';
import { getLang } from '../../i18n';
import { addDays, dateToMs, localDateOf, weekStart } from './dates';
import { t } from './i18n';
import { canHoldRun, canToggleDone, manualDoneDistance, plannedDistance, type MatchResult, type WorkoutResult } from './matching';
import type { PlanProgress, WeekVolume } from './progress';
import { routeOf, routeText, type RouteLookup } from './route-link';
import { isMovable } from './shift';
import { estimateStep, flattenSteps, OPEN_STEP_SECONDS, stepKindLabel, stepsSummary, stepText } from './structure';
import { PLAN_GOALS, WORKOUT_KINDS, type PlannedWorkout, type TrainingPlan, type WorkoutKind, type WorkoutStatus, type WorkoutStep } from './types';

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  reopen: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  shift: '<path d="M3 12h13"/><path d="m12 7 5 5-5 5"/><path d="M21 5v14"/>',
  route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
};
export const icon = (name: keyof typeof ICONS) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

export const kindLabel = (k: WorkoutKind) => t(`kind_${k}`);
export const goalLabel = (g: TrainingPlan['goal']) => t(`goal_${g}`);
export const workoutTitle = (w: Pick<PlannedWorkout, 'title' | 'kind'>) => w.title || kindLabel(w.kind);

const STATUS_BADGE: Record<WorkoutStatus, string> = {
  done: 'good',
  partial: 'warn',
  missed: 'bad',
  upcoming: '',
  rest: '',
  skipped: '',
};
export const statusBadge = (s: WorkoutStatus) =>
  `<span class="badge ${STATUS_BADGE[s]}">${s === 'done' ? '✓ ' : ''}${t(`status_${s}`)}</span>`;

const km = (m: number) => `${formatNumber(m / 1000, 1)} km`;

/** "8 km · 45:00 · 5:30 /km" from whatever targets are set. */
export function targetText(w: Pick<PlannedWorkout, 'distance' | 'duration' | 'pace'>): string {
  const parts: string[] = [];
  if (w.distance) parts.push(km(w.distance));
  if (w.duration) parts.push(formatDuration(w.duration));
  if (w.pace) parts.push(formatPace(w.pace));
  return parts.join(' · ');
}

/** "6,02 km · 5:58 /km"; each part stays on one line. */
export const runText = (a: Activity) =>
  [formatDistance(a.summary.distance), a.summary.avgPace ? formatPace(a.summary.avgPace) : '']
    .filter(Boolean)
    .map((part) => part.replace(/ /g, '\u00a0'))
    .join(' · ');

export const shortDate = (d: string) =>
  new Intl.DateTimeFormat(getLang(), { day: 'numeric', month: 'short' }).format(dateToMs(d));

/** A sentence that ends in a short date: one period, not two, after an abbreviated month ("26 de nov."). */
export const singleStop = (text: string) => text.replace(/\.\.$/, '.');

const weekdayName = (d: string) => new Intl.DateTimeFormat(getLang(), { weekday: 'short' }).format(dateToMs(d));

export function weekRangeLabel(start: string, weeks = 1): string {
  const fmt = new Intl.DateTimeFormat(getLang(), { day: 'numeric', month: 'short', year: 'numeric' });
  return fmt.formatRange(dateToMs(start), dateToMs(addDays(start, 7 * weeks - 1)));
}

/** How many weeks the week card shows at once. */
export const WEEK_SPANS = [1, 2] as const;
export type WeekSpan = (typeof WEEK_SPANS)[number];

// ---- Page sections ----

export function emptyState(): string {
  return `
    <header class="page-header"><h1>${t('title')}</h1></header>
    <section class="card trn-empty">
      <div class="empty-state">
        <h2>${t('emptyTitle')}</h2>
        <p>${t('emptyText')}</p>
        <div class="trn-empty-actions">
          <button class="btn primary" type="button" data-action="generate">${icon('spark')}${t('generate')}</button>
          <button class="btn" type="button" data-action="import">${icon('upload')}${t('import')}</button>
          <button class="btn" type="button" data-action="new-plan">${icon('plus')}${t('newPlan')}</button>
        </div>
        <p class="trn-templates">
          <button class="btn ghost small" type="button" data-action="template-csv">${icon('file')}${t('templateCsv')}</button>
          <button class="btn ghost small" type="button" data-action="template-json">${icon('file')}${t('templateJson')}</button>
        </p>
      </div>
    </section>`;
}

export function header(): string {
  return `
    <header class="page-header">
      <h1>${t('title')}</h1>
      <div class="trn-header-actions">
        <button class="btn primary" type="button" data-action="generate">${icon('spark')}<span>${t('generate')}</span></button>
        <button class="btn" type="button" data-action="import">${icon('upload')}<span>${t('import')}</span></button>
        <button class="btn" type="button" data-action="new-plan">${icon('plus')}<span>${t('newPlan')}</span></button>
      </div>
    </header>`;
}

function raceText(days: number | undefined): string {
  if (days === undefined) return '';
  if (days > 1) return t('raceIn', { days });
  if (days === 1) return t('raceTomorrow');
  if (days === 0) return t('raceToday');
  return t('racePast', { days: -days });
}

const mediumDate = (ms: number) => new Intl.DateTimeFormat(getLang(), { dateStyle: 'medium' }).format(ms);

export function planCard(plans: TrainingPlan[], plan: TrainingPlan, progress: PlanProgress): string {
  const pct = (v: number) => `${formatNumber(v * 100, 0)}%`;
  const options = plans
    .map((p) => {
      const name = p.completedAt === undefined ? p.name : t('planOptionCompleted', { name: p.name });
      return `<option value="${esc(p.id)}" ${p.id === plan.id ? 'selected' : ''}>${esc(name)}</option>`;
    })
    .join('');
  const race = raceText(progress.daysToRace);
  const completed = plan.completedAt !== undefined;
  // Completed: the completion date replaces the race countdown, and the plan is read-only.
  const status = completed
    ? `<span class="badge good trn-plan-done">✓ ${esc(t('planCompletedOn', { date: mediumDate(plan.completedAt!) }))}</span>`
    : plan.raceDate
      ? `<span class="trn-race">${race} · ${esc(mediumDate(dateToMs(plan.raceDate)))}</span>`
      : '';
  const toggle = completed
    ? `<button class="btn small trn-plan-toggle" type="button" data-action="reopen-plan" title="${esc(t('reopenPlanHint'))}">${icon('reopen')}<span>${t('reopenPlan')}</span></button>`
    : `<button class="btn small trn-plan-toggle" type="button" data-action="complete-plan" title="${esc(t('completePlanHint'))}">${icon('flag')}<span>${t('completePlan')}</span></button>`;
  return `
    <section class="card trn-plan">
      <div class="trn-plan-head">
        <label class="trn-plan-select">
          <span class="muted">${t('plan')}</span>
          <select id="trn-plan" aria-label="${t('plan')}">${options}</select>
        </label>
        <span class="badge">${goalLabel(plan.goal)}</span>
        ${status}
        <div class="trn-plan-actions">
          ${toggle}
          ${completed ? '' : `<button class="btn ghost small trn-plan-shift" type="button" data-action="shift-plan" title="${esc(t('shiftPlanHint'))}" aria-label="${esc(t('shiftPlan'))}">${icon('shift')}<span>${t('shiftPlan')}</span></button>`}
          ${completed ? '' : `<button class="btn ghost small" type="button" data-action="edit-plan" title="${t('editPlan')}" aria-label="${t('editPlan')}">${icon('edit')}</button>`}
          <button class="btn ghost small" type="button" data-action="export" title="${t('exportPlan')}" aria-label="${t('exportPlan')}">${icon('download')}</button>
          <button class="btn ghost small danger" type="button" data-action="delete-plan" title="${t('deletePlan')}" aria-label="${t('deletePlan')}">${icon('trash')}</button>
        </div>
      </div>
      <div class="trn-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress.completion * 100)}" aria-label="${t('statCompletion')}">
        <span style="width:${Math.min(100, progress.completion * 100)}%"></span>
      </div>
      <dl class="stat-grid trn-kpis">
        <div class="stat main"><dt>${t('statCompletion')}</dt><dd>${pct(progress.completion)}</dd></div>
        <div class="stat" title="${t('statConsistencyHint')}"><dt>${t('statConsistency')}</dt><dd>${progress.consistency === undefined ? '—' : pct(progress.consistency)}</dd></div>
        <div class="stat"><dt>${t('statStreak')}</dt><dd>${progress.streak === 1 ? t('streakOne') : t('streakValue', { n: progress.streak })}</dd></div>
      </dl>
      <div class="trn-breakdowns">
        ${workoutsBreakdown(progress)}
        ${distanceBreakdown(progress)}
      </div>
    </section>`;
}

interface Part {
  /** Colour class suffix: trn-seg-<tone>. */
  tone: 'done' | 'partial' | 'missed' | 'skipped' | 'pending';
  label: string;
  value: number;
  text: string;
  hint?: string;
}

/** A stacked bar (width ∝ value) plus a legend with every value spelled out. */
function breakdown(title: string, summary: string, parts: Part[], footer = '', summaryHint = ''): string {
  const sum = parts.reduce((s, p) => s + p.value, 0);
  const bar = parts
    .filter((p) => p.value > 0)
    .map((p) => `<span class="trn-seg trn-seg-${p.tone}" style="flex-grow:${p.value}" title="${esc(`${p.label}: ${p.text}`)}"></span>`)
    .join('');
  const aria = parts.map((p) => `${p.label}: ${p.text}`).join(', ');
  const items = parts
    .map(
      (p) => `
        <div class="trn-legend-item"${p.hint ? ` title="${esc(p.hint)}"` : ''}>
          <dt><span class="trn-dot trn-seg-${p.tone}" aria-hidden="true"></span>${esc(p.label)}</dt>
          <dd>${esc(p.text)}</dd>
        </div>`,
    )
    .join('');
  return `
    <section class="trn-breakdown">
      <header class="trn-breakdown-head">
        <h3>${esc(title)}</h3>
        <span class="muted"${summaryHint ? ` title="${esc(summaryHint)}"` : ''}>${esc(summary)}</span>
      </header>
      <div class="trn-segbar" role="img" aria-label="${esc(`${title}: ${aria}`)}">${sum > 0 ? bar : ''}</div>
      <dl class="trn-legend">${items}</dl>
      ${footer}
    </section>`;
}

function workoutsBreakdown(p: PlanProgress): string {
  const n = (v: number) => formatNumber(v, 0);
  const parts: Part[] = [
    { tone: 'done', label: t('bdDone'), value: p.done, text: n(p.done), hint: t('bdDoneHint') },
    { tone: 'partial', label: t('bdPartial'), value: p.partial, text: n(p.partial), hint: t('bdPartialHint') },
    { tone: 'missed', label: t('bdMissed'), value: p.missed, text: n(p.missed), hint: t('bdMissedHint') },
    { tone: 'pending', label: t('bdPending'), value: p.upcoming, text: n(p.upcoming), hint: t('bdPendingHint') },
  ];
  if (p.skipped) parts.splice(3, 0, { tone: 'skipped', label: t('bdSkipped'), value: p.skipped, text: n(p.skipped) });
  // Closed = no longer pending (done, partial, missed or skipped), so it reaches the total at the end of the plan.
  const closed = p.done + p.partial + p.missed + p.skipped;
  return breakdown(t('bdWorkouts'), t('bdWorkoutsOf', { done: n(closed), total: n(p.total) }), parts, '', t('bdWorkoutsOfHint'));
}

function distanceBreakdown(p: PlanProgress): string {
  const parts: Part[] = [
    { tone: 'done', label: t('bdKmDone'), value: p.doneTotal, text: km(p.doneTotal), hint: t('bdKmDoneHint') },
    { tone: 'pending', label: t('bdKmPending'), value: p.pendingTotal, text: km(p.pendingTotal), hint: t('bdKmPendingHint') },
    { tone: 'missed', label: t('bdKmLost'), value: p.lostTotal, text: km(p.lostTotal), hint: t('bdKmLostHint') },
  ];
  const share = p.plannedTotal > 0 ? t('bdKmShare', { pct: `${formatNumber((p.possibleTotal / p.plannedTotal) * 100, 0)}%` }) : '';
  const footer = `
      <p class="trn-possible" title="${esc(t('bdKmPossibleHint'))}">
        <span>${t('bdKmPossible')}</span>
        <strong>${km(p.possibleTotal)}</strong>
        ${share ? `<span class="muted">${esc(share)}</span>` : ''}
      </p>`;
  return breakdown(t('bdKm'), t('bdKmOf', { done: km(p.doneTotal), total: km(p.plannedTotal) }), parts, footer);
}

export interface WeekData {
  /** Monday of the first week shown. */
  start: string;
  /** Weeks shown, one row each (runs can be dragged across them). */
  span: WeekSpan;
  today: string;
  /** Workouts in the shown range. */
  workouts: PlannedWorkout[];
  match: MatchResult;
  /** All runs in the shown range (any plan). */
  runs: Activity[];
  timeZone?: string;
  /** Whether each shown week is an easier (deload) week. */
  deload: boolean[];
  /** Completed plan: shown for reference only (no adding, linking or marking). */
  readOnly?: boolean;
  /** Saved routes, to mark workouts linked to one. */
  routes?: RouteLookup;
}

/** One-tap toggle for a workout done without an imported run (treadmill, strength…). */
function doneToggle(r: WorkoutResult, today: string): string {
  if (!canToggleDone(r, today)) return '';
  const on = r.workout.status === 'done';
  const label = esc(t(on ? 'undoManualDone' : 'statusManualDone'));
  return `<button class="trn-wo-done${on ? ' is-on' : ''}" type="button" data-action="toggle-done" data-id="${esc(r.workout.id)}" aria-pressed="${on}" title="${label}" aria-label="${label}">${icon('check')}</button>`;
}

/** A run in the week: dragged to link it to a workout, except in a completed plan. */
const runAttrs = (a: Activity, readOnly: boolean) =>
  readOnly ? '' : ` draggable="true" data-run="${esc(a.id)}" title="${esc(t('dragRunHint'))}"`;

/** A small route icon after the kind (the workout's dialog names the route and links to it). */
function routeMarker(w: PlannedWorkout, routes: RouteLookup | undefined): string {
  const route = routeOf(w, routes);
  if (!route) return '';
  const label = esc(t('routeLabel', { route: routeText(route) }));
  return `<span class="trn-wo-route" title="${label}">${icon('route')}<span class="trn-sr-only">${label}</span></span>`;
}

function workoutChip(r: WorkoutResult, today: string, readOnly: boolean, routes?: RouteLookup): string {
  const w = r.workout;
  const target = targetText(w);
  const run = r.activity
    ? `<a class="trn-run" href="#/activity/${encodeURIComponent(r.activity.id)}"${runAttrs(r.activity, readOnly)}>${icon('check')}${esc(runText(r.activity))}</a>`
    : '';
  const drop = canHoldRun(w) && !readOnly ? ` data-drop="${esc(w.id)}"` : '';
  // Dragged to another day to move it, while nothing is recorded for it.
  const move = !readOnly && isMovable(r) ? ` draggable="true" data-move="${esc(w.id)}" title="${esc(t('dragWorkoutHint'))}"` : '';
  return `
    <div class="trn-wo trn-kind-${w.kind} trn-st-${r.status}"${drop}${move}>
      <button class="trn-wo-main" type="button" data-action="edit-workout" data-id="${esc(w.id)}" title="${t(readOnly ? 'viewWorkout' : 'editWorkout')}">
        <span class="trn-wo-kind">${kindLabel(w.kind)}${routeMarker(w, routes)}</span>
        <span class="trn-wo-title">${esc(workoutTitle(w))}</span>
        ${target ? `<span class="trn-wo-target">${esc(target)}</span>` : ''}
        ${w.steps?.length ? structureBars(w.steps) : ''}
      </button>
      <div class="trn-wo-foot">${statusBadge(r.status)}${run}${readOnly ? '' : doneToggle(r, today)}</div>
    </div>`;
}

export function weekCard(d: WeekData): string {
  const isThisWeek = d.start === weekStart(d.today);
  const readOnly = !!d.readOnly;
  const dayHtml: string[] = [];
  let planned = 0, doneCount = 0, countable = 0;
  for (let i = 0; i < 7 * d.span; i++) {
    const date = addDays(d.start, i);
    if (d.span > 1 && i % 7 === 0) {
      // A label row above each week when several are shown.
      const wk = Math.floor(i / 7);
      dayHtml.push(`
      <div class="trn-week-row">
        <span>${esc(weekRangeLabel(date))}</span>
        ${date === weekStart(d.today) ? `<span class="badge good">${t('thisWeek')}</span>` : ''}
        ${d.deload[wk] ? `<span class="badge">${t('weekPhase_deload')}</span>` : ''}
      </div>`);
    }
    const ws = d.workouts.filter((w) => w.date === date);
    const results = ws.map((w) => d.match.byWorkout.get(w.id)!);
    for (const r of results) {
      if (r.workout.kind === 'rest') continue;
      countable++;
      planned += plannedDistance(r.workout) ?? 0;
      if (r.status === 'done' || r.status === 'partial') doneCount++;
    }
    const extras = d.runs.filter((a) => localDateOf(a.startTime, d.timeZone) === date && !d.match.byActivity.has(a.id));
    const extraHtml = extras
      .map(
        (a) => `<a class="trn-extra" href="#/activity/${encodeURIComponent(a.id)}"${runAttrs(a, readOnly)}>
          <span class="badge">${t('extra')}</span><span>${esc(runText(a))}</span></a>`,
      )
      .join('');
    const classes = ['trn-day', date === d.today ? 'is-today' : '', date < d.today ? 'is-past' : ''].join(' ');
    // Dropping a run anywhere on the day links it to the day's first workout
    // still waiting for a run (or its first non-rest workout).
    const holders = readOnly ? [] : results.filter((r) => canHoldRun(r.workout));
    const dayTarget = holders.find((r) => !r.activity) ?? holders[0];
    const dayDrop = dayTarget ? ` data-drop="${esc(dayTarget.workout.id)}"` : '';
    // Where a dragged workout lands.
    const dayAttr = readOnly ? '' : ` data-day="${date}"`;
    const longDate = new Intl.DateTimeFormat(getLang(), { weekday: 'long', day: 'numeric', month: 'long' }).format(dateToMs(date));
    dayHtml.push(`
      <div class="${classes}"${dayDrop}${dayAttr}>
        <div class="trn-day-head">
          <span class="trn-day-name">${esc(weekdayName(date))}</span>
          <span class="trn-day-num">${esc(shortDate(date))}</span>
          ${readOnly ? '' : `<button class="trn-day-add" type="button" data-action="add-workout" data-date="${date}" title="${esc(t('addOnDay', { date: longDate }))}" aria-label="${esc(t('addOnDay', { date: longDate }))}">${icon('plus')}</button>`}
        </div>
        ${results.map((r) => workoutChip(r, d.today, readOnly, d.routes)).join('')}
        ${extraHtml}
      </div>`);
  }
  // Runs this week, plus workouts marked done by hand without a run.
  const runKm =
    d.runs.reduce((s, a) => s + a.summary.distance, 0) +
    d.workouts.reduce((s, w) => s + manualDoneDistance(d.match.byWorkout.get(w.id)!), 0);
  const empty = !d.workouts.length && !d.runs.length;
  const spanButtons = WEEK_SPANS.map(
    (n) =>
      `<button class="btn small ${n === d.span ? 'is-active' : ''}" type="button" data-action="week-span" data-span="${n}" aria-pressed="${n === d.span}">${t(n === 1 ? 'spanOne' : 'spanMany', { n })}</button>`,
  ).join('');
  return `
    <section class="card trn-weekcard">
      <div class="trn-week-head">
        <h2 class="card-title">${esc(weekRangeLabel(d.start, d.span))}</h2>
        ${d.span === 1 && isThisWeek ? `<span class="badge good">${t('thisWeek')}</span>` : ''}
        ${d.span === 1 && d.deload[0] ? `<span class="badge">${t('weekPhase_deload')}</span>` : ''}
        <div class="trn-week-nav">
          <div class="trn-week-span" role="group" aria-label="${esc(t('spanLabel'))}">${spanButtons}</div>
          <button class="btn small" type="button" data-action="week-prev" title="${t('prevWeek')}" aria-label="${t('prevWeek')}">${icon('left')}</button>
          <button class="btn small" type="button" data-action="week-today" ${isThisWeek ? 'disabled' : ''}>${t('today')}</button>
          <button class="btn small" type="button" data-action="week-next" title="${t('nextWeek')}" aria-label="${t('nextWeek')}">${icon('right')}</button>
          ${d.readOnly ? '' : `<button class="btn small primary" type="button" data-action="add-workout">${icon('plus')}<span>${t('addWorkout')}</span></button>`}
        </div>
      </div>
      <dl class="trn-week-summary">
        <div><dt>${t('weekPlanned')}</dt><dd>${km(planned)}</dd></div>
        <div><dt>${t('weekDone')}</dt><dd>${km(runKm)}</dd></div>
        <div><dt>${t('weekWorkouts')}</dt><dd>${doneCount} / ${countable}</dd></div>
      </dl>
      ${empty ? `<p class="muted trn-week-empty">${t('noWorkoutsWeek')}</p>` : ''}
      <div class="trn-week">${dayHtml.join('')}</div>
    </section>`;
}

export function chartCard(weeks: WeekVolume[]): string {
  if (!weeks.length) return '';
  const rows = weeks
    .map((w) => `<tr><td>${esc(shortDate(w.start))}</td><td class="num">${km(w.planned)}</td><td class="num">${km(w.actual)}</td></tr>`)
    .join('');
  return `
    <section class="card trn-chartcard">
      <h2 class="card-title">${t('chartTitle')}</h2>
      <div class="trn-chart"><canvas id="trn-chart" role="img" aria-label="${t('chartTitle')}"></canvas></div>
      <details class="trn-table-toggle">
        <summary>${t('showTable')}</summary>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>${t('colWeek')}</th><th class="num">${t('chartPlanned')}</th><th class="num">${t('chartDone')}</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </details>
    </section>`;
}

export function compareCard(results: WorkoutResult[]): string {
  const matched = results
    .filter((r) => r.activity && (r.status === 'done' || r.status === 'partial'))
    .sort((a, b) => b.workout.date.localeCompare(a.workout.date))
    .slice(0, 12);
  if (!matched.length) {
    return `<section class="card"><h2 class="card-title">${t('compareTitle')}</h2><p class="muted">${t('compareEmpty')}</p></section>`;
  }
  const rows = matched
    .map((r) => {
      const w = r.workout, a = r.activity!;
      let vs = '—';
      if (w.pace && a.summary.avgPace) {
        const diff = Math.round(a.summary.avgPace - w.pace);
        vs = Math.abs(diff) <= 10
          ? `<span class="badge good">${t('onTarget')}</span>`
          : diff < 0
            ? `<span class="badge">${t('faster', { s: -diff })}</span>`
            : `<span class="badge warn">${t('slower', { s: diff })}</span>`;
      } else if (r.status === 'partial') {
        vs = statusBadge('partial');
      }
      return `<tr>
        <td>${esc(shortDate(w.date))}</td>
        <td><a href="#/activity/${encodeURIComponent(a.id)}">${esc(workoutTitle(w))}</a></td>
        <td>${esc(targetText(w) || '—')}</td>
        <td>${esc(runText(a))}</td>
        <td>${vs}</td>
      </tr>`;
    })
    .join('');
  return `
    <section class="card">
      <h2 class="card-title">${t('compareTitle')}</h2>
      <div class="table-wrap"><table class="table trn-compare">
        <thead><tr><th>${t('colDate')}</th><th>${t('colWorkout')}</th><th>${t('colTarget')}</th><th>${t('colActual')}</th><th>${t('colVsTarget')}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>`;
}

// ---- Structured workouts ----

/** Relative bar height per step kind (a rough intensity profile). */
const STEP_HEIGHT = { warmup: 50, active: 100, recovery: 35, cooldown: 50, rest: 20 } as const;
const MAX_BARS = 200;

/**
 * Compact block diagram of a structured workout: one bar per step actually
 * run (repeats expanded), width ∝ estimated time, coloured by step kind.
 */
export function structureBars(steps: WorkoutStep[], easyPace?: number): string {
  const flat = flattenSteps(steps).slice(0, MAX_BARS);
  if (!flat.length) return '';
  const bars = flat
    .map((s) => {
      const seconds = estimateStep(s, easyPace).duration || OPEN_STEP_SECONDS;
      const label = `${stepKindLabel(s.kind)}: ${stepText(s)}`;
      return `<span class="trn-bar trn-step-${s.kind}" style="flex-grow:${Math.max(1, Math.round(seconds))};height:${STEP_HEIGHT[s.kind]}%" title="${esc(label)}"></span>`;
    })
    .join('');
  const summary = stepsSummary(steps);
  return `<span class="trn-bars" role="img" aria-label="${esc(t('structureLabel', { value: summary }))}" title="${esc(summary)}">${bars}</span>`;
}

// ---- Form fragments ----

export const kindOptions = (selected: WorkoutKind) =>
  WORKOUT_KINDS.map((k) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${kindLabel(k)}</option>`).join('');

export const goalOptions = (selected: TrainingPlan['goal'], goals = PLAN_GOALS) =>
  goals.map((g) => `<option value="${g}" ${g === selected ? 'selected' : ''}>${goalLabel(g)}</option>`).join('');

