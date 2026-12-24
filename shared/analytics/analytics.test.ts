import { describe, expect, it } from 'vitest';
import { CURVE_DURATIONS, bestWindow, meanMax, resample1Hz } from './series';
import { detectIntervals, fatigueCurves, normalizedPower, npCurve, powerSegments, wPrimeBalance, wPrimeMinRepeated, matchesBurned } from './power';
import { fitCp2, fitPowerDuration, ompd } from './models';
import { computePmc, dailyTssForCtl, dayForm, formZone } from './pmc';
import { bestEfforts, cleanRunSpeed, distanceFromSpeed, gradeCostFactor } from './running';
import { decoupling, hrTss } from './heartrate';
import { timeInZones, POWER_ZONES, polarizationIndex } from './zones';
import { toZwo, workoutMetrics } from './workout';
import { decodePolyline, encodePolyline } from '../polyline';
import { computeMetrics, movingMask, normalizeStreams } from './metrics';
import { BUILTIN_WORKOUTS } from '../library';
import { cpForReps, estimateHrThresholds, estimateThreshold, ftpBasisText, hourPower, limitDeclines, repsWPrime } from './thresholds';
import { byEffortDate, classifySession, detectPeaks, effortDate, summarizeBuild } from './comeback';
import { daysToTarget, fitCapacity, loadForTarget, ltlSeries, projectCapacity, quantileLine, type CapacityDay } from './capacity';
import { compareHrProfiles, hrPowerWindows, hrProfile } from './hrprofile';
import { curveHr, fitAerobic, fitnessChange, kineticBins, outputAt, steadyWindows, WINDOW_SPECS, type AerobicActivity, type SteadyWindow } from './aerobic';
import { rideEffortFindings, runEffortFindings, verdict } from './insights';
import { analyzeSession, comparableSets, progression, setLabel, type SetSummary } from './session';
import { reviewPeriod, type ReviewActivity, type ReviewInput } from './review';
import { dayBefore, lnHrv, morningAfter, readings, readNight, sleepAdvice } from './sleep';
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
const iso = (d: Date) => format(d, 'yyyy-MM-dd');
import type { SleepNight, Thresholds } from '../types';

const TH: Thresholds = {
  date: '2020-01-01',
  ftp: 250,
  wPrime: 20000,
  lthr: 165,
  runLthr: 170,
  maxHr: 190,
  restHr: 50,
  runThresholdSpeed: 4,
  swimCss: 1.3,
  weight: 70,
};

describe('power', () => {
  it('NP of constant power equals that power', () => {
    expect(normalizedPower(new Array(3600).fill(200))).toBeCloseTo(200, 6);
  });
  it('NP is higher than average for variable power', () => {
    const p = Array.from({ length: 3600 }, (_, i) => (Math.floor(i / 60) % 2 ? 350 : 100));
    const np = normalizedPower(p)!;
    expect(np).toBeGreaterThan(225);
    expect(np).toBeLessThan(350);
  });
  it('mean max finds best window', () => {
    const p = new Array(600).fill(100);
    for (let i = 100; i < 160; i++) p[i] = 400;
    const mm = meanMax(p, [1, 60, 120]);
    expect(mm).toEqual([400, 400, 250]);
  });
  it('NP curve ≥ power curve and constant for steady efforts', () => {
    const p = Array.from({ length: 1800 }, (_, i) => (i % 40 < 20 ? 400 : 100));
    const nc = npCurve(p, [300, 1200]);
    const pc = meanMax(p, [300, 1200]);
    nc.forEach((v, i) => expect(v!).toBeGreaterThanOrEqual(Math.floor(pc[i]!)));
    expect(npCurve(new Array(1000).fill(220), [300])[0]).toBe(220);
  });
  it('W′ balance depletes above CP and recovers below', () => {
    const p = [...new Array(120).fill(400), ...new Array(600).fill(100)];
    const wb = wPrimeBalance(p, 250, 20000);
    expect(Math.min(...wb)).toBeCloseTo(20000 - 150 * 120, 0);
    // 10 minutes at 40 % of CP: the fast store (36 % of W′) is full again within a minute, the
    // slow one only about three quarters of the way
    expect(wb[wb.length - 1]).toBeGreaterThan(16500);
    expect(wb[wb.length - 1]).toBeLessThan(17300);
    expect(matchesBurned(wb, 20000)).toBe(1);
  });
  it('W′ refills as Chorley et al. (2023) measured after exhaustion', () => {
    // the study's mean CP, 293 W; W′ emptied in 30 s, then 30 or 240 s at 50 W, 60 % or 85 % of CP
    const cp = 293;
    const w = 12000;
    const refilled = (p: number, t: number) => {
      const wb = wPrimeBalance([...Array(30).fill(cp + w / 30), ...Array(t).fill(p)], cp, w);
      return (100 * wb[wb.length - 1]) / w;
    };
    // their Table 1, first recovery: % of W′ back
    const measured: [number, number, number][] = [
      [50, 30, 36.8],
      [50, 240, 63.1],
      [0.6 * cp, 30, 26.6],
      [0.6 * cp, 240, 56.8],
      [0.85 * cp, 30, 21.7],
      [0.85 * cp, 240, 41.0],
    ];
    for (const [p, t, pct] of measured) expect(Math.abs(refilled(p, t) - pct)).toBeLessThan(1.5);
  });
  it('W′ refills more slowly after each repeated bout', () => {
    const rep = Array(240).fill(400);
    const rest = Array(240).fill(150);
    const two = [...rep, ...rest, ...rep];
    const three = [...two, ...rest, ...rep];
    const min = (w: number[]) => wPrimeMinRepeated(powerSegments(w), 330, 25000);
    // the first recovery as after a single bout
    expect(min(two)).toBeCloseTo(Math.min(...wPrimeBalance(two, 330, 25000)), 6);
    // the second slower (Chorley et al. 2022)
    expect(min(three)).toBeLessThan(Math.min(...wPrimeBalance(three, 330, 25000)) - 500);
  });
  it('fatigue curves only include power after the kJ threshold', () => {
    const p = [...new Array(3000).fill(200), ...new Array(600).fill(300)]; // 600 kJ then 180 kJ
    const fc = fatigueCurves(p, [500], [60]);
    expect(fc['500'][0]).toBe(300);
    expect(fatigueCurves(p, [1000], [60])['1000']).toBeUndefined();
  });
  it('detects structured intervals', () => {
    const p: number[] = new Array(600).fill(150);
    for (let r = 0; r < 3; r++) {
      p.push(...new Array(600).fill(245));
      p.push(...new Array(300).fill(140));
    }
    const iv = detectIntervals(p, 250);
    expect(iv.length).toBe(3);
    expect(Math.abs(iv[0].end - iv[0].start - 600)).toBeLessThan(10);
  });
});

describe('models', () => {
  it('recovers CP and W′ from an ideal hyperbolic curve', () => {
    const pts = [180, 300, 600, 900, 1200].map((t) => ({ t, p: 20000 / t + 280 }));
    const m = fitCp2(pts)!;
    expect(m.cp).toBeCloseTo(280, 3);
    expect(m.wPrime).toBeCloseTo(20000, 0);
  });
  it('fits the OmPD model to a synthetic curve', () => {
    const truth = { cp: 270, wPrime: 18000, pmax: 1100, a: 30 };
    const curve = CURVE_DURATIONS.filter((t) => t <= 14400).map((t) => ompd(t, truth));
    const m = fitPowerDuration(curve)!;
    expect(m).not.toBeNull();
    expect(Math.abs(m.cp - 270)).toBeLessThan(8);
    expect(Math.abs(m.p60 - ompd(3600, truth))).toBeLessThan(6);
    expect(m.eftp).toBe(m.cp);
    expect(m.error).toBeLessThan(0.03);
  });
});

describe('pmc', () => {
  it('converges to steady daily load', () => {
    const days = Array.from({ length: 400 }, (_, i) => ({ date: String(i), tss: 80 }));
    const pmc = computePmc(days);
    const last = pmc[pmc.length - 1];
    expect(last.ctl).toBeCloseTo(80, 0);
    expect(last.atl).toBeCloseTo(80, 3);
    expect(Math.abs(last.tsb)).toBeLessThan(1);
  });
  it('dailyTssForCtl hits the target', () => {
    const x = dailyTssForCtl(50, 55, 7);
    const pmc = computePmc(Array.from({ length: 7 }, (_, i) => ({ date: String(i), tss: x })), { startCtl: 50 });
    expect(pmc[6].ctl).toBeCloseTo(55, 6);
  });
  it('classifies form', () => {
    expect(formZone(-12, 60).id).toBe('optimal');
    expect(formZone(10, 60).id).toBe('fresh');
  });
  it("a day's form is from before its own load", () => {
    const days = Array.from({ length: 60 }, (_, i) => ({ date: String(i), tss: i % 7 === 6 ? 0 : 70 }));
    const easy = computePmc(days);
    const hard = computePmc(days.map((d, i) => (i === 59 ? { ...d, tss: 400 } : d)));
    expect(dayForm(hard[59]).tsb).toBe(dayForm(easy[59]).tsb);
    expect(dayForm(hard[59]).tsb).toBeCloseTo(easy[58].ctl - easy[58].atl, 1);
    expect(dayForm(hard[59]).zone).toBe(formZone(hard[59].tsb, hard[59].ctl).id);
  });
});

