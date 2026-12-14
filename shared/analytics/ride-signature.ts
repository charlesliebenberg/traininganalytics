/**
 * The ride-signature model (ml/ride_signature.py): gradient-boosted trees, learned from 424 riders'
 * rides, that forecast the best 20 minutes you'd ride in a hard fortnight one to four weeks ahead.
 * Besides each ride's load and the fitness model's own forecast, it reads what each ride showed:
 * its power curve (best 5 s to 60 min) and NP, and its heart rate — during the best efforts, at
 * its hardest, per watt (efficiency factor) and over long rides (decoupling).
 *
 * Everything here mirrors the Python it was trained with, feature by feature (checked against
 * server/ride-signature.fixture.json): the trees only mean something on exactly those inputs.
 */
import { bestWindow } from './series';

/** A ride with power, as the model reads it. Heart-rate fields are absent when it wasn't recorded. */
export interface SignatureRide {
  /** day index in the series */
  day: number;
  /** moving time, s */
  seconds: number;
  np: number | null;
  /** average heart rate */
  hr: number | null;
  /** aerobic decoupling, % */
  dec: number | null;
  /** best power (W) over 5 s, 1, 5, 10, 20 and 60 minutes */
  best: Partial<Record<5 | 60 | 300 | 600 | 1200 | 3600, number | null>>;
  /** best average heart rate over 1, 5 and 20 minutes */
  hrPeak: Partial<Record<60 | 300 | 1200, number | null>>;
  /** average heart rate during the best 5, 10 and 20 minutes of power */
  hrAt: Partial<Record<300 | 600 | 1200, number | null>>;
}

/** The daily series the fitness model runs on (shared/analytics/fitness-model.ts). */
export interface SignatureDays {
  /** TSS by day, ahead as planned */
  load: ArrayLike<number>;
  /** TSS below 90 %, at 90-120 % and above 120 % of threshold */
  bands: ArrayLike<readonly number[]>;
  /** the day's best 20 minutes, or null */
  best20: ArrayLike<number | null>;
  /** the threshold that could be known each morning */
  ftp: ArrayLike<number>;
}

export interface SignatureModel {
  features: string[];
  /** what the trees' output multiplies: the last six weeks' best 20 minutes */
  base: 'b6';
  rounds: number;
  seeds: number;
  riders: number;
  /** off by, on average (% of the actual), at 7, 14, 21 and 28 days, near-best fortnights */
  error: Record<'me' | 'others', Record<'trees' | 'shipped' | 'both', number[]>>;
  /** share of what the trees lean on, % */
  families: Record<'load' | 'curve' | 'heart', number>;
  trees: { f: number[]; t: number[]; m: number[]; dl: number[]; l: number[]; r: number[]; v: number[] }[];
}

/** The average heart rate during the best `d` seconds of power (1 Hz), when it was recorded for most of them. */
export function hrDuringBest(power: ArrayLike<number>, hr: ArrayLike<number | null | undefined>, d: number): number | null {
  const w = bestWindow(power, d);
  if (!w) return null;
  let sum = 0;
  let k = 0;
  for (let i = w.start; i < w.start + d && i < hr.length; i++) {
    const h = hr[i];
    if (h != null && h > 0) [sum, k] = [sum + h, k + 1];
  }
  return k >= d * 0.8 ? Math.round((sum / k) * 10) / 10 : null;
}

const MMP = [5, 60, 300, 600, 1200, 3600] as const;
const HRP = [60, 300, 1200] as const;
const HRA = [300, 600, 1200] as const;

/** What each day's rides showed, beyond their load. */
export interface SignatureSeries {
  n: number;
  mmp: Record<(typeof MMP)[number], Float64Array>;
  /** the day's highest NP: rides of 20+ minutes, of 60+ */
  np20: Float64Array;
  np60: Float64Array;
  hrPeak: Record<(typeof HRP)[number], Float64Array>;
  /** heart rate during the day's best power (from the ride that rode it) */
  hrAt: Record<(typeof HRA)[number], Float64Array>;
  /** rides of 30+ minutes with power and heart rate: day, NP / HR, NP, decoupling, seconds */
  rides: [number, number, number, number, number][];
}

const nanArr = (n: number) => new Float64Array(n).fill(NaN);
const ok = (v: number | null | undefined): v is number => v != null && Number.isFinite(v) && v !== 0;

