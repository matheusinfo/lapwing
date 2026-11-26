/** "Shift workouts" dialog: move the rest of a plan by some days, with a preview. */
import { putAndRemove, putMany } from '../../data/db';
import { getLang } from '../../i18n';
import { dateToMs, isDateStr } from './dates';
import { footer, open, type DialogContext } from './dialogs';
import { t } from './i18n';
import { applyShift, DEFAULT_UNFIT, planShift, UNFIT_CHOICES, type ShiftItem, type ShiftMove, type ShiftPlan, type UnfitChoice } from './shift';
import type { PlannedWorkout, TrainingPlan } from './types';
import { esc, workoutTitle } from './view';

/** Longest shift accepted, in days either way. */
export const MAX_SHIFT_DAYS = 365;

export interface ShiftDialogOptions {
  /** The plan's workouts with their current match; read again for every preview and when saving. */
  items: () => ShiftItem[];
  /** After saving: the workouts as they were (to undo the change) and how many changed day. */
  onShifted: (before: PlannedWorkout[], moved: number) => void;
}

const dayDate = (d: string) =>
  new Intl.DateTimeFormat(getLang(), { weekday: 'short', day: 'numeric', month: 'short' }).format(dateToMs(d));

function movesTable(list: ShiftMove[], toHead: string): string {
  const rows = list
    .map(
      (m) => `<tr>
        <td>${esc(workoutTitle(m.workout))}</td>
        <td>${esc(dayDate(m.workout.date))}</td>
        <td>${esc(dayDate(m.to))}</td>
      </tr>`,
    )
    .join('');
  return `<div class="trn-preview-table"><table class="table">
    <thead><tr><th>${t('colWorkout')}</th><th>${t('colDate')}</th><th>${esc(toHead)}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

export function openShiftDialog(ctx: DialogContext, plan: TrainingPlan, opts: ShiftDialogOptions): void {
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

  /** The shift for the current inputs, or null when they are not valid. */
  const current = (): ShiftPlan | null => {
    const from = fromInput.value;
    const days = Number(daysInput.value);
    if (!isDateStr(from) || !daysInput.value.trim() || !Number.isInteger(days) || !days || Math.abs(days) > MAX_SHIFT_DAYS) return null;
    return planShift(opts.items(), plan, from, days);
  };

  const render = () => {
    const shift = current();
    if (!shift) {
      previewEl.innerHTML = `<p class="muted">${t('shiftInvalid')}</p>`;
      submit.disabled = true;
      return;
    }
    const parts: string[] = [];
    if (!shift.moves.length && !shift.unfit.length) parts.push(`<p class="muted">${t('shiftNothing')}</p>`);
    if (shift.moves.length) {
      parts.push(`<h3 class="trn-shift-head">${t('shiftMoves', { n: shift.moves.length })}</h3>${movesTable(shift.moves, t('shiftNewDate'))}`);
    }
    if (shift.unfit.length) {
      const radios = UNFIT_CHOICES.map(
        (c) => `<label class="trn-check"><input type="radio" name="unfit" value="${c}" ${c === choice ? 'checked' : ''} /><span>${t(`unfit_${c}`)}</span></label>`,
      ).join('');
      parts.push(`
        <section class="trn-shift-unfit">
          <h3 class="trn-shift-head">${esc(t('shiftUnfit', { date: dayDate(shift.raceDay!), n: shift.unfit.length }))}</h3>
          ${movesTable(shift.unfit, t('shiftWouldGo'))}
          <fieldset class="trn-shift-choice">
            <legend>${t('unfitLegend')}</legend>
            ${radios}
          </fieldset>
        </section>`);
    }
    if (shift.fixed.length) parts.push(`<p class="muted trn-shift-fixed">${t('shiftFixed', { n: shift.fixed.length })}</p>`);
    previewEl.innerHTML = parts.join('');
    updateSubmit(shift);
  };
  const updateSubmit = (shift = current()) => {
    const write = shift && applyShift(shift, choice);
    submit.disabled = !write || (!write.put.length && !write.remove.length);
  };

  form.addEventListener('input', (e) => {
    if ((e.target as HTMLInputElement).name !== 'unfit') render();
  });
  form.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement;
    if (target.name !== 'unfit') return;
    // Not rendered again, so the focused radio stays.
    choice = target.value as UnfitChoice;
    updateSubmit();
  });
  render();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const shift = current();
    if (!shift) return;
    const write = applyShift(shift, choice);
    if (!write.put.length && !write.remove.length) return;
    submit.disabled = true;
    try {
      // One write: everything changes, or nothing does.
      if (write.remove.length) await putAndRemove('workouts', write.put, write.remove);
      else await putMany('workouts', write.put);
    } catch (err) {
      console.error(err);
      errorEl.textContent = String(err);
      errorEl.hidden = false;
      submit.disabled = false;
      return;
    }
    ctx.dialog.close();
    opts.onShifted(write.before, shift.moves.length);
  });
}