describe('running & hr', () => {
  it('grade cost is 1 on flat and higher uphill', () => {
    expect(gradeCostFactor(0)).toBeCloseTo(1, 6);
    expect(gradeCostFactor(0.1)).toBeGreaterThan(1.4);
  });
  it('finds best efforts', () => {
    const d = Array.from({ length: 2000 }, (_, i) => i * 3 + (i > 1000 && i < 1400 ? (i - 1000) * 1 : i >= 1400 ? 400 : 0));
    const be = bestEfforts(d);
    expect(be['1k']).toBeCloseTo(250, 0);
  });
  it('hrTSS is ~100 for an hour at LTHR', () => {
    expect(hrTss(new Array(3600).fill(165), 165, 50, 190)).toBeCloseTo(100, 3);
  });
});

describe('zones', () => {
  it('buckets time', () => {
    const z = timeInZones([100, 150, 200, 250, 290, 350, 900], 250, POWER_ZONES);
    expect(z).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(polarizationIndex([80, 5, 15])).toBeGreaterThan(2);
  });
});

describe('workouts', () => {
  it('1h at FTP is 100 TSS', () => {
    const m = workoutMetrics({ target: 'power', blocks: [{ kind: 'step', id: 'a', intent: 'active', duration: 3600, low: 1, high: 1 }] });
    expect(m.tss).toBeCloseTo(100, 6);
    expect(m.if).toBeCloseTo(1, 6);
  });
  it('exports zwo', () => {
    const w = BUILTIN_WORKOUTS.find((w) => w.key === 'vo2-5x5')!;
    expect(toZwo(w.name, w.description, w.structure)).toContain('<IntervalsT Repeat="5"');
  });
});

describe('streams', () => {
  it('polyline round-trips', () => {
    const pts: [number, number][] = [
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ];
    expect(decodePolyline(encodePolyline(pts))).toEqual(pts);
  });
  it('resamples with gaps', () => {
    const r = resample1Hz([0, 2, 20], [100, 200, 300], 21, { gapValue: 0 });
    expect(r[1]).toBe(150);
    expect(r[10]).toBe(0);
    expect(r[20]).toBe(300);
  });
  it('computes activity metrics end to end', () => {
    const n = 3600;
    const time = Array.from({ length: n }, (_, i) => i);
    const s = normalizeStreams({
      time,
      watts: time.map(() => 200),
      heartrate: time.map(() => 140),
      speed: time.map(() => 9),
      distance: time.map((t) => t * 9),
      altitude: time.map((t) => 100 + Math.sin(t / 300) * 50),
    })!;
    const m = computeMetrics(s, 'ride', TH);
    expect(m.np).toBe(200);
    expect(m.tss).toBeCloseTo(64, 0);
    expect(m.tssMethod).toBe('power');
    expect(m.distance).toBeCloseTo(3599 * 9, 0);
    expect(m.elevationGain!).toBeGreaterThan(160);
    expect(m.curves.power![CURVE_DURATIONS.indexOf(60)]).toBe(200);
    expect(m.decoupling).toBeCloseTo(0, 1);
  });
});

describe('threshold estimation', () => {
  const meta = { date: '2026-01-05', windowFrom: '2025-07-07', windowTo: '2026-01-04', activities: 20 };
  it('recovers CP / W′ from maximal efforts and ignores sub-maximal ones', () => {
    const values = CURVE_DURATIONS.map((t) => {
      const v = 280 + 20000 / t;
      // the athlete never went all-out between 7 and 15 minutes or beyond 25 minutes
      if (t > 420 && t < 900) return v * 0.85;
      if (t > 1500) return v * 0.8;
      return v;
    });
    const e = estimateThreshold('ride', { values }, meta)!;
    expect(e.points).toHaveLength(3);
    expect(e.cp).toBeCloseTo(280, 0);
    expect(e.wPrime).toBeCloseTo(20000, -2);
    // a maximal 20 min on the CP curve: FTP is CP (95 % of 20 min, capped at CP)
    expect(e.threshold).toBeCloseTo(280, 0);
    expect(e.basis).toBe('20min');
    expect(e.points.every((p) => p.score > 0.99)).toBe(true);
  });
  it('estimates critical speed for running', () => {
    const values = CURVE_DURATIONS.map((t) => 4.2 + 200 / t);
    const e = estimateThreshold('run', { values }, meta)!;
    expect(e.cp).toBeCloseTo(4.2, 2);
    expect(e.wPrime).toBeCloseTo(200, 0);
  });
  it('needs enough data', () => {
    const values = CURVE_DURATIONS.map((t) => (t <= 300 ? 300 + 20000 / t : null));
    expect(estimateThreshold('ride', { values }, meta)).toBeNull();
    expect(estimateThreshold('ride', { values: CURVE_DURATIONS.map((t) => 280 + 20000 / t) }, { ...meta, activities: 1 })).toBeNull();
  });
});

describe('threshold history', () => {
  it('limits declines but applies rises immediately', () => {
    const s = limitDeclines([
      { date: '2026-01-05', raw: 300, threshold: 300 },
      { date: '2026-01-12', raw: 250, threshold: 250 },
      { date: '2026-01-19', raw: 320, threshold: 320 },
    ]);
    expect(s[1].threshold).toBeCloseTo(297, 0);
    expect(s[2].threshold).toBe(320);
  });
  it('lets a daily series fall a seventh of the weekly limit a day', () => {
    const s = limitDeclines([
      { date: '2026-01-05', raw: 300, threshold: 300 },
      { date: '2026-01-06', raw: 250, threshold: 250 },
      { date: '2026-01-12', raw: 250, threshold: 250 },
    ]);
    expect(s[1].threshold).toBeCloseTo(300 * 0.99 ** (1 / 7), 6);
    expect(s[2].threshold).toBeCloseTo(297, 6);
  });
  it('skips points copied from longer efforts', () => {
    const values = CURVE_DURATIONS.map((t) => 280 + 20000 / t);
    const filled = CURVE_DURATIONS.map((t) => t > 300 && t < 1200);
    const e = estimateThreshold('ride', { values, filled }, { date: '2026-01-05', windowFrom: '', windowTo: '', activities: 10 })!;
    expect(e.points.every((p) => p.t <= 300 || p.t >= 1200)).toBe(true);
  });
});

