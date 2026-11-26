/**
 * Text of the retirement warnings, shared by the gear screen and Today.
 * Pure: no DOM, no CSS, so Today can import it without the gear screen.
 */
import type { RetireWarning } from '../../data/shoes';
import { formatNumber } from '../../format';
import { t } from './i18n';

/** "612 km", or "85.5 km" under 100 km. */
/**
 * Shoe distance for display: 1 decimal under 100 km. Rounded down by default, so
 * a shoe just short of its limit never reads as "600 km of 600 km"; `up` for
 * what is left, so it never reads "0 km left" before the limit.
 */
export function shoeKm(m: number, round: 'down' | 'up' = 'down'): string {
  const digits = m < 100_000 ? 1 : 0;
  const factor = 10 ** digits;
  // The small epsilon keeps exact values (e.g. 600.0) from flooring a step below.
  const scaled = (m / 1000) * factor;
  const value = (round === 'up' ? Math.ceil(scaled - 1e-9) : Math.floor(scaled + 1e-9)) / factor;
  return `${formatNumber(value, digits)} km`;
}

/** Plain text (escape before using it in HTML): "Pegasus reached 712 km of 700 km: time to retire it." */
export function warningText(w: RetireWarning): string {
  const params = { name: w.shoe.name, used: shoeKm(w.stats.distance), total: shoeKm(w.shoe.retireDistance) };
  return w.level === 'due'
    ? t('warnDue', params)
    : t('warnNear', { ...params, left: shoeKm(w.shoe.retireDistance - w.stats.distance, 'up') });
}