/** Day by day, what the rides showed (ml/ride_signature.py: signature). Rides in the order they were ridden. */
export function signatureSeries(rides: SignatureRide[], n: number): SignatureSeries {
  const s: SignatureSeries = {
    n,
    mmp: { 5: nanArr(n), 60: nanArr(n), 300: nanArr(n), 600: nanArr(n), 1200: nanArr(n), 3600: nanArr(n) },
    np20: nanArr(n),
    np60: nanArr(n),
    hrPeak: { 60: nanArr(n), 300: nanArr(n), 1200: nanArr(n) },
    hrAt: { 300: nanArr(n), 600: nanArr(n), 1200: nanArr(n) },
    rides: [],
  };
  for (const r of rides) {
    const d = r.day;
    // the model reads rides long enough for a 20-minute best
    if (!(d >= 0 && d < n) || !ok(r.best[1200])) continue;
    for (const dur of MMP) {
      const v = r.best[dur];
      if (ok(v) && v > 30 && v < 2500 && !(v <= s.mmp[dur][d])) {
        s.mmp[dur][d] = v;
        if (dur === 300 || dur === 600 || dur === 1200) {
          const h = r.hrAt[dur];
          s.hrAt[dur][d] = ok(h) && h > 60 && h < 230 ? h : NaN;
        }
      }
    }
    for (const dur of HRP) {
      const h = r.hrPeak[dur];
      if (ok(h) && h > 60 && h < 230 && !(h <= s.hrPeak[dur][d])) s.hrPeak[dur][d] = h;
    }
    const t = r.seconds || 0;
    const np = r.np;
    if (ok(np) && np > 30 && np < 800) {
      if (t >= 1200 && !(np <= s.np20[d])) s.np20[d] = np;
      if (t >= 3600 && !(np <= s.np60[d])) s.np60[d] = np;
      if (ok(r.hr) && r.hr > 70 && r.hr < 210 && t >= 1800) {
        const dec = r.dec != null && r.dec > -30 && r.dec < 60 ? r.dec : NaN;
        s.rides.push([d, np / r.hr, np, dec, t]);
      }
    }
  }
  return s;
}

/** The highest finite value of a[lo, hi), NaN if none. */
function nanmax(a: ArrayLike<number>, lo: number, hi: number): number {
  let m = NaN;
  for (let i = Math.max(0, lo); i < Math.min(hi, a.length); i++) if (Number.isFinite(a[i]) && !(a[i] <= m)) m = a[i];
  return m;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
}

/** Exponentially weighted load, as Python's lfilter([1/t], [1, -(1 - 1/t)]) has it: today's counts. */
function ema(x: ArrayLike<number>, t: number): Float64Array {
  const y = new Float64Array(x.length);
  let prev = 0;
  for (let d = 0; d < x.length; d++) y[d] = prev = x[d] / t + (1 - 1 / t) * prev;
  return y;
}

/** What the features read off the daily series, worked out once per series. */
export interface Prepared {
  days: SignatureDays;
  b20: Float64Array;
  load: Float64Array;
  groups: [Float64Array, Float64Array, Float64Array];
  ema: Record<7 | 42 | 90 | 365, Float64Array>;
  groupEma: [Float64Array, Float64Array, Float64Array];
}

export function prepare(days: SignatureDays): Prepared {
  const n = days.load.length;
  const b20 = new Float64Array(n);
  const load = new Float64Array(n);
  const groups: [Float64Array, Float64Array, Float64Array] = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  for (let d = 0; d < n; d++) {
    const b = days.best20[d];
    b20[d] = b != null && Number.isFinite(b) ? b : NaN;
    load[d] = days.load[d];
    for (let k = 0; k < 3; k++) groups[k][d] = days.bands[d][k];
  }
  return {
    days,
    b20,
    load,
    groups,
    ema: { 7: ema(load, 7), 42: ema(load, 42), 90: ema(load, 90), 365: ema(load, 365) },
    groupEma: [ema(groups[0], 42), ema(groups[1], 42), ema(groups[2], 42)],
  };
}

/** The last six weeks' best 20 minutes the morning of day o. */
export const best6 = (p: Prepared, o: number) => nanmax(p.b20, o - 42, o);

/** The best 20 minutes of the 28 days before (else 90): what's recent. */
function recent(p: Prepared, o: number) {
  for (const span of [28, 90]) {
    const v = nanmax(p.b20, o - span, o);
    if (Number.isFinite(v)) return v;
  }
  return NaN;
}

/** The six-week best, or failing one, the recent best: what the trees' forecast multiplies. */
export function anchor(p: Prepared, o: number): number {
  const b = best6(p, o);
  return Number.isFinite(b) ? b : recent(p, o);
}

/**
 * Every feature the trees know, the morning of day `o` for `h` days ahead, by name: load, recent
 * bests and the fitness model's change (ml/backtest.py: gbm_features; ml/four_weeks.py: features),
 * then the rides' signature (ml/ride_signature.py: sig_features). `capNow` and `capThen` are the
 * fitness model's capacity on the mornings of day o and day o + h.
 */
