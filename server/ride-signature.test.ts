import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { format, subDays } from 'date-fns';
import { hrDuringBest, predictTrees, prepare, signatureFeatures, signatureForecast, signatureSeries, type SignatureModel, type SignatureRide } from '../shared/analytics/ride-signature';

// a throwaway database before the server modules load
const dir = mkdtempSync(join(tmpdir(), 'ta-signature-'));
process.env.DB_PATH = join(dir, 'test.db');
process.env.TZ = 'Australia/Sydney';
const iso = (d: Date) => format(d, 'yyyy-MM-dd');

const model = JSON.parse(readFileSync(new URL('./models/ride-signature.json', import.meta.url), 'utf8')) as SignatureModel;

/** ml/signature_fixture.py: a made-up rider, and what the Python the trees were trained with reads from it. */
interface Fixture {
  start: string;
  days: { load: number[]; bands: number[][]; best20: (number | null)[]; ftp: number[] };
  rides: { date: string; t: number; np: number; hr?: number; dec?: number; best: Record<string, number>; hrp?: Record<string, number>; hra?: Record<string, number> }[];
  points: { o: number; h: number; capNow: number; capThen: number; anchor: number; features: (number | null)[]; raw: number; forecast: number }[];
}
const fx = JSON.parse(readFileSync(new URL('./ride-signature.fixture.json', import.meta.url), 'utf8')) as Fixture;

const day = (d: string) => Math.round((Date.parse(d) - Date.parse(fx.start)) / 86_400_000);
const rides: SignatureRide[] = fx.rides.map((r) => ({
  day: day(r.date),
  seconds: r.t,
  np: r.np,
  hr: r.hr ?? null,
  dec: r.dec ?? null,
  best: { 5: r.best['5'], 60: r.best['60'], 300: r.best['300'], 600: r.best['600'], 1200: r.best['1200'], 3600: r.best['3600'] ?? null },
  hrPeak: { 60: r.hrp?.['60'] ?? null, 300: r.hrp?.['300'] ?? null, 1200: r.hrp?.['1200'] ?? null },
  hrAt: { 300: r.hra?.['300'] ?? null, 600: r.hra?.['600'] ?? null, 1200: r.hra?.['1200'] ?? null },
}));

describe('the ride-signature model, against the Python it was trained with', () => {
  const p = prepare(fx.days);
  const s = signatureSeries(rides, fx.days.load.length);

  it('reads every feature the same way, every morning', () => {
    for (const pt of fx.points) {
      const f = signatureFeatures(p, s, pt.o, pt.h, pt.capNow, pt.capThen);
      model.features.forEach((name, i) => {
        const want = pt.features[i];
        const got = f[name];
        if (want == null) expect(Number.isNaN(got), `${name} at day ${pt.o}, ${pt.h} d: missing in Python, ${got} here`).toBe(true);
        else expect(Math.abs(got - want), `${name} at day ${pt.o}, ${pt.h} d: ${got} here, ${want} in Python`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(want)));
      });
    }
  });

  it('walks the trees as LightGBM does, missing values included', () => {
    for (const pt of fx.points) {
      // the trees on Python's own features
      expect(predictTrees(model, pt.features.map((v) => v ?? NaN))).toBeCloseTo(pt.raw, 9);
      const f = signatureForecast(model, p, s, pt.o, pt.h, pt.capNow, pt.capThen)!;
      expect(f.anchor).toBeCloseTo(pt.anchor, 9);
      expect(f.value).toBeCloseTo(pt.forecast, 6);
    }
    // some mornings have no heart rate in reach at all: those features are missing, not zero
    expect(fx.points.some((pt) => pt.features[model.features.indexOf('hr_at20')] == null)).toBe(true);
  });

  it('reads an interval session by its ten minutes, and the heart rate they took', () => {
    const n = 100;
    const days = prepare({ load: new Array(n).fill(80), bands: new Array(n).fill([60, 15, 5]), best20: Array.from({ length: n }, (_, d) => (d % 2 ? 300 : null)), ftp: new Array(n).fill(285) });
    const ride = (day: number, p10: number, h10: number, p20 = 300, h20 = 176): SignatureRide => ({
      day,
      seconds: 5400,
      np: 250,
      hr: 150,
      dec: null,
      best: { 5: 800, 60: 420, 300: 340, 600: p10, 1200: p20, 3600: 270 },
      hrPeak: { 60: 190, 300: 182, 1200: 176 },
      hrAt: { 300: 182, 600: h10, 1200: h20 },
    });
    const usual = Array.from({ length: 45 }, (_, k) => ride(2 * k + 1, 320, 178));
    const before = signatureFeatures(days, signatureSeries(usual, n), 92, 7, 300, 300);
    // 5 × 10 minutes: more power for ten minutes, at a lower heart rate; its best 20 minutes take in a recovery
    const after = signatureFeatures(days, signatureSeries([...usual, ride(91, 330, 174, 278, 167)], n), 92, 7, 300, 300);
    expect(after.c600_14).toBeGreaterThan(before.c600_14);
    expect(after.w_per_hr10_14 - before.w_per_hr10_14).toBeGreaterThan(0.05);
    expect(after.w_per_hr20).toBeCloseTo(before.w_per_hr20, 12);
    expect(after.c1200_14).toBeCloseTo(before.c1200_14, 12);
  });

  it('knows nothing to forecast from without a recent best 20 minutes', () => {
    const empty = prepare({ load: new Array(200).fill(50), bands: new Array(200).fill([50, 0, 0]), best20: new Array(200).fill(null), ftp: new Array(200).fill(250) });
    expect(signatureForecast(model, empty, signatureSeries([], 200), 150, 7, 300, 300)).toBeNull();
  });
});

