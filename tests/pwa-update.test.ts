// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '../src/i18n';
import { createUpdateBanner } from '../src/pwa/banner';
import { MSG_HELLO, MSG_SKIP_WAITING } from '../src/pwa/sw-core';
import { IDLE_MS, pageAssets, shouldAutoUpdate, watchUpdates } from '../src/pwa/update';

/** A service worker that answers MSG_HELLO with whether the page runs its build (`null`: never answers). */
class FakeWorker extends EventTarget {
  posted: { type: string; assets?: string[] }[] = [];
  constructor(
    public current: boolean | null,
    public state = 'installed',
  ) {
    super();
  }
  postMessage(msg: { type: string; assets?: string[] }, transfer?: Transferable[]) {
    this.posted.push(msg);
    if (msg.type === MSG_HELLO && this.current !== null) {
      (transfer?.[0] as MessagePort).postMessage({ type: MSG_HELLO, build: 'b', current: this.current });
    }
  }
  types() {
    return this.posted.map((m) => m.type);
  }
}

class FakeRegistration extends EventTarget {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  update = vi.fn(async () => undefined);
}

class FakeContainer extends EventTarget {
  controller: FakeWorker | null = null;
  /** The browser switching every page to `worker` (after a skipWaiting, here or in another tab). */
  switchTo(worker: FakeWorker) {
    this.controller = worker;
    this.dispatchEvent(new Event('controllerchange'));
  }
}

const ASSETS = ['https://run.example/assets/index-a.js', 'https://run.example/assets/index-b.css'];

