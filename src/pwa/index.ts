/**
 * Installable app: registers the service worker (production builds only, see
 * main.ts), shows the update prompt and applies updates (`update.ts`),
 * receives files opened with the installed app on a desktop, and reloads
 * once when a screen's chunk vanished after a deploy.
 */
import { currentPath } from '../app/router';
import { createUpdateBanner } from './banner';
import { addLaunchedFiles, appScope } from './shared-files';
import { pageAssets, shouldAutoUpdate, watchUpdates } from './update';

/** How often to look for a new version while the app stays open (also when it comes back to the foreground). */
const UPDATE_CHECK_MS = 60 * 60_000;
/** How often an outdated page checks whether it may update by itself. */
const AUTO_UPDATE_CHECK_MS = 30_000;
const CHUNK_RELOAD_KEY = 'lapwing:chunk-reload';

export function startPwa(): void {
  reloadOnMissingChunk();
  receiveOpenedFiles();
  if (!('serviceWorker' in navigator)) return; // Old browser, or plain http (not localhost).
  // Read now, before screens add their own stylesheets.
  const assets = pageAssets(document, appScope());
  const start = () => void register(assets);
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}

async function register(assets: string[]): Promise<void> {
  const scope = appScope();
  let reg: ServiceWorkerRegistration;
  try {
    reg = await navigator.serviceWorker.register(new URL('sw.js', scope).href, { scope, updateViaCache: 'none' });
  } catch (err) {
    console.warn('Service worker not registered:', err);
    return;
  }

  let lastInput = Date.now();
  const banner = createUpdateBanner(() => updater.apply());
  const updater = watchUpdates(navigator.serviceWorker, reg, {
    assets,
    reload: () => location.reload(),
    onOutdated: () => {
      banner.show();
      autoUpdate();
    },
  });

  function autoUpdate(): void {
    const state = {
      path: currentPath(),
      dialogOpen: !!document.querySelector('dialog[open]'),
      hidden: document.hidden,
      idleMs: Date.now() - lastInput,
    };
    if (updater.outdated && shouldAutoUpdate(state)) updater.apply();
  }

  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) {
    window.addEventListener(type, () => (lastInput = Date.now()), { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) autoUpdate();
    else updater.check();
  });
  setInterval(autoUpdate, AUTO_UPDATE_CHECK_MS);
  setInterval(() => updater.check(), UPDATE_CHECK_MS);
}

/**
 * A screen's chunk failed to load: a deploy deleted it while this page (not
 * controlled by the service worker) was open. Reload once to get the new version.
 */
function reloadOnMissingChunk(): void {
  window.addEventListener('vite:preloadError', () => {
    if (!navigator.onLine) return;
    try {
      const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0;
      if (Date.now() - last < 60_000) return; // Already tried: let the screen show its error.
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    } catch {
      return;
    }
    location.reload();
  });
}

interface LaunchParams {
  readonly files?: readonly { getFile(): Promise<File> }[];
}

/** Desktop "Open with Lapwing" (manifest `file_handlers`): import the files in Analysis. */
function receiveOpenedFiles(): void {
  const queue = (window as unknown as { launchQueue?: { setConsumer(fn: (params: LaunchParams) => void): void } })
    .launchQueue;
  queue?.setConsumer((params) => {
    if (!params.files?.length) return;
    Promise.all(params.files.map((handle) => handle.getFile())).then(addLaunchedFiles, (err) =>
      console.warn('Could not open the files:', err),
    );
  });
}
