import { getSync } from '../../data/sync';
import { formatDateTime, formatNumber } from '../../format';
import { onLangChange } from '../../i18n';
import { showToast } from '../../ui/toast';
import { ti, type IntervalsKey } from './intervals-i18n';
import './intervals.css';

export const INTERVALS_BASE = '/api/intervals';
const INTERVALS_APP = 'lapwing-intervals';

export interface IntervalsSyncResult {
  imported: number;
  duplicates: number;
  skipped: number;
  ignored: number;
  failed: number;
  importedNames?: string[];
}

export interface IntervalsStatusPayload {
  app: string;
  configured: boolean;
  athlete: { id: string; name: string } | null;
  syncing: boolean;
  pollMinutes: number;
  lastSyncAt: number | null;
  lastResult: IntervalsSyncResult | null;
  lastError: string | null;
}

const RANGES: [number, IntervalsKey][] = [
  [30, 'range30'],
  [365, 'range365'],
  [0, 'rangeAll'],
];

type CardState = 'off' | 'idle' | 'syncing' | 'error' | 'auth' | 'unconfigured';

const HTML_ESCAPES: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' };
const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => HTML_ESCAPES[c]);

/**
 * The "Intervals.icu" card of the settings page. Shown only when the site runs
 * the optional Intervals.icu sync server (`/api/intervals/`); hidden on static hosts.
 */
