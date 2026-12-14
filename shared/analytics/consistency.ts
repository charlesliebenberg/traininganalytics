/**
 * Consistency, as TrainerRoad scores it: how evenly your hours are spread from week to week.
 *
 *   score = 100 − (SD of weekly hours ÷ average weekly hours × 100), floored at 0
 *
 * On a 0–100 scale, weeks without any riding included: 100 is the same hours every week, 0 is
 * all-or-nothing (8 h, then 0 h, then 8 h…). The SD is the population's: with it, TrainerRoad's own
 * examples come out as it says (a 4 h/week rider mostly riding 3–5 h scores 75; three weeks and a
 * week 40% lighter, about 80).
 */
export type ConsistencyBand = 'erratic' | 'uneven' | 'moderate' | 'steady';

export const CONSISTENCY_BANDS: { id: ConsistencyBand; label: string; min: number; max: number; hint: string }[] = [
  { id: 'erratic', label: 'Erratic', min: 0, max: 20, hint: 'Big blocks and empty weeks' },
  { id: 'uneven', label: 'Uneven', min: 20, max: 45, hint: 'Weeks under half your usual, often' },
  { id: 'moderate', label: 'Moderate', min: 45, max: 65, hint: 'An occasional light week' },
  { id: 'steady', label: 'Steady', min: 65, max: 100, hint: 'Riding every week, recovery weeks and all' },
];

/** where TrainerRoad puts the typical athlete, and a plan with a 40%-lighter recovery week every fourth */
export const CONSISTENCY_TYPICAL = 45;
export const CONSISTENCY_PLAN = 82;

/** The score for these weeks' hours (zero weeks included); null with no riding at all to score. */
export function consistencyScore(hours: number[]): number | null {
  if (!hours.length) return null;
  const mean = hours.reduce((s, h) => s + h, 0) / hours.length;
  if (mean <= 0) return null;
  const sd = Math.sqrt(hours.reduce((s, h) => s + (h - mean) ** 2, 0) / hours.length);
  return Math.max(0, 100 - (sd / mean) * 100);
}

export const consistencyBand = (score: number) => CONSISTENCY_BANDS.find((b) => score < b.max) ?? CONSISTENCY_BANDS[CONSISTENCY_BANDS.length - 1];

/**
 * The score as each week ahead is done: over the `window` weeks to its end, from the complete weeks
 * behind you (oldest first) and then the weeks ahead. With two weeks off in twelve, even weeks
 * otherwise the same come to 55: a break counts for as long as it's in the window.
 */
export function projectedScores(done: number[], ahead: number[], window = 12): (number | null)[] {
  return ahead.map((_, k) => consistencyScore([...done, ...ahead.slice(0, k + 1)].slice(-window)));
}

/**
 * The fewest hours, the same in each of the weeks ahead at `light` (their indices), that keep the
 * score at `target` or more as each week ahead is done; a week never goes under its floor (what's
 * done of the week under way). 0 if those weeks off would; null if no amount up to `max` does.
 */
export function hoursToHold(done: number[], ahead: number[], light: number[], target: number, { window = 12, floors = [] as number[], step = 0.5, max = 40 } = {}): number | null {
  const holds = (h: number) =>
    projectedScores(
      done,
      ahead.map((x, i) => (light.includes(i) ? Math.max(h, floors[i] ?? 0) : x)),
      window,
    ).every((s) => s != null && s >= target);
  for (let k = 0; k * step <= max; k++) if (holds(k * step)) return k * step;
  return null;
}
