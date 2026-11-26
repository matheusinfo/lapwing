import './routes.css';
import { createRouteMap } from './map';
import { importedRoute, RouteState } from './route/state';
import { RouteEditor } from './route/editor';
import { RoutingQueue } from './route/router';
import { GpxError, parseGpx } from '../../gpx/parse';
import { downloadGpx } from '../../gpx/export';
import { bounds, trackDistance } from '../../geo';
import { formatDistance } from '../../format';
import { onLangChange, t, translateDom } from '../../i18n';
import { renderStats, setupPaceInput } from './stats';
import { setupToolbar, updateToolbar } from './toolbar';
import { createProfilePanel } from './profile-panel';
import { createLibrary } from './library';
import { OpenRoute, type RouteContent } from './session';
import { cancelFinishing, finishRouting, needsRouting, resumeFinishing } from './background';
import { showToast } from '../../ui/toast';
import { confirmDialog } from '../../ui/confirm';
import { onDataChange } from '../../data/db';
import {
  deleteRoute,
  getOpenRouteId,
  getRoute,
  isValidRoute,
  listRoutes,
  migrateLegacyDraft,
  renameRoute,
  setOpenRouteId,
} from '../../data/routes';
import type { SavedRoute } from '../../data/types';
import { currentPath, currentQuery } from '../../app/router';
import type { Coord } from '../../types';
import type { ScreenMount } from '../../app/screen';

/** Edits are written to the open route's record this long after the last one. */
const SAVE_DELAY_MS = 300;

