/**
 * Your fitness from your riding (shared/analytics/fitness-model.ts), fitted to the rides in the
 * database: your 20-minute capacity every day — and so FTP — what each ride added to it, and where
 * the plan ahead takes it. The plan ahead is TrainerRoad's whenever there is one: this app doesn't
 * plan your riding.
 */
import { addDays, differenceInCalendarDays, format, parseISO, subDays } from 'date-fns';
import { CURVE_DURATIONS } from '../shared/analytics/series';
import { FITNESS_PRIOR } from '../shared/analytics/fitness-prior';
import { hourPower } from '../shared/analytics/thresholds';
import { capacitySeries, dailySeries, fitFitness, forecastRange, plannedBands, rideEffect, type Bands, type CapacityDay, type Day, type FitnessFit, type RideInput } from '../shared/analytics/fitness-model';
import type { WorkoutStructure } from '../shared/types';
import { q, thresholdsFor } from './db';
import { ridePower } from './efforts';
import { today } from './aggregate';
import { planHorizon, planSource, PLAN_HORIZON_DAYS } from './plan-source';

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const I20 = CURVE_DURATIONS.indexOf(1200);

/**
 * Watts of FTP per watt of 20-minute capacity. The model's level is its own; what it's checked on
 * — and what it's for — is change: what each ride added, the trend, the forecast. So its watts
 * are anchored to the FTP every other page uses (today's), and move with the model from there.
 * Only forward, though: read backwards, a new FTP would lift every day behind it (ftpOn).
 */
function ftpScale(b: Built) {
  const now = b.cap[b.todayIndex + 1]?.capacity ?? b.cap[b.cap.length - 1]?.capacity;
  const ftp = thresholdsFor(today()).ftp;
  return now && ftp > 0 ? ftp / now : 0.95;
}

export interface Built {
  key: string;
  start: string;
  todayIndex: number;
  days: Day[];
  /** the threshold that could be known each morning (95 % of the 90 days' best 20 minutes before it) */
  ftp: number[];
  /** days with the plan's load ahead, at the completion you usually manage */
  usual: Day[];
  fit: FitnessFit | null;
  cap: CapacityDay[];
  capUsual: CapacityDay[];
  bands: Map<number, { day: number; bands: Bands }>;
  plan: {
    source: 'trainerroad' | 'calendar' | null;
    /** workouts planned from today to the horizon, and the last day with one */
    workouts: number;
    through: string | null;
    /** as far as the forecast goes: four weeks, as far as the plan's TSS is final */
    horizon: string;
    horizonDays: number;
    /** what the plan has after the horizon, not used: its TSS isn't final */
    beyond: { workouts: number; through: string | null };
    completion: number | null;
    completionWorkouts: number;
  };
}

let memo: Built | null = null;

function signature(t: string) {
  const a = q.get("SELECT COUNT(*) AS n, MAX(updated_at) AS u FROM activities WHERE sport = 'ride'");
  const p = q.get('SELECT COUNT(*) AS n, MAX(id) AS m, SUM(COALESCE(planned_tss, 0)) AS s, MAX(date) AS d, SUM(activity_id IS NOT NULL) AS done FROM planned_workouts');
  return [t, a?.n, a?.u, p?.n, p?.m, p?.s, p?.d, p?.done].join('|');
}

/** The fitness model as built for today: its daily series (ahead, as planned) and capacity. */
export const fitnessSeries = () => build();

