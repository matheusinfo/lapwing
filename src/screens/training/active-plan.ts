/**
 * The plan chosen on the Training screen, remembered in localStorage. The
 * Today screen reads it too, so both show the same plan.
 */
import type { TrainingPlan } from './types';

export const ACTIVE_PLAN_KEY = 'lapwing:training:active-plan';

export function loadActivePlan(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PLAN_KEY);
  } catch {
    return null;
  }
}

export function saveActivePlan(id: string): void {
  try {
    localStorage.setItem(ACTIVE_PLAN_KEY, id);
  } catch {
    // Not important.
  }
}

type PlanRef = Pick<TrainingPlan, 'id' | 'createdAt' | 'completedAt'>;

/** The most recently created plan (the first one on a tie). */
function newest<T extends PlanRef>(plans: T[]): T | undefined {
  return plans.reduce<T | undefined>((best, p) => (!best || p.createdAt > best.createdAt ? p : best), undefined);
}

/**
 * The plan shown on the Training screen: the remembered one, even when it is
 * completed; otherwise the newest plan still open, or the newest of all.
 */
export function pickActivePlan<T extends PlanRef>(plans: T[], id: string | null): T | undefined {
  return plans.find((p) => p.id === id) ?? newest(plans.filter((p) => !p.completedAt)) ?? newest(plans);
}

/**
 * The plan being trained for now (Today, the coach): the remembered plan if
 * it is still open, otherwise the newest open plan. Undefined when every plan
 * is completed.
 */
export function pickCurrentPlan<T extends PlanRef>(plans: T[], id: string | null): T | undefined {
  const open = plans.filter((p) => !p.completedAt);
  return open.find((p) => p.id === id) ?? newest(open);
}