const TEMPLATE = /* html */ `
  <div class="rm-map"></div>

  <aside class="rm-panel">
    <h1 class="rm-title" data-i18n="appTitle"></h1>
    <button id="btn-library" class="rm-panel-btn" type="button" aria-expanded="false" aria-controls="rm-library"
      data-i18n-title="myRoutes">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13" /><path d="M8 12h13" /><path d="M8 18h13" /><path d="M3 6h.01" /><path d="M3 12h.01" /><path d="M3 18h.01" /></svg>
      <span class="rm-panel-btn-label" data-i18n="myRoutes"></span>
    </button>
    <button id="btn-new" class="rm-panel-btn" type="button" data-i18n-title="newRoute">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
    </button>

    <input id="route-name" class="rm-route-name" type="text" maxlength="80"
      data-i18n-placeholder="defaultRouteName" data-i18n-title="routeName" />

    <dl class="rm-stats">
      <div class="rm-stat rm-stat-main">
        <dt data-i18n="distance"></dt>
        <dd id="stat-distance">0.00 km</dd>
      </div>
      <div class="rm-stat">
        <dt data-i18n="elevation"></dt>
        <dd id="stat-elevation">—</dd>
      </div>
      <div class="rm-stat">
        <dt data-i18n="time"></dt>
        <dd id="stat-time">—</dd>
      </div>
      <div class="rm-stat">
        <dt><label for="pace" data-i18n="pace"></label></dt>
        <dd class="rm-pace">
          <input id="pace" type="text" inputmode="decimal" maxlength="5" placeholder="6:00" />
          <span data-i18n="paceUnit"></span>
        </dd>
      </div>
    </dl>

    <p class="rm-hint" id="hint"></p>
    <p class="rm-status" id="status" aria-live="polite"></p>
  </aside>

  <section class="rm-library" id="rm-library" aria-labelledby="rm-library-title" hidden>
    <div class="rm-lib-head">
      <h2 id="rm-library-title" data-i18n="myRoutes"></h2>
      <button type="button" class="rm-lib-close" data-action="close" data-i18n-title="routesClose">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
      </button>
    </div>
    <button type="button" class="btn small rm-lib-new" data-action="new">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
      <span data-i18n="newRoute"></span>
    </button>
    <ul class="rm-lib-list"></ul>
    <p class="rm-lib-empty" data-i18n="routesEmpty" hidden></p>
  </section>

  <nav class="rm-toolbar">
    <button id="btn-open" class="labelled" type="button">
      <svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
      <span data-i18n="open"></span>
    </button>
    <button id="btn-export" class="labelled primary" type="button">
      <svg viewBox="0 0 24 24"><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></svg>
      <span data-i18n="export"></span>
    </button>
    <span class="rm-sep" aria-hidden="true"></span>
    <button id="btn-undo" type="button" data-i18n-title="undo">
      <svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>
    </button>
    <button id="btn-redo" type="button" data-i18n-title="redo">
      <svg viewBox="0 0 24 24"><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></svg>
    </button>
    <span class="rm-sep" aria-hidden="true"></span>
    <button id="btn-reverse" type="button" data-i18n-title="reverse">
      <svg viewBox="0 0 24 24"><path d="M8 3 4 7l4 4" /><path d="M4 7h16" /><path d="m16 21 4-4-4-4" /><path d="M20 17H4" /></svg>
    </button>
    <button id="btn-loop" type="button" data-i18n-title="closeLoop">
      <svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" /><path d="M21 3v5h-5" /></svg>
    </button>
    <button id="btn-clear" type="button" data-i18n-title="clear">
      <svg viewBox="0 0 24 24"><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="m19 6-1 14H6L5 6" /></svg>
    </button>
    <span class="rm-sep" aria-hidden="true"></span>
    <button id="btn-profile" type="button" data-i18n-title="profileToggle" aria-pressed="false" disabled>
      <svg viewBox="0 0 24 24"><path d="M3 19 9 8l4 6 3-4 5 9z" /></svg>
    </button>
  </nav>

  <section class="rm-profile" hidden>
    <div class="rm-profile-summary">
      <span class="rm-profile-stat rm-profile-distance" data-i18n-title="distance">
        <svg viewBox="0 0 24 24"><path d="M3 12h18" /><path d="m7 8-4 4 4 4" /><path d="m17 8 4 4-4 4" /></svg>
        <span id="profile-distance"></span>
      </span>
      <span class="rm-profile-pair">
        <span class="rm-profile-stat" data-i18n-title="profileGain">
          <svg viewBox="0 0 24 24"><path d="m3 17 6-6 4 4 8-8" /><path d="M14 7h7v7" /></svg>
          <span id="profile-gain"></span>
        </span>
        <span class="rm-profile-stat" data-i18n-title="profileLoss">
          <svg viewBox="0 0 24 24"><path d="m3 7 6 6 4-4 8 8" /><path d="M21 10v7h-7" /></svg>
          <span id="profile-loss"></span>
        </span>
      </span>
      <span class="rm-profile-stat rm-profile-range" data-i18n-title="profileRange">
        <svg viewBox="0 0 24 24"><path d="M12 3v18" /><path d="m8 7 4-4 4 4" /><path d="m8 17 4 4 4-4" /></svg>
        <span id="profile-range"></span>
      </span>
    </div>
    <div class="rm-profile-chart"><canvas></canvas></div>
    <button class="rm-profile-hide" type="button" data-i18n-title="profileHide">
      <svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg>
    </button>
  </section>

  <div class="rm-drop-overlay"><span data-i18n="dropHint"></span></div>
  <input id="file-input" type="file" accept=".gpx,application/gpx+xml" hidden />
`;

function fitPadding() {
  return window.innerWidth > 640
    ? { top: 60, bottom: 110, left: 340, right: 70 }
    : { top: 220, bottom: 130, left: 30, right: 30 };
}

/**
 * The route editor: draw running routes on the map and open/export GPX.
 *
 * Routes are saved in the `routes` store (see data/routes.ts): the open one
 * is written a moment after every edit, "My routes" lists them, and
 * `#/routes?id=<routeId>` opens one.
 */
