import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, format } from 'date-fns';

const dir = mkdtempSync(join(tmpdir(), 'ta-plan-source-'));
process.env.DB_PATH = join(dir, 'test.db');
let db: typeof import('./db');
let aggregate: typeof import('./aggregate');
let source: typeof import('./plan-source');

beforeAll(async () => {
  db = await import('./db');
  aggregate = await import('./aggregate');
  source = await import('./plan-source');
});
beforeEach(() => {
  for (const table of ['activities', 'planned_workouts', 'events']) db.q.run(`DELETE FROM ${table}`);
});
afterAll(() => {
  db.db.close();
  rmSync(dir, { recursive: true, force: true });
});

const day = (n: number) => format(addDays(new Date(), n), 'yyyy-MM-dd');
const plan = (n: number, tss: number, from: 'trainerroad' | 'manual') =>
  db.q.run("INSERT INTO planned_workouts(date, sport, title, planned_tss, source) VALUES(?, 'ride', ?, ?, ?)", day(n), `${from} ${n}`, tss, from);
const plannedOn = (n: number) => aggregate.dailyLoads(day(n), day(n)).find((l) => l.date === day(n))?.planned ?? 0;

describe('the plan ahead is TrainerRoad’s when it plans', () => {
  it('rides only TrainerRoad’s workouts from today on, keeping what was planned before', () => {
    plan(-3, 50, 'manual');
    plan(2, 80, 'trainerroad');
    plan(2, 40, 'manual');
    plan(5, 60, 'manual');
    expect(source.planSource()).toBe('trainerroad');
    expect(plannedOn(2)).toBe(80);
    expect(plannedOn(5)).toBe(0);
    // the past is the record: what was planned then still counts as planned
    expect(plannedOn(-3)).toBe(50);
  });

  it('falls back to the calendar without TrainerRoad', () => {
    plan(2, 40, 'manual');
    expect(source.planSource()).toBe('calendar');
    expect(plannedOn(2)).toBe(40);
  });

  it('calls out stretches with nothing planned, which the forecast counts as rest', () => {
    plan(1, 80, 'trainerroad');
    plan(2, 80, 'trainerroad');
    plan(9, 80, 'trainerroad');
    // a workout someone else put on the calendar doesn't fill a gap in TrainerRoad's plan
    plan(5, 60, 'manual');
    expect(source.unplannedStretches(day(0), day(12))).toEqual([
      { from: day(3), to: day(8), days: 6 },
      { from: day(10), to: day(11), days: 2 },
    ].filter((g) => g.days >= 4));
  });
});
