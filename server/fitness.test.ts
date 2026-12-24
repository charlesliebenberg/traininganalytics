import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { format, subDays } from 'date-fns';

// a throwaway database before the server modules load
const dir = mkdtempSync(join(tmpdir(), 'ta-fitness-'));
process.env.DB_PATH = join(dir, 'test.db');
const iso = (d: Date) => format(d, 'yyyy-MM-dd');

describe('FTP day by day, as it stood', () => {
  let fitness: typeof import('./fitness');
  let db: typeof import('./db');
  beforeAll(async () => {
    db = await import('./db');
    const { CURVE_DURATIONS } = await import('../shared/analytics/series');
    fitness = await import('./fitness');
    // FTP set by hand, so the test says which FTP stood when
    db.setPreferences({ autoThresholds: { ride: false, run: false, swim: false, hr: false } });
    db.upsertThresholds({ ...db.DEFAULT_THRESHOLDS, date: iso(subDays(new Date(), 400)), ftp: 280 });
    // a year of riding five days a week, a hard day each week
    const i20 = CURVE_DURATIONS.indexOf(1200);
    for (let n = 400; n >= 1; n--) {
      if (n % 7 === 0 || n % 7 === 3) continue;
      const d = iso(subDays(new Date(), n));
      const hard = n % 7 === 2;
      const power = new Array(CURVE_DURATIONS.length).fill(null);
      power[i20] = 265 + (hard ? 25 : 0) + 10 * Math.sin(n / 40);
      db.q.run(
        "INSERT INTO activities(source, external_id, name, sport, start_time, local_date, detailed, has_power, tss, moving_time, np, curves) VALUES('file', ?, 'Ride', 'ride', ?, ?, 1, 1, ?, ?, ?, ?)",
        d,
        `${d}T08:00:00.000Z`,
        d,
        hard ? 110 : 70,
        hard ? 5400 : 7200,
        hard ? 250 : 200,
        JSON.stringify({ power }),
      );
    }
    // and TrainerRoad's plan ahead
    for (let k = 1; k <= 28; k++) {
      if (k % 7 === 0) continue;
      db.q.run("INSERT INTO planned_workouts(date, sport, title, planned_duration, planned_tss, planned_if, source, sort_order) VALUES(?, 'ride', 'Endurance', 5400, 70, 0.7, 'trainerroad', 0)", iso(subDays(new Date(), -k)));
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('never rewrites the days behind a new FTP', () => {
    const before = fitness.fitnessReport()!;
    expect(before).not.toBeNull();
    const t = before.today;
    const behind = (r: typeof before) => r.days.filter((d) => d.date < t).map((d) => d.ftp);
    expect(new Set(behind(before))).toEqual(new Set([280]));
    // a breakthrough today: FTP 300 from today on
    db.upsertThresholds({ ...db.DEFAULT_THRESHOLDS, date: t, ftp: 300 });
    const after = fitness.fitnessReport()!;
    // the weeks before stand as they were, not lifted to the new FTP
    expect(behind(after)).toEqual(behind(before));
    expect(after.days.find((d) => d.date === t)!.ftp).toBe(300);
    expect(after.now.ftp).toBe(300);
    expect(after.now.change['7']).toBe(20);
    expect(before.now.change['7']).toBe(0);
    // ahead, the model carries today's FTP forward
    const next = (r: typeof before) => r.days.find((d) => d.ahead && d.mid != null)!;
    expect(next(after).mid! / next(before).mid!).toBeCloseTo(300 / 280, 2);
    // and what holds it up is the model's, in today's watts
    expect(after.now.base / before.now.base).toBeCloseTo(300 / 280, 1);
    expect(typeof after.now.fromRiding['28']).toBe('number');
  });

  it('counts a ride without power by its heart-rate TSS', () => {
    const y = iso(subDays(new Date(), 1));
    const add = (ext: string, name: string, method: string, tss: number) =>
      db.q.run(
        "INSERT INTO activities(source, external_id, name, sport, start_time, local_date, detailed, has_power, has_hr, tss, tss_method, intensity, moving_time) VALUES('file', ?, ?, 'ride', ?, ?, 1, 0, ?, ?, ?, 0.7, 3000)",
        ext,
        name,
        `${y}T15:00:00.000Z`,
        y,
        method === 'hr' ? 1 : 0,
        tss,
        method,
      );
    // a gym bike with a heart-rate strap, and a ride with nothing measured (its TSS a guess)
    add('gym-hr', 'Gym bike', 'hr', 45);
    add('no-measure', 'Untracked', 'estimate', 40);
    const r = fitness.fitnessReport()!;
    const gym = r.rides.find((x) => x?.name === 'Gym bike');
    expect(gym).toBeDefined();
    expect(gym!.bands.reduce((a, b) => a + b, 0)).toBe(45);
    expect(gym!.gain).toBeGreaterThan(0);
    expect(r.rides.some((x) => x?.name === 'Untracked')).toBe(false);
  });

  it('shows a hard 20 minutes as FTP the classic way, 95 % of it', () => {
    const r = fitness.fitnessReport()!;
    const hard = r.days.filter((d) => d.best20 != null);
    expect(hard.length).toBeGreaterThan(100);
    for (const d of hard) expect(Math.abs(d.best! - 0.95 * d.best20!)).toBeLessThanOrEqual(1);
  });
});