describe('heart rate during the best power', () => {
  it('averages the heart rate over the window the best power was ridden in', () => {
    const power = [...new Array(600).fill(150), ...new Array(300).fill(300), ...new Array(600).fill(150)];
    const hr = [...new Array(600).fill(120), ...new Array(300).fill(170), ...new Array(600).fill(125)];
    expect(hrDuringBest(power, hr, 300)).toBe(170);
    // the window is the first best one; a 20-minute window takes in some of either side
    expect(hrDuringBest(power, hr, 1200)).toBe(Math.round((600 * 120 + 300 * 170 + 300 * 125) / 120) / 10);
    // too little heart rate in the window, or too short a ride, says nothing
    expect(hrDuringBest(power, hr.map((v, i) => (i >= 600 && i < 800 ? null : v)), 300)).toBeNull();
    expect(hrDuringBest(power.slice(0, 200), hr.slice(0, 200), 300)).toBeNull();
  });
});

describe('the ride-signature forecast from your rides', () => {
  let report: typeof import('./ride-signature');

  beforeAll(async () => {
    const { q } = await import('./db');
    const { CURVE_DURATIONS } = await import('../shared/analytics/series');
    report = await import('./ride-signature');
    // a year of riding five days a week, with heart rate, and TrainerRoad's plan ahead
    const idx = (d: number) => CURVE_DURATIONS.indexOf(d);
    for (let n = 400; n >= 1; n--) {
      if (n % 7 === 0 || n % 7 === 3) continue;
      const d = iso(subDays(new Date(), n));
      const hard = n % 7 === 2;
      const power = new Array(CURVE_DURATIONS.length).fill(null);
      const hr = new Array(CURVE_DURATIONS.length).fill(null);
      const p20 = 270 + (hard ? 25 : 0) + 10 * Math.sin(n / 40);
      [power[idx(5)], power[idx(60)], power[idx(300)], power[idx(1200)], power[idx(3600)]] = [850, 430, hard ? 340 : 300, p20, p20 * 0.9];
      [hr[idx(60)], hr[idx(300)], hr[idx(1200)]] = [hard ? 186 : 170, hard ? 180 : 160, hard ? 172 : 150];
      q.run(
        "INSERT INTO activities(source, external_id, name, sport, start_time, local_date, detailed, has_power, has_hr, tss, moving_time, np, avg_hr, decoupling, curves) VALUES('file', ?, 'Ride', 'ride', ?, ?, 1, 1, 1, ?, ?, ?, ?, ?, ?)",
        d,
        `${d}T08:00:00.000Z`,
        d,
        hard ? 110 : 70,
        hard ? 5400 : 7200,
        hard ? 250 : 200,
        hard ? 150 : 135,
        3,
        JSON.stringify({ power, hr }),
      );
    }
    for (let k = 1; k <= 28; k++) {
      const d = iso(subDays(new Date(), -k));
      if (k % 7 === 0) continue;
      q.run("INSERT INTO planned_workouts(date, sport, title, planned_duration, planned_tss, planned_if, source, sort_order) VALUES(?, 'ride', 'Endurance', 5400, 70, 0.7, 'trainerroad', 0)", d);
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('forecasts one to four weeks ahead under the plan, beside the fitness model, and says what it read', () => {
    const r = report.rideSignatureReport()!;
    expect(r.forecasts.map((f) => f.h)).toEqual([7, 14, 21, 28]);
    for (const f of r.forecasts) {
      // the six-week best is 305 W or so: both models land near it, and together between them
      expect(f.trees).toBeGreaterThan(250);
      expect(f.trees).toBeLessThan(350);
      expect(f.fitness).toBeGreaterThan(250);
      expect(f.both).toBeGreaterThanOrEqual(Math.min(f.trees!, f.fitness!) - 1);
      expect(f.both).toBeLessThanOrEqual(Math.max(f.trees!, f.fitness!) + 1);
    }
    expect(r.forecasts[3].date).toBe(iso(subDays(new Date(), -28)));
    expect(r.reads?.best20).toBeGreaterThan(290);
    expect(r.reads?.topHr).toBe(186);
    expect(r.reads?.hrShare).toBe(100);
    expect(r.model.trees).toBe(model.trees.length);
    // the same answer until the rides or the plan change
    expect(report.rideSignatureReport()).toBe(r);
  });
});