function build(): Built {
  const t = today();
  const key = signature(t);
  if (memo?.key === key) return memo;
  const rows = q.all<{ id: number; local_date: string; moving_time: number; np: number | null; curves: string | null }>(
    "SELECT id, local_date, moving_time, np, curves FROM activities WHERE sport = 'ride' AND has_power = 1 ORDER BY local_date",
  );
  const rides = rows
    .map((r) => ({ r, best20: r.curves ? (JSON.parse(r.curves).power?.[I20] as number | null) : null }))
    .filter((x): x is { r: (typeof rows)[number]; best20: number } => !!x.best20 && x.best20 > 0);
  const source = planSource();
  // the plan's days ahead, to the horizon: past four weeks its TSS isn't final
  const horizon = planHorizon(t);
  const which = source === 'trainerroad' ? "AND source = 'trainerroad'" : '';
  const ahead = q.all<{ date: string; structure: string | null; planned_tss: number | null; planned_if: number | null }>(
    `SELECT date, structure, planned_tss, planned_if FROM planned_workouts WHERE date >= ? AND date <= ? AND activity_id IS NULL ${which} ORDER BY date`,
    t,
    horizon,
  );
  const later = q.get<{ n: number; last: string | null }>(`SELECT COUNT(*) AS n, MAX(date) AS last FROM planned_workouts WHERE date > ? AND activity_id IS NULL ${which}`, horizon);
  const start = rides[0]?.r.local_date ?? t;
  const through = ahead.length ? ahead[ahead.length - 1].date : null;
  // with a plan, the forecast runs to the horizon (days with nothing planned are rest); without one, not at all
  const lastDay = source ? horizon : t;
  // to the horizon's morning with a plan; without one, to tomorrow morning (today's riding counted)
  const n = differenceInCalendarDays(parseISO(lastDay), parseISO(start)) + (lastDay > t ? 1 : 2);
  const todayIndex = differenceInCalendarDays(parseISO(t), parseISO(start));
  const inputs: RideInput[] = rides.map(({ r, best20 }) => ({
    day: differenceInCalendarDays(parseISO(r.local_date), parseISO(start)),
    seconds: r.moving_time,
    np: r.np,
    power: ridePower(r.id),
    best20,
  }));
  const { days, ftp } = dailySeries(inputs, n);
  const bands = new Map<number, { day: number; bands: Bands }>();
  for (let i = 0; i < rides.length; i++) {
    const inp = inputs[i];
    const b = days[inp.day] ? planBandsForRide(inp, ftp[inp.day]) : ([0, 0, 0] as Bands);
    bands.set(rides[i].r.id, { day: inp.day, bands: b });
  }
  // Rides without power still count, by their heart-rate TSS (or one you set): a gym bike with
  // no power meter is riding all the same, and done, it should count as the plan counted it,
  // split the same way a planned workout of that intensity is. Without a measure (no power, no
  // heart rate), a ride's TSS is only a guess from its length, and it stays out.
  const unpowered = q.all<{ id: number; local_date: string; tss: number; intensity: number | null }>(
    `SELECT id, local_date, COALESCE(tss_override, tss) AS tss, intensity FROM activities
     WHERE sport = 'ride' AND has_power = 0 AND (tss_method = 'hr' OR tss_override IS NOT NULL) AND COALESCE(tss_override, tss) > 0`,
  );
  for (const r of unpowered) {
    const d = differenceInCalendarDays(parseISO(r.local_date), parseISO(start));
    if (d < 0 || d > todayIndex || !days[d]) continue;
    const b = plannedBands(null, r.tss, r.intensity);
    for (let k = 0; k < 3; k++) days[d].bands[k] += b[k];
    days[d].load += b[0] + b[1] + b[2];
    bands.set(r.id, { day: d, bands: b });
  }
  // how much of TrainerRoad's (or the calendar's) plan you've ridden lately: planned TSS against what the matched rides came to
  const past = q.all<{ planned: number; done: number | null }>(
    `SELECT COALESCE(p.planned_tss, 0) AS planned, COALESCE(a.tss_override, a.tss) AS done FROM planned_workouts p LEFT JOIN activities a ON a.id = p.activity_id
     WHERE p.date < ? AND p.date >= ? ${source === 'trainerroad' ? "AND p.source = 'trainerroad'" : ''}`,
    t,
    iso(addDays(parseISO(t), -56)),
  );
  const plannedPast = past.reduce((s, r) => s + r.planned, 0);
  const completion = past.length >= 6 && plannedPast > 0 ? Math.max(0.4, Math.min(1.2, past.reduce((s, r) => s + (r.done ?? 0), 0) / plannedPast)) : null;
  // the plan's days ahead, as written and at that completion
  const usual: Day[] = days.map((d) => ({ ...d, bands: [...d.bands] as Bands }));
  for (const p of ahead) {
    const d = differenceInCalendarDays(parseISO(p.date), parseISO(start));
    if (d < 0 || d >= n) continue;
    // today's ride already counts if it's been done; a planned one still to do counts too
    const b = plannedBands(p.structure ? (JSON.parse(p.structure) as WorkoutStructure) : null, p.planned_tss, p.planned_if);
    for (let k = 0; k < 3; k++) {
      days[d].bands[k] += b[k];
      usual[d].bands[k] += b[k] * (completion ?? 1);
    }
    days[d].load += b[0] + b[1] + b[2];
    usual[d].load += (b[0] + b[1] + b[2]) * (completion ?? 1);
  }
  const fit = fitFitness(days, todayIndex + 1);
  memo = {
    key,
    start,
    todayIndex,
    days,
    ftp,
    usual,
    fit,
    cap: fit ? capacitySeries(days, fit) : [],
    capUsual: fit ? capacitySeries(usual, fit) : [],
    bands,
    plan: { source, workouts: ahead.length, through, horizon, horizonDays: PLAN_HORIZON_DAYS, beyond: { workouts: Number(later?.n ?? 0), through: later?.last ?? null }, completion, completionWorkouts: past.length },
  };
  return memo;
}

