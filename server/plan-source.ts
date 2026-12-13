/**
 * Where the plan ahead comes from. This app doesn't plan your riding: when TrainerRoad plans it,
 * the days ahead are TrainerRoad's planned workouts and nothing else; without TrainerRoad, the
 * calendar's.
 */
import { addDays, format, parseISO } from 'date-fns';
import { q } from './db';

/**
 * How far ahead anything is projected: TrainerRoad's planned TSS is only final for the next four
 * weeks (beyond that its workouts are placeholders), so no forecast here goes further.
 */
export const PLAN_HORIZON_DAYS = 28;
export const planHorizon = (today: string) => format(addDays(parseISO(today), PLAN_HORIZON_DAYS), 'yyyy-MM-dd');

export function planSource(): 'trainerroad' | 'calendar' | null {
  if (q.get("SELECT 1 AS x FROM planned_workouts WHERE source = 'trainerroad' LIMIT 1")) return 'trainerroad';
  return q.get('SELECT 1 AS x FROM planned_workouts LIMIT 1') ? 'calendar' : null;
}

/**
 * SQL for which planned workouts count, given today as its one parameter: from today on, only
 * TrainerRoad's when it plans. (The parameter is there either way, so callers pass it the same.)
 */
export function futurePlanClause(): string {
  return planSource() === 'trainerroad' ? "AND (date < ? OR source = 'trainerroad')" : 'AND ? IS NOT NULL';
}

/**
 * Stretches of `min` days or more with nothing planned, after `from` and before `to`: the
 * projections count them as rest, so they're worth knowing about.
 */
export function unplannedStretches(from: string, to: string, min = 4): { from: string; to: string; days: number }[] {
  const busy = new Set(q.all<{ date: string }>(`SELECT DISTINCT date FROM planned_workouts WHERE date > ? AND date < ? ${futurePlanClause()}`, from, to, from).map((r) => r.date));
  const out: { from: string; to: string; days: number }[] = [];
  const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  let run: string | null = null;
  let last = from;
  for (let d = next(from); d <= to; d = next(d)) {
    if (d < to && !busy.has(d)) run ??= d;
    else if (run) {
      const days = Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${run}T00:00:00Z`)) / 86400000);
      if (days >= min) out.push({ from: run, to: last, days });
      run = null;
    }
    last = d;
  }
  return out;
}
