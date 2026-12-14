/**
 * The ride-signature model (shared/analytics/ride-signature.ts) run on your rides: a second
 * forecast of the 20 minutes you'd ride in a hard fortnight, one to four weeks ahead under the plan,
 * from what each ride showed — power curve, NP and heart rate — as well as its load; beside the
 * fitness model's, and what it reads in your recent riding.
 */
import { readFileSync } from 'node:fs';
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
import { CURVE_DURATIONS } from '../shared/analytics/series';
import { anchor, best6, hrDuringBest, prepare, signatureForecast, signatureSeries, type SignatureModel, type SignatureRide } from '../shared/analytics/ride-signature';
import { q } from './db';
import { rideHeartRate, ridePower } from './efforts';
import { fitnessSeries } from './fitness';

let model: SignatureModel | null = null;
/** The trees, as ml/ride_signature.py exported them (read once, when first asked for). */
export function signatureModel(): SignatureModel {
  model ??= JSON.parse(readFileSync(new URL('./models/ride-signature.json', import.meta.url), 'utf8')) as SignatureModel;
  return model;
}

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const at = (curve: (number | null)[] | undefined, d: number) => {
  const v = curve?.[CURVE_DURATIONS.indexOf(d)];
  return v != null && v > 0 ? v : null;
};

let memo: { key: unknown; out: ReturnType<typeof compute> } | null = null;

/** The ride-signature forecast from this morning, memoized with the fitness model's series. */
export function rideSignatureReport() {
  const b = fitnessSeries();
  if (memo?.key !== b) memo = { key: b, out: compute(b) };
  return memo.out;
}