function planBandsForRide(r: RideInput, ftp: number): Bands {
  // the same split dailySeries made, kept per ride for its story
  const total = (r.seconds * ((r.np ?? 0) / ftp) ** 2) / 36;
  const out: Bands = [0, 0, 0];
  if (r.power && r.power.length) {
    for (let i = 0; i < r.power.length; i++) {
      const x = r.power[i] / ftp;
      if (x > 0) out[x < 0.9 ? 0 : x < 1.2 ? 1 : 2] += (x * x) / 36;
    }
    const s = out[0] + out[1] + out[2];
    if (s > 0 && total > 0) return out.map((v) => (v * total) / s) as Bands;
  }
  return out;
}

const dateOf = (b: Built, i: number) => iso(addDays(parseISO(b.start), i));

/**
 * FTP on a day as it stood then: the FTP in force that day, the one its rides' zones and TSS used.
 * Each day's estimate sees only the rides up to it, so a later ride never rewrites it — a new best
 * raises FTP from its own day on. (The model's capacity on a past day in today's watts is hindsight:
 * anchored to today's FTP, it would put a breakthrough today into the weeks before it.)
 */
const ftpOn = (date: string) => thresholdsFor(date).ftp;
const wattsOf = (cap: number, logPart: number) => cap - cap * Math.exp(-logPart);

