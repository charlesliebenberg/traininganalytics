/**
 * Export this app's athlete in the same shape as the GoldenCheetah OpenData rides the models are
 * trained on (ml/fetch_opendata.py), plus what only this app has: what each session was, how
 * TrainerRoad's survey says it felt, heart-rate fitness readings, sleep, and the plan ahead.
 *   DB_PATH=data/real.db npx tsx ml/export-athlete.ts <out-dir>
 * Writes rides.json (one object per ride), aerobic.json, sleep.json and planned.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { q, loadStreams } from '../server/db';
import { CURVE_DURATIONS } from '../shared/analytics/series';
import { aerobicTrend } from '../server/aerobic';
import { trainerRoadRide } from '../server/trainerroad-insights';
import { workoutMetrics } from '../shared/analytics/workout';
import { hrDuringBest } from '../shared/analytics/ride-signature';
import type { WorkoutStructure } from '../shared/types';

const out = process.argv[2];
if (!out) throw new Error('usage: export-athlete.ts <out-dir>');
mkdirSync(out, { recursive: true });
const DURS = [5, 15, 30, 60, 120, 180, 300, 480, 600, 900, 1200, 1800, 2700, 3600];
// heart rate as GoldenCheetah's metrics carry it: the best average over 1-20 minutes, and the average during the best 1, 5, 10 and 20 minutes of power
const HR_PEAK = [60, 120, 180, 300, 480, 600, 1200];
const HR_AT = [60, 300, 600, 1200];

const rows = q.all<Record<string, any>>(
  `SELECT id, local_date, start_time, sport, moving_time, work, avg_power, np, avg_hr, max_hr, decoupling,
          COALESCE(tss_override, tss) AS tss, ftp_used, trainer, curves, session, has_power, has_hr, trimp
     FROM activities ORDER BY start_time`,
);
const rides = rows.map((r) => {
  const curves = r.curves ? JSON.parse(r.curves) : null;
  const best: Record<number, number> = {};
  for (const d of DURS) {
    const i = CURVE_DURATIONS.indexOf(d);
    const v = curves?.power?.[i];
    if (i >= 0 && v != null) best[d] = v;
  }
  const hrp: Record<number, number> = {};
  for (const d of HR_PEAK) {
    const i = CURVE_DURATIONS.indexOf(d);
    const v = curves?.hr?.[i];
    if (i >= 0 && v != null && v > 0) hrp[d] = v;
  }
  const hra: Record<number, number> = {};
  // the time spent at each power, in GoldenCheetah's 10 W bins
  let pdist: [number, number][] | null = null;
  if (r.has_power) {
    const s = loadStreams(r.id);
    if (s?.watts && r.has_hr && s.heartrate) {
      const watts = Float64Array.from(s.watts, (v) => v ?? 0);
      for (const d of HR_AT) {
        const v = hrDuringBest(watts, s.heartrate, d);
        if (v != null) hra[d] = v;
      }
    }
    if (s?.watts) {
      const bins = new Map<number, number>();
      for (let i = 0; i < s.watts.length; i++) {
        if (s.moving && !s.moving[i]) continue;
        const b = Math.floor((s.watts[i] ?? 0) / 10) * 10;
        bins.set(b, (bins.get(b) ?? 0) + 1);
      }
      pdist = [...bins].sort((a, b) => a[0] - b[0]);
    }
  }
  const ses = r.session ? JSON.parse(r.session) : null;
  const tr = trainerRoadRide({ startTime: r.start_time });
  return {
    id: r.id,
    date: r.local_date,
    sport: r.sport === 'ride' ? 'Bike' : r.sport === 'run' ? 'Run' : r.sport,
    t: r.moving_time,
    work: r.work,
    ap: r.avg_power,
    np: r.np,
    hr: r.avg_hr,
    hrmax: r.max_hr,
    dec: r.decoupling,
    ef: r.np && r.avg_hr ? r.np / r.avg_hr : null,
    trimp: r.trimp,
    hrp,
    hra,
    tss: r.tss,
    ftp: r.ftp_used,
    trainer: !!r.trainer,
    best,
    pdist,
    session: ses ? { type: ses.type, long: ses.long, main: ses.main ? { kind: ses.main.kind, reps: ses.main.reps?.length ?? null } : null } : null,
    felt: tr?.survey ? { rating: tr.survey.rating, level: tr.survey.level } : null,
  };
});
writeFileSync(join(out, 'rides.json'), JSON.stringify(rides));

// heart-rate fitness: the output held at the reference heart rate, ride by ride
const aero = aerobicTrend('ride');
writeFileSync(join(out, 'aerobic.json'), JSON.stringify(aero ? { refHr: aero.model.refHr, points: aero.points } : null));

writeFileSync(join(out, 'sleep.json'), JSON.stringify(q.all('SELECT date, hrv, hr, asleep, score FROM sleep ORDER BY date')));

// the plan ahead, as TrainerRoad has it
const planned = q
  .all<Record<string, any>>("SELECT date, sport, title, structure, planned_duration, planned_tss, planned_if, source, activity_id FROM planned_workouts ORDER BY date")
  .map((p) => {
    const st: WorkoutStructure | null = p.structure ? JSON.parse(p.structure) : null;
    return { date: p.date, sport: p.sport, title: p.title, source: p.source, done: p.activity_id != null, duration: p.planned_duration, tss: p.planned_tss, if: p.planned_if, metrics: st ? workoutMetrics(st) : null, structure: st };
  });
writeFileSync(join(out, 'planned.json'), JSON.stringify(planned));
console.log(`${rides.length} rides, ${rides.filter((r) => r.pdist).length} with power; ${aero?.points.length ?? 0} aerobic readings; ${planned.length} planned`);
