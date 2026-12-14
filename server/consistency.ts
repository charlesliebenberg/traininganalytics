/**
 * Consistency (shared/analytics/consistency.ts) over your complete weeks: for riding and for all
 * your training, over the last 8, 12, 26 and 52 weeks, and how the 12-week score has moved.
 * Weeks run as your preferences say; the week under way isn't counted until it's done.
 */
import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek } from 'date-fns';
import { CONSISTENCY_PLAN, CONSISTENCY_TYPICAL, consistencyBand, consistencyScore } from '../shared/analytics/consistency';
import { getPreferences, q } from './db';
import { firstActivityDate, today } from './aggregate';

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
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
    typical: CONSISTENCY_TYPICAL,
    plan: CONSISTENCY_PLAN,
  };
}