/** Your fitness day by day, what built it, and where the plan ahead takes it. */
export function fitnessReport(from?: string) {
  const b = build();
  const t = today();
  if (!b.fit) return null;
  const fit = b.fit;
  const FTP_OF_20 = ftpScale(b);
  const nowCap = b.cap[b.todayIndex + 1] ?? b.cap[b.cap.length - 1];
  const fromIdx = Math.max(0, from ? differenceInCalendarDays(parseISO(from), parseISO(b.start)) : b.todayIndex - 365);
  const at = (i: number) => b.cap[Math.max(0, Math.min(b.cap.length - 1, i))].capacity;
  const days = [];
  for (let i = fromIdx; i < b.cap.length; i++) {
    const c = b.cap[i];
    const ahead = i > b.todayIndex + 1;
    const h = i - (b.todayIndex + 1);
    const r = ahead ? forecastRange(c.capacity, h) : null;
    const u = ahead ? forecastRange(b.capUsual[i].capacity, h) : null;
    const date = dateOf(b, i);
    days.push({
      date,
      // as it stood that day; ahead, where the model takes today's
      ftp: ahead ? Math.round(c.capacity * FTP_OF_20 * 10) / 10 : ftpOn(date),
      // the fitness each intensity has built and the fatigue carried, in W of FTP, that morning
      fitness: c.parts.fitness.map((p) => Math.round(wattsOf(c.capacity, p) * FTP_OF_20 * 10) / 10),
      fatigue: Math.round(wattsOf(c.capacity, c.parts.fatigue) * FTP_OF_20 * 10) / 10,
      // the day's best 20 minutes, and as FTP the classic way (95 %): what FTP can't sit below
      best20: b.days[i]?.best20 != null && i <= b.todayIndex ? Math.round(b.days[i].best20!) : null,
      best: b.days[i]?.best20 != null && i <= b.todayIndex ? Math.round(hourPower(b.days[i].best20!, 1200)) : null,
      load: Math.round(b.days[i]?.load ?? 0),
      // the day's load below, around and above threshold (ahead: as planned)
      bands: (b.days[i]?.bands ?? [0, 0, 0]).map((v) => Math.round(v)),
      ...(r && u
        ? {
            ahead: true,
            mid: Math.round(r.mid * FTP_OF_20),
            lo: Math.round(r.lo * FTP_OF_20),
            hi: Math.round(r.hi * FTP_OF_20),
            lo80: Math.round(r.lo80 * FTP_OF_20),
            hi80: Math.round(r.hi80 * FTP_OF_20),
            usual: Math.round(u.mid * FTP_OF_20),
          }
        : {}),
    });
  }
  // the rides of the last six weeks, by what they still add today
  const since = b.todayIndex - 42;
  const rideRows = q.all<{ id: number; local_date: string; name: string; planned: string | null; session: string | null; tss: number | null }>(
    `SELECT a.id, a.local_date, a.name, (SELECT p.title FROM planned_workouts p WHERE p.activity_id = a.id LIMIT 1) AS planned, a.session, COALESCE(a.tss_override, a.tss) AS tss
     FROM activities a WHERE a.sport = 'ride' AND a.local_date >= ? ORDER BY a.local_date`,
    dateOf(b, Math.max(0, since)),
  );
  const rides = rideRows
    .map((r) => {
      const x = b.bands.get(r.id);
      if (!x) return null;
      const e = rideEffect(fit, x.bands, nowCap.capacity);
      const age = b.todayIndex + 1 - x.day;
      return {
        id: r.id,
        date: r.local_date,
        name: r.name,
        plannedTitle: r.planned,
        type: r.session ? (JSON.parse(r.session).type as string | null) : null,
        tss: r.tss,
        bands: x.bands.map((v) => Math.round(v)),
        gain: Math.round(e.gain * FTP_OF_20 * 10) / 10,
        // what's left of it this morning, fitness net of fatigue
        now: Math.round((e.net[Math.max(0, Math.min(e.net.length - 1, age - 1))] ?? 0) * FTP_OF_20 * 10) / 10,
      };
    })
    .filter(Boolean);
  // how FTP moved, as it stood then and now; and what the model puts down to your riding
  const change = (d: number) => thresholdsFor(t).ftp - ftpOn(iso(subDays(parseISO(t), d)));
  const fromRiding = (d: number) => Math.round((at(b.todayIndex + 1) - at(b.todayIndex + 1 - d)) * FTP_OF_20 * 10) / 10;
  return {
    today: t,
    source: FITNESS_PRIOR.source,
    fit: { tauFitness: fit.tauFitness, tauFatigue: fit.tauFatigue, slopes: fit.slopes, fortnight: fit.fortnight, n: fit.n },
    now: {
      ftp: Math.round(nowCap.capacity * FTP_OF_20 * 10) / 10,
      capacity: Math.round(nowCap.capacity),
      change: { 7: change(7), 28: change(28), 90: change(90) },
      fromRiding: { 7: fromRiding(7), 28: fromRiding(28), 90: fromRiding(90) },
      fitness: nowCap.parts.fitness.map((p) => Math.round(wattsOf(nowCap.capacity, p) * FTP_OF_20)),
      fatigue: Math.round(wattsOf(nowCap.capacity, nowCap.parts.fatigue) * FTP_OF_20),
      /** where the model puts you with none of the riding it remembers: its baseline */
      base: Math.round(Math.exp(nowCap.parts.base) * FTP_OF_20),
    },
    plan: b.plan,
    days,
    rides,
  };
}

