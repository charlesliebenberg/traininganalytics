/**
 * Consistency (shared/analytics/consistency.ts) over your complete weeks: for riding and for all
 * your training, over the last 8, 12, 26 and 52 weeks, and how the 12-week score has moved.
 * Weeks run as your preferences say; the week under way isn't counted until it's done.
 *
 * And the weeks ahead, to the end of the four weeks TrainerRoad's plan is followed for: what's done
 * of the week under way and what's still planned, for the page to score as they are or as you
 * change them (a break, an easy week).
 */
import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek } from 'date-fns';
import { CONSISTENCY_PLAN, CONSISTENCY_TYPICAL, consistencyBand, consistencyScore } from '../shared/analytics/consistency';
import { getPreferences, q } from './db';
import { firstActivityDate, today } from './aggregate';
import { futurePlanClause, planHorizon, planSource } from './plan-source';

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
/** seconds as hours, to the nearest 36 seconds */
const hours = (s: number) => Math.round((s / 3600) * 100) / 100;
const WINDOWS = [8, 12, 26, 52];
/** the window the headline and its history use */
const MAIN = 12;

export function consistency() {
  const t = today();
  const first = firstActivityDate();
  if (!first) return null;
  const weekStart = getPreferences().weekStart;
  const thisWeek = iso(startOfWeek(parseISO(t), { weekStartsOn: weekStart }));
  const firstWeek = iso(startOfWeek(parseISO(first), { weekStartsOn: weekStart }));
  // the complete weeks since you started, the last 104 at most (a year of history for the 12-week score)
  const n = Math.min(104, Math.floor(differenceInCalendarDays(parseISO(thisWeek), parseISO(firstWeek)) / 7));
  if (n < 1) return null;
  const from = iso(addDays(parseISO(thisWeek), -n * 7));
  const rows = q.all<{ d: string; sport: string; s: number }>('SELECT local_date AS d, sport, moving_time AS s FROM activities WHERE local_date >= ? AND local_date < ?', from, thisWeek);
  const weeks = Array.from({ length: n }, (_, i) => ({ start: iso(addDays(parseISO(from), i * 7)), hours: 0, ride: 0 }));
  for (const r of rows) {
    const w = weeks[Math.floor(differenceInCalendarDays(parseISO(r.d), parseISO(from)) / 7)];
    if (!w) continue;
    w.hours += r.s / 3600;
    if (r.sport === 'ride') w.ride += r.s / 3600;
  }
  const score = (xs: number[]) => {
    const s = consistencyScore(xs);
    return s == null ? null : Math.round(s);
  };
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
  const windows = WINDOWS.filter((k) => k <= weeks.length).map((k) => {
    const w = weeks.slice(-k);
    return { weeks: k, ride: score(w.map((x) => x.ride)), all: score(w.map((x) => x.hours)), rideHours: Math.round(mean(w.map((x) => x.ride)) * 10) / 10, allHours: Math.round(mean(w.map((x) => x.hours)) * 10) / 10 };
  });
  // the 12-week score at the end of each week of the last year
  const history = weeks
    .map((w, i) => (i + 1 < MAIN ? null : { week: w.start, ride: score(weeks.slice(i + 1 - MAIN, i + 1).map((x) => x.ride)), all: score(weeks.slice(i + 1 - MAIN, i + 1).map((x) => x.hours)) }))
    .filter((x): x is NonNullable<typeof x> => !!x)
    .slice(-52);
  const main = windows.find((w) => w.weeks === MAIN) ?? windows[windows.length - 1] ?? null;
  return {
    /** the last complete week's end */
    through: iso(addDays(parseISO(thisWeek), -1)),
    main: MAIN,
    ride: main?.ride != null ? { score: main.ride, band: consistencyBand(main.ride).id } : null,
    all: main?.all != null ? { score: main.all, band: consistencyBand(main.all).id } : null,
    windows,
    weeks: weeks.slice(-52).map((w) => ({ start: w.start, hours: Math.round(w.hours * 100) / 100, ride: Math.round(w.ride * 100) / 100 })),
    history,
    ahead: ahead(t, thisWeek),
    typical: CONSISTENCY_TYPICAL,
    plan: CONSISTENCY_PLAN,
  };
}

/**
 * The week under way and each after it that ends by the plan's horizon: hours done so far (the week
 * under way only) and hours still planned from today on, TrainerRoad's when it plans.
 */
function ahead(t: string, thisWeek: string) {
  const horizon = planHorizon(t);
  const weeks: {
    start: string;
    done: { hours: number; ride: number };
    planned: { hours: number; ride: number };
    sessions: { date: string; title: string; sport: string; hours: number }[];
  }[] = [];
  for (let ws = thisWeek; iso(addDays(parseISO(ws), 6)) <= horizon; ws = iso(addDays(parseISO(ws), 7))) {
    const we = iso(addDays(parseISO(ws), 6));
    const done = ws === thisWeek ? q.all<{ sport: string; s: number }>('SELECT sport, moving_time AS s FROM activities WHERE local_date >= ? AND local_date <= ?', ws, t) : [];
    const planned = q.all<{ date: string; title: string; sport: string; s: number }>(
      `SELECT date, title, sport, COALESCE(planned_duration, 0) AS s FROM planned_workouts WHERE date >= ? AND date <= ? AND activity_id IS NULL ${futurePlanClause()} ORDER BY date, sort_order`,
      ws < t ? t : ws,
      we,
      t,
    );
    const sum = (xs: { sport: string; s: number }[], ride: boolean) => hours(xs.reduce((a, x) => a + (!ride || x.sport === 'ride' ? x.s : 0), 0));
    weeks.push({
      start: ws,
      done: { hours: sum(done, false), ride: sum(done, true) },
      planned: { hours: sum(planned, false), ride: sum(planned, true) },
      sessions: planned.filter((p) => p.s > 0).map((p) => ({ date: p.date, title: p.title, sport: p.sport, hours: hours(p.s) })),
    });
  }
  return { horizon, source: planSource(), weeks };
}
