// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImportOptions, ImportResult } from '../src/data/import';
import type { Activity } from '../src/data/types';

const ui = vi.hoisted(() => ({
  calls: [] as { files: File[]; opts: ImportOptions; resolve: (r: ImportResult) => void }[],
  navigate: [] as string[],
  toasts: [] as [string, string | undefined][],
  pending: [] as File[],
  taken: 0,
  cleared: 0,
  launched: new Set<() => void>(),
}));
vi.mock('../src/data/db', () => ({
  listActivities: async () => [],
  onDataChange: () => () => {},
}));
vi.mock('../src/data/import', () => ({
  importActivityFiles: (files: File[], opts: ImportOptions) =>
    new Promise<ImportResult>((resolve) => ui.calls.push({ files, opts, resolve })),
}));
vi.mock('../src/app/router', () => ({ navigate: (to: string) => ui.navigate.push(to) }));
vi.mock('../src/ui/toast', () => ({ showToast: (msg: string, kind?: string) => ui.toasts.push([msg, kind]) }));
vi.mock('../src/pwa/shared-files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/pwa/shared-files')>()),
  takeSharedFiles: async () => {
    ui.taken++;
    return { files: ui.pending.splice(0), clear: async () => void ui.cleared++ };
  },
  onLaunchedFiles: (fn: () => void) => {
    ui.launched.add(fn);
    return () => ui.launched.delete(fn);
  },
}));

const { mountImportPage } = await import('../src/screens/activity/import-page');
const { setLang } = await import('../src/i18n');

const run = (id: string) => ({ id, name: id, summary: { distance: 5000 } }) as Activity;

afterEach(() => {
  ui.calls.length = 0;
  ui.navigate.length = 0;
  ui.toasts.length = 0;
  ui.pending.length = 0;
  ui.taken = 0;
  ui.cleared = 0;
  history.replaceState(null, '', '#/');
  document.body.innerHTML = '';
});

function mount(hash: string) {
  history.replaceState(null, '', hash);
  const root = document.createElement('div');
  document.body.append(root);
  return { root, unmount: mountImportPage(root) };
}

describe('files shared to the app', () => {
  it('imports them like a drop, unfiltered, and forgets them afterwards', async () => {
    setLang('en');
    ui.pending.push(
      new File(['<gpx/>'], 'run.gpx', { type: 'application/gpx+xml' }),
      new File([new Uint8Array([14])], '1234567', { type: 'application/octet-stream' }),
    );
    const { root, unmount } = mount('#/activity?shared=1');
    expect(location.hash).toBe('#/activity'); // A reload doesn't look for them again.
    await vi.waitFor(() => expect(ui.calls).toHaveLength(1));
    expect(ui.calls[0].files.map((f) => f.name)).toEqual(['run.gpx', '1234567']);
    expect(root.querySelector<HTMLElement>('.act-progress')!.hidden).toBe(false);
    expect(ui.cleared).toBe(0);

    ui.calls[0].resolve({ imported: [run('a'), run('b')], failed: [], cancelled: false });
    await vi.waitFor(() => expect(ui.cleared).toBe(1));
    expect(ui.toasts).toEqual([['2 run(s) imported.', undefined]]);
    expect(root.querySelector('.act-result')!.textContent).toContain('Import result');
    unmount();
  });

  it('opens the report of a single shared run', async () => {
    ui.pending.push(new File(['x'], 'Morning_Run.fit'));
    const { unmount } = mount('#/activity?shared=1');
    await vi.waitFor(() => expect(ui.calls).toHaveLength(1));
    ui.calls[0].resolve({ imported: [run('r1')], failed: [], cancelled: false });
    await vi.waitFor(() => expect(ui.cleared).toBe(1));
    expect(ui.navigate).toEqual(['/activity/r1']);
    unmount();
  });

  it('forgets them when the import is cancelled by leaving the screen', async () => {
    ui.pending.push(new File(['x'], 'a.gpx'), new File(['y'], 'b.gpx'));
    const { unmount } = mount('#/activity?shared=1');
    await vi.waitFor(() => expect(ui.calls).toHaveLength(1));
    unmount();
    expect(ui.calls[0].opts.signal!.aborted).toBe(true);
    ui.calls[0].resolve({ imported: [], failed: [], cancelled: true });
    await vi.waitFor(() => expect(ui.cleared).toBe(1));
  });

  it('says so when the shared files did not arrive', async () => {
    setLang('pt-BR');
    const { unmount } = mount('#/activity?shared=0');
    await vi.waitFor(() => expect(ui.toasts).toHaveLength(1));
    expect(ui.toasts[0]).toEqual([
      'Não foi possível receber os arquivos compartilhados. Compartilhe de novo ou solte-os aqui.',
      'warn',
    ]);
    expect(ui.calls).toHaveLength(0);
    unmount();
    setLang('en');
  });

  it('does not look for shared files on a normal visit', async () => {
    const { unmount } = mount('#/activity');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ui.taken).toBe(0);
    unmount();
  });

  it('imports files opened with the app while the screen is open', async () => {
    const { unmount } = mount('#/activity');
    ui.pending.push(new File(['x'], 'opened.tcx'));
    ui.launched.forEach((fn) => fn());
    await vi.waitFor(() => expect(ui.calls).toHaveLength(1));
    expect(ui.calls[0].files.map((f) => f.name)).toEqual(['opened.tcx']);
    unmount();
    expect(ui.launched.size).toBe(0);
  });
});