describe('comeback analytics', () => {
  const act = (o: Partial<import('../types').Activity>) => ({ id: 1, sport: 'ride', name: 'Ride', movingTime: 3600, intensity: 0.7, zones: null, tss: 50, localDate: '2026-01-01', ...o }) as import('../types').Activity;
  it('classifies sessions from time in zones', () => {
    const z = (m: number[]) => ({ power: m.map((x) => x * 60) });
    expect(classifySession(act({ zones: z([10, 40, 5, 0, 10, 1, 0]) }))).toBe('vo2');
    expect(classifySession(act({ zones: z([10, 20, 10, 20, 0, 0, 0]) }))).toBe('threshold');
    expect(classifySession(act({ zones: z([10, 20, 25, 5, 0, 0, 0]) }))).toBe('tempo');
    expect(classifySession(act({ zones: z([20, 40, 0, 0, 0, 0, 0]), intensity: 0.55, movingTime: 2400 }))).toBe('recovery');
    expect(classifySession(act({ name: 'Spring Road Race', intensity: 0.85, movingTime: 3 * 3600 }))).toBe('race');
    expect(classifySession(act({ zones: z([30, 150, 10, 0, 0, 0, 0]), movingTime: 4 * 3600 }))).toBe('endurance');
  });
  it('detects separated peaks', () => {
    const series = Array.from({ length: 300 }, (_, i) => ({ date: iso(addDays(parseISO('2019-01-07'), i * 7)), value: 250 + 50 * Math.sin((i / 52) * 2 * Math.PI) }));
    const p = detectPeaks(series, { minGapDays: 180 });
    expect(p.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < p.length; i++) expect(differenceInCalendarDays(parseISO(p[i].date), parseISO(p[i - 1].date))).toBeGreaterThanOrEqual(180);
  });
  it('dates estimates by their efforts and ignores stale repeats of them', () => {
    // a rolling estimate that keeps reporting March efforts for months after riding stopped
    const pts = (d: string) => [{ t: 300, value: 400, activityId: 1, date: d, score: 1, band: 0 }];
    const stale = ['2020-03-23', '2020-05-04', '2020-08-17'].map((date) => ({ date, raw: 357, points: pts('2020-03-15') }));
    expect(effortDate(stale[2])).toBe('2020-03-15');
    expect(byEffortDate(stale)).toEqual([{ date: '2020-03-15', value: 357 }]);
  });
  it('dates an estimate by the effort that sets it, not its newest one', () => {
    const p = (t: number, date: string) => ({ t, value: 400, activityId: 1, date, score: 1, band: 0 });
    // two September efforts and a new short one in January: still September's estimate
    const echo = { date: '2020-02-12', raw: 372, basis: 'cp' as const, points: [p(180, '2019-09-07'), p(330, '2020-01-11'), p(1020, '2019-09-11')] };
    expect(effortDate(echo)).toBe('2019-09-11');
    // FTP set by a floor: that effort's day
    expect(effortDate({ ...echo, basis: '20min', effort: { date: '2020-02-21' } })).toBe('2020-02-21');
    // CP raised to cover an effort (or an interval set): that day
    expect(effortDate({ ...echo, cpRaised: { effort: { date: '2019-12-22' } } })).toBe('2019-12-22');
    // the January effort alone set nothing, so it isn't a date of its own
    const later = { ...echo, date: '2020-03-07', raw: 370, points: [p(210, '2019-12-22'), p(360, '2020-01-11'), p(1200, '2019-09-11')] };
    expect(byEffortDate([echo, later])).toEqual([{ date: '2019-09-11', value: 372 }]);
  });
  it('takes each season at its top, not at a lesser day just far enough from it', () => {
    const s = [
      { date: '2019-05-14', value: 332 },
      { date: '2019-06-12', value: 347 },
      { date: '2019-09-11', value: 372 },
      { date: '2020-02-21', value: 366 },
      { date: '2020-03-11', value: 366 },
    ];
    // May is 120 days from September but sits under June's 347: one season, one peak
    expect(detectPeaks(s, { minGapDays: 120 }).map((p) => p.date)).toEqual(['2019-09-11', '2020-02-21']);
  });
  it('summarises the full weeks before a peak, riding only, with cross-training apart', () => {
    const days = Array.from({ length: 20 * 7 }, (_, i) => iso(addDays(parseISO('2019-05-01'), i)));
    const to = '2019-09-11'; // a Wednesday: the last week is the 7 days before it, not a stub of one
    const acts = days.filter((d) => d < to).flatMap((d, i) => [
      act({ id: i * 2, localDate: d, tss: 60, movingTime: 5400 }),
      ...(i % 7 === 0 ? [act({ id: i * 2 + 1, localDate: d, sport: 'run', tss: 40, movingTime: 3600 })] : []),
    ]);
    const pmc = days.map((date) => ({ date, tss: 60, ctl: 50, atl: 50, tsb: 0, ramp: 0, projected: false }));
    const b = summarizeBuild(acts, pmc, to, 16);
    expect(b.weeks).toHaveLength(16);
    expect(b.weeks[15].weekStart).toBe('2019-09-04');
    expect(b.avgTss).toBeCloseTo(7 * 60);
    expect(b.avgHours).toBeCloseTo(7 * 1.5);
    expect(b.otherHours).toBeCloseTo(1);
    expect(b.missedWeeks).toBe(0);
    expect(b.longestBreak).toBe(0);
  });

});

describe('capacity model', () => {
  // deterministic pseudo-random numbers
  const rng = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  it('fits the upper envelope with an exact quantile line', () => {
    const r = rng(7);
    const x = Array.from({ length: 300 }, () => r() * 80);
    // true capacity 200 + 2x; most observations fall short of it
    const y = x.map((v) => 200 + 2 * v - (r() < 0.8 ? r() * 40 : 0));
    const { a, b } = quantileLine(x, y, 0.85);
    expect(b).toBeGreaterThan(1.8);
    expect(b).toBeLessThan(2.2);
    expect(a).toBeGreaterThan(190);
    expect(a).toBeLessThan(205);
  });

  it('learns a long time constant from a comeback and beats CTL on it', () => {
    const r = rng(11);
    const start = parseISO('2016-01-04');
    const n = 365 * 6;
    // 3 years of training, 2.5 years off, then a comeback
    const loads = Array.from({ length: n }, (_, i) => (i < 1100 ? 40 + (i / 1100) * 50 : i < 2000 ? 0 : 85) * (r() < 0.6 ? 1.6 : 0.1));
    const ltl = ltlSeries(loads, 365);
    const days: CapacityDay[] = loads.map((load, i) => ({
      date: iso(addDays(start, i)),
      load,
      best: load > 0 && r() < 0.5 ? 250 + 2 * (i ? ltl[i - 1] : 0) - (r() < 0.75 ? r() * 30 : 0) : null,
    }));
    const m = fitCapacity(days, { holdoutFrom: iso(addDays(start, 2000)) })!;
    expect(m).not.toBeNull();
    expect(m.tau).toBeGreaterThanOrEqual(180);
    expect(m.fits.find((f) => f.tau === 365)!.plausible).toBe(true);
    expect(m.validation!.mae).toBeLessThan(m.validation!.maeCtl);
  });

  it('projects consistently: time to target and load for target invert each other', () => {
    const m = { a: 250, b: 2 };
    const tau = 365;
    const target = 350; // needs LTL 50
    const d = daysToTarget(m, tau, 20, 90, target);
    const path = projectCapacity(m, tau, 20, Array(d).fill(90));
    expect(path[d - 1]).toBeGreaterThanOrEqual(target - 1e-9);
    expect(path[d - 2]).toBeLessThan(target);
    expect(loadForTarget(m, tau, 20, target, d)).toBeLessThanOrEqual(90);
    expect(loadForTarget(m, tau, 20, target, d - 1)).toBeGreaterThan(90);
    expect(daysToTarget(m, tau, 20, 50, target)).toBe(Infinity);
    expect(daysToTarget(m, tau, 60, 0, target)).toBe(0);
  });
});

describe('heart-rate power profile', () => {
  // 50 min easy at 200 W / ~140 bpm, then 30 min at 300 W / ~170 bpm
  const time = Array.from({ length: 4800 }, (_, i) => i);
  const watts = time.map((t) => (t < 3000 ? 200 + ((t * 7) % 11) - 5 : 300 + ((t * 5) % 9) - 4));
  const heartrate = time.map((t) => (t < 3000 ? 140 : t < 3120 ? 140 + ((t - 3000) / 120) * 30 : 170));
  const bins = hrPowerWindows({ time, watts, heartrate });

  it('pairs steady power with settled heart rate', () => {
    expect(Math.abs(bins['140'][0] - 200)).toBeLessThanOrEqual(2);
    expect(Math.abs(bins['170'][0] - 300)).toBeLessThanOrEqual(2);
    // windows straddling the change are not steady
    expect(Object.keys(bins).sort()).toEqual(['140', '170']);
  });

  it('compares two periods bin by bin', () => {
    const then = hrProfile([bins, bins]);
    const faster = Object.fromEntries(Object.entries(bins).map(([k, v]) => [k, v.map((p) => p * 0.9)]));
    const now = hrProfile([faster, faster]);
    const c = compareHrProfiles(then, now);
    expect(c.ratio).toBeCloseTo(0.9, 2);
    expect(c.thenTop!.hr).toBe(170);
  });
});