export function mountIntervalsSection(
  el: HTMLElement,
  opts: { fetch?: typeof fetch; base?: string } = {},
): () => void {
  const fetchFn = opts.fetch ?? ((...args) => globalThis.fetch(...args));
  const base = opts.base ?? INTERVALS_BASE;
  const ac = new AbortController();
  let disposed = false;
  let state: CardState = 'off';
  let status: IntervalsStatusPayload | null = null;
  let errorDetail: string | null = null;
  let busy = false;
  let days = 30;

  el.innerHTML = `
    <section class="card iv-card">
      <h2 class="card-title iv-title"></h2>
      <p class="muted iv-intro"></p>
      <p class="iv-state" role="status"><span class="iv-dot"></span><span class="iv-state-text"></span></p>
      <p class="muted iv-detail"></p>
      <p class="iv-error" hidden></p>
      <div class="iv-counts" hidden></div>
      <div class="iv-actions">
        <label class="field iv-range-field">
          <span class="iv-range-label"></span>
          <select class="iv-range"></select>
        </label>
        <button type="button" class="btn primary iv-run"></button>
      </div>
    </section>`;
  const $ = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel)!;

  async function request<T>(path: string, init: RequestInit = {}): Promise<T | 'auth' | null> {
    let res: Response;
    try {
      res = await fetchFn(base + path, {
        ...init,
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'manual',
        signal: ac.signal,
      });
    } catch {
      return null;
    }
    if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) {
      return 'auth';
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const err = (await res.json()) as { message?: string };
        if (err?.message) msg = err.message;
      } catch {
        // Ignore non-JSON error body.
      }
      throw new Error(msg);
    }
    try {
      return (await res.json()) as T;
    } catch {
      return null;
    }
  }

  function render(): void {
    if (disposed) return;
    el.hidden = state === 'off';
    if (state === 'off') return;
    $('.iv-title').textContent = ti('title');
    $('.iv-intro').textContent = ti('intro');
    $('.iv-card').dataset.state = state;

    let stateText: string;
    if (state === 'auth') stateText = ti('stateAuth');
    else if (state === 'unconfigured') stateText = ti('stateNotConfigured');
    else if (state === 'syncing') stateText = ti('stateSyncing');
    else if (state === 'error') stateText = ti('stateError');
    else if (status?.athlete?.name) stateText = ti('stateConnectedAs', { name: status.athlete.name });
    else stateText = ti('stateConnected');
    $('.iv-state-text').textContent = stateText;

    const details: string[] = [];
    if (status && status.configured) {
      details.push(
        status.pollMinutes > 0
          ? ti('autoEvery', { minutes: formatNumber(status.pollMinutes) })
          : ti('manualOnly'),
      );
      details.push(status.lastSyncAt ? ti('lastSync', { date: formatDateTime(status.lastSyncAt) }) : ti('never'));
    }
    $('.iv-detail').textContent = details.join(' · ');

    const errEl = $('.iv-error');
    const detail = errorDetail ?? status?.lastError ?? null;
    errEl.hidden = !detail || state === 'auth' || state === 'unconfigured';
    errEl.textContent = detail ?? '';

    const countsEl = $('.iv-counts');
    const r = status?.lastResult;
    if (r && state !== 'auth' && state !== 'unconfigured') {
      const badges = [
        r.imported ? `<span class="badge good">${esc(ti('imported', { count: formatNumber(r.imported) }))}</span>` : '',
        r.duplicates ? `<span class="badge">${esc(ti('duplicates', { count: formatNumber(r.duplicates) }))}</span>` : '',
        r.skipped ? `<span class="badge warn">${esc(ti('skipped', { count: formatNumber(r.skipped) }))}</span>` : '',
        r.ignored ? `<span class="badge">${esc(ti('ignored', { count: formatNumber(r.ignored) }))}</span>` : '',
        r.failed ? `<span class="badge bad">${esc(ti('failed', { count: formatNumber(r.failed) }))}</span>` : '',
      ].filter(Boolean);
      countsEl.hidden = badges.length === 0;
      countsEl.innerHTML = badges.join('');
    } else {
      countsEl.hidden = true;
      countsEl.innerHTML = '';
    }

    const rangeField = $('.iv-range-field');
    rangeField.hidden = state === 'auth' || state === 'unconfigured';
    $('.iv-range-label').textContent = ti('range');
    const select = $<HTMLSelectElement>('.iv-range');
    select.innerHTML = RANGES.map(
      ([val, key]) => `<option value="${val}"${val === days ? ' selected' : ''}>${esc(ti(key))}</option>`,
    ).join('');
    select.disabled = busy || state === 'syncing';

    const button = $<HTMLButtonElement>('.iv-run');
    button.hidden = state === 'unconfigured';
    button.textContent = state === 'auth' ? ti('reload') : ti('syncNow');
    button.disabled = busy || state === 'syncing';
  }

  function applyStatus(next: IntervalsStatusPayload): void {
    status = next;
    errorDetail = null;
    if (!next.configured) state = 'unconfigured';
    else if (next.syncing || busy) state = 'syncing';
    else if (next.lastError) state = 'error';
    else state = 'idle';
  }

  async function probe(): Promise<void> {
    try {
      const data = await request<IntervalsStatusPayload>('/status');
      if (disposed) return;
      if (data === 'auth') {
        state = 'auth';
      } else if (data && data.app === INTERVALS_APP) {
        applyStatus(data);
      } else {
        state = 'off';
      }
    } catch {
      if (disposed) return;
      state = 'off';
    }
    render();
  }

  async function runSync(): Promise<void> {
    if (busy) return;
    if (state === 'auth') {
      location.reload();
      return;
    }
    busy = true;
    state = 'syncing';
    errorDetail = null;
    render();
    try {
      const data = await request<IntervalsStatusPayload & { result?: IntervalsSyncResult }>('/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days }),
      });
      if (disposed) return;
      if (data === 'auth') {
        state = 'auth';
      } else if (data && data.app === INTERVALS_APP) {
        busy = false;
        applyStatus(data);
        const imported = data.result?.imported ?? 0;
        if (imported > 0) {
          // Pull the newly pushed runs into this device's IndexedDB right away.
          void getSync()?.sync().catch(() => {});
          showToast(imported === 1 ? ti('toastImportedOne') : ti('toastImported', { count: formatNumber(imported) }));
        } else {
          showToast(ti('toastNone'));
        }
      } else {
        state = 'error';
      }
    } catch (err) {
      if (disposed) return;
      errorDetail = err instanceof Error ? err.message : String(err);
      state = 'error';
    } finally {
      busy = false;
      render();
    }
  }

  $('.iv-range').addEventListener(
    'change',
    (e) => {
      days = Number((e.target as HTMLSelectElement).value);
    },
    { signal: ac.signal },
  );
  $('.iv-run').addEventListener('click', () => void runSync(), { signal: ac.signal });

  const offLang = onLangChange(render);
  render();
  void probe();

  return () => {
    disposed = true;
    ac.abort();
    offLang();
  };
}