export function signatureFeatures(p: Prepared, s: SignatureSeries, o: number, h: number, capNow: number | null, capThen: number | null): Record<string, number> {
  const b20 = p.b20;
  const f: Record<string, number> = {};
  const r = recent(p, o);
  const mx = (span: number) => nanmax(b20, o - span, o);
  let since = NaN;
  {
    const lo = Math.max(0, o - 365);
    const top = nanmax(b20, lo, o);
    if (Number.isFinite(top)) {
      let last = -1;
      for (let i = lo; i < o; i++) if (b20[i] >= 0.98 * top) last = i;
      since = o - last;
    }
  }
  const end = Math.min(o + h, p.load.length);
  let fut = 0;
  const g = [0, 0, 0];
  for (let i = o; i < end; i++) {
    fut += p.load[i];
    for (let k = 0; k < 3; k++) g[k] += p.groups[k][i];
  }
  const tot = Math.max(1e-6, g[0] + g[1] + g[2]);
  let rode28 = 0;
  for (let i = Math.max(0, o - 28); i < o; i++) if (Number.isFinite(b20[i])) rode28++;
  Object.assign(f, {
    h,
    log_recent: Math.log(r),
    log_r90: Math.log(Number.isFinite(mx(90)) ? mx(90) : r),
    log_r365: Math.log(Number.isFinite(mx(365)) ? mx(365) : r),
    days_ride28: rode28,
    ctl7: p.ema[7][o - 1],
    ctl42: p.ema[42][o - 1],
    ctl90: p.ema[90][o - 1],
    ctl365: p.ema[365][o - 1],
    lo42: p.groupEma[0][o - 1],
    mid42: p.groupEma[1][o - 1],
    hi42: p.groupEma[2][o - 1],
    fut_mean: end > o ? fut / (end - o) : NaN,
    fut_lo: g[0] / tot,
    fut_mid: g[1] / tot,
    fut_hi: g[2] / tot,
    ctl42_t: p.ema[42][o + h - 1],
    ctl7_t: p.ema[7][o + h - 1],
    ctl90_t: p.ema[90][o + h - 1],
    since_best: since,
  });
  const b6 = best6(p, o);
  let decayed = NaN;
  for (let i = Math.max(0, o - 182); i < o; i++) {
    if (!Number.isFinite(b20[i])) continue;
    const v = b20[i] * 0.99 ** ((o - i) / 7);
    if (!(v <= decayed)) decayed = v;
  }
  f.log_best6 = Number.isFinite(b6) ? Math.log(b6) : NaN;
  f.log_decayed = Number.isFinite(decayed) ? Math.log(decayed) : NaN;
  f.model_change = capNow && capThen ? Math.log(capThen / capNow) : 0;
  f.model_gap = capNow && Number.isFinite(b6) && b6 > 0 ? Math.log(capNow / b6) : 0;

  // ---- the rides' signature, scaled to the six-week best ----
  const a = anchor(p, o);
  const lb = Number.isFinite(a) && a > 0 ? Math.log(a) : NaN;
  const rel = (v: number) => (Number.isFinite(v) && v > 0 && Number.isFinite(lb) ? Math.log(v) - lb : NaN);
  for (const dur of [5, 60, 300, 1200, 3600] as const) for (const w of [14, 42, 90]) f[`c${dur}_${w}`] = rel(nanmax(s.mmp[dur], o - w, o));
  f.np60_14 = rel(nanmax(s.np60, o - 14, o));
  f.np60_42 = rel(nanmax(s.np60, o - 42, o));
  f.np20_42 = rel(nanmax(s.np20, o - 42, o));
  let hard = 0;
  for (let i = Math.max(0, o - 42); i < Math.min(o, s.n); i++) if (s.mmp[1200][i] >= 0.9 * a) hard++;
  f.hard42 = Number.isFinite(a) ? hard : NaN;

  // heart rate, as a share of the year's highest 1-minute heart rate
  const top = nanmax(s.hrPeak[60], o - 365, o);
  const share = (v: number) => (Number.isFinite(v) && Number.isFinite(top) && top > 0 ? v / top : NaN);
  const hrAt = (dur: 300 | 600 | 1200, w: number) => {
    const lo = Math.max(0, o - w);
    let at = -1;
    let m = NaN;
    for (let i = lo; i < Math.min(o, s.n); i++) if (Number.isFinite(s.mmp[dur][i]) && !(s.mmp[dur][i] <= m)) [m, at] = [s.mmp[dur][i], i];
    return at < 0 ? NaN : share(s.hrAt[dur][at]);
  };
  f.hr_at20 = hrAt(1200, 42);
  f.hr_at5 = hrAt(300, 42);
  f.hr_at20_14 = hrAt(1200, 14);
  f.hrp20 = share(nanmax(s.hrPeak[1200], o - 42, o));
  f.hrp5 = share(nanmax(s.hrPeak[300], o - 42, o));
  // the most power per heart rate at a best 10 or 20 minutes: a sub-maximal best still says something
  const wPerHr = (dur: 600 | 1200, w: number) => {
    let m = NaN;
    for (let i = Math.max(0, o - w); i < Math.min(o, s.n); i++) {
      const pw = s.mmp[dur][i];
      const hh = s.hrAt[dur][i];
      if (Number.isFinite(pw) && Number.isFinite(hh) && Number.isFinite(top) && Number.isFinite(a)) {
        const v = Math.log(pw / a) - Math.log(hh / top);
        if (!(v <= m)) m = v;
      }
    }
    return m;
  };
  f.w_per_hr20 = wPerHr(1200, 42);
  // efficiency factor against the rider's own intensity: log EF = a + b * (NP / threshold), over the year
  f.ef14 = f.ef42 = f.ef_slope = NaN;
  const yr = s.rides.filter((x) => x[0] >= o - 365 && x[0] < o);
  if (yr.length >= 15) {
    const xs = yr.map((x) => x[2] / p.days.ftp[x[0]]);
    const ys = yr.map((x) => Math.log(x[1]));
    const good = xs.map((x, i) => Number.isFinite(x) && Number.isFinite(ys[i]));
    const gx = xs.filter((_, i) => good[i]);
    const gy = ys.filter((_, i) => good[i]);
    if (gx.length >= 15 && Math.max(...gx) - Math.min(...gx) > 0.05) {
      const xm = gx.reduce((u, v) => u + v, 0) / gx.length;
      const ym = gy.reduce((u, v) => u + v, 0) / gy.length;
      let sxy = 0;
      let sxx = 0;
      for (let i = 0; i < gx.length; i++) {
        sxy += (gx[i] - xm) * (gy[i] - ym);
        sxx += (gx[i] - xm) ** 2;
      }
      const slope = sxy / sxx;
      const icpt = ym - slope * xm;
      f.ef_slope = slope;
      for (const [w, key] of [
        [14, 'ef14'],
        [42, 'ef42'],
      ] as const) {
        const res = yr.flatMap((x, i) => (good[i] && x[0] >= o - w ? [ys[i] - (icpt + slope * xs[i])] : []));
        if (res.length >= 2) f[key] = median(res);
      }
    }
  }
  const dd = s.rides.filter((x) => x[0] >= o - 42 && x[0] < o && x[4] >= 4500 && Number.isFinite(x[3])).map((x) => x[3]);
  f.dec42 = dd.length >= 2 ? median(dd) : NaN;
  let rode = 0;
  for (let i = Math.max(0, o - 42); i < Math.min(o, s.n); i++) if (Number.isFinite(s.mmp[1200][i])) rode++;
  const withHr = new Set(s.rides.filter((x) => x[0] >= o - 42 && x[0] < o).map((x) => x[0])).size;
  f.hr_share = rode ? withHr / rode : NaN;

  // ten minutes: an interval session's best work (5 × 10 minutes at threshold shows here, not in its best 20 minutes, which
  // take in the recoveries), and the heart rate it took
  f.c600_14 = rel(nanmax(s.mmp[600], o - 14, o));
  f.c600_42 = rel(nanmax(s.mmp[600], o - 42, o));
  f.hr_at10 = hrAt(600, 42);
  f.w_per_hr10 = wPerHr(600, 42);
  f.w_per_hr10_14 = wPerHr(600, 14);
  f.w_per_hr20_14 = wPerHr(1200, 14);
  return f;
}

