/**
 * Fitness from riding, learned across riders and fitted to you (ml/ holds the research that chose
 * it, and how well it forecasts).
 *
 * Your 20-minute capacity on a day is modelled as
 *   log capacity = level + fitness - fatigue + how you showed it
 * - fitness: each ride's load, split by the intensity it was ridden at (below 90 % of threshold,
 *   90-120 %, above 120 %), added the morning after and fading with a time constant of four to six
 *   weeks; how much each band builds is learned across 424 GoldenCheetah OpenData riders, then
 *   fitted to you with that as the prior
 * - fatigue: the same load, fading within one or two weeks; it can only take power away
 * - how you showed it: a fortnight's best 20 minutes is only as high as its riding was hard, so
 *   the model knows how many days were ridden and how many were hard; capacity is read at the
 *   kind of fortnight you've ridden your best in
 * - level: set at an upper quantile of your recent days, so the line is your ceiling, not a
 *   typical day
 *
 * Pure functions on daily arrays: the server builds them from the database (server/fitness.ts).
 */
import { FITNESS_PRIOR } from './fitness-prior';
import { intensitySeries, workoutMetrics } from './workout';
import type { WorkoutStructure } from '../types';

export type Bands = [number, number, number];
export const BAND_NAMES = ['below 90 % of threshold', '90–120 % of threshold', 'above 120 % of threshold'] as const;

const bandOf = (x: number) => (x < 0.9 ? 0 : x < 1.2 ? 1 : 2);

/**
 * A ride's load by intensity: TSS ridden below 90 % of threshold, at 90–120 %, above 120 %. The
 * split comes from its second-by-second power; the total from its normalized power, as TSS is.
 */
export function rideBands(power: ArrayLike<number> | null, ftp: number, seconds: number, np: number | null): Bands {
  const out: Bands = [0, 0, 0];
  if (!(ftp > 0) || !(seconds > 0)) return out;
  if (power && power.length) {
    for (let i = 0; i < power.length; i++) {
      const x = (power[i] ?? 0) / ftp;
      if (x > 0) out[bandOf(x)] += (x * x) / 36;
    }
  }
  const sum = out[0] + out[1] + out[2];
  if (np && np > 0) {
    const tss = (seconds * (np / ftp) ** 2) / 36;
    if (sum > 0) return out.map((v) => (v * tss) / sum) as Bands;
    // no power stream: all of it where a steady ride at that normalized power would be
    const b = bandOf((np / ftp) * 0.85);
    out[b] = tss;
  }
  return out;
}

/** A planned workout's load by intensity, at the threshold it's prescribed against. */
export function plannedBands(structure: WorkoutStructure | null, tss: number | null, intensity: number | null): Bands {
  const out: Bands = [0, 0, 0];
  if (structure) {
    const xs = intensitySeries(structure);
    for (const x of xs) if (x > 0) out[bandOf(x)] += (x * x) / 36;
    const total = tss ?? workoutMetrics(structure).tss;
    const sum = out[0] + out[1] + out[2];
    if (sum > 0 && total) return out.map((v) => (v * total) / sum) as Bands;
  }
  if (tss) out[bandOf((intensity ?? 0.7) * 0.85)] = tss;
  return out;
}

export interface Day {
  load: number;
  bands: Bands;
  /** the day's best 20 minutes, if any ride had one */
  best20: number | null;
}

/** A ride for the daily series: its day (index from the first), load by band, and its best 20 minutes. */
export interface RideInput {
  day: number;
  seconds: number;
  np: number | null;
  /** second-by-second power, if there is a stream */
  power: ArrayLike<number> | null;
  best20: number;
}

/**
 * The daily series, as the model was trained on it: rides with a 20-minute best, their load by
 * intensity against the threshold that could have been known that morning — 95 % of the best 20
 * minutes of the 90 days before — and each day's best 20 minutes.
 */