function compute(b: ReturnType<typeof fitnessSeries>) {
  if (!b.fit || !b.days.length) return null;
  const m = signatureModel();
  // from this morning: today's riding, done or planned, is the first day ahead
  const o = b.todayIndex;
  const rows = q.all<{ id: number; local_date: string; moving_time: number; np: number | null; avg_hr: number | null; decoupling: number | null; curves: string | null }>(
    "SELECT id, local_date, moving_time, np, avg_hr, decoupling, curves FROM activities WHERE sport = 'ride' AND has_power = 1 AND curves IS NOT NULL AND local_date >= ? AND local_date < ? ORDER BY start_time",
    iso(addDays(parseISO(b.start), o - 366)),
    iso(addDays(parseISO(b.start), o)),
  );
  const rides: SignatureRide[] = rows.map((r) => {
    const c = JSON.parse(r.curves!) as { power?: (number | null)[]; hr?: (number | null)[] };
    const day = differenceInCalendarDays(parseISO(r.local_date), parseISO(b.start));
    const hrAt: SignatureRide['hrAt'] = {};
    // heart rate during the best efforts is only read over the last six weeks
    if (day >= o - 42 && c.hr) {
      const power = ridePower(r.id);
      const hr = rideHeartRate(r.id);
      if (power && hr) for (const d of [300, 600, 1200] as const) hrAt[d] = hrDuringBest(power, hr, d);
    }
    return {
      day,
      seconds: r.moving_time,
      np: r.np,
      hr: r.avg_hr,
      dec: r.decoupling,
      best: { 5: at(c.power, 5), 60: at(c.power, 60), 300: at(c.power, 300), 600: at(c.power, 600), 1200: at(c.power, 1200), 3600: at(c.power, 3600) },
      hrPeak: { 60: at(c.hr, 60), 300: at(c.hr, 300), 1200: at(c.hr, 1200) },
      hrAt,
    };
  });
  const p = prepare({ load: b.days.map((d) => d.load), bands: b.days.map((d) => d.bands), best20: b.days.map((d) => d.best20), ftp: b.ftp });
  const s = signatureSeries(rides, b.days.length);
  const cap = (i: number) => b.cap[i]?.capacity ?? null;
  const dateOf = (i: number) => iso(addDays(parseISO(b.start), i));
  const six = best6(p, o);
  const nowCap = cap(o);
  // the fitness model's forecast of the same thing: its change, on a level halfway between the six-week best and its own
  const level = nowCap == null ? null : Number.isFinite(six) ? Math.sqrt(six * nowCap) : nowCap;
  const ahead = b.plan.source != null;
  const forecasts = [7, 14, 21, 28]
    .filter((h) => ahead && o + h < b.days.length + 1 && cap(o + h) != null)
    .map((h) => {
      const f = signatureForecast(m, p, s, o, h, nowCap, cap(o + h));
      const fitness = level != null && nowCap ? (level * cap(o + h)!) / nowCap : null;
      return {
        h,
        date: dateOf(o + h),
        trees: f ? Math.round(f.value) : null,
        fitness: fitness != null ? Math.round(fitness) : null,
        both: f && fitness != null ? Math.round(Math.sqrt(f.value * fitness)) : null,
      };
    });
  // what it reads: today's features, in watts and shares of the year's highest 1-minute heart rate
  const f = signatureForecast(m, p, s, o, 7, nowCap, cap(o + 7))?.features ?? null;
  const a = anchor(p, o);
  const w = (x: number | undefined) => (x != null && Number.isFinite(x) && Number.isFinite(a) ? Math.round(a * Math.exp(x)) : null);
  const pc = (x: number | undefined) => (x != null && Number.isFinite(x) ? Math.round(x * 1000) / 10 : null);
  let topHr: number | null = null;
  for (let i = Math.max(0, o - 365); i < o; i++) if (Number.isFinite(s.hrPeak[60][i]) && !(s.hrPeak[60][i] <= (topHr ?? NaN))) topHr = s.hrPeak[60][i];
  let bestDay: number | null = null;
  for (let i = Math.max(0, o - 42); i < o; i++) if (Number.isFinite(s.mmp[1200][i]) && (bestDay == null || s.mmp[1200][i] > s.mmp[1200][bestDay])) bestDay = i;
  // the best 10 minutes of the last two weeks (an interval session's best work), and the heart rate it took
  let tenDay: number | null = null;
  for (let i = Math.max(0, o - 14); i < o; i++) if (Number.isFinite(s.mmp[600][i]) && (tenDay == null || s.mmp[600][i] > s.mmp[600][tenDay])) tenDay = i;
  const tenHr = tenDay != null && topHr != null && Number.isFinite(s.hrAt[600][tenDay]) ? s.hrAt[600][tenDay] / topHr : NaN;
  const reads = f && {
    best20: Number.isFinite(six) ? Math.round(six) : null,
    best20Date: bestDay != null ? dateOf(bestDay) : null,
    best20Hr: pc(f.hr_at20),
    best20Recent: w(f.c1200_14),
    best20RecentHr: pc(f.hr_at20_14),
    best10Recent: tenDay != null ? Math.round(s.mmp[600][tenDay]) : null,
    best10RecentDate: tenDay != null ? dateOf(tenDay) : null,
    best10RecentHr: pc(tenHr),
    // the most power per heart rate at a best 10 minutes in six weeks came in the last two
    best10PerHrHigh: Number.isFinite(f.w_per_hr10_14) && Number.isFinite(f.w_per_hr10) && f.w_per_hr10_14 >= f.w_per_hr10 - 1e-9,
    best5: w(f.c300_42),
    best5Hr: pc(f.hr_at5),
    best5Long: w(f.c300_90),
    best60: w(f.c3600_42),
    np60: w(f.np60_42),
    // NP per heartbeat against what your intensity predicts, last 2 and 6 weeks (%)
    efficiency14: f.ef14 != null && Number.isFinite(f.ef14) ? Math.round(Math.expm1(f.ef14) * 1000) / 10 : null,
    efficiency42: f.ef42 != null && Number.isFinite(f.ef42) ? Math.round(Math.expm1(f.ef42) * 1000) / 10 : null,
    decoupling: f.dec42 != null && Number.isFinite(f.dec42) ? Math.round(f.dec42 * 10) / 10 : null,
    topHr: topHr != null ? Math.round(topHr) : null,
    hrShare: pc(f.hr_share),
  };
  return {
    today: dateOf(o),
    plan: { source: b.plan.source, horizon: b.plan.horizon },
    forecasts,
    reads,
    model: { riders: m.riders, trees: m.trees.length, error: m.error, families: m.families },
  };
}