/** The trees' output for one set of features (LightGBM's own rules for missing values). */
export function predictTrees(model: SignatureModel, x: ArrayLike<number>): number {
  let out = 0;
  for (const t of model.trees) {
    if (!t.f.length) {
      out += t.v[0];
      continue;
    }
    let i = 0;
    for (;;) {
      let v = x[t.f[i]];
      // a feature the trees never saw missing reads as zero
      if (Number.isNaN(v) && t.m[i] !== 2) v = 0;
      const left = (t.m[i] === 1 && Math.abs(v) <= 1e-35) || (t.m[i] === 2 && Number.isNaN(v)) ? t.dl[i] === 1 : v <= t.t[i];
      const next = left ? t.l[i] : t.r[i];
      if (next < 0) {
        out += t.v[~next];
        break;
      }
      i = next;
    }
  }
  return out;
}

/** The best 20 minutes the model expects in a hard fortnight around day o + h, from the morning of day o. */
export function signatureForecast(model: SignatureModel, p: Prepared, s: SignatureSeries, o: number, h: number, capNow: number | null, capThen: number | null) {
  const a = anchor(p, o);
  if (!Number.isFinite(a) || a <= 0) return null;
  const f = signatureFeatures(p, s, o, h, capNow, capThen);
  const x = model.features.map((k) => f[k] ?? NaN);
  const raw = predictTrees(model, x);
  return { value: a * Math.exp(raw), anchor: a, raw, features: f };
}