export function dailySeries(rides: RideInput[], days: number): { days: Day[]; ftp: number[] } {
  const best = new Array<number>(days).fill(NaN);
  for (const r of rides) if (r.day >= 0 && r.day < days && r.best20 > 30 && r.best20 < 2500 && !(r.best20 <= best[r.day])) best[r.day] = r.best20;
  const ftp = new Array<number>(days).fill(NaN);
  const firstBest = best.find((v) => Number.isFinite(v));
  const q: [number, number][] = [];
  let last = NaN;
  for (let d = 0; d < days; d++) {
    while (q.length && q[0][0] < d - 90) q.shift();
    if (q.length) last = 0.95 * Math.max(...q.map((x) => x[1]));
    ftp[d] = Number.isFinite(last) ? last : (firstBest ?? 250) * 0.95;
    if (Number.isFinite(best[d])) q.push([d, best[d]]);
  }
  const out: Day[] = Array.from({ length: days }, (_, d) => ({ load: 0, bands: [0, 0, 0] as Bands, best20: Number.isFinite(best[d]) ? best[d] : null }));
  for (const r of rides) {
    if (r.day < 0 || r.day >= days || !(r.seconds > 0) || r.seconds > 16 * 3600) continue;
    const b = rideBands(r.power, ftp[r.day], r.seconds, r.np);
    const d = out[r.day];
    for (let k = 0; k < 3; k++) d.bands[k] += b[k];
    d.load += b[0] + b[1] + b[2];
  }
  // a bad power meter or a multi-day file isn't a 900-TSS day
  for (const d of out) {
    if (d.load > 600) {
      const f = 600 / d.load;
      d.bands = d.bands.map((v) => v * f) as Bands;
      d.load = 600;
    }
  }
  return { days: out, ftp };
}

/** Impulse response as of each morning: the sum over earlier days of load × e^(−age / τ). */
export function kernel(x: ArrayLike<number>, tau: number): Float64Array {
  const a = Math.exp(-1 / tau);
  const y = new Float64Array(x.length);
  for (let d = 1; d < x.length; d++) y[d] = a * (y[d - 1] + x[d - 1]);
  return y;
}

/** The best 20 minutes of the fortnight around each day, where at least two days had one. */
export function fortnightBest(days: Day[]): Float64Array {
  const out = new Float64Array(days.length).fill(NaN);
  for (let d = 0; d < days.length; d++) {
    let n = 0;
    let m = -Infinity;
    for (let k = Math.max(0, d - 7); k <= Math.min(days.length - 1, d + 7); k++) {
      const b = days[k].best20;
      if (b != null) {
        n++;
        if (b > m) m = b;
      }
    }
    if (n >= 2) out[d] = m;
  }
  return out;
}

/** Days ridden and hard days (25+ TSS at threshold or above) in the fortnight around each day. */
export function fortnightRiding(days: Day[]): { rode: Float64Array; hard: Float64Array } {
  const n = days.length;
  const rode = new Float64Array(n);
  const hard = new Float64Array(n);
  for (let d = 0; d < n; d++) {
    for (let k = Math.max(0, d - 7); k <= Math.min(n - 1, d + 7); k++) {
      if (days[k].load > 5) rode[d]++;
      if (days[k].bands[1] + days[k].bands[2] >= FITNESS_PRIOR.hardTss) hard[d]++;
    }
  }
  return { rode, hard };
}

export interface FitnessFit {
  tauFitness: number;
  tauFatigue: number;
  /** below 90 %, 90–120 %, above 120 % (per 1 000 TSS of fitness); fatigue (per 1 000 TSS, taken away); days ridden, hard days (per log(1 + days)) */
  slopes: number[];
  level: number;
  /** the fortnight capacity is read at: days ridden, hard days */
  fortnight: [number, number];
  /** days the fit learned from */
  n: number;
}

function design(days: Day[], tauFitness: number, tauFatigue: number) {
  const n = days.length;
  const f = [0, 1, 2].map((k) => kernel(days.map((d) => d.bands[k]), tauFitness));
  const g = kernel(days.map((d) => d.load), tauFatigue);
  return { f, g, n };
}

