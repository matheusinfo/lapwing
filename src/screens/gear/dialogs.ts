/** Modal forms of the gear screen, sharing one <dialog>. */
import { newId } from '../../data/db';
import {
  assignCandidates,
  assignShoe,
  DEFAULT_RETIRE_DISTANCE,
  inUseSince,
  localDay,
  saveShoe,
} from '../../data/shoes';
import type { Activity, Shoe } from '../../data/types';
import { formatDistance } from '../../format';
import { getLang } from '../../i18n';
import { showToast } from '../../ui/toast';
import { t } from './i18n';

const HTML_ESCAPES: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' };

/** Escapes user text (shoe names, notes) for use inside HTML. */
export const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => HTML_ESCAPES[c]);

export const shoeLabel = (s: Shoe) => [s.brand, s.model].filter(Boolean).join(' ');

function open(dialog: HTMLDialogElement, html: string): HTMLFormElement {
  dialog.innerHTML = `<form class="gear-form" novalidate>${html}</form>`;
  const form = dialog.querySelector('form')!;
  form.querySelectorAll<HTMLElement>('[data-close]').forEach((b) => b.addEventListener('click', () => close(dialog)));
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  form.querySelector<HTMLElement>('input, select, textarea')?.focus();
  return form;
}

export function close(dialog: HTMLDialogElement): void {
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

function showError(form: HTMLFormElement, message: string | null): void {
  const el = form.querySelector<HTMLElement>('.gear-form-error')!;
  el.textContent = message ?? '';
  el.hidden = !message;
}

const value = (form: HTMLFormElement, name: string) =>
  (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null)?.value.trim() ?? '';
const checked = (form: HTMLFormElement, name: string) =>
  (form.elements.namedItem(name) as HTMLInputElement | null)?.checked ?? false;

/** Kilometre input text → metres (accepts a decimal comma); null when invalid. */
/** Longest distance a km field accepts (m). */
const MAX_KM_FIELD = 100_000_000;

/**
 * A km field in metres: plain digits with up to 3 decimals; `null` when invalid.
 * The decimal separator follows the language ("1,5" in pt-BR); in English a comma
 * is a thousands separator, so "1,200" is refused instead of read as 1.2 km.
 */
export function kmInput(text: string, lang = getLang()): number | null {
  const s = text.trim();
  if (s === '') return 0;
  const decimal = lang === 'pt-BR' ? /^\d+(?:[.,]\d{1,3})?$/ : /^\d+(?:\.\d{1,3})?$/;
  if (!decimal.test(s)) return null;
  const m = Math.round(Number(s.replace(',', '.')) * 1000);
  return m <= MAX_KM_FIELD ? m : null;
}

/** Metres as typed in a km field: up to 3 decimals, so saving unchanged keeps the exact value. */
export function kmValue(m: number, lang = getLang()): string {
  const text = String(Math.round(m) / 1000);
  return lang === 'pt-BR' ? text.replace('.', ',') : text;
}

/** A real calendar day "YYYY-MM-DD" (rejects e.g. 2026-02-31). */
function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [y, m, d] = text.split('-').map(Number);
  return localDay(new Date(y, m - 1, d).getTime()) === text;
}

const footer = (submit: string) => `
  <p class="gear-form-error" role="alert" hidden></p>
  <div class="gear-form-actions">
    <button class="btn" type="button" data-close>${t('cancel')}</button>
    <button class="btn primary" type="submit">${submit}</button>
  </div>`;

