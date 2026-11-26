/**
 * Text of the retirement warnings, shared by the gear screen and Today.
 * Pure: no DOM, no CSS, so Today can import it without the gear screen.
 */
import type { RetireWarning } from '../../data/shoes';
import { formatNumber } from '../../format';
import { t } from './i18n';

/** "612 km", or "85.5 km" under 100 km. */
export const shoeKm = (m: number) => `${formatNumber(m / 1000, m < 100_000 ? 1 : 0)} km`;

/** Plain text (escape before using it in HTML): "Pegasus reached 712 km of 700 km: time to retire it." */
export function warningText(w: RetireWarning): string {
  const params = { name: w.shoe.name, used: shoeKm(w.stats.distance), total: shoeKm(w.shoe.retireDistance) };
  return w.level === 'due'
    ? t('warnDue', params)
    : t('warnNear', { ...params, left: shoeKm(w.shoe.retireDistance - w.stats.distance) });
}
