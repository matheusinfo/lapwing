/** "Shift workouts" dialog: move the rest of a plan by some days, with a preview. */
import { writeIfUnchanged } from '../../data/db';
import { getLang } from '../../i18n';
import { showToast } from '../../ui/toast';
import { dateToMs, isDateStr } from './dates';
import { footer, open, type DialogContext } from './dialogs';
import { t } from './i18n';
import {
  applyShift,
  DEFAULT_UNFIT,
  planShift,
  recordsBefore,
  UNFIT_CHOICES,
  type ShiftItem,
  type ShiftMove,
  type ShiftPlan,
  type ShiftWrite,
  type UnfitChoice,
} from './shift';
import type { TrainingPlan } from './types';
import { esc, workoutTitle } from './view';

/** Longest shift accepted, in days either way. */
export const MAX_SHIFT_DAYS = 365;

/** A plan and its workouts with their current match. */
export interface ShiftSource {
  /** The plan as it is now; undefined once deleted. */
  plan?: TrainingPlan;
  items: ShiftItem[];
}

export interface ShiftDialogOptions {
  /** The plan and its workouts as the screen has them now, for the preview. */
  current: () => ShiftSource;
  /** The same, read again from the database, to check the preview before saving. */
  fresh: () => Promise<ShiftSource>;
  /** After saving: what was written (with the workouts as they were, to undo it) and how many changed day. */
  onShifted: (write: ShiftWrite, moved: number) => void;
}

export interface ShiftDialog {
  /** The screen's data changed: shows the preview again if what it shows changed. */
  refresh(): void;
}

/** Whether dates need their year to be read right: some of them are not in today's year. */
export const needsYear = (today: string, ...dates: string[]) => dates.some((d) => d.slice(0, 4) !== today.slice(0, 4));

const dayDate = (d: string, year = false) =>
  new Intl.DateTimeFormat(getLang(), { weekday: 'short', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }).format(dateToMs(d));

/**
 * What the preview shows of a shift, as text: when it changes, the preview
 * is out of date. Null (inputs not valid) gives ''.
 */
export function previewKey(shift: ShiftPlan | null): string {
  if (!shift) return '';
  const row = (m: ShiftMove) => [m.workout.id, workoutTitle(m.workout), m.workout.date, m.to];
  return JSON.stringify([shift.raceDay ?? null, shift.moves.map(row), shift.unfit.map(row), shift.fixed.length]);
}

