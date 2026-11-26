/**
 * Tells the user when the database can't be used in this tab (see `DbState`
 * in `data/db.ts`): another tab still runs an older version and holds up the
 * upgrade, or a newer version opened elsewhere and this tab must reload.
 * Shown in the same bar as the "new version" prompt (`pwa/pwa.css`).
 */
import '../pwa/pwa.css';
import { onDbState, type DbState } from '../data/db';
import { onLangChange, t } from '../i18n';

export function startDbNotice(): void {
  let el: HTMLElement | null = null;
  let state: DbState = 'ready';

  function render(): void {
    if (state === 'ready') {
      el?.remove();
      el = null;
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.className = 'pwa-update db-notice';
      el.setAttribute('role', 'alert');
      document.body.append(el);
    }
    const text = document.createElement('span');
    text.className = 'pwa-update-text';
    text.textContent = t(state === 'blocked' ? 'dbBlocked' : 'dbReplaced');
    el.replaceChildren(text);
    if (state === 'replaced') {
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.className = 'btn primary small pwa-update-go';
      reload.textContent = t('dbReload');
      reload.addEventListener('click', () => location.reload());
      el.append(reload);
    }
  }

  onDbState((next) => {
    state = next;
    // Nobody is looking: reload now, so the tab is current when it is shown again.
    if (state === 'replaced' && document.hidden) location.reload();
    else render();
  });
  document.addEventListener('visibilitychange', () => {
    if (state === 'replaced' && document.hidden) location.reload();
  });
  onLangChange(render);
}