describe('metrics on real-world recordings', () => {
  const time = (n: number) => Array.from({ length: n }, (_, i) => i);

  it('excludes long stops from NP, average power and TSS, but keeps short ones', () => {
    // 1 h at 250 W, a 45-min café stop recorded as zeros, 1 h at 250 W with a 10-s coast
    const watts = [...new Array(3600).fill(250), ...new Array(2700).fill(0), ...new Array(1800).fill(250), ...new Array(10).fill(0), ...new Array(1790).fill(250)];
    const n = watts.length;
    const speed = watts.map((w) => (w ? 9 : 0));
    const m = computeMetrics({ time: time(n), watts, speed, moving: null }, 'ride', { ...TH, ftp: 250 });
    expect(m.movingTime).toBe(7200);
    expect(m.np).toBeGreaterThan(247);
    expect(m.avgPower).toBeGreaterThan(248);
    // two hours at FTP — not almost three
    expect(m.tss).toBeGreaterThan(195);
    expect(m.tss).toBeLessThan(205);
  });

  it('finds GPS south of the equator and west of Greenwich', () => {
    const n = 600;
    const sydney = computeMetrics({ time: time(n), speed: new Array(n).fill(8), lat: Array.from({ length: n }, (_, i) => -33.86 - i * 1e-4), lng: Array.from({ length: n }, (_, i) => 151.2 + i * 1e-4) }, 'ride', TH);
    expect(sydney.hasGps).toBe(true);
    expect(decodePolyline(sydney.polyline!)[0][0]).toBeCloseTo(-33.86, 4);
    const nyc = computeMetrics({ time: time(n), speed: new Array(n).fill(8), lat: new Array(n).fill(40.7), lng: new Array(n).fill(-74) }, 'ride', TH);
    expect(nyc.hasGps).toBe(true);
    const none = computeMetrics({ time: time(n), speed: new Array(n).fill(8), lat: new Array(n).fill(0), lng: new Array(n).fill(0) }, 'ride', TH);
    expect(none.hasGps).toBe(false);
  });

  it('counts an indoor ride without a speed sensor as moving', () => {
    const n = 3600;
    const mask = movingMask({ time: time(n), watts: new Array(n).fill(200), speed: new Array(n).fill(0), cadence: new Array(n).fill(85), moving: new Array(n).fill(0), heartrate: null });
    expect(mask.reduce((a, b) => a + b, 0)).toBe(n);
  });

  it('times a gym-bike ride ridden with heart rate only', () => {
    // what Strava sends for an indoor ride with no sensors but a watch: speed and grade streams
    // of zeros, heart rate with short dropouts, and its moving flag wherever there was heart rate
    const n = 3000;
    const heartrate = Array.from({ length: n }, (_, i) => (i % 300 >= 290 ? null : 135 + (i / n) * 20));
    const moving = heartrate.map((v) => (v == null ? 0 : 1));
    const s = { time: time(n), speed: new Array(n).fill(0), grade: new Array(n).fill(0), heartrate, moving };
    const m = computeMetrics(s, 'ride', TH);
    // 10-second dropouts aren't stops
    expect(m.movingTime).toBe(n);
    expect(m.avgHr).toBeGreaterThan(140);
    expect(m.tssMethod).toBe('hr');
    expect(m.tss).toBeGreaterThan(30);
    expect(m.zones!.hr!.reduce((a, b) => a + b, 0)).toBeGreaterThan(0.9 * n);
    // without the device's flag heart rate times it; with no heart rate either, the recording does
    const total = (x: number[]) => x.reduce((a, b) => a + b, 0);
    expect(total(movingMask({ ...s, moving: null }))).toBe(n);
    expect(total(movingMask({ time: time(n), speed: new Array(n).fill(0), moving: new Array(n).fill(0), heartrate: null }))).toBe(n);
    // a ride that did move somewhere still has its stops
    const outdoor = movingMask({ time: time(n), speed: Array.from({ length: n }, (_, i) => (i < 2000 ? 8 : 0)), heartrate, moving });
    expect(total(outdoor)).toBe(2000);
  });

  it('uses CP, not FTP, for W′ balance', () => {
    const n = 3600;
    // 20 min at 307 W: above an FTP of 286, but inside what CP 298 / W′ 22 kJ allows
    const watts = [...new Array(600).fill(180), ...new Array(1200).fill(307), ...new Array(1800).fill(180)];
    const m = computeMetrics({ time: time(n), watts, speed: new Array(n).fill(9) }, 'ride', { ...TH, ftp: 286, cp: 298, wPrime: 22000 });
    expect(m.wbalMin!).toBeGreaterThan(0);
  });

  it('only reports decoupling when both halves are ridden alike', () => {
    const n = 5400;
    const hr = Array.from({ length: n }, (_, i) => 140 + (i / n) * 8);
    const steadyW = new Array(n).fill(200);
    expect(decoupling(steadyW, hr)).not.toBeNull();
    // hard first half, easy second half: the drift would only describe the session
    const shaped = Array.from({ length: n }, (_, i) => (i < n / 2 ? 260 : 160));
    expect(decoupling(shaped, hr)).toBeNull();
    // even 7 % easier: heart rate doesn't fall in proportion, so it would read as drift
    expect(decoupling(Array.from({ length: n }, (_, i) => (i < n / 2 ? 200 : 186)), hr)).toBeNull();
  });

  it('removes GPS glitches from running speed but keeps genuine surges', () => {
    // a 20-min run at 3 m/s, with a jerky 60-s GPS glitch at the start and a real 5-min surge
    const base = new Array(1200).fill(3);
    for (let i = 5; i < 65; i++) base[i] = [6, 15, 4, 11, 7, 13][i % 6];
    for (let i = 600; i < 900; i++) base[i] = 4.6;
    const clean = cleanRunSpeed(base);
    expect(Math.max(...clean.slice(5, 65))).toBeLessThanOrEqual(4.6);
    expect(clean.slice(600, 900).every((v) => v === 4.6)).toBe(true);
    const be = bestEfforts(distanceFromSpeed(clean));
    // the best 400 m is the surge (≈ 87 s), not a glitch
    expect(be['400m']).toBeGreaterThan(85);
  });
});

