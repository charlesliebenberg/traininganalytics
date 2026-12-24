import { Hono } from 'hono';
import { addDays, parseISO } from 'date-fns';
import type { SportTotal, TrainingSummary } from '../shared/training-reader';
import { iso, pmc, today } from './aggregate';
import { q } from './db';
import { futurePlanClause } from './plan-source';

// Only these grouped fields leave the server. No workout names, notes, health readings,
// start times, tracks, account information or drill-down IDs are part of the reader.
function trainingSummary(): TrainingSummary {
  const end = today();
  const start = iso(addDays(parseISO(end), -364));
  const next = iso(addDays(parseISO(end), 6));
  const history = q.all<SportTotal>(
    `SELECT local_date AS date, sport, count(*) AS count, sum(moving_time) AS seconds,
            coalesce(sum(distance), 0) AS distance, round(sum(coalesce(tss_override,tss))) AS load
       FROM activities WHERE local_date BETWEEN ? AND ?
       GROUP BY local_date, sport ORDER BY local_date DESC, sport`, start, end);
  const planned = q.all<SportTotal>(
    `SELECT date, sport, count(*) AS count, coalesce(sum(planned_duration), 0) AS seconds,
            coalesce(sum(planned_distance), 0) AS distance, round(sum(planned_tss)) AS load
       FROM planned_workouts WHERE activity_id IS NULL AND date BETWEEN ? AND ? ${futurePlanClause()}
       GROUP BY date, sport ORDER BY date, sport`, end, next, end);
  const trend = pmc(start, end).map(({date,ctl,atl,tsb,projected}) => ({
    date, fitness: Math.round(ctl), fatigue: Math.round(atl), form: Math.round(tsb), projected,
  }));
  return { today:end, history, planned, trend };
}

export const trainingReader = new Hono();
trainingReader.get('/', (c) => c.json(trainingSummary(), 200, {
  'Cache-Control': 'private, max-age=60', 'X-Robots-Tag': 'noindex, nofollow',
}));
