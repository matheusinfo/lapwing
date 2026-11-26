/**
 * Page side of app updates (the worker side is `sw.ts`).
 *
 * After a deploy the browser installs the new service worker, which then
 * waits: the running version keeps serving this page from its own precache.
 * Each page tells the workers which build it runs (MSG_HELLO with its scripts
 * and styles); a worker answers whether that is its build, and keeps the
 * page's precache while the page is open.
 *
 * - The waiting worker is this page's build (the page was just loaded from the
 *   server): it takes over at once, nothing to reload.
 * - It is a newer build, or another tab switched to one: the page is outdated.
 *   It shows "New version available → Update" and keeps working meanwhile.
 *   Update (or `shouldAutoUpdate`) activates the new version and reloads.
 */
import { MSG_HELLO, MSG_SKIP_WAITING, type HelloReply } from './sw-core';

/** No input for this long counts as idle for the automatic update. */
export const IDLE_MS = 5 * 60_000;

export interface AutoUpdateState {
  /** Current app path (`currentPath()`). */
  path: string;
  dialogOpen: boolean;
  hidden: boolean;
  /** Milliseconds since the last pointer, key or wheel input. */
  idleMs: number;
}

/**
 * Whether an outdated page may update by itself, without the button: only on
 * Today (the screen left open on a wall display or tablet; it has nothing to
 * lose), with no dialog open, and when the page is hidden or nobody has
 * touched it for IDLE_MS. Other screens only show the prompt.
 */
export const shouldAutoUpdate = (s: AutoUpdateState): boolean =>
  s.path === '/today' && !s.dialogOpen && (s.hidden || s.idleMs >= IDLE_MS);

/** Absolute URLs of the scripts and styles of the build this page runs. */
export function pageAssets(doc: Document, scope: string): string[] {
  const prefix = new URL('assets/', scope).href;
  const scripts = [...doc.querySelectorAll<HTMLScriptElement>('script[src]')].map((el) => el.src);
  const styles = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')].map((el) => el.href);
  return [...scripts, ...styles].filter((url) => url.startsWith(prefix));
}

export interface UpdaterOptions {
  /** This page's scripts and styles (`pageAssets`). */
  assets: string[];
  /** The page became outdated: show the prompt. */
  onOutdated: () => void;
  reload: () => void;
  /** How long to wait for a worker's answer. */
  timeoutMs?: number;
}

export interface Updater {
  /** A newer version is waiting or already took over: this page runs an older one. */
  readonly outdated: boolean;
  /** Activates the newest version and reloads the page. */
  apply(): void;
  /** Asks the browser to look for a new sw.js now. */
  check(): void;
}

export function watchUpdates(
  container: ServiceWorkerContainer,
  reg: ServiceWorkerRegistration,
  opts: UpdaterOptions,
): Updater {
  const timeoutMs = opts.timeoutMs ?? 5000;
  let outdated = false;
  let applying = false;
  let reloaded = false;

  const reload = () => {
    if (reloaded) return;
    reloaded = true;
    opts.reload();
  };
  const markOutdated = () => {
    if (outdated) return;
    outdated = true;
    opts.onOutdated();
  };

  /** Whether `worker` serves this page's build (undefined: no answer). Also registers the page with it. */
  function ask(worker: ServiceWorker): Promise<boolean | undefined> {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const done = (answer: boolean | undefined) => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(answer);
      };
      const timer = setTimeout(() => done(undefined), timeoutMs);
      channel.port1.onmessage = (e: MessageEvent) => {
        const reply = e.data as Partial<HelloReply> | null;
        done(typeof reply?.current === 'boolean' ? reply.current : undefined);
      };
      try {
        worker.postMessage({ type: MSG_HELLO, assets: opts.assets }, [channel.port2]);
      } catch {
        done(undefined);
      }
    });
  }

  async function onWaiting(): Promise<void> {
    const worker = reg.waiting;
    if (!worker || applying) return;
    const current = await ask(worker);
    // This page already runs the new build (loaded from the server after the deploy): let it take over.
    if (current === true) worker.postMessage({ type: MSG_SKIP_WAITING });
    else if (current === false) markOutdated();
  }

  container.addEventListener('controllerchange', () => {
    if (applying) {
      reload();
      return;
    }
    // Another tab updated, or the first worker took control: is it still this page's build?
    const controller = container.controller;
    if (controller) void ask(controller).then((current) => current === false && markOutdated());
  });

  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') void onWaiting();
    });
  });

  // Register with the worker in charge. Its answer doesn't matter here: a page
  // just loaded is never older than it (but may be newer, until the new worker installs).
  if (container.controller) void ask(container.controller);
  void onWaiting();

  return {
    get outdated() {
      return outdated;
    },
    apply() {
      if (applying) return;
      applying = true;
      const worker = reg.waiting;
      if (!worker) {
        reload();
        return;
      }
      worker.postMessage({ type: MSG_SKIP_WAITING });
      // `controllerchange` reloads; reload anyway if it never comes.
      setTimeout(reload, 10_000);
    },
    check() {
      try {
        reg.update().catch(() => {});
      } catch {
        // Offline or the worker is being removed: try again later.
      }
    },
  };
}