describe('threshold floors and heart-rate thresholds', () => {
  it('never puts FTP below 95 % of the best 20 minutes or the best hour', () => {
    // a curve whose short efforts are weak relative to a strong 20 min (no all-out 3–10 min)
    const values = CURVE_DURATIONS.map((t) => (t < 180 ? 600 : t <= 1800 ? 300 + 4000 / t : t <= 3600 ? 295 : null));
    const e = estimateThreshold('ride', { values }, { date: '2026-10-05', windowFrom: '2026-04-06', windowTo: '2026-10-04', activities: 40 })!;
    const p20 = values[CURVE_DURATIONS.indexOf(1200)]!;
    expect(e.threshold).toBeGreaterThanOrEqual(Math.min(p20 * 0.95, e.cp) - 1e-9);
    expect(e.threshold).toBeGreaterThanOrEqual(295);
    // the hour shows CP runs low: it's raised so FTP is 96 % of it, never above it
    expect(e.threshold).toBeCloseTo(e.cp * 0.96, 6);
    expect(e.cp).toBeGreaterThan(e.threshold);
    expect(['20min', '60min']).toContain(e.basis);
  });

  it('scales efforts of 30–60 minutes to an hour, the same way as 95 % of 20 minutes', () => {
    expect(hourPower(300, 1200)).toBeCloseTo(285, 6);
    expect(hourPower(300, 2400) / 300).toBeCloseTo(0.981, 3);
    expect(hourPower(300, 1800) / 300).toBeCloseTo(0.968, 3);
    expect(hourPower(300, 3600)).toBe(300);
  });

  it('lets a long effort set FTP: 40 minutes held above what the CP fit allows', () => {
    // CP 299 W, W′ 22 kJ from 3–30 min; then 40 minutes held at 311 W (above the hyperbola's 308)
    const values = CURVE_DURATIONS.map((t) => (t <= 1800 ? 299 + 22000 / t : t <= 2400 ? 311 : t <= 3600 ? 280 : null));
    const activityIds = CURVE_DURATIONS.map((t) => (t > 1800 && t <= 2400 ? 1309 : 1));
    const dates = CURVE_DURATIONS.map((t) => (t > 1800 && t <= 2400 ? '2026-10-10' : '2026-08-15'));
    const e = estimateThreshold('ride', { values, activityIds, dates }, { date: '2026-10-12', windowFrom: '2026-04-13', windowTo: '2026-10-11', activities: 40 })!;
    // the line through the 3–30 min efforts gives 299 W; 40 minutes at 311 W shows FTP 305 W,
    // and FTP is 96 % of CP: CP is raised to 318 W and W′ refitted to the shorter efforts
    expect(e.cpRaised?.fit).toBeCloseTo(299, 0);
    expect(e.cpRaised?.wPrimeFit).toBeCloseTo(22000, -2);
    expect(e.cpRaised?.by).toBe('ftp');
    expect(e.cp).toBeCloseTo(hourPower(311, 2400) / 0.96, 6);
    expect(e.cp).toBeGreaterThan(e.threshold);
    // and above the 40 minutes actually held: CP can't sit below a 30–60 minute effort
    expect(e.cp).toBeGreaterThan(311);
    // the 3-minute effort is the one the new CP leaves least room above it
    expect(e.wPrime).toBeCloseTo(22000 - (e.cp - 299) * 180, -1);
    expect(e.cpRaised?.effort).toEqual({ t: 2400, value: 311, activityId: 1309, date: '2026-10-10' });
    expect(e.basis).toBe('long');
    expect(e.threshold).toBeCloseTo(hourPower(311, 2400), 6);
    expect(Math.round(e.threshold)).toBe(305);
    expect(e.effort).toEqual({ t: 2400, value: 311, activityId: 1309, date: '2026-10-10' });
    expect(ftpBasisText(e)).toBe('98% of 40 min');
    expect(ftpBasisText(e, { full: true, date: (d) => d.slice(5) })).toBe('98% of your best 40 minutes (311 W on 10-10)');
  });

  it('leaves CP alone when long efforts show no more than 96 % of it', () => {
    const values = CURVE_DURATIONS.map((t) => (t <= 1200 ? 299 + 22000 / t : t <= 3600 ? 280 : null));
    const e = estimateThreshold('ride', { values }, { date: '2026-10-12', windowFrom: '', windowTo: '', activities: 40 })!;
    expect(e.cp).toBeCloseTo(299, 0);
    expect(e.cpRaised).toBeUndefined();
    expect(e.threshold).toBeLessThanOrEqual(e.cp);
  });

  it('holds CP up with FTP under the decline limit, so FTP never ends above it', () => {
    const s = limitDeclines([
      { date: '2026-01-05', raw: 300, threshold: 300, cp: 312 },
      { date: '2026-01-12', raw: 270, threshold: 270, cp: 281 },
    ]);
    expect(s[1].threshold).toBeCloseTo(297, 0);
    expect(s[1].cp).toBeCloseTo((281 * 297) / 270, 0);
    expect(s[1].cp!).toBeGreaterThan(s[1].threshold);
  });

  it('draws an estimate as one curve: its CP and W′, reaching its FTP at an hour', () => {
    const truth = { cp: 302, wPrime: 22000, pmax: 1100, a: 0 };
    truth.a = (truth.cp + truth.wPrime / 3600 - 305) / Math.log(2);
    const values = CURVE_DURATIONS.filter((t) => t <= 14400).map((t) => ompd(t, truth) * (t > 3600 ? 0.8 : 1));
    const m = fitPowerDuration(values, CURVE_DURATIONS.filter((t) => t <= 14400), { cp: 302, wPrime: 22000, a: truth.a })!;
    expect(m.cp).toBe(302);
    expect(m.wPrime).toBe(22000);
    expect(m.p60).toBeCloseTo(305, 0);
    expect(Math.abs(m.pmax - 1100) / 1100).toBeLessThan(0.05);
  });

  it('counts only efforts actually ridden at each length, not values copied down from longer ones', () => {
    // 2 × 10 min with a recovery: its best 25 minutes beat any 20, so the curve's 20 minutes is a copy
    const values = CURVE_DURATIONS.map((t) => (t <= 1800 ? 280 + 20000 / t : t <= 3600 ? 270 : null));
    const filled = CURVE_DURATIONS.map(() => false);
    const i20 = CURVE_DURATIONS.indexOf(1200);
    values[CURVE_DURATIONS.indexOf(1320)] = values[CURVE_DURATIONS.indexOf(1500)] = 330;
    values[i20] = 330;
    filled[i20] = filled[CURVE_DURATIONS.indexOf(1320)] = true;
    const e = estimateThreshold('ride', { values, filled }, { date: '2026-10-15', windowFrom: '', windowTo: '', activities: 30 })!;
    expect(e.basis).not.toBe('20min');
    expect(e.threshold).toBeLessThan(330 * 0.95 - 1);
  });

  it('raises CP until the model could ride a set of repeated reps', () => {
    // 2 × 10 min at 347 and 357 W with 281 s at 180 W between, from a full W′ of 23.5 kJ
    const set = [...Array(600).fill(347), ...Array(281).fill(180), ...Array(600).fill(357)];
    const cp = cpForReps(set, 318, 23500);
    expect(cp).toBeGreaterThan(321);
    expect(cp).toBeLessThan(327);
    expect(cpForReps(set, cp, 23500)).toBe(cp);
    // a set the model can already ride leaves CP alone
    expect(cpForReps([...Array(600).fill(300), ...Array(300).fill(150), ...Array(600).fill(305)], 318, 23500)).toBe(318);
  });

  it('counts a hard rep repeated after long, easy recoveries', () => {
    // 4 × 11 min at 355 W with 9 minutes at 135 W between, against CP 323 W and W′ 21.1 kJ. One
    // rep is just possible. A model that refills W′ to ~99 % in 9 minutes saw the set as no harder;
    // the slow store refills only ~70 % in that time, and less after each repeat
    const rep = Array(660).fill(355);
    const rest = Array(540).fill(135);
    const set = [...rep, ...rest, ...rep, ...rest, ...rep, ...rest, ...rep];
    expect(cpForReps(rep, 323, 21100)).toBeLessThan(323.1);
    const cp = cpForReps(set, 323, 21100);
    expect(cp).toBeGreaterThan(330);
    expect(cp).toBeLessThan(334);
    // the same set at 330 W asks nothing more of CP 323
    expect(cpForReps(set.map((p) => (p === 355 ? 330 : p)), 323, 21100)).toBe(323);
  });

  it('checks sets with the W′ the efforts show at each CP when the long-effort rule inflated it', () => {
    // 3–20 min efforts that a CP of 323 W covers with 21.1 kJ; the fit itself had 17 kJ
    const values = CURVE_DURATIONS.map((t) => (t <= 1200 ? 323 + 21100 / t : t <= 3600 ? 300 : null));
    const effort = { t: 2400, value: 310, activityId: 1, date: null };
    const w = repsWPrime({ values }, { wPrime: 21100, cpRaised: { fit: 310, wPrimeFit: 17000, effort, by: 'ftp' } });
    expect(w(323)).toBeCloseTo(21100, 6);
    // at 330 W the 3-minute best needs 7 W × 180 s less
    expect(w(330)).toBeCloseTo(21100 - 7 * 180, 6);
    // never below the fitted W′, never above the W′ in force
    expect(w(350)).toBe(17000);
    expect(w(300)).toBe(21100);
    // otherwise sets are checked with the W′ in force
    expect(repsWPrime({ values }, { wPrime: 21100 })(350)).toBe(21100);
  });

  it('takes the CP an interval set needs, keeping W′, and FTP follows it', () => {
    const values = CURVE_DURATIONS.map((t) => (t <= 1200 ? 299 + 22000 / t : t <= 3600 ? 280 : null));
    const meta = { date: '2026-10-15', windowFrom: '', windowTo: '', activities: 30 };
    const base = estimateThreshold('ride', { values }, meta)!;
    const e = estimateThreshold('ride', { values }, meta, { repsCp: { cp: 324, effort: { t: 600, value: 352, activityId: 1314, date: '2026-10-15' }, set: { reps: 2, rest: 281 } } })!;
    expect(e.cp).toBe(324);
    expect(e.wPrime).toBeCloseTo(base.wPrime, 6);
    expect(e.cpRaised?.by).toBe('reps');
    expect(e.threshold).toBeCloseTo(324 * 0.96, 6);
    expect(ftpBasisText(e)).toBe('96% of CP · 2 × 10 min');
    expect(ftpBasisText(e, { full: true })).toBe('96% of critical power, which your 2 × 10 min at 352 W raised to 324 W');
    // or with the W′ the set was checked with at that CP
    const e2 = estimateThreshold('ride', { values }, meta, { repsCp: { cp: 324, wPrime: 18000, effort: { t: 600, value: 352, activityId: 1314, date: '2026-10-15' }, set: { reps: 2, rest: 281 } } })!;
    expect(e2.cp).toBe(324);
    expect(e2.wPrime).toBe(18000);
    expect(e2.cpRaised?.wPrimeFit).toBeCloseTo(base.wPrime, 6);
  });

  it('says which rule set FTP', () => {
    expect(ftpBasisText({ basis: 'cp' })).toBe('96% of CP');
    expect(ftpBasisText({ basis: '60min' }, { full: true })).toBe('your best hour');
    expect(ftpBasisText({ basis: '20min', effort: { t: 1200, value: 316, activityId: 1, date: null }, cp: 310, raw: 300.2 }, { full: true })).toBe('95% of your best 20 minutes (316 W)');
    // 95 % of 316 W is above CP, so CP itself is the floor
    expect(ftpBasisText({ basis: '20min', effort: { t: 1200, value: 316, activityId: 1, date: null }, cp: 299, raw: 299 })).toBe('capped at CP');
    expect(ftpBasisText({ basis: 'long', effort: { t: 2400, value: 311, activityId: 1, date: null }, raw: 290, threshold: 296 })).toBe('decline-limited');
  });

  it('takes LTHR from sustained efforts, robust to one bad reading', () => {
    const e = estimateHrThresholds([180, 199, 176, 150, 172], [160, 158, 155, 150], [195, 194, 210, 190, 188]);
    expect(e.lthr).toBe(180); // second highest: the 199 strap glitch doesn't set it
    expect(e.runLthr).toBe(180); // easy-only running doesn't drag run LTHR below the bike value
    expect(e.maxHr).toBe(195);
  });
});