/** What one ride did: the fitness it added, the fatigue, how each fades, and what's left of it. */
export function activityEffect(id: number) {
  const b = build();
  if (!b.fit) return null;
  const x = b.bands.get(id);
  if (!x) return null;
  const FTP_OF_20 = ftpScale(b);
  const capThen = b.cap[Math.min(b.cap.length - 1, x.day + 1)].capacity;
  const e = rideEffect(b.fit, x.bands, capThen);
  const age = b.todayIndex + 1 - x.day;
  const scale = (v: number) => Math.round(v * FTP_OF_20 * 10) / 10;
  return {
    bands: x.bands.map((v) => Math.round(v)),
    gain: scale(e.gain),
    fatigue: scale(e.fatigue),
    halfLife: e.halfLife,
    fatigueHalfLife: e.fatigueHalfLife,
    net: e.net.map(scale),
    share: e.share,
    /** days since; and what's left of it now, if it's within six weeks */
    age,
    now: age >= 1 && age <= e.net.length ? scale(e.net[age - 1]) : null,
    ftpThen: ftpOn(dateOf(b, x.day)),
  };
}

/** FTP on a day ahead under the plan: as written and at your usual completion, with its range. */
export function ftpAhead(date: string) {
  const b = build();
  if (!b.fit) return null;
  const i = differenceInCalendarDays(parseISO(date), parseISO(b.start));
  if (i < 0 || i >= b.cap.length) return null;
  const h = i - (b.todayIndex + 1);
  const r = forecastRange(b.cap[i].capacity, Math.max(0, h));
  const u = forecastRange(b.capUsual[i].capacity, Math.max(0, h));
  const FTP_OF_20 = ftpScale(b);
  const f = (v: number) => Math.round(v * FTP_OF_20);
  const nowCap = b.cap[b.todayIndex + 1]?.capacity ?? b.cap[b.cap.length - 1].capacity;
  // the 20 minutes you'd show in a hard fortnight then: the model's change, on a level halfway
  // between your best of the last six weeks and the model's own (ml/four_weeks.py: the most
  // accurate forecast of it one to four weeks out)
  let best6 = 0;
  for (let k = Math.max(0, b.todayIndex - 41); k <= b.todayIndex && k < b.days.length; k++) best6 = Math.max(best6, b.days[k]?.best20 ?? 0);
  const level = best6 > 0 ? Math.sqrt(best6 * nowCap) : nowCap;
  return { mid: f(r.mid), lo: f(r.lo), hi: f(r.hi), lo80: f(r.lo80), hi80: f(r.hi80), usual: f(u.mid), now: f(nowCap), ratio: r.mid / nowCap, ratioUsual: u.mid / nowCap, p20: Math.round((level * b.cap[i].capacity) / nowCap) };
}

/** The plan's daily loads ahead, as written and at your usual completion, for the PMC projection. */
export function planLoads() {
  const b = build();
  const out = new Map<string, { written: number; usual: number }>();
  for (let i = b.todayIndex; i < b.days.length; i++) {
    const written = b.days[i].load;
    if (written > 0 && i >= b.todayIndex) out.set(dateOf(b, i), { written, usual: b.usual[i].load });
  }
  return { loads: out, plan: b.plan };
}
