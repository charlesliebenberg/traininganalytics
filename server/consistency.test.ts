import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek } from 'date-fns';

const dir = mkdtempSync(join(tmpdir(), 'ta-consistency-'));
process.env.DB_PATH = join(dir, 'test.db');
let db: typeof import('./db');
let consistency: typeof import('./consistency')['consistency'];

beforeAll(async () => {
  db = await import('./db');
  ({ consistency } = await import('./consistency'));
  db.setPreferences({ weekStart: 1, autoThresholds: { ride: false, run: false, swim: false, hr: false } });
});
afterAll(() => {
  db.db.close();
  rmSync(dir, { recursive: true, force: true });
});

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const today = iso(new Date());
const thisWeek = iso(startOfWeek(new Date(), { weekStartsOn: 1 }));
const day = (n: number) => iso(addDays(parseISO(today), n));
let n = 0;
const activity = (date: string, sport: string, hours: number) =>
  db.q.run("INSERT INTO activities(source, external_id, name, sport, start_time, local_date, moving_time, detailed) VALUES('file', ?, 'x', ?, ?, ?, ?, 1)", `a${++n}`, sport, `${date}T08:00:00.000Z`, date, hours * 3600).lastInsertRowid;
const plan = (date: string, sport: string, title: string, hours: number, source = 'trainerroad', activityId: number | bigint | null = null) =>
  db.q.run('INSERT INTO planned_workouts(date, sport, title, planned_duration, source, activity_id) VALUES(?, ?, ?, ?, ?, ?)', date, sport, title, hours * 3600, source, activityId);
const weekOf = (date: string) => Math.floor(differenceInCalendarDays(parseISO(date), parseISO(thisWeek)) / 7);

describe('consistency, looking ahead', () => {
  it('sets out the weeks to the plan’s horizon: what’s done this week, and TrainerRoad’s hours still planned', () => {
    // twelve weeks of 5 h riding and an hour's run, then 2 h ridden so far this week
    for (let w = 1; w <= 12; w++) {
      activity(iso(addDays(parseISO(thisWeek), -7 * w)), 'ride', 5);
      activity(iso(addDays(parseISO(thisWeek), -7 * w + 1)), 'run', 1);
    }
    const done = activity(thisWeek, 'ride', 2);
    // what was planned for it, done: not counted again
    plan(thisWeek, 'ride', 'Done already', 2, 'trainerroad', done);
    plan(day(1), 'ride', 'Antelope', 3);
    plan(day(2), 'strength', 'Gym', 1);
    plan(day(8), 'ride', 'Gibbs', 2);
    // not TrainerRoad's while it plans, and past its four weeks: neither counts
    plan(day(3), 'ride', 'Someone else’s', 4, 'manual');
    plan(day(40), 'ride', 'Far off', 4);

    const c = consistency()!;
    expect(c.ride?.score).toBe(100);
    const { horizon, weeks } = c.ahead;
    expect(horizon).toBe(day(28));
    expect(weeks[0].start).toBe(thisWeek);
    // whole weeks only, each ending by the horizon
    for (const w of weeks) expect(iso(addDays(parseISO(w.start), 6)) <= horizon).toBe(true);
    expect(weeks.length).toBeGreaterThanOrEqual(4);
    expect(weeks[0].done).toEqual({ hours: 2, ride: 2 });
    expect(weeks.slice(1).every((w) => w.done.hours === 0)).toBe(true);

    const expected = weeks.map(() => ({ hours: 0, ride: 0 }));
    for (const [date, h, ride] of [[day(1), 3, true], [day(2), 1, false], [day(8), 2, true]] as const) {
      expected[weekOf(date)].hours += h;
      if (ride) expected[weekOf(date)].ride += h;
    }
    expect(weeks.map((w) => w.planned)).toEqual(expected);
    expect(weeks[weekOf(day(2))].sessions).toContainEqual({ date: day(2), title: 'Gym', sport: 'strength', hours: 1 });
  });
});