describe('aerobic fitness from heart rate', () => {
  // deterministic noise
  const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const gauss = (r: () => number) => () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  /** rides every other day for 200 days: fitness improves 10 bpm, weather and fatigue vary */
  function synth(extra: Record<number, number> = {}): AerobicActivity[] {
    const r = rng(7);
    const g = gauss(r);
    const acts: AerobicActivity[] = [];
    for (let d = 0; d < 200; d += 2) {
      const fitness = 5 - (10 * d) / 200;
      const temp = 18 + 7 * Math.sin(d / 25) + 4 * g();
      const tsb = -10 + 12 * g();
      const day = 2.5 * g() + (extra[d] ?? 0);
      const windows: SteadyWindow[] = [];
      const n = 4 + Math.floor(r() * 16);
      for (let i = 0; i < n; i++) {
        const out = 160 + 130 * r();
        windows.push({ t: 600 + i * 60, out, hr: 70 + 0.35 * out + fitness + 0.6 * (temp - 15) + 0.15 * tsb + day + 1.5 * g(), temp });
      }
      acts.push({ id: d + 1, date: format(addDays(new Date(2026, 0, 5), d), 'yyyy-MM-dd'), indoor: false, tsb, windows });
    }
    return acts;
  }

  it('learns heat and fatigue from the data and follows a fitness trend through them', () => {
    const fit = fitAerobic(synth(), 'ride')!;
    expect(fit.model.heat).toBeGreaterThan(0.4);
    expect(fit.model.heat).toBeLessThan(0.8);
    expect(fit.model.fatigue).toBeGreaterThan(0.08);
    expect(fit.model.fatigue).toBeLessThan(0.22);
    // first and last 20 days (true difference 9 bpm): the very ends of a smoother are its noisiest
    const avg = (ps: typeof fit.points) => ps.reduce((t, p) => t + p.smooth.fitness.mean, 0) / ps.length;
    const first = avg(fit.points.slice(0, 10));
    const last = avg(fit.points.slice(-10));
    expect(first - last).toBeGreaterThan(7);
    expect(first - last).toBeLessThan(11.5);
    // fitter = more output at the reference heart rate
    expect(outputAt(fit.model, last)).toBeGreaterThan(outputAt(fit.model, first) + 15);
    // a change over six weeks is known better than either level (shared evidence), and covers the truth
    const j = fit.points.length - 1;
    const i = j - 21;
    const ch = fitnessChange(fit, i, j)!;
    const indep = Math.hypot(fit.points[i].smooth.fitness.sd, fit.points[j].smooth.fitness.sd);
    expect(ch.sd).toBeLessThan(indep);
    const truth = -(10 * (fit.points[j].id - fit.points[i].id)) / 200;
    expect(Math.abs(ch.diff - truth)).toBeLessThan(2.5 * ch.sd + 1);
    // most rides are unremarkable
    const zs = fit.points.map((p) => p.z).filter((z): z is number => z != null);
    expect(zs.filter((z) => Math.abs(z) > 2.5).length).toBeLessThan(zs.length * 0.05);
  });

  it('flags a ride that cost far less heart rate than its history predicted', () => {
    const fit = fitAerobic(synth({ 150: -12 }), 'ride')!;
    const p = fit.points.find((x) => x.id === 151)!;
    expect(p.z!).toBeLessThan(-2);
    // one ride moves the estimate, but only part of the way: it could be a good day
    expect(p.post.fitness.mean).toBeLessThan(p.prior!.fitness.mean);
    expect(p.prior!.fitness.mean - p.post.fitness.mean).toBeLessThan(12 * 0.6);
  });

  it('reads a ride with no steady stretch from heart rate lagging power', () => {
    const n = 5400;
    // 2 minutes on, 2 minutes off: nothing steady for 10 minutes
    const out = Array.from({ length: n }, (_, i) => (Math.floor(i / 120) % 2 ? 260 : 170));
    // heart rate responds to power over ~40 s, settling 3 bpm under the curve
    const curve: [number, number][] = [[150, 128], [200, 146], [250, 164], [300, 182]];
    let h = 120;
    const hr = out.map((p) => (h += (curveHr(curve, p) - 3 - h) * (1 - Math.exp(-1 / 40))));
    expect(steadyWindows(out, hr, null, WINDOW_SPECS.ride)).toHaveLength(0);
    const bins = kineticBins(out, hr, null, { tau: 40, skip: 600, bin: 10, out: [120, 330], hr: [100, 175] });
    const sec = bins.reduce((t, b) => t + b.sec, 0);
    const cost = bins.reduce((t, b) => t + (b.hr - curveHr(curve, b.out)) * b.sec, 0) / sec;
    expect(sec).toBeGreaterThan(3600);
    expect(Math.abs(cost + 3)).toBeLessThan(0.5);
  });

  it('extracts steady stretches with the heart rate they settled at', () => {
    const n = 3600;
    const out = Array.from({ length: n }, (_, i) => (i < 1800 ? 200 : 260));
    const hr = Array.from({ length: n }, (_, i) => (i < 1800 ? 140 : 160));
    const w = steadyWindows(out, hr, null, WINDOW_SPECS.ride);
    expect(w.length).toBeGreaterThan(20);
    // a window straddling the change isn't steady (one that only clips it is)
    expect(w.some((x) => x.out > 215 && x.out < 245)).toBe(false);
    expect(w.find((x) => x.out === 260)!.hr).toBe(160);
  });
});

describe('efforts in context', () => {
  const curve = (p: Record<number, number>) => CURVE_DURATIONS.map((d) => p[d] ?? null);
  const history = [
    { date: '2026-01-10', power: curve({ 60: 520, 300: 380, 1200: 330, 3600: 300 }), fatigue: { '2000': curve({ 300: 300, 1200: 260 }) } },
    { date: '2026-08-01', power: curve({ 60: 480, 300: 340, 1200: 300, 3600: 260 }), fatigue: { '2000': curve({ 300: 240, 1200: 190 }) } },
    { date: '2026-08-20', power: curve({ 60: 470, 300: 345, 1200: 305, 3600: 255 }), fatigue: { '2000': curve({ 300: 230, 1200: 185 }) } },
    { date: '2026-09-10', power: curve({ 60: 490, 300: 350, 1200: 310, 3600: 262 }), fatigue: { '2000': curve({ 300: 244, 1200: 191 }) } },
  ];

  it('finds the best of 90 days, close calls and durability, without an all-time best', () => {
    const cur = { date: '2026-10-01', power: curve({ 60: 485, 300: 355, 1200: 309, 3600: 294 }), fatigue: { '2000': curve({ 300: 287, 1200: 248 }) } };
    const f = rideEffortFindings(cur, history, null);
    expect(f.find((x) => x.duration === 3600)).toMatchObject({ kind: 'best90', value: 294, ref: 262 });
    expect(f.find((x) => x.kind === 'durability')).toMatchObject({ duration: 1200, kj: 2000, value: 248, ref: 191 });
    expect(f.some((x) => x.kind === 'pb')).toBe(false);
    expect(verdict(null, f).title).toBe('Best of the last 90 days');
  });

  it('flags efforts beyond the current model and all-time bests first', () => {
    const cur = { date: '2026-10-01', power: curve({ 60: 530, 300: 372, 1200: 312 }) };
    const f = rideEffortFindings(cur, history, { cp: 300, wPrime: 20000 });
    expect(f[0]).toMatchObject({ kind: 'pb', duration: 60 });
    expect(f.find((x) => x.kind === 'model')).toMatchObject({ duration: 300, ref: 367 });
  });

  it('weighs heart-rate evidence both ways', () => {
    expect(verdict({ z: -0.5, zFitness: -1.7 }, []).tone).toBe('up');
    expect(verdict({ z: 1.9, zFitness: 0.6 }, []).title).toBe('Heart rate ran high for the effort');
    expect(verdict({ z: 0.2, zFitness: -0.4 }, []).title).toBe('In line with your fitness');
    expect(verdict(null, []).tone).toBe('none');
  });

  it('compares run distances by time', () => {
    const f = runEffortFindings({ date: '2026-10-01', efforts: { '5k': 1290, '10k': 2700 } }, [
      { date: '2026-08-01', efforts: { '5k': 1300, '10k': 2650 } },
      { date: '2019-05-01', efforts: { '5k': 1250 } },
    ]);
    expect(f.find((x) => x.meters === 5000)).toMatchObject({ kind: 'best90' });
    expect(f.find((x) => x.meters === 10000)).toMatchObject({ kind: 'near' });
  });
});