function movesTable(list: ShiftMove[], toHead: string, today: string): string {
  const rows = list
    .map((m) => {
      // Both dates of a row get the year when one of them is in another year than today.
      const year = needsYear(today, m.workout.date, m.to);
      return `<tr>
        <td class="trn-shift-title">${esc(workoutTitle(m.workout))}</td>
        <td data-label="${esc(t('colDate'))}">${esc(dayDate(m.workout.date, year))}</td>
        <td data-label="${esc(toHead)}">${esc(dayDate(m.to, year))}</td>
      </tr>`;
    })
    .join('');
  return `<div class="trn-preview-table trn-shift-table"><table class="table">
    <thead><tr><th>${t('colWorkout')}</th><th>${t('colDate')}</th><th>${esc(toHead)}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

export function openShiftDialog(ctx: DialogContext, plan: TrainingPlan, opts: ShiftDialogOptions): ShiftDialog {
  const form = open(
    ctx,
    `
    <h2>${t('shiftPlan')}</h2>
    <p class="muted trn-form-intro">${t('shiftIntro')}</p>
    <div class="trn-form-grid">
      <label class="field"><span>${t('shiftFrom')}</span><input type="date" name="from" value="${esc(ctx.today())}" required /></label>
      <label class="field"><span>${t('shiftDays')}</span>
        <input type="number" name="days" value="1" step="1" min="${-MAX_SHIFT_DAYS}" max="${MAX_SHIFT_DAYS}" required />
        <small class="muted">${t('shiftDaysHint')}</small></label>
    </div>
    <div class="trn-shift-preview" aria-live="polite"></div>
    ${footer(t('shiftPlan'))}`,
  );
  const fromInput = form.elements.namedItem('from') as HTMLInputElement;
  const daysInput = form.elements.namedItem('days') as HTMLInputElement;
  const previewEl = form.querySelector<HTMLElement>('.trn-shift-preview')!;
  const errorEl = form.querySelector<HTMLElement>('.trn-form-error')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  let choice: UnfitChoice = DEFAULT_UNFIT;
  /** The shift the preview shows, and its previewKey. */
  let shown: ShiftPlan | null = null;
  let shownKey = '';
  let saving = false;
  /** The data changed while saving: the preview catches up afterwards. */
  let stale = false;

  const showError = (message: string | null) => {
    errorEl.textContent = message ?? '';
    errorEl.hidden = !message;
  };
  /** The plan can't be changed any more: deleted or completed meanwhile (e.g. in another tab). */
  const gone = (src: ShiftSource) => !src.plan || src.plan.completedAt !== undefined;
  const leave = () => {
    ctx.dialog.close();
    showToast(t('shiftPlanGone', { name: plan.name }), 'warn');
  };
  /** The shift for the current inputs over these data, or null when the inputs are not valid. */
  const shiftOf = (src: ShiftSource): ShiftPlan | null => {
    const from = fromInput.value;
    const days = Number(daysInput.value);
    if (!src.plan || !isDateStr(from) || !daysInput.value.trim() || !Number.isInteger(days) || !days || Math.abs(days) > MAX_SHIFT_DAYS) return null;
    return planShift(src.items, src.plan, from, days);
  };
  const updateSubmit = () => {
    const write = shown && applyShift(shown, choice);
    submit.disabled = saving || !write || (!write.put.length && !write.remove.length);
  };

  const render = (shift: ShiftPlan | null) => {
    shown = shift;
    shownKey = previewKey(shift);
    if (!shift) {
      previewEl.innerHTML = `<p class="muted">${t('shiftInvalid')}</p>`;
      updateSubmit();
      return;
    }
    const today = ctx.today();
    const parts: string[] = [];
    if (!shift.moves.length && !shift.unfit.length) parts.push(`<p class="muted">${t('shiftNothing')}</p>`);
    if (shift.moves.length) {
      parts.push(`<h3 class="trn-shift-head">${t('shiftMoves', { n: shift.moves.length })}</h3>${movesTable(shift.moves, t('shiftNewDate'), today)}`);
    }
    if (shift.unfit.length) {
      const radios = UNFIT_CHOICES.map(
        (c) => `<label class="trn-check"><input type="radio" name="unfit" value="${c}" ${c === choice ? 'checked' : ''} /><span>${t(`unfit_${c}`)}</span></label>`,
      ).join('');
      const raceDay = dayDate(shift.raceDay!, needsYear(today, shift.raceDay!));
      parts.push(`
        <section class="trn-shift-unfit">
          <h3 class="trn-shift-head">${esc(t('shiftUnfit', { date: raceDay, n: shift.unfit.length }))}</h3>
          ${movesTable(shift.unfit, t('shiftWouldGo'), today)}
          <fieldset class="trn-shift-choice">
            <legend>${t('unfitLegend')}</legend>
            ${radios}
          </fieldset>
        </section>`);
    }
    if (shift.fixed.length) parts.push(`<p class="muted trn-shift-fixed">${t('shiftFixed', { n: shift.fixed.length })}</p>`);
    previewEl.innerHTML = parts.join('');
    updateSubmit();
  };
  /** The preview for the inputs over the screen's data; `force`: rendered even when it would show the same. */
  const update = (force: boolean) => {
    const src = opts.current();
    if (gone(src)) return leave();
    const shift = shiftOf(src);
    if (force || previewKey(shift) !== shownKey) render(shift);
  };

  form.addEventListener('input', (e) => {
    if ((e.target as HTMLInputElement).name === 'unfit') return;
    showError(null);
    update(true);
  });
  form.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement;
    if (target.name !== 'unfit') return;
    // Not rendered again, so the focused radio stays.
    choice = target.value as UnfitChoice;
    updateSubmit();
  });
  update(true);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saving || !shown) return;
    saving = true;
    updateSubmit();
    try {
      // Saved only as previewed: read again and, if a workout changed meanwhile
      // (another tab, sync), show the new preview and let the user confirm again.
      const src = await opts.fresh();
      if (!form.isConnected || !ctx.dialog.open) return;
      if (gone(src)) return leave();
      const shift = shiftOf(src);
      if (!shift || previewKey(shift) !== shownKey) {
        render(shift);
        showError(t('shiftChanged'));
        return;
      }
      const write = applyShift(shift, choice);
      if (!write.put.length && !write.remove.length) return;
      // One write: everything changes, or nothing does; and only over the workouts just read.
      if (!(await writeIfUnchanged('workouts', recordsBefore(write), write.put, write.remove))) {
        showError(t('shiftChanged'));
        return;
      }
      ctx.dialog.close();
      opts.onShifted(write, shift.moves.length);
    } catch (err) {
      console.error(err);
      showError(String(err));
    } finally {
      saving = false;
      updateSubmit();
      if (stale) refresh();
    }
  });

  function refresh(): void {
    // Closed, or replaced by another dialog.
    if (!form.isConnected || !ctx.dialog.open) return;
    // While saving, the preview stays as the save checks it.
    stale = saving;
    if (!saving) update(false);
  }
  return { refresh };
}
