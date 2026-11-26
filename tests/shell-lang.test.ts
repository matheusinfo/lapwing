// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

// The real shell (src/main.ts) on the markup of index.html, with a blank screen
// and without the database notice, sync and service worker.
vi.mock('../src/app/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/router')>()),
  matchRoute: () => ({
    route: { path: '/blank', nav: 'today', load: async () => ({ mount: () => () => {} }) },
    params: {},
  }),
}));
vi.mock('../src/app/db-notice', () => ({ startDbNotice: () => {} }));
vi.mock('../src/data/sync', () => ({ startSync: () => {} }));

const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8');
document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1];
localStorage.setItem('lapwing:lang', 'en');

await import('../src/main');
const { setLang } = await import('../src/i18n');

describe('shell language select', () => {
  const select = document.getElementById('lang') as HTMLSelectElement;

  it('labels the select in the current language and follows changes', () => {
    expect(select.getAttribute('aria-label')).toBe('Language');
    expect(select.value).toBe('en');

    select.value = 'pt-BR';
    select.dispatchEvent(new Event('change'));
    expect(select.getAttribute('aria-label')).toBe('Idioma');
    expect(select.title).toBe('Idioma');
    expect(document.documentElement.lang).toBe('pt-BR');
  });

  it('follows a language change made elsewhere (e.g. a backup restore)', () => {
    setLang('en');
    expect(select.value).toBe('en');
    expect(select.getAttribute('aria-label')).toBe('Language');
    expect(document.querySelector('.nav-item [data-i18n="navToday"]')!.textContent).toBe('Today');
  });
});