describe('session analysis', () => {
  // blocks of [seconds, output], with seeded noise like a power meter on the road
  const build = (blocks: [number, number][], amp = 0, seed = 7) => {
    let r = seed;
    return blocks.flatMap(([sec, w]) =>
      Array.from({ length: sec }, () => {
        r = (r * 16807) % 2147483647;
        return Math.max(0, w + (r / 2147483647 - 0.5) * 2 * amp);
      }),
    );
  };
  // heart rate chasing output with a 30 s lag, drifting up with the work done above 250 W
  const heart = (p: number[]) => {
    let h = 100;
    let drift = 0;
    return p.map((w) => {
      if (w > 250) drift += 0.004;
      h += (95 + 0.22 * w + drift - h) / 30;
      return Math.round(h);
    });
  };

  it('finds 3 × 10 minutes at threshold as the main set and reads its execution', () => {
    const p = build([[900, 170], [600, 300], [300, 150], [600, 303], [300, 150], [600, 297], [900, 170]], 25);
    const a = analyzeSession({ sport: 'ride', output: p, hr: heart(p), thr: 300 })!;
    expect(a.type).toBe('threshold');
    expect(a.main).toMatchObject({ kind: 'reps' });
    expect(a.main!.reps).toHaveLength(3);
    for (const r of a.main!.reps) {
      expect(Math.abs(r.end - r.start - 600)).toBeLessThanOrEqual(6);
      expect(Math.abs(r.out - 300)).toBeLessThan(6);
    }
    expect(a.main!.rest).toBeGreaterThan(280);
    expect(Math.abs(a.execution!.fade!)).toBeLessThan(0.03);
    // heart rate ends each rep higher than the one before, and falls back between them
    expect(a.execution!.hrRise!).toBeGreaterThan(1);
    expect(a.execution!.hrDrop![0]).toBeGreaterThan(5);
  });

  it('reads 5 × 3 minutes at 115 % as VO2max work and 30/30s as short reps', () => {
    const vo2 = build([[900, 160], ...Array.from({ length: 5 }, () => [[180, 345], [180, 140]] as [number, number][]).flat(), [600, 160]], 20);
    expect(analyzeSession({ sport: 'ride', output: vo2, thr: 300 })).toMatchObject({ type: 'vo2', main: { kind: 'reps', reps: expect.arrayContaining([]) } });
    expect(analyzeSession({ sport: 'ride', output: vo2, thr: 300 })!.main!.reps).toHaveLength(5);
    const thirty = build([[900, 160], ...Array.from({ length: 10 }, () => [[30, 420], [30, 150]] as [number, number][]).flat(), [900, 160]], 15);
    const a = analyzeSession({ sport: 'ride', output: thirty, thr: 300 })!;
    expect(a.type).toBe('anaerobic');
    expect(a.main!.reps.length).toBeGreaterThanOrEqual(9);
    expect(a.main!.dur).toBeLessThan(40);
  });

  it('keeps short rises in an endurance ride from becoming a set', () => {
    const p = build([[1800, 190], [200, 265], [600, 190], [220, 262], [2400, 195]], 30);
    const a = analyzeSession({ sport: 'ride', output: p, thr: 300 })!;
    expect(a.type).toBe('endurance');
    expect(a.main).toBeNull();
    expect(a.efforts.length).toBeGreaterThanOrEqual(1);
  });

  it('reads one long steady effort, and a pyramid as one block', () => {
    const hour = build([[900, 170], [3600, 298], [900, 160]], 20);
    expect(analyzeSession({ sport: 'ride', output: hour, thr: 300 })).toMatchObject({ type: 'threshold', main: { kind: 'single' } });
    const pyramid = build([[900, 170], [1200, 282], [300, 150], [900, 305], [300, 150], [600, 320], [900, 160]], 20);
    const a = analyzeSession({ sport: 'ride', output: pyramid, thr: 300 })!;
    expect(a.main!.kind).toBe('ladder');
    expect(a.main!.reps).toHaveLength(3);
  });

  it('calls a surging bunch ride a race, unless a set of reps carried it', () => {
    // irregular surges (10–60 s at 120–180 %) between soft-pedalling and tempo, for 90 minutes
    let r = 11;
    const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
    const surges = (k: number): [number, number][] => Array.from({ length: k }, () => [[Math.round(10 + rnd() * 50), Math.round(360 + rnd() * 180)], [Math.round(30 + rnd() * 120), 120], [Math.round(30 + rnd() * 90), 255]] as [number, number][]).flat();
    const bunch = build([[600, 180], ...surges(34), [600, 170]], 40);
    expect(analyzeSession({ sport: 'ride', output: bunch, thr: 300 })!.type).toBe('race');
    const withSet = build([[600, 180], ...surges(14), [600, 305], [300, 150], [600, 305], [300, 150], [600, 300], [600, 170]], 40);
    expect(analyzeSession({ sport: 'ride', output: withSet, thr: 300 })!.type).toBe('threshold');
  });

  it('does not turn strides at the end of an easy run into intervals', () => {
    const run = build([[1800, 2.9], ...Array.from({ length: 6 }, () => [[20, 4.6], [70, 2.2]] as [number, number][]).flat(), [300, 2.6]], 0.15);
    const a = analyzeSession({ sport: 'run', output: run, thr: 3.6 })!;
    expect(a.type).toBe('endurance');
    expect(a.main).toBeNull();
    const reps = build([[900, 2.8], ...Array.from({ length: 6 }, () => [[180, 3.9], [120, 2.3]] as [number, number][]).flat(), [600, 2.7]], 0.12);
    expect(analyzeSession({ sport: 'run', output: reps, thr: 3.6 })).toMatchObject({ type: 'vo2', main: { kind: 'reps' } });
  });
});

describe('session progression', () => {
  const set = (id: number, date: string, o: Partial<SetSummary>): SetSummary => ({ id, date, type: 'threshold', kind: 'reps', reps: 3, dur: 600, out: 300, hrEnd: 175, temp: 18, kjBefore: 200, ...o });

  it('compares like with like: same kind, similar dose and output', () => {
    const base = set(1, '2026-09-01', {});
    expect(comparableSets(base, set(2, '2026-09-08', { reps: 2 }))).toBe(true);
    expect(comparableSets(base, set(2, '2026-09-08', { dur: 720 }))).toBe(true);
    // 2 × 10 against 3 × 12: both more reps and longer ones
    expect(comparableSets(set(1, '2026-09-01', { reps: 2 }), set(2, '2026-09-08', { reps: 3, dur: 720 }))).toBe(false);
    expect(comparableSets(base, set(2, '2026-09-08', { type: 'tempo', out: 260 }))).toBe(false);
    expect(comparableSets(base, set(2, '2026-09-08', { kind: 'single', reps: 1, dur: 2400 }))).toBe(false);
  });

  it('reads the change on the last comparable set and the rank over the year', () => {
    const past = [set(1, '2025-08-01', { out: 330 }), set(2, '2026-06-01', { out: 285 }), set(3, '2026-08-01', { out: 296, hrEnd: 178 }), set(4, '2026-08-20', { type: 'tempo', out: 250 })];
    const p = progression(set(5, '2026-09-10', { out: 305, hrEnd: 176 }), past)!;
    // the 2025 set is over a year old, the tempo set is a different workout
    expect(p.series.map((s) => s.id)).toEqual([2, 3, 5]);
    expect(p.last!.id).toBe(3);
    expect(p.change!).toBeCloseTo(305 / 296 - 1, 6);
    expect(p.hrChange).toBe(-2);
    expect(p).toMatchObject({ rank: 1, of: 3 });
    expect(progression(set(6, '2026-09-10', {}), [])).toBeNull();
    expect(setLabel({ kind: 'reps', reps: 3, dur: 600 })).toBe('3 × 10 min');
    expect(setLabel({ kind: 'reps', reps: 8, dur: 150 })).toBe('8 × 2.5 min');
    expect(setLabel({ kind: 'single', reps: 1, dur: 2400 })).toBe('40 min');
  });
});

describe('training review', () => {
  const act = (id: number, date: string, o: Partial<ReviewActivity> = {}): ReviewActivity => ({ id, date, sport: 'ride', name: 'Ride', moving: 5400, tss: 90, type: 'endurance', long: false, set: null, findings: [], zFitness: null, z: null, seiler: [4800, 500, 100], ...o });
  const base = { weeks: 4, tss: 500, hours: 9, sessions: 6, hard: 1.5, long: 1, intensity: 0.12, restDays: 1.5 };
  const input = (o: Partial<ReviewInput>): ReviewInput => ({ from: '2026-09-28', to: '2026-10-04', weeks: 1, days: 7, acts: [], baseline: base, ctl: [60, 61], atl: 65, tsb: -5, aerobic: null, ftp: null, longStreak: 0, ...o });

  it('reads a week of normal load with its progress', () => {
    const better = act(2, '2026-09-30', { type: 'threshold', tss: 110, set: { id: 2, date: '2026-09-30', type: 'threshold', kind: 'reps', reps: 3, dur: 600, out: 306, hrEnd: 176, temp: null, kjBefore: 150, change: 0.025, hrChange: -1, rank: 1, of: 4, lastDate: '2026-09-15', lastOut: 298 } });
    const r = reviewPeriod(input({ acts: [act(1, '2026-09-28'), better, act(3, '2026-10-02'), act(4, '2026-10-04', { long: true, moving: 12600, tss: 200 })], ctl: [60, 62] }));
    expect(r.title).toBe('build');
    expect(r.tone).toBe('up');
    expect(r.signals[0]).toMatchObject({ kind: 'set', tone: 'up' });
    expect(r.notes[0]).toMatchObject({ kind: 'load', tss: 490 });
    expect(r.notes.find((n) => n.kind === 'mix')).toMatchObject({ hard: [{ id: 2 }] });
    expect(r.notes.find((n) => n.kind === 'long')).toBeTruthy();
    expect(r.stats).toMatchObject({ sessions: 4, hard: 1, long: 1, restDays: 3 });
  });

  it('tells a recovery week from a jump in load, and flags heart rate running high', () => {
    const easy = reviewPeriod(input({ acts: [act(1, '2026-09-29', { tss: 60 }), act(2, '2026-10-01', { tss: 70, type: 'recovery' }), act(3, '2026-10-03', { tss: 80 })], ctl: [62, 58] }));
    expect(easy.title).toBe('recovery');
    expect(easy.notes.find((n) => n.kind === 'mix')).toMatchObject({ hard: [] });
    const jump = reviewPeriod(input({ acts: [1, 2, 3, 4, 5, 6, 7].map((d) => act(d, `2026-10-0${Math.min(d, 4)}`.replace('2026-10-0', d <= 3 ? '2026-09-2' : '2026-10-0').slice(0, 10), { tss: 120, type: d % 2 ? 'threshold' : 'endurance', z: d === 3 || d === 5 ? 1.8 : null })), ctl: [60, 70], tsb: -32 }));
    expect(jump.title).toBe('spike');
    expect(jump.tone).toBe('warn');
    expect(jump.notes.find((n) => n.kind === 'hrHigh')).toMatchObject({ tone: 'warn' });
    expect(jump.notes.find((n) => n.kind === 'form')).toMatchObject({ tone: 'warn' });
  });

  it('judges a week under way by its pace, and says nothing about missing long rides until it ends', () => {
    // 320 TSS in three days is on course for ~750 against a usual 500
    const r = reviewPeriod(input({ days: 3, acts: [act(1, '2026-09-28', { tss: 160 }), act(2, '2026-09-30', { tss: 160 })], longStreak: 5 }));
    expect(r.partial).toBe(true);
    expect(r.stats.perWeek.tss).toBeCloseTo((320 * 7) / 3, 6);
    expect(r.title).toBe('big');
    expect(r.notes.some((n) => n.kind === 'noLong')).toBe(false);
    expect(reviewPeriod(input({ acts: [act(1, '2026-09-28')], longStreak: 5 })).notes.some((n) => n.kind === 'noLong')).toBe(true);
    expect(reviewPeriod(input({ acts: [] })).title).toBe('rest');
  });
});