/** Weighted least squares for the slopes, shrunk toward the prior, and an intercept. */
function ridge(X: number[][], y: number[], w: number[], prior: readonly number[], lam: number, k: number) {
  const p = X[0].length;
  const W = w.reduce((s, v) => s + v, 0);
  const xm = new Array(p).fill(0);
  let ym = 0;
  for (let i = 0; i < y.length; i++) {
    for (let j = 0; j < p; j++) xm[j] += (w[i] * X[i][j]) / W;
    ym += (w[i] * y[i]) / W;
  }
  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const b = new Array(p).fill(0);
  for (let i = 0; i < y.length; i++) {
    const xc = X[i].map((v, j) => v - xm[j]);
    const yc = y[i] - ym;
    for (let r = 0; r < p; r++) {
      b[r] += w[i] * xc[r] * yc;
      for (let c = 0; c < p; c++) A[r][c] += w[i] * xc[r] * xc[c];
    }
  }
  const kk = k * W;
  for (let j = 0; j < p; j++) {
    A[j][j] += lam * W + kk;
    b[j] += kk * prior[j];
  }
  const beta = solve(A, b);
  const c = ym - xm.reduce((s, v, j) => s + v * beta[j], 0);
  let loss = 0;
  for (let i = 0; i < y.length; i++) {
    const r = y[i] - (c + X[i].reduce((s, v, j) => s + v * beta[j], 0));
    loss += w[i] * r * r;
  }
  return { beta, loss: loss / W };
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

function wquantile(x: number[], w: number[], q: number): number {
  const i = x.map((_, k) => k).sort((a, b) => x[a] - x[b]);
  const W = w.reduce((s, v) => s + v, 0);
  let c = 0;
  for (let k = 0; k < i.length; k++) {
    c += w[i[k]] / W;
    if (c >= q) return x[i[k]];
  }
  return x[i[i.length - 1]];
}

/**
 * Fit the model to the days before `origin` (an index: the morning to stand on — tomorrow, for
 * today's fit). Null when there's too little to go on: 20 fortnights with a best 20 minutes.
 */
export function fitFitness(days: Day[], origin: number): FitnessFit | null {
  const y = fortnightBest(days);
  const { rode, hard } = fortnightRiding(days);
  const idx: number[] = [];
  for (let d = 60; d < origin - 8; d++) if (Number.isFinite(y[d])) idx.push(d);
  if (idx.length < 20) return null;
  const w = idx.map((d) => Math.exp(-(origin - d) / FITNESS_PRIOR.slopeHalfLife));
  const wl = idx.map((d) => Math.exp(-(origin - d) / FITNESS_PRIOR.halfLife));
  const ly = idx.map((d) => Math.log(y[d]));
  let best: (FitnessFit & { loss: number }) | null = null;
  for (const f of FITNESS_PRIOR.fits) {
    const { f: fit, g } = design(days, f.tauFitness, f.tauFatigue);
    const X = idx.map((d) => [fit[0][d] / 1000, fit[1][d] / 1000, fit[2][d] / 1000, -g[d] / 1000, Math.log1p(rode[d]), Math.log1p(hard[d])]);
    const r = ridge(X, ly, w, f.slopes, 1e-3, FITNESS_PRIOR.strength);
    if (!best || r.loss < best.loss) {
      const res = X.map((x, i) => ly[i] - x.reduce((s, v, j) => s + v * r.beta[j], 0));
      best = { tauFitness: f.tauFitness, tauFatigue: f.tauFatigue, slopes: r.beta, level: wquantile(res, wl, FITNESS_PRIOR.q), fortnight: [8, 3], n: idx.length, loss: r.loss };
    }
  }
  if (!best) return null;
  // fatigue can only take power away
  best.slopes[3] = Math.max(0, best.slopes[3]);
  // the kind of fortnight you've ridden your best in: days ridden and hard days, typically
  const near: number[] = [];
  for (const d of idx) {
    if (d + 56 >= origin) continue;
    let m = -Infinity;
    for (let k = Math.max(0, d - 56); k <= Math.min(days.length - 1, d + 56); k++) if (days[k].best20 != null && days[k].best20! > m) m = days[k].best20!;
    if (y[d] >= 0.95 * m) near.push(d);
  }
  if (near.length >= 10) best.fortnight = [median(near.map((d) => rode[d])), median(near.map((d) => hard[d]))];
  else best.fortnight = [...FITNESS_PRIOR.defaultFortnight] as [number, number];
  const { loss: _loss, ...fit } = best;
  return fit;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export interface CapacityDay {
  /** 20-minute capacity, W */
  capacity: number;
  /** log contributions: fitness by band, fatigue (≤ 0), and the level with how it's read */
  parts: { fitness: Bands; fatigue: number; base: number };
}

/** Capacity every morning of the series (days may run past today, into a plan). */
export function capacitySeries(days: Day[], fit: FitnessFit): CapacityDay[] {
  const { f, g } = design(days, fit.tauFitness, fit.tauFatigue);
  const s = fit.slopes;
  const base = fit.level + s[4] * Math.log1p(fit.fortnight[0]) + s[5] * Math.log1p(fit.fortnight[1]);
  return days.map((_, d) => {
    const fitness: Bands = [(s[0] * f[0][d]) / 1000, (s[1] * f[1][d]) / 1000, (s[2] * f[2][d]) / 1000];
    const fatigue = (-s[3] * g[d]) / 1000;
    return { capacity: Math.exp(base + fitness[0] + fitness[1] + fitness[2] + fatigue), parts: { fitness, fatigue, base } };
  });
}

/**
 * What a ride does, in watts of 20-minute capacity at `capacity`: the fitness it adds the next
 * morning and how long that takes to halve, the fatigue it adds and how long that lasts, and its
 * net effect day by day after it.
 */
export function rideEffect(fit: FitnessFit, bands: Bands, capacity: number) {
  const s = fit.slopes;
  const gain = (s[0] * bands[0] + s[1] * bands[1] + s[2] * bands[2]) / 1000;
  const tired = (s[3] * (bands[0] + bands[1] + bands[2])) / 1000;
  const a1 = Math.exp(-1 / fit.tauFitness);
  const a2 = Math.exp(-1 / fit.tauFatigue);
  const net = Array.from({ length: 43 }, (_, k) => capacity * (Math.exp(gain * a1 ** (k + 1) - tired * a2 ** (k + 1)) - 1));
  return {
    /** W the next morning, from the fitness alone */
    gain: capacity * (Math.exp(gain * a1) - 1),
    /** W of fatigue the next morning */
    fatigue: capacity * (1 - Math.exp(-tired * a2)),
    /** days for the fitness to halve, and for the fatigue to */
    halfLife: Math.round(fit.tauFitness * Math.LN2),
    fatigueHalfLife: Math.round(fit.tauFatigue * Math.LN2),
    /** the net W each day after the ride, for six weeks */
    net,
    /** the gain's share by intensity */
    share: [0, 1, 2].map((k) => (gain > 0 ? (s[k] * bands[k]) / 1000 / gain : 0)) as Bands,
  };
}

/**
 * A forecast's honest range on day `h` ahead: the model's spread over riders it didn't learn from,
 * in fortnights they rode near their best (log(actual / forecast) quantiles), interpolated by
 * horizon (7 to 28 days: nothing is forecast further). It's measured for the forecast as the app
 * makes it, today's FTP carried forward by the model's change, and centred on that path: the median
 * miss is a level offset (about +3 % at every horizon, not a drift), so what carries forward is the
 * spread around it, not the offset.
 */
export function forecastRange(capacity: number, h: number) {
  const hs = Object.keys(FITNESS_PRIOR.errors).map(Number).sort((a, b) => a - b);
  const at = (q: '0.1' | '0.25' | '0.5' | '0.75' | '0.9') => {
    const pts: [number, number][] = [[0, 0], ...hs.map((x) => [x, FITNESS_PRIOR.errors[String(x) as keyof typeof FITNESS_PRIOR.errors][q] - FITNESS_PRIOR.errors[String(x) as keyof typeof FITNESS_PRIOR.errors]['0.5']] as [number, number])];
    if (h <= 0) return 0;
    for (let i = 1; i < pts.length; i++) if (h <= pts[i][0]) return pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * (h - pts[i - 1][0])) / (pts[i][0] - pts[i - 1][0]);
    return pts[pts.length - 1][1];
  };
  return { mid: capacity, lo: capacity * Math.exp(at('0.25')), hi: capacity * Math.exp(at('0.75')), lo80: capacity * Math.exp(at('0.1')), hi80: capacity * Math.exp(at('0.9')) };
}