function setup(opts: { controller?: FakeWorker; waiting?: FakeWorker } = {}) {
  const container = new FakeContainer();
  const reg = new FakeRegistration();
  container.controller = opts.controller ?? null;
  reg.waiting = opts.waiting ?? null;
  const onOutdated = vi.fn();
  const reload = vi.fn();
  const updater = watchUpdates(container as unknown as ServiceWorkerContainer, reg as unknown as ServiceWorkerRegistration, {
    assets: ASSETS,
    onOutdated,
    reload,
    timeoutMs: 200,
  });
  return { container, reg, updater, onOutdated, reload };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('watchUpdates', () => {
  afterEach(() => vi.useRealTimers());

  it('tells the worker in charge which build the page runs', async () => {
    const active = new FakeWorker(true, 'activated');
    const { onOutdated } = setup({ controller: active });
    await settle();
    expect(active.posted).toEqual([{ type: MSG_HELLO, assets: ASSETS }]);
    expect(onOutdated).not.toHaveBeenCalled();
  });

  it('prompts when a newer version waits, and updates only when asked', async () => {
    const active = new FakeWorker(true, 'activated');
    const waiting = new FakeWorker(false);
    const { container, updater, onOutdated, reload } = setup({ controller: active, waiting });
    await vi.waitFor(() => expect(onOutdated).toHaveBeenCalledTimes(1));
    expect(updater.outdated).toBe(true);
    expect(waiting.types()).not.toContain(MSG_SKIP_WAITING); // The old version keeps serving this page.

    updater.apply();
    expect(waiting.types()).toContain(MSG_SKIP_WAITING);
    expect(reload).not.toHaveBeenCalled();
    container.switchTo(waiting);
    container.switchTo(waiting);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('lets a version that is already this page take over at once, without reloading', async () => {
    const old = new FakeWorker(false, 'activated'); // The page came from the server after a deploy.
    const waiting = new FakeWorker(true);
    const { container, onOutdated, reload } = setup({ controller: old, waiting });
    await vi.waitFor(() => expect(waiting.types()).toContain(MSG_SKIP_WAITING));
    container.switchTo(waiting);
    await settle();
    expect(onOutdated).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('checks a version found later, once it is installed', async () => {
    const { reg, onOutdated } = setup({ controller: new FakeWorker(true, 'activated') });
    const next = new FakeWorker(false, 'installing');
    reg.installing = next;
    reg.dispatchEvent(new Event('updatefound'));
    next.state = 'installed';
    reg.installing = null;
    reg.waiting = next;
    next.dispatchEvent(new Event('statechange'));
    await vi.waitFor(() => expect(onOutdated).toHaveBeenCalled());
  });

  it('keeps working when another tab switched to a newer version, and reloads only on Update', async () => {
    const { container, updater, onOutdated, reload } = setup({ controller: new FakeWorker(true, 'activated') });
    const newer = new FakeWorker(false, 'activated');
    container.switchTo(newer);
    await vi.waitFor(() => expect(onOutdated).toHaveBeenCalled());
    expect(reload).not.toHaveBeenCalled();
    updater.apply(); // Nothing waits any more: just reload.
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ignores the first worker taking control of a page of its own build', async () => {
    const { container, onOutdated, reload } = setup();
    container.switchTo(new FakeWorker(true, 'activated'));
    await settle();
    expect(onOutdated).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('survives a worker that never answers, and reloads anyway if the switch never comes', async () => {
    const waiting = new FakeWorker(null);
    const { updater, onOutdated, reload } = setup({ controller: new FakeWorker(null, 'activated'), waiting });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(onOutdated).not.toHaveBeenCalled();
    vi.useFakeTimers();
    updater.apply();
    vi.advanceTimersByTime(10_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('looks for a new version on demand, offline included', async () => {
    const { reg, updater } = setup();
    reg.update.mockRejectedValueOnce(new Error('offline'));
    updater.check();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });
});

describe('shouldAutoUpdate', () => {
  const base = { path: '/today', dialogOpen: false, hidden: false, idleMs: IDLE_MS };

  it('updates Today by itself when nobody uses it', () => {
    expect(shouldAutoUpdate(base)).toBe(true);
    expect(shouldAutoUpdate({ ...base, idleMs: 0, hidden: true })).toBe(true);
  });

  it('waits while someone uses the page, a dialog is open, or on any other screen', () => {
    expect(shouldAutoUpdate({ ...base, idleMs: IDLE_MS - 1 })).toBe(false);
    expect(shouldAutoUpdate({ ...base, dialogOpen: true })).toBe(false);
    expect(shouldAutoUpdate({ ...base, dialogOpen: true, hidden: true })).toBe(false);
    expect(shouldAutoUpdate({ ...base, path: '/training', hidden: true })).toBe(false);
    expect(shouldAutoUpdate({ ...base, path: '/activity' })).toBe(false);
  });
});

describe('pageAssets', () => {
  it("lists the page's scripts and styles under the base", () => {
    document.head.innerHTML = `
      <link rel="manifest" href="/lapwing/manifest.webmanifest">
      <script type="module" src="/lapwing/assets/index-a.js"></script>
      <link rel="stylesheet" href="/lapwing/assets/index-b.css">
      <script src="https://elsewhere.example/assets/x.js"></script>`;
    expect(pageAssets(document, `${location.origin}/lapwing/`)).toEqual([
      `${location.origin}/lapwing/assets/index-a.js`,
      `${location.origin}/lapwing/assets/index-b.css`,
    ]);
    document.head.innerHTML = '';
  });
});

describe('update banner', () => {
  afterEach(() => {
    setLang('en');
    document.body.innerHTML = '';
  });

  it('shows the prompt in both languages and updates on click', () => {
    setLang('en');
    const onUpdate = vi.fn();
    const banner = createUpdateBanner(onUpdate);
    banner.show();
    banner.show();
    const el = document.querySelectorAll<HTMLElement>('.pwa-update');
    expect(el).toHaveLength(1);
    expect(el[0].textContent).toContain('New version available');
    expect(el[0].querySelector('.pwa-update-go')!.textContent).toBe('Update');
    setLang('pt-BR');
    expect(el[0].textContent).toContain('Nova versão disponível');
    expect(el[0].querySelector('.pwa-update-go')!.textContent).toBe('Atualizar');
    expect(el[0].querySelector('.pwa-update-close')!.getAttribute('aria-label')).toBe('Depois');

    el[0].querySelector<HTMLButtonElement>('.pwa-update-go')!.click();
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(el[0].textContent).toContain('Atualizando…');
    expect(el[0].querySelector<HTMLButtonElement>('.pwa-update-go')!.disabled).toBe(true);
  });

  it('"Later" hides it for this page', () => {
    const banner = createUpdateBanner(() => {});
    banner.show();
    document.querySelector<HTMLButtonElement>('.pwa-update-close')!.click();
    expect(document.querySelector('.pwa-update')).toBeNull();
    banner.show();
    expect(document.querySelector('.pwa-update')).toBeNull();
  });
});