describe('best window of any length', () => {
  it('matches the mean-max curve and finds where the effort was', () => {
    let r = 3;
    const p = Array.from({ length: 4000 }, (_, i) => {
      r = (r * 16807) % 2147483647;
      return Math.round(180 + (r / 2147483647) * 120 + (i >= 1500 && i < 1950 ? 160 : 0));
    });
    for (const d of [1, 5, 60, 450, 1200, 3999, 4000]) expect(bestWindow(p, d)!.value).toBeCloseTo(meanMax(p, [d])[0]!, 9);
    // the 7½ minutes at +160 W, found where they were
    const w = bestWindow(Uint16Array.from(p), 450)!;
    expect(w.start).toBe(1500);
    expect(bestWindow(p, 4001)).toBeNull();
    expect(bestWindow(p, 0)).toBeNull();
  });
});

describe('sleep against your normal', () => {
  // ninety nights: HRV around 60 ms and heart rate around 48 bpm, with a little night-to-night noise
  const night = (date: string, hrv: number, hr: number, asleep = 7.5 * 3600): SleepNight => ({
    date,
    source: 'eightsleep',
    bedStart: null,
    bedEnd: null,
    asleep,
    inBed: asleep + 1800,
    light: null,
    deep: null,
    rem: null,
    score: 80,
    quality: null,
    routine: null,
    hrv,
    hr,
    rr: 14,
    bedTemp: null,
    roomTemp: null,
    tnt: null,
    processing: false,
  });
  const start = parseISO('2026-01-01');
  const steady = Array.from({ length: 90 }, (_, i) => night(iso(addDays(start, i)), 60 * (1 + 0.06 * Math.sin(i * 2.3)), 48 + 1.5 * Math.cos(i * 1.7)));

  it('draws a normal range from the 60 days before each night, once there are enough of them', () => {
    const r = readings(steady, lnHrv);
    expect(r[5].normal).toBeNull();
    expect(r[89].normal!.n).toBe(60);
    expect(Math.exp(r[89].normal!.mean)).toBeGreaterThan(58);
    expect(Math.exp(r[89].normal!.mean)).toBeLessThan(62);
    // the rolling average covers the 7 nights to it
    const week = steady.slice(83, 90).map((n) => Math.log(n.hrv!));
    expect(r[89].rolling).toBeCloseTo(week.reduce((s, x) => s + x, 0) / 7, 10);
  });

  it('says to train as planned when the week is normal, and to keep it easy when HRV sinks or heart rate rises', () => {
    expect(readNight(steady)!.call).toBe('train');
    // a week with HRV down 20 %
    const tired = [...steady.slice(0, 83), ...steady.slice(83).map((n) => ({ ...n, hrv: n.hrv! * 0.8 }))];
    const r = readNight(tired)!;
    expect(r.call).toBe('easy');
    expect(r.hrv!.status).toBe('low');
    expect(r.hrv!.rollingVsNormal!).toBeLessThan(-0.15);
    // a week with heart rate up 5 bpm, HRV untouched
    const hot = [...steady.slice(0, 83), ...steady.slice(83).map((n) => ({ ...n, hr: n.hr! + 5 }))];
    expect(readNight(hot)!.hr!.status).toBe('high');
    expect(readNight(hot)!.call).toBe('easy');
    // too little history yet
    expect(readNight(steady.slice(0, 10))!.call).toBeNull();
    expect(readNight(steady, '2027-01-01')).toBeNull();
  });

  it('reads the night with the training behind it', () => {
    const tired = [...steady.slice(0, 83), ...steady.slice(83).map((n) => ({ ...n, hrv: n.hrv! * 0.8 }))];
    expect(sleepAdvice(readNight(tired)!, -28).title).toBe('Recovery is behind the training');
    expect(sleepAdvice(readNight(tired)!, 2).detail).toMatch(/something besides training/);
    expect(sleepAdvice(readNight(steady)!, 4).title).toBe('Ready to go');
    expect(sleepAdvice(readNight(steady)!, -25).title).toBe('Absorbing the load');
    // a short night says so
    const short = [...steady.slice(0, 89), { ...steady[89], asleep: 5 * 3600 }];
    expect(sleepAdvice(readNight(short)!, 0).detail).toMatch(/You slept 5 h 00, 2 h 30 less than usual/);
  });

  it('weighs the workout planned for today', () => {
    const tired = [...steady.slice(0, 83), ...steady.slice(83).map((n) => ({ ...n, hrv: n.hrv! * 0.8 }))];
    const hardDay = [
      { title: 'Pettit', plannedIf: 0.62 },
      { title: 'Mary Austin', plannedIf: 0.87 },
    ];
    expect(sleepAdvice(readNight(tired)!, 2, hardDay).detail).toMatch(/Today’s Mary Austin \(IF 0\.87\) is a hard one: swap it for an easier alternate, or ride endurance\.$/);
    expect(sleepAdvice(readNight(tired)!, 2, [{ title: 'Pettit', plannedIf: 0.62 }]).detail).toMatch(/Today’s Pettit is easy enough as planned\.$/);
    expect(sleepAdvice(readNight(steady)!, 4, hardDay).detail).toMatch(/On the plan: Mary Austin \(IF 0\.87\)\.$/);
    expect(sleepAdvice(readNight(steady)!, 4).detail).not.toMatch(/plan:/);
  });

  it('shows how each kind of training day lands in the night after it', () => {
    // hard days (150 TSS) every third day knock the next night's HRV down 15 % and heart rate up 3 bpm
    const loadOn = (d: string) => (differenceInCalendarDays(parseISO(d), start) % 3 === 0 ? 150 : 40);
    const nights = steady.map((n) => (loadOn(dayBefore(n.date)) === 150 ? { ...n, hrv: n.hrv! * 0.85, hr: n.hr! + 3 } : n));
    const rows = morningAfter(nights, loadOn);
    const hard = rows.find((r) => r.key === 'hard')!;
    const easy = rows.find((r) => r.key === 'easy')!;
    expect(hard.nights).toBe(30);
    expect(easy.nights).toBe(60);
    expect(hard.hrv!).toBeLessThan(easy.hrv! - 0.1);
    expect(hard.hr!).toBeGreaterThan(easy.hr! + 2);
    // no rest days: nothing to say about them
    expect(rows.find((r) => r.key === 'rest')!.hrv).toBeNull();
    // nights before the training history began don't count
    expect(morningAfter(nights, () => null).every((r) => r.nights === 0)).toBe(true);
  });
});

describe('fillForRace', async () => {
  const { fillForRace, computePmc } = await import('./pmc');
  const days = (n: number, free: (i: number) => boolean, planned = 0) => Array.from({ length: n }, (_, i) => ({ date: `d${i}`, planned, free: free(i) }));
  it('loads empty days just enough to arrive fresh, halved in race week', () => {
    const r = fillForRace({ ctl: 90, atl: 90, days: days(21, () => true) })!;
    expect(r.daily).toBeGreaterThan(40);
    expect(r.tsb / r.ctl).toBeCloseTo(0.12, 2);
    // the last week before the race is a taper, race day itself is left to the plan
    expect(r.load[18]).toBeCloseTo(r.daily / 2, 6);
    expect(r.load[5]).toBeCloseTo(r.daily, 6);
    expect(r.load[20]).toBe(0);
    // the same days, ridden through the PMC, agree
    const pts = computePmc(r.load.map((tss, i) => ({ date: `d${i}`, tss })), { startCtl: 90, startAtl: 90 });
    expect(pts[20].tsb).toBeCloseTo(r.tsb, 6);
    // and arriving that way keeps far more fitness than resting
    const rest = computePmc(days(21, () => true).map((d) => ({ date: d.date, tss: 0 })), { startCtl: 90, startAtl: 90 });
    expect(r.ctl).toBeGreaterThan(rest[20].ctl + 15);
  });
  it('adds nothing when the plan already leaves you short of fresh, and nothing without free days', () => {
    expect(fillForRace({ ctl: 60, atl: 100, days: days(5, (i) => i < 4, 150) })!.daily).toBe(0);
    expect(fillForRace({ ctl: 60, atl: 60, days: days(5, () => false) })).toBeNull();
  });
});
