import './pwa.css';
import { onLangChange } from '../i18n';
import { t } from './i18n';

export interface UpdateBanner {
  show(): void;
  hide(): void;
}

/**
 * The "New version available → Update" prompt, fixed at the bottom of the
 * page (above the tab bar on phones). "Later" hides it until the page reloads.
 */
export function createUpdateBanner(onUpdate: () => void): UpdateBanner {
  let el: HTMLElement | null = null;
  let stopLang: (() => void) | null = null;
  let dismissed = false;
  let updating = false;

  function render(): void {
    if (!el) return;
    el.querySelector('.pwa-update-text')!.textContent = t(updating ? 'updating' : 'updateAvailable');
    const go = el.querySelector<HTMLButtonElement>('.pwa-update-go')!;
    go.textContent = t('updateNow');
    go.disabled = updating;
    const close = el.querySelector<HTMLButtonElement>('.pwa-update-close')!;
    close.title = t('updateLater');
    close.setAttribute('aria-label', t('updateLater'));
  }

  function hide(): void {
    el?.remove();
    el = null;
    stopLang?.();
    stopLang = null;
  }

  return {
    show() {
      if (el || dismissed) return;
      el = document.createElement('div');
      el.className = 'pwa-update';
      el.setAttribute('role', 'status');
      el.innerHTML = `
        <span class="pwa-update-text"></span>
        <button type="button" class="btn primary small pwa-update-go"></button>
        <button type="button" class="pwa-update-close">×</button>`;
      el.querySelector('.pwa-update-go')!.addEventListener('click', () => {
        updating = true;
        render();
        onUpdate();
      });
      el.querySelector('.pwa-update-close')!.addEventListener('click', () => {
        dismissed = true;
        hide();
      });
      document.body.append(el);
      stopLang = onLangChange(render);
      render();
    },
    hide,
  };
}
