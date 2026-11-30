import { describe, expect, it } from 'vitest';
import { capacitySeries, dailySeries, fitFitness, forecastRange, kernel, plannedBands, rideBands, rideEffect, type Bands, type Day } from './fitness-model';

/** The made-up rider ml/parity_fixture.py fits in Python, built by the same formula. */
function synthetic(n = 900): Day[] {
  return Array.from({ length: n }, (_, d) => {
    const wd = d % 7;
    if (wd === 1 || wd === 4) return { load: 0, bands: [0, 0, 0] as Bands, best20: null };
    const season = 1 + 0.4 * Math.sin((2 * Math.PI * d) / 365);
    const bands: Bands = [55 * season + (wd === 6 ? 60 : 0), (wd === 2 || wd === 5 ? 35 : 5) * season, wd === 3 ? 12 : 0];
    const best20 = wd === 2 || wd === 3 || wd === 5 || wd === 6 ? 260 + 25 * Math.sin((2 * Math.PI * (d - 40)) / 365) + (wd === 5 ? 12 : 0) + 0.02 * d : null;
    return { load: bands[0] + bands[1] + bands[2], bands, best20 };
  });
}

describe('the fitness model, against the research code', () => {
  it('fits a rider as the Python model does', () => {
    const days = synthetic();
    const fit = fitFitness(days, days.length)!;
    // ml/parity_fixture.py
    expect(fit.tauFitness).toBe(42);
    expect(fit.tauFatigue).toBe(15);
    const want = [0.062144, 0.050605, 0.012269, 0.008672, 0.020999, 0.070914];
    fit.slopes.forEach((v, i) => expect(v).toBeCloseTo(want[i], 5));
    expect(fit.level).toBeCloseTo(5.40421, 4);
    expect(fit.fortnight).toEqual([11, 4]);
    const cap = capacitySeries(days, fit);
    expect(cap[300].capacity).toBeCloseTo(290.972, 1);
    expect(cap[600].capacity).toBeCloseTo(299.187, 1);
    expect(cap[899].capacity).toBeCloseTo(312.022, 1);
  });

  it('needs enough history to fit', () => {
    expect(fitFitness(synthetic(80), 80)).toBeNull();
  });
});

describe('the pieces', () => {
  it('counts each day by the mornings after it', () => {
    const k = kernel([10, 0, 0], 10);
    expect(k[0]).toBe(0);
    expect(k[1]).toBeCloseTo(10 * Math.exp(-0.1), 9);
    expect(k[2]).toBeCloseTo(10 * Math.exp(-0.2), 9);
  });

  it('splits a ride by intensity, totalling what its normalized power says', () => {
    // an hour: 40 minutes at 70 % of threshold, 20 minutes at 100 %
    const power = [...new Array(2400).fill(210), ...new Array(1200).fill(300)];
    const b = rideBands(power, 300, 3600, 250);
    expect(b[0] + b[1] + b[2]).toBeCloseTo((3600 * (250 / 300) ** 2) / 36, 6);
    expect(b[1] / b[0]).toBeCloseTo((1200 * 1) / (2400 * 0.49), 6);
    expect(b[2]).toBe(0);
  });

  it('knows the threshold only from what came before', () => {
    const rides = [0, 10, 20].map((day, i) => ({ day, seconds: 3600, np: 250, power: null, best20: [280, 300, 320][i] }));
    const { ftp } = dailySeries(rides, 30);
    expect(ftp[0]).toBeCloseTo(0.95 * 280, 9); // nothing before the first: its own
    expect(ftp[10]).toBeCloseTo(0.95 * 280, 9); // not yet the 300 ridden that day
    expect(ftp[11]).toBeCloseTo(0.95 * 300, 9);
    expect(ftp[25]).toBeCloseTo(0.95 * 320, 9);
  });

  it('reads a planned workout by its intensity', () => {
    const b = plannedBands({ target: 'power', blocks: [{ kind: 'step', id: 'a', intent: 'active', duration: 1200, low: 0.65, high: 0.65 }, { kind: 'step', id: 'b', intent: 'active', duration: 600, low: 1.0, high: 1.0 }] }, 60, 0.8);
    expect(b[0] + b[1] + b[2]).toBeCloseTo(60, 9);
    expect(b[1] > b[0]).toBe(true);
    expect(plannedBands(null, 50, 0.6)).toEqual([50, 0, 0]);
  });

  it('says what a ride does: fitness that lasts, fatigue that clears', () => {
    const days = synthetic();
    const fit = fitFitness(days, days.length)!;
    const e = rideEffect(fit, [80, 40, 0], 300);
    expect(e.gain).toBeGreaterThan(0);
    expect(e.fatigue).toBeGreaterThanOrEqual(0);
    expect(e.halfLife).toBe(Math.round(42 * Math.LN2));
    // the fitness outlasts the fatigue
    expect(e.net[41]).toBeGreaterThan(0);
    expect(e.net[41]).toBeLessThan(e.gain);
  });

  it('gives a forecast its measured range, wider further out', () => {
    const near = forecastRange(300, 14);
    const far = forecastRange(300, 84);
    expect(near.lo).toBeLessThan(near.mid);
    expect(near.hi).toBeGreaterThan(near.mid);
    expect(far.hi80 - far.lo80).toBeGreaterThan(near.hi80 - near.lo80);
    expect(forecastRange(300, 0).mid).toBe(300);
    // centred on the path: the backtest's level offset isn't carried forward
    expect(far.mid).toBe(300);
  });
});