/** Add or edit a shoe. `isFirst` pre-checks "default" for the first shoe. */
export function openShoeDialog(dialog: HTMLDialogElement, shoe?: Shoe, isFirst = false): void {
  const isDefault = shoe ? !!shoe.isDefault : isFirst;
  const form = open(
    dialog,
    `
    <h2>${shoe ? t('editShoe') : t('newShoe')}</h2>
    <div class="gear-form-grid">
      <label class="field gear-span2"><span>${t('fName')}</span>
        <input type="text" name="name" maxlength="80" required placeholder="${esc(t('fNamePh'))}" value="${esc(shoe?.name ?? '')}" /></label>
      <label class="field"><span>${t('fBrand')}</span>
        <input type="text" name="brand" maxlength="60" value="${esc(shoe?.brand ?? '')}" /></label>
      <label class="field"><span>${t('fModel')}</span>
        <input type="text" name="model" maxlength="60" value="${esc(shoe?.model ?? '')}" /></label>
      <label class="field"><span>${t('fStart')}</span>
        <input type="text" inputmode="decimal" name="start" placeholder="0" value="${shoe?.startDistance ? kmValue(shoe.startDistance) : ''}" />
        <small class="muted">${t('fStartHint')}</small></label>
      <label class="field"><span>${t('fRetire')}</span>
        <input type="text" inputmode="decimal" name="retire" value="${kmValue(shoe?.retireDistance ?? DEFAULT_RETIRE_DISTANCE)}" />
        <small class="muted">${t('fRetireHint')}</small></label>
      <label class="field gear-span2"><span>${t('fSince')}</span>
        <input type="date" name="since" required value="${shoe ? inUseSince(shoe) : localDay(Date.now())}" />
        <small class="muted">${t('fSinceHint')}</small></label>
      <label class="field gear-span2"><span>${t('fNotes')}</span>
        <textarea name="notes" rows="2" maxlength="500">${esc(shoe?.notes ?? '')}</textarea></label>
      ${
        shoe?.retiredAt
          ? ''
          : `<label class="gear-check gear-span2"><input type="checkbox" name="isDefault" ${isDefault ? 'checked' : ''} /> ${t('fDefault')}</label>`
      }
    </div>
    ${footer(t('save'))}`,
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = value(form, 'name');
    if (!name) return showError(form, t('errName'));
    const startDistance = kmInput(value(form, 'start'));
    const retireDistance = kmInput(value(form, 'retire'));
    if (startDistance === null || retireDistance === null || retireDistance <= 0) return showError(form, t('errDistance'));
    const since = value(form, 'since');
    if (!isDay(since)) return showError(form, t('errDate'));
    const next: Shoe = {
      id: shoe?.id ?? newId(),
      name,
      startDistance,
      retireDistance,
      inUseSince: since,
      createdAt: shoe?.createdAt ?? Date.now(),
    };
    const brand = value(form, 'brand');
    const model = value(form, 'model');
    const notes = value(form, 'notes');
    if (brand) next.brand = brand;
    if (model) next.model = model;
    if (notes) next.notes = notes;
    if (shoe?.retiredAt) next.retiredAt = shoe.retiredAt;
    else if (checked(form, 'isDefault')) next.isDefault = true;
    void saveShoe(next).then(() => {
      close(dialog);
      showToast(t('saved'));
    });
  });
}

/**
 * Bulk-assign a shoe to past runs in a date range, with a live count preview.
 * "From" starts on the chosen shoe's in-use day (its earlier mileage is in
 * `startDistance`) and follows the shoe picker until the user edits it.
 */
export function openAssignDialog(
  dialog: HTMLDialogElement,
  shoes: Shoe[],
  activities: Activity[],
  preselect?: string,
): void {
  if (!shoes.length) {
    showToast(t('noActiveShoes'), 'warn');
    return;
  }
  const options = shoes
    .map((s) => `<option value="${esc(s.id)}" ${s.id === preselect ? 'selected' : ''}>${esc(s.name)}</option>`)
    .join('');
  const form = open(
    dialog,
    `
    <h2>${t('assignTitle')}</h2>
    <p class="muted gear-form-intro">${t('assignIntro')}</p>
    <div class="gear-form-grid">
      <label class="field gear-span2"><span>${t('fShoe')}</span><select name="shoe">${options}</select></label>
      <label class="field"><span>${t('fFrom')}</span><input type="date" name="from" value="${inUseSince(shoes.find((s) => s.id === preselect) ?? shoes[0])}" /></label>
      <label class="field"><span>${t('fTo')}</span><input type="date" name="to" value="${localDay(Date.now())}" /></label>
      <label class="gear-check gear-span2"><input type="checkbox" name="onlyUnassigned" checked /> ${t('fOnlyUnassigned')}</label>
    </div>
    <p class="gear-preview" aria-live="polite"></p>
    ${footer(t('assign'))}`,
  );

  const candidates = () =>
    assignCandidates(activities, {
      shoeId: value(form, 'shoe'),
      from: value(form, 'from'),
      to: value(form, 'to'),
      onlyUnassigned: checked(form, 'onlyUnassigned'),
    });
  const preview = form.querySelector<HTMLElement>('.gear-preview')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const update = () => {
    const list = candidates();
    const km = list.reduce((sum, a) => sum + a.summary.distance, 0);
    preview.textContent = list.length ? t('assignPreview', { count: list.length, km: formatDistance(km) }) : t('assignNone');
    submit.disabled = !list.length;
  };
  const fromInput = form.elements.namedItem('from') as HTMLInputElement;
  let fromEdited = false;
  fromInput.addEventListener('input', () => (fromEdited = true));
  (form.elements.namedItem('shoe') as HTMLSelectElement).addEventListener('change', () => {
    const picked = shoes.find((s) => s.id === value(form, 'shoe'));
    if (picked && !fromEdited) fromInput.value = inUseSince(picked);
  });
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  update();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const list = candidates();
    if (!list.length) return;
    void assignShoe(list, value(form, 'shoe')).then((count) => {
      close(dialog);
      showToast(t('assignedToast', { count }));
    });
  });
}
