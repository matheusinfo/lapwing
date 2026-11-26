import { routeQualifies } from '../../data/routes';
import type { SavedRoute } from '../../data/types';
import { formatDate, formatDistance } from '../../format';
import { t } from '../../i18n';

/** Escapes text for innerHTML (route names come from the user and from other devices). */
export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const ICON = {
  rename: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>',
  remove: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="m19 6-1 14H6L5 6" /></svg>',
};

export interface LibraryActions {
  open: (id: string) => void;
  create: () => void;
  rename: (id: string, name: string) => void;
  remove: (route: SavedRoute) => void;
  /** The list was shown: load the routes and call `render`. */
  refresh: () => void;
}

export interface Library {
  readonly isOpen: boolean;
  toggle: (open?: boolean) => void;
  /** Shows the routes (null while loading); `openId` is the route open in the editor. */
  render: (routes: SavedRoute[] | null, openId: string | null) => void;
}

/** The "My routes" list (the `.rm-library` drawer in the screen template). */
export function createLibrary(root: HTMLElement, actions: LibraryActions, signal: AbortSignal): Library {
  const panel = root.querySelector<HTMLElement>('.rm-library')!;
  const list = panel.querySelector<HTMLElement>('.rm-lib-list')!;
  const empty = panel.querySelector<HTMLElement>('.rm-lib-empty')!;
  const toggleButton = root.querySelector<HTMLButtonElement>('#btn-library')!;

  let routes: SavedRoute[] | null = null;
  let openId: string | null = null;
  /** While a name is being edited, re-rendering would remove the input: wait. */
  let renaming = false;

  const row = (r: SavedRoute) => {
    const current = r.id === openId;
    const name = r.name.trim() || t('defaultRouteName');
    const meta = [
      formatDistance(r.distance),
      r.elevationGain > 0 ? `↑ ${Math.round(r.elevationGain)} m` : '',
      formatDate(r.updatedAt),
    ].filter(Boolean);
    return `
      <li class="rm-lib-item${current ? ' is-open' : ''}" data-id="${esc(r.id)}">
        <button type="button" class="rm-lib-open" data-action="open"${current ? ' aria-current="true"' : ''}>
          <span class="rm-lib-name">${esc(name)}</span>
          <span class="rm-lib-meta">${esc(meta.join(' · '))}${current ? ` <span class="rm-lib-badge">${esc(t('routeInEditor'))}</span>` : ''}</span>
        </button>
        <button type="button" class="rm-lib-icon" data-action="rename" title="${esc(t('routeRename'))}" aria-label="${esc(t('routeRename'))}: ${esc(name)}">${ICON.rename}</button>
        <button type="button" class="rm-lib-icon rm-lib-delete" data-action="delete" title="${esc(t('routeDelete'))}" aria-label="${esc(t('routeDelete'))}: ${esc(name)}">${ICON.remove}</button>
      </li>`;
  };

  function draw(): void {
    if (renaming) return;
    list.innerHTML = routes ? routes.map(row).join('') : '';
    empty.hidden = !routes || routes.length > 0;
    list.setAttribute('aria-busy', String(routes === null));
  }

  function startRename(item: HTMLElement, route: SavedRoute): void {
    const button = item.querySelector<HTMLElement>('.rm-lib-open')!;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rm-lib-input';
    input.maxLength = 80;
    input.value = route.name;
    input.placeholder = t('defaultRouteName');
    input.setAttribute('aria-label', t('routeName'));
    button.replaceWith(input);
    renaming = true;
    input.focus();
    input.select();

    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      renaming = false;
      const name = input.value.trim();
      if (commit && name !== route.name.trim()) actions.rename(route.id, name);
      draw();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation(); // Cancels the rename, not the whole list.
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
  }

  panel.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!target || !panel.contains(target)) return;
    const action = target.dataset.action;
    if (action === 'close') return lib.toggle(false);
    if (action === 'new') return actions.create();
    const item = target.closest<HTMLElement>('.rm-lib-item');
    const route = routes?.find((r) => r.id === item?.dataset.id);
    if (!item || !route) return;
    if (action === 'open') actions.open(route.id);
    else if (action === 'rename') startRename(item, route);
    else if (action === 'delete') actions.remove(route);
  });

  toggleButton.addEventListener('click', () => lib.toggle());

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !lib.isOpen || document.querySelector('dialog[open]')) return;
      lib.toggle(false);
      toggleButton.focus();
    },
    { signal },
  );

  const lib: Library = {
    get isOpen() {
      return !panel.hidden;
    },
    toggle(open = panel.hidden) {
      panel.hidden = !open;
      toggleButton.setAttribute('aria-expanded', String(open));
      root.classList.toggle('rm-library-open', open);
      if (open) actions.refresh();
    },
    render(next, current) {
      // A route left with no name and under 2 points (renamed to nothing, or
      // cleared) isn't worth listing, except the one being edited.
      routes = next && next.filter((r) => r.id === current || routeQualifies(r.name, r.waypoints.length));
      openId = current;
      draw();
    },
  };
  return lib;
}
