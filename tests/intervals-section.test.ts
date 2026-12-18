// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const syncMock = vi.hoisted(() => ({ sync: vi.fn(async () => {}) }));
vi.mock('../src/data/sync', () => ({ getSync: () => syncMock }));

import { setLang } from '../src/i18n';
import { mountIntervalsSection, type IntervalsStatusPayload } from '../src/screens/settings/intervals-section';

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  setLang('pt-BR');
  syncMock.sync.mockClear();
  document.body.innerHTML = '<div id="toast"></div>';
});

describe('Intervals.icu settings card', () => {
  it('stays hidden when the site has no Intervals.icu server', async () => {
    const el = document.createElement('div');
    el.hidden = true;
    const stop = mountIntervalsSection(el, {
      fetch: (async () => new Response('<!doctype html>', { status: 404 })) as typeof fetch,
    });
    await flush();
    expect(el.hidden).toBe(true);
    stop();
  });

  it('shows status, triggers sync and pulls new runs via SyncEngine', async () => {
    const status: IntervalsStatusPayload = {
      app: 'lapwing-intervals',
      configured: true,
      athlete: { id: 'i852885', name: 'matheusinfo' },
      syncing: false,
      pollMinutes: 15,
      lastSyncAt: Date.UTC(2026, 11, 18, 10, 0, 0),
      lastResult: { imported: 0, duplicates: 3, skipped: 0, ignored: 0, failed: 0 },
      lastError: null,
    };
    let sentBody: unknown;
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/status')) {
        return new Response(JSON.stringify(status), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/sync')) {
        sentBody = JSON.parse(String(init?.body));
        const next = {
          ...status,
          lastResult: { imported: 2, duplicates: 1, skipped: 0, ignored: 0, failed: 0 },
          result: { imported: 2, duplicates: 1, skipped: 0, ignored: 0, failed: 0 },
        };
        return new Response(JSON.stringify(next), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const el = document.createElement('div');
    el.hidden = true;
    const stop = mountIntervalsSection(el, { fetch: fakeFetch });
    await flush();
    expect(el.hidden).toBe(false);
    expect(el.querySelector('.iv-state-text')!.textContent).toBe('Conectado como matheusinfo');
    expect(el.querySelector('.iv-detail')!.textContent).toContain('Automático a cada 15 min');

    const select = el.querySelector<HTMLSelectElement>('.iv-range')!;
    select.value = '365';
    select.dispatchEvent(new Event('change'));
    el.querySelector<HTMLButtonElement>('.iv-run')!.click();
    await flush();

    expect(sentBody).toEqual({ days: 365 });
    expect(syncMock.sync).toHaveBeenCalledOnce();
    expect(el.querySelector('.iv-counts')!.textContent).toContain('2 importadas');
    stop();
  });

  it('shows expired session state on auth redirect', async () => {
    const el = document.createElement('div');
    el.hidden = true;
    const stop = mountIntervalsSection(el, {
      fetch: (async () => ({ type: 'opaqueredirect', status: 0, ok: false }) as Response) as typeof fetch,
    });
    await flush();
    expect(el.hidden).toBe(false);
    expect(el.querySelector('.iv-state-text')!.textContent).toContain('sessão expirou');
    expect(el.querySelector('.iv-run')!.textContent).toBe('Recarregar');
    stop();
  });
});