export const mount: ScreenMount = (root) => {
  root.classList.add('rm-root');
  root.innerHTML = TEMPLATE;
  const $ = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const cleanups: (() => void)[] = [];

  translateDom(root, t);

  const nameInput = $<HTMLInputElement>('route-name');
  const routeName = () => nameInput.value.trim() || t('defaultRouteName');

  // ---- Map and route ----
  const { map, ready } = createRouteMap(root.querySelector<HTMLElement>('.rm-map')!);
  cleanups.push(() => map.remove());
  const state = new RouteState();
  const editor = new RouteEditor(map, state);
  const routing = new RoutingQueue(state, (err) => {
    console.warn('Routing failed:', err);
    showToast(t('routeFailed'), 'warn');
  });
  const profile = createProfilePanel(root, map);
  cleanups.push(() => profile.destroy());

  const refreshPanel = () => {
    renderStats(state.track(), routing.busy, state.waypoints.length);
    updateToolbar(state, editor);
  };

  // ---- The open route and its record ----

  let open = OpenRoute.fresh();
  /** False until the route to show first is in the editor: no saves before that. */
  let loaded = false;
  /** Bumped by every switch of route, so slower ones that started earlier give up. */
  let switchId = 0;
  let saveTimer: number | undefined;

  const content = (): RouteContent => ({ name: nameInput.value, waypoints: state.waypoints, segments: state.segments });

  /** Keeps the URL on the open route (`#/routes?id=…`) without a history entry or remount. */
  function writeUrl(): void {
    if (signal.aborted || currentPath() !== '/routes') return;
    const hash = open.saved ? `#/routes?id=${encodeURIComponent(open.id)}` : '#/routes';
    if (location.hash !== hash) window.history.replaceState(window.history.state, '', hash);
  }

  function saveNow(): void {
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!loaded) return;
    const target = open;
    const wasSaved = target.saved;
    target.save(content()).then(
      (wrote) => {
        if (wrote && !wasSaved && target === open) writeUrl();
      },
      (err) => {
        console.warn('Could not save the route:', err);
        if (!signal.aborted) showToast(t('routeSaveError'), 'error');
      },
    );
  }

  function scheduleSave(): void {
    if (!loaded) return;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveNow, SAVE_DELAY_MS);
  }

  /**
   * Lets the current route go: its last edits are saved (or an empty one is
   * removed), and paths still being found are finished in the background,
   * into its record (see background.ts).
   */
  function leaveCurrent(): void {
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!loaded) return;
    const left = open;
    const last = content();
    const saved = left.leave(last).catch((err) => {
      console.warn('Could not save the route:', err);
      showToast(t('routeSaveError'), 'error');
    });
    if (needsRouting(last.segments)) void finishRouting(left.id, saved.then(() => left.settled()));
  }

  function fitTo(track: Coord[]): void {
    const box = bounds(track);
    if (box) map.fitBounds(box, { padding: fitPadding(), maxZoom: 17 });
  }

  /** Puts a stored route in the editor (undo history starts over). */
  function show(route: SavedRoute, fit: boolean): void {
    // The editor routes what is still pending itself.
    cancelFinishing(route.id);
    open = OpenRoute.from(route);
    nameInput.value = route.name;
    state.load(route.waypoints, route.segments);
    if (fit) fitTo(state.track());
  }

  /** Opens a saved route by id. Returns false when it doesn't exist (or another switch won). */
  async function openRoute(id: string, opts: { fit: boolean }): Promise<boolean> {
    if (loaded && id === open.id && open.saved) {
      if (opts.fit) fitTo(state.track());
      return true;
    }
    const mine = ++switchId;
    const route = await getRoute(id).catch(() => undefined);
    if (signal.aborted || mine !== switchId) return false;
    if (!route || !isValidRoute(route)) return false;
    await ready;
    if (signal.aborted || mine !== switchId) return false;
    leaveCurrent();
    show(route, opts.fit);
    setOpenRouteId(route.id);
    loaded = true;
    writeUrl();
    renderLibrary();
    return true;
  }

  /** Starts a new, empty route (stored once it has a name or 2 points). */
  function newRoute(opts: { keepCurrent: boolean } = { keepCurrent: true }): void {
    switchId++;
    if (opts.keepCurrent) leaveCurrent();
    else {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
    }
    open = OpenRoute.fresh();
    loaded = true;
    nameInput.value = '';
    state.load([], []);
    setOpenRouteId(null);
    writeUrl();
    renderLibrary();
  }

  // ---- My routes ----

  let libraryLoad = 0;
  let libraryRoutes: SavedRoute[] | null = null;
  const renderLibrary = () => library.render(libraryRoutes, open.saved ? open.id : null);

  async function refreshLibrary(): Promise<void> {
    const mine = ++libraryLoad;
    let routes: SavedRoute[];
    try {
      routes = await listRoutes();
    } catch (err) {
      console.warn('Could not list the routes:', err);
      routes = [];
    }
    if (signal.aborted || mine !== libraryLoad) return;
    libraryRoutes = routes;
    renderLibrary();
  }

  const library = createLibrary(
    root,
    {
      refresh: () => void refreshLibrary(),
      create: () => {
        newRoute();
        library.toggle(false);
      },
      open: (id) => {
        void openRoute(id, { fit: true }).then((ok) => {
          if (signal.aborted) return;
          if (ok) library.toggle(false);
          else showToast(t('routeNotFound'), 'warn');
        });
      },
      rename: (id, name) => {
        if (id === open.id) {
          nameInput.value = name;
          saveNow();
          return;
        }
        renameRoute(id, name).catch((err) => {
          console.warn('Could not rename the route:', err);
          if (!signal.aborted) showToast(t('routeSaveError'), 'error');
        });
      },
      remove: async (route) => {
        const ok = await confirmDialog({
          title: t('dlgDeleteRoute'),
          message: t('confirmDeleteRoute', { name: route.name.trim() || t('defaultRouteName') }),
          confirmLabel: t('dlgDelete'),
          tone: 'danger',
        });
        if (!ok || signal.aborted) return;
        // Start over without saving the deleted route's pending edits.
        if (route.id === open.id) newRoute({ keepCurrent: false });
        try {
          await deleteRoute(route.id);
        } catch (err) {
          console.warn('Could not delete the route:', err);
          if (!signal.aborted) showToast(t('routeDeleteError'), 'error');
        }
      },
    },
    signal,
  );

  // ---- Changes from other tabs and devices ----

  let checkId = 0;
  /** The open route changed or was deleted elsewhere: follow it, unless there are local edits to save. */
  async function checkOpenRoute(): Promise<void> {
    if (!loaded || !open.saved) return;
    const mine = ++checkId;
    const target = open;
    const route = await getRoute(target.id).catch(() => null);
    if (signal.aborted || mine !== checkId || target !== open || target.busy || target.isDirty(content())) return;
    if (route === null) return; // Couldn't read: try again on the next change.
    if (!route) {
      newRoute({ keepCurrent: false });
      showToast(t('routeDeletedElsewhere'), 'warn');
    } else if (route.updatedAt !== target.updatedAt && isValidRoute(route)) {
      window.clearTimeout(saveTimer);
      saveTimer = undefined;
      show(route, false);
      renderLibrary();
    }
  }

  cleanups.push(
    onDataChange((store) => {
      if (store !== 'routes') return;
      if (library.isOpen) void refreshLibrary();
      void checkOpenRoute();
    }),
  );

  // ---- Deep links: #/routes?id=<routeId> ----

  const onHash = () => {
    if (currentPath() !== '/routes') return;
    const id = currentQuery().get('id');
    // No id (e.g. the menu link): keep the open route, just show it in the URL.
    if (!id || (id === open.id && open.saved)) return writeUrl();
    void openRoute(id, { fit: true }).then((ok) => {
      if (ok || signal.aborted) return;
      showToast(t('routeNotFound'), 'warn');
      writeUrl();
    });
  };
  window.addEventListener('hashchange', onHash, { signal });

  // ---- Settings in the side panel ----

  nameInput.addEventListener('input', scheduleSave);
  cleanups.push(
    onLangChange(() => {
      translateDom(root, t);
      refreshPanel();
      renderLibrary();
    }),
  );
  setupPaceInput(refreshPanel);
  $<HTMLButtonElement>('btn-new').addEventListener('click', () => {
    newRoute();
    library.toggle(false);
  });

  // Leaving the screen (or a theme change, which rebuilds it) saves a pending edit right away,
  // and paths still being found are finished in the background.
  cleanups.push(() => {
    if (saveTimer !== undefined) saveNow();
    routing.cancel();
    if (loaded && open.saved && needsRouting(state.segments)) void finishRouting(open.id, open.settled());
  });
  window.addEventListener('pagehide', () => {
    if (saveTimer !== undefined) saveNow();
  }, { signal });

  // ---- First route: the deep link, else the one open last time on this device ----

  // A switch made by the user before this (New route, a GPX, a link) wins over it.
  const linked = currentQuery().get('id');
  ready.then(async () => {
    if (signal.aborted) return;
    state.onChange(() => {
      routing.sync();
      editor.render();
      refreshPanel();
      // Also resizes the map when the profile appears or goes, before any fitBounds.
      profile.update(state.track());
      scheduleSave();
    });
    // The single draft of older versions becomes a saved route (and the open one).
    await migrateLegacyDraft();
    if (signal.aborted) return;
    if (!loaded && linked) {
      const ok = await openRoute(linked, { fit: true });
      if (signal.aborted) return;
      if (!ok && !loaded) showToast(t('routeNotFound'), 'warn');
    }
    const last = getOpenRouteId();
    if (!loaded && last) {
      await openRoute(last, { fit: false });
      if (signal.aborted) return;
    }
    // Nothing (left) to open: a new route.
    loaded = true;
    // Draws what is in the editor (a switch made before the map was ready couldn't).
    state.emit();
    writeUrl();
    // Routes left while routing when the page was reloaded.
    resumeFinishing(open.id);
  });
  refreshPanel();

  // ---- Open and export GPX ----
  const fileInput = $<HTMLInputElement>('file-input');

  /** An opened GPX file becomes a new saved route. */
  async function openFile(file: File) {
    let parsed;
    try {
      parsed = parseGpx(await file.text());
    } catch (err) {
      const key = err instanceof GpxError ? (err.code === 'empty' ? 'gpxEmpty' : 'gpxInvalid') : 'gpxReadError';
      showToast(t(key), 'error');
      return;
    }
    await ready;
    if (signal.aborted) return;
    switchId++;
    leaveCurrent();
    open = OpenRoute.fresh();
    loaded = true;
    // The name field takes 80 characters; a GPX <name> can be longer.
    const name = (parsed.name ?? file.name.replace(/\.gpx$/i, '')).trim().slice(0, 80);
    nameInput.value = name;
    const route = importedRoute(parsed.coords);
    state.load(route.waypoints, route.segments);
    saveNow();
    library.toggle(false);
    fitTo(parsed.coords);
    showToast(t('gpxLoaded', { name, distance: formatDistance(trackDistance(parsed.coords)) }));
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void openFile(file);
    fileInput.value = ''; // Allow opening the same file again.
  });

  setupToolbar(
    state,
    editor,
    {
      open: () => fileInput.click(),
      export: () => {
        const track = state.track();
        if (track.length < 2) {
          showToast(t('nothingToExport'), 'warn');
          return;
        }
        downloadGpx(track, routeName());
      },
    },
    signal,
  );

  // ---- Drag and drop a GPX file onto the screen ----
  const overlay = root.querySelector<HTMLElement>('.rm-drop-overlay')!;
  let dragDepth = 0;
  const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
  root.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    overlay.classList.add('visible');
  });
  root.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay.classList.remove('visible');
  });
  root.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  root.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove('visible');
    const file = e.dataTransfer?.files[0];
    if (file) void openFile(file);
  });

  return () => {
    cleanups.forEach((fn) => fn());
    lifetime.abort();
    root.classList.remove('rm-root', 'rm-library-open');
  };
};
