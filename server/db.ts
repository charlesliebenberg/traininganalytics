import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { config } from './config';
import type { SessionType } from '../shared/analytics/session';
import type {
  Activity,
  ActivityCurves,
  PlannedWorkout,
  Preferences,
  RaceEvent,
  SeasonPlan,
  SleepNight,
  Streams,
  Thresholds,
  WorkoutTemplate,
} from '../shared/types';

// node:sqlite is stable enough for our needs; silence its experimental warning.
const origEmit = process.emitWarning;
process.emitWarning = ((w: string | Error, ...rest: unknown[]) => {
  if (String(typeof w === 'string' ? w : w.message).includes('SQLite')) return;
  return (origEmit as (...a: unknown[]) => void)(w, ...rest);
}) as typeof process.emitWarning;
const { DatabaseSync } = await import('node:sqlite');

mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(process.env.DB_PATH ?? join(config.dataDir, 'training.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS family (rev INTEGER PRIMARY KEY, data TEXT NOT NULL, saved_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS family_files (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, added_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS thresholds (date TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connections (
  provider TEXT PRIMARY KEY,
  access_token TEXT, refresh_token TEXT, expires_at INTEGER,
  athlete_id TEXT, athlete_name TEXT, scope TEXT,
  last_sync_at TEXT, last_error TEXT, cursor TEXT, webhook_id TEXT
);
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL, external_id TEXT, name TEXT NOT NULL, sport TEXT NOT NULL,
  start_time TEXT NOT NULL, local_date TEXT NOT NULL,
  elapsed_time INTEGER NOT NULL DEFAULT 0, moving_time INTEGER NOT NULL DEFAULT 0,
  distance REAL, elevation_gain REAL, avg_power REAL, max_power REAL, np REAL, intensity REAL,
  tss REAL, tss_method TEXT NOT NULL DEFAULT 'none', tss_override REAL, vi REAL, ef REAL, decoupling REAL,
  work REAL, calories REAL, avg_hr REAL, max_hr REAL, avg_cadence REAL, avg_speed REAL, max_speed REAL,
  trimp REAL, avg_temp REAL, wbal_min REAL,
  has_power INTEGER NOT NULL DEFAULT 0, has_hr INTEGER NOT NULL DEFAULT 0, has_gps INTEGER NOT NULL DEFAULT 0,
  trainer INTEGER NOT NULL DEFAULT 0, commute INTEGER NOT NULL DEFAULT 0,
  polyline TEXT, description TEXT, rpe INTEGER, feel INTEGER, device TEXT,
  detailed INTEGER NOT NULL DEFAULT 0, ftp_used REAL,
  zones TEXT, best_efforts TEXT, laps TEXT, curves TEXT, planned_id INTEGER,
  summary TEXT, session TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_activities_date ON activities(local_date);
CREATE INDEX IF NOT EXISTS idx_activities_start ON activities(start_time);
CREATE TABLE IF NOT EXISTS streams (activity_id INTEGER PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS planned_workouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL, sport TEXT NOT NULL, title TEXT NOT NULL, description TEXT, structure TEXT,
  planned_duration INTEGER, planned_distance REAL, planned_tss REAL, planned_if REAL,
  activity_id INTEGER, source TEXT NOT NULL DEFAULT 'manual', external_id TEXT, sort_order INTEGER NOT NULL DEFAULT 0,
  plan_id INTEGER,
  UNIQUE(source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_planned_date ON planned_workouts(date);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, name TEXT NOT NULL, sport TEXT NOT NULL,
  priority TEXT NOT NULL, description TEXT, target_ctl REAL
);
CREATE TABLE IF NOT EXISTS workout_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sport TEXT NOT NULL, category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', structure TEXT NOT NULL, builtin_key TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS season_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, config TEXT NOT NULL, weeks TEXT NOT NULL,
  event_id INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sync_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, kind TEXT NOT NULL, external_id TEXT NOT NULL,
  payload TEXT, attempts INTEGER NOT NULL DEFAULT 0, not_before INTEGER NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 0,
  sort_key INTEGER NOT NULL DEFAULT 0,
  UNIQUE(provider, kind, external_id)
);
CREATE TABLE IF NOT EXISTS threshold_estimates (
  sport TEXT NOT NULL, date TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (sport, date)
);
CREATE TABLE IF NOT EXISTS sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')), provider TEXT, level TEXT NOT NULL, message TEXT NOT NULL
);
-- steady stretches (output and the heart rate it settled at) per activity, from streams on first use (see windows.ts)
DROP TABLE IF EXISTS hr_power;
CREATE TABLE IF NOT EXISTS steady_windows (activity_id INTEGER PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE, data TEXT NOT NULL);
-- nights from a sleep tracker, one per day woken up (see providers/eightsleep.ts); data: the night as the tracker sent it
CREATE TABLE IF NOT EXISTS sleep (
  date TEXT PRIMARY KEY, source TEXT NOT NULL, bed_start TEXT, bed_end TEXT,
  asleep INTEGER, in_bed INTEGER, light INTEGER, deep INTEGER, rem INTEGER,
  score REAL, quality REAL, routine REAL, hrv REAL, hr REAL, rr REAL, bed_temp REAL, room_temp REAL, tnt INTEGER,
  processing INTEGER NOT NULL DEFAULT 0, data TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- TrainerRoad's library workouts as planned (see providers/trainerroad.ts): details and intervals, kept as they rarely change
CREATE TABLE IF NOT EXISTS trainerroad_workouts (id TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT (datetime('now')));
-- what else TrainerRoad keeps about the athlete, as it gives it: FTP history, AI FTP Detection, progression levels, plan… (one row each)
CREATE TABLE IF NOT EXISTS trainerroad_data (key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT (datetime('now')));
-- rides as TrainerRoad recorded them, and the athlete's answer to its post-ride survey
CREATE TABLE IF NOT EXISTS trainerroad_rides (id TEXT PRIMARY KEY, started TEXT, data TEXT NOT NULL, survey TEXT, fetched_at TEXT NOT NULL DEFAULT (datetime('now')));
`);

// columns added since the table was first created
{
  const cols = new Set((db.prepare('PRAGMA table_info(activities)').all() as { name: string }[]).map((c) => c.name));
  // what the session was and how it went (session.ts), computed with the other metrics
  if (!cols.has('session')) db.exec('ALTER TABLE activities ADD COLUMN session TEXT');
}
{
  const cols = new Set((db.prepare('PRAGMA table_info(events)').all() as { name: string }[]).map((c) => c.name));
  // races from a plan kept elsewhere (TrainerRoad), kept in step with it
  if (!cols.has('source')) db.exec("ALTER TABLE events ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'");
  if (!cols.has('external_id')) db.exec('ALTER TABLE events ADD COLUMN external_id TEXT');
}

// Repair: thresholds imported from a Strava profile used to be stored with the 1970 placeholder date.
{
  const bad = db.prepare("SELECT date, data FROM thresholds WHERE date < '1990-01-01'").all() as { date: string; data: string }[];
  if (bad.length) {
    const first = (db.prepare('SELECT MIN(local_date) AS d FROM activities').get() as { d: string | null }).d ?? new Date().toISOString().slice(0, 10);
    for (const r of bad) {
      db.prepare('DELETE FROM thresholds WHERE date = ?').run(r.date);
      db.prepare('INSERT INTO thresholds(date, data) VALUES(?, ?) ON CONFLICT(date) DO NOTHING').run(first, r.data);
    }
  }
}

type Row = Record<string, any>;

export const q = {
  all: <T = Row>(sql: string, ...params: any[]): T[] => db.prepare(sql).all(...params) as T[],
  get: <T = Row>(sql: string, ...params: any[]): T | undefined => db.prepare(sql).get(...params) as T | undefined,
  run: (sql: string, ...params: any[]) => db.prepare(sql).run(...params),
};

export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const json = <T>(v: unknown): T | null => (v == null ? null : (JSON.parse(String(v)) as T));

// ---------- preferences ----------
export const DEFAULT_PREFERENCES: Preferences = {
  units: 'metric',
  ctlDays: 42,
  atlDays: 7,
  weekStart: 1,
  athleteName: 'Athlete',
  crankLength: 172.5,
  autoThresholds: { ride: true, run: true, swim: true, hr: true },
};

let prefCache: Preferences | null = null;
export function getPreferences(): Preferences {
  if (!prefCache) {
    const row = q.get('SELECT value FROM settings WHERE key = ?', 'preferences');
    const saved = row ? JSON.parse(row.value) : {};
    prefCache = { ...DEFAULT_PREFERENCES, ...saved, autoThresholds: { ...DEFAULT_PREFERENCES.autoThresholds, ...(saved.autoThresholds ?? {}) } };
  }
  return prefCache!;
}

export function setPreferences(p: Partial<Preferences>): Preferences {
  if (p.timezone !== undefined && !validTimezone(p.timezone)) {
    p = { ...p };
    delete p.timezone;
  }
  const next = { ...getPreferences(), ...p };
  prefCache = null;
  q.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'preferences', JSON.stringify(next));
  applyTimezone(next.timezone);
  return next;
}

const validTimezone = (tz: unknown): tz is string => {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/**
 * Run the server's local dates in the athlete's time zone: "today", week boundaries and the
 * dates of imported files. On a UTC host an Australian morning is still yesterday, so the
 * pages computed here and the ones computed in the browser would disagree until midday.
 */
export function applyTimezone(tz: string | undefined) {
  if (validTimezone(tz) && process.env.TZ !== tz) process.env.TZ = tz;
}

/** The zone of the athlete's latest Strava activity: "(GMT+10:00) Australia/Sydney" → "Australia/Sydney". */
export function stravaTimezone(): string | undefined {
  const raw =
    getSetting<string>('strava_timezone') ??
    (q.get(`SELECT json_extract(summary, '$.timezone') AS tz FROM activities WHERE summary IS NOT NULL AND json_extract(summary, '$.timezone') IS NOT NULL ORDER BY start_time DESC LIMIT 1`)?.tz as string | undefined);
  const tz = raw?.replace(/^\(.*?\)\s*/, '');
  return validTimezone(tz) ? tz : undefined;
}

/** The athlete's time zone: what their browser reports, else where they last rode. */
export const athleteTimezone = () => getPreferences().timezone ?? stravaTimezone();

export function getSetting<T>(key: string): T | null {
  const row = q.get('SELECT value FROM settings WHERE key = ?', key);
  return row ? (JSON.parse(row.value) as T) : null;
}
export function setSetting(key: string, value: unknown) {
  q.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}

// ---------- thresholds ----------
export const DEFAULT_THRESHOLDS: Thresholds = {
  date: '1970-01-01',
  ftp: 250,
  wPrime: 20000,
  lthr: 165,
  runLthr: 170,
  maxHr: 190,
  restHr: 50,
  runThresholdSpeed: 1000 / 270, // 4:30 /km
  swimCss: 100 / 105, // 1:45 /100m
  weight: 72,
};

let thresholdCache: Thresholds[] | null = null;

export function listThresholds(): Thresholds[] {
  if (!thresholdCache) {
    thresholdCache = q
      .all('SELECT date, data FROM thresholds ORDER BY date')
      .map((r) => ({ ...DEFAULT_THRESHOLDS, ...JSON.parse(r.data), date: r.date }));
  }
  return thresholdCache;
}

/** Daily rolling estimates per sport, sorted by date (loaded from threshold_estimates). */
type EstimateRow = { date: string; threshold: number; wPrime: number; cp?: number; lthr?: number | null; runLthr?: number | null; maxHr?: number | null };
let estimateCache: Record<string, EstimateRow[]> | null = null;

export function estimatesFor(sport: string): EstimateRow[] {
  if (!estimateCache) {
    estimateCache = {};
    for (const r of q.all('SELECT sport, date, data FROM threshold_estimates ORDER BY date')) {
      const d = JSON.parse(r.data);
      (estimateCache[r.sport] ??= []).push({ date: r.date, threshold: d.threshold, wPrime: d.wPrime, cp: d.cp, lthr: d.lthr, runLthr: d.runLthr, maxHr: d.maxHr });
    }
  }
  return estimateCache[sport] ?? [];
}
export const resetEstimateCache = () => (estimateCache = null);

const STALE_DAYS = 56;
const COVER_DAYS = 182;

/**
 * The estimate in effect on `date`: the latest one on or before it. Before the first
 * estimate, the first one (better than a default). And after a break long enough to empty
 * the 6-month window, the first estimate after it, as long as its window covers the date:
 * the first rides back otherwise get the fitness from before the break (an FTP years old).
 */
export function estimateAt(sport: string, date: string, allowBackfill: boolean): EstimateRow | null {
  const list = estimatesFor(sport);
  if (!list.length) return null;
  // the last one on or before the date (the list is sorted by date)
  let i = -1;
  for (let lo = 0, hi = list.length - 1; lo <= hi; ) {
    const mid = (lo + hi) >> 1;
    if (list[mid].date <= date) {
      i = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  const prev = i >= 0 ? list[i] : null;
  const next = list[i + 1] ?? null;
  const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;
  if (prev && days(prev.date, date) <= STALE_DAYS) return prev;
  if (next && days(date, next.date) <= COVER_DAYS && (prev || allowBackfill)) return next;
  return prev ?? (allowBackfill ? list[0] : null);
}

/**
 * Weigh-ins recorded elsewhere — TrainerRoad's weight history — oldest first. Weight changes
 * more often than thresholds are entered, so a newer weigh-in there wins over an older entry
 * here (W/kg, the power profile and calories all use it).
 */
let weighIns: { date: string; kg: number }[] | null = null;
export const invalidateWeighIns = () => (weighIns = null);
function listWeighIns(): { date: string; kg: number }[] {
  if (weighIns) return weighIns;
  const out: { date: string; kg: number }[] = [];
  try {
    const row = q.get("SELECT data FROM trainerroad_data WHERE key = 'weight'");
    const all = row ? JSON.parse(row.data as string) : null;
    for (const w of Array.isArray(all) ? all : []) {
      const v = Number(w?.value);
      const date = typeof w?.date === 'string' ? w.date.slice(0, 10) : null;
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(v > 0)) continue;
      // TrainerRoad's units: 0 metric, 1 imperial
      const kg = w.units === 1 ? v * 0.45359237 : v;
      if (kg >= 30 && kg <= 200) out.push({ date, kg: Math.round(kg * 10) / 10 });
    }
  } catch {}
  return (weighIns = out.sort((a, b) => a.date.localeCompare(b.date)));
}

export function manualThresholds(date: string): Thresholds | null {
  const all = listThresholds();
  if (!all.length) return null;
  let found = all[0];
  for (const t of all) if (t.date <= date) found = t;
  return found;
}

/**
 * Thresholds in effect on a date: the manual entry for that date, with FTP / run threshold
 * pace / CSS replaced by the rolling 6-month estimate where auto mode is on.
 */
export function thresholdsFor(date: string): Thresholds {
  const manual = manualThresholds(date);
  const base: Thresholds = { ...(manual ?? DEFAULT_THRESHOLDS) };
  const src = manual ? 'manual' : 'default';
  const sources: NonNullable<Thresholds['sources']> = { ftp: src, run: src, swim: src, hr: src, weight: src };
  if (manual?.date) base.weightDate = manual.date;
  // the latest weigh-in on or before the day, if it's newer than the entry here
  const weighIn = listWeighIns().filter((w) => w.date <= date).pop();
  if (weighIn && (!manual?.date || weighIn.date > manual.date)) {
    base.weight = weighIn.kg;
    base.weightDate = weighIn.date;
    sources.weight = 'trainerroad';
  }
  const auto = getPreferences().autoThresholds;
  // if the athlete entered values themselves, use them before the first estimate exists
  const backfill = !manual;
  if (auto.ride) {
    const e = estimateAt('ride', date, backfill);
    if (e) {
      base.ftp = Math.round(e.threshold);
      if (e.cp && e.cp > 0) base.cp = Math.round(e.cp);
      if (e.wPrime >= 3000 && e.wPrime <= 60000) base.wPrime = Math.round(e.wPrime);
      sources.ftp = 'auto';
    }
  }
  if (auto.run) {
    const e = estimateAt('run', date, backfill);
    if (e) {
      base.runThresholdSpeed = e.threshold;
      sources.run = 'auto';
    }
  }
  if (auto.swim) {
    const e = estimateAt('swim', date, backfill);
    if (e) {
      base.swimCss = e.threshold;
      sources.swim = 'auto';
    }
  }
  // heart-rate thresholds from sustained efforts (best 30 min) and observed maxima
  if (auto.hr) {
    const e = estimateAt('hr', date, true);
    if (e) {
      if (e.lthr) base.lthr = Math.round(e.lthr);
      if (e.runLthr) base.runLthr = Math.round(e.runLthr);
      if (e.maxHr) base.maxHr = Math.round(e.maxHr);
      sources.hr = 'auto';
    }
  }
  return { ...base, sources };
}

export function upsertThresholds(t: Thresholds) {
  const { date, ...data } = t;
  q.run('INSERT INTO thresholds(date, data) VALUES(?, ?) ON CONFLICT(date) DO UPDATE SET data = excluded.data', date, JSON.stringify(data));
  thresholdCache = null;
}

export function deleteThresholds(date: string) {
  q.run('DELETE FROM thresholds WHERE date = ?', date);
  thresholdCache = null;
}

// ---------- activities ----------
export const ACTIVITY_LIST_COLUMNS = `id, source, external_id, name, sport, start_time, local_date, elapsed_time, moving_time, distance,
  elevation_gain, avg_power, max_power, np, intensity, tss, tss_method, tss_override, vi, ef, decoupling, work, calories, avg_hr,
  max_hr, avg_cadence, avg_speed, max_speed, trimp, avg_temp, wbal_min, has_power, has_hr, has_gps, trainer, commute, polyline,
  description, rpe, feel, device, detailed, ftp_used, zones, best_efforts, laps, planned_id,
  json_extract(session, '$.type') AS session_type, json_extract(session, '$.long') AS session_long,
  json_extract(session, '$.main.kind') AS main_kind, json_array_length(session, '$.main.reps') AS main_reps,
  json_extract(session, '$.main.dur') AS main_dur, json_extract(session, '$.main.out') AS main_out,
  (SELECT title FROM planned_workouts p WHERE p.id = activities.planned_id) AS planned_title`;

export function rowToActivity(r: Row): Activity {
  return {
    id: r.id,
    source: r.source,
    externalId: r.external_id,
    name: r.name,
    sport: r.sport,
    startTime: r.start_time,
    localDate: r.local_date,
    elapsedTime: r.elapsed_time,
    movingTime: r.moving_time,
    distance: r.distance,
    elevationGain: r.elevation_gain,
    avgPower: r.avg_power,
    maxPower: r.max_power,
    np: r.np,
    intensity: r.intensity,
    tss: r.tss_override ?? r.tss,
    tssMethod: r.tss_override != null ? 'manual' : r.tss_method,
    vi: r.vi,
    ef: r.ef,
    decoupling: r.decoupling,
    work: r.work,
    calories: r.calories,
    avgHr: r.avg_hr,
    maxHr: r.max_hr,
    avgCadence: r.avg_cadence,
    avgSpeed: r.avg_speed,
    maxSpeed: r.max_speed,
    trimp: r.trimp,
    avgTemp: r.avg_temp,
    wbalMin: r.wbal_min,
    hasPower: !!r.has_power,
    hasHr: !!r.has_hr,
    hasGps: !!r.has_gps,
    trainer: !!r.trainer,
    commute: !!r.commute,
    polyline: r.polyline,
    description: r.description,
    rpe: r.rpe,
    feel: r.feel,
    device: r.device,
    detailed: !!r.detailed,
    ftpUsed: r.ftp_used,
    zones: json(r.zones),
    bestEfforts: json(r.best_efforts),
    laps: json(r.laps),
    plannedId: r.planned_id,
    session: json(r.session),
    sessionType: r.session_type ?? json<{ type: SessionType }>(r.session)?.type ?? null,
    sessionLong: !!(r.session_long ?? json<{ long: boolean }>(r.session)?.long),
    mainSet: r.main_kind ? { kind: r.main_kind, reps: r.main_reps ?? 1, dur: r.main_dur, out: r.main_out } : null,
    plannedTitle: r.planned_title ?? null,
  };
}

export function getActivity(id: number): Activity | null {
  // one activity: its full session analysis too (lists carry only its type)
  const r = q.get(`SELECT ${ACTIVITY_LIST_COLUMNS}, session FROM activities WHERE id = ?`, id);
  return r ? rowToActivity(r) : null;
}

export function getCurves(id: number): ActivityCurves | null {
  const r = q.get('SELECT curves FROM activities WHERE id = ?', id);
  return r ? json<ActivityCurves>(r.curves) : null;
}

/** Listeners told when an activity's streams are saved again (caches built from them go stale). */
export const streamEvents = { onSaved: [] as ((activityId: number) => void)[] };

export function saveStreams(activityId: number, streams: Streams) {
  const blob = gzipSync(Buffer.from(JSON.stringify(streams)));
  q.run('INSERT INTO streams(activity_id, data) VALUES(?, ?) ON CONFLICT(activity_id) DO UPDATE SET data = excluded.data', activityId, blob);
  q.run('DELETE FROM steady_windows WHERE activity_id = ?', activityId);
  for (const f of streamEvents.onSaved) f(activityId);
}

export function loadStreams(activityId: number): Streams | null {
  const r = q.get('SELECT data FROM streams WHERE activity_id = ?', activityId);
  if (!r) return null;
  return JSON.parse(gunzipSync(Buffer.from(r.data as Uint8Array)).toString('utf8'));
}

// ---------- planned workouts ----------
export function rowToPlanned(r: Row): PlannedWorkout {
  return {
    id: r.id,
    date: r.date,
    sport: r.sport,
    title: r.title,
    description: r.description,
    structure: json(r.structure),
    plannedDuration: r.planned_duration,
    plannedDistance: r.planned_distance,
    plannedTss: r.planned_tss,
    plannedIf: r.planned_if,
    activityId: r.activity_id,
    source: r.source,
    externalId: r.external_id,
    sortOrder: r.sort_order,
  };
}

export function rowToEvent(r: Row): RaceEvent {
  return {
    id: r.id,
    date: r.date,
    name: r.name,
    sport: r.sport,
    priority: r.priority,
    description: r.description,
    targetCtl: r.target_ctl,
    source: r.source ?? 'manual',
  };
}

export function rowToTemplate(r: Row): WorkoutTemplate {
  return {
    id: r.id,
    name: r.name,
    sport: r.sport,
    category: r.category,
    description: r.description,
    structure: JSON.parse(r.structure),
    builtin: !!r.builtin_key,
  };
}

export function rowToPlan(r: Row): SeasonPlan {
  const cfg = JSON.parse(r.config);
  return {
    id: r.id,
    name: r.name,
    startDate: cfg.startDate,
    eventId: r.event_id,
    config: cfg,
    weeks: JSON.parse(r.weeks),
    createdAt: r.created_at,
  };
}

// ---------- sleep ----------
export function rowToNight(r: Row): SleepNight {
  return {
    date: r.date,
    source: r.source,
    bedStart: r.bed_start,
    bedEnd: r.bed_end,
    asleep: r.asleep,
    inBed: r.in_bed,
    light: r.light,
    deep: r.deep,
    rem: r.rem,
    score: r.score,
    quality: r.quality,
    routine: r.routine,
    hrv: r.hrv,
    hr: r.hr,
    rr: r.rr,
    bedTemp: r.bed_temp,
    roomTemp: r.room_temp,
    tnt: r.tnt,
    processing: !!r.processing,
  };
}

const NIGHT_COLUMNS = 'date, source, bed_start, bed_end, asleep, in_bed, light, deep, rem, score, quality, routine, hrv, hr, rr, bed_temp, room_temp, tnt, processing';

/** Nights between two wake-up dates, inclusive, oldest first. */
export const listNights = (from = '0000-01-01', to = '9999-12-31'): SleepNight[] => q.all(`SELECT ${NIGHT_COLUMNS} FROM sleep WHERE date BETWEEN ? AND ? ORDER BY date`, from, to).map(rowToNight);

/** Store a night (replacing one already stored for that day), with the tracker's own record of it. */
export function saveNight(n: SleepNight, data: unknown) {
  q.run(
    `INSERT INTO sleep(${NIGHT_COLUMNS}, data, updated_at) VALUES(${NIGHT_COLUMNS.split(',').map(() => '?').join(', ')}, ?, datetime('now'))
     ON CONFLICT(date) DO UPDATE SET ${NIGHT_COLUMNS.split(', ').filter((c) => c !== 'date').map((c) => `${c} = excluded.${c}`).join(', ')}, data = excluded.data, updated_at = excluded.updated_at`,
    n.date,
    n.source,
    n.bedStart,
    n.bedEnd,
    n.asleep,
    n.inBed,
    n.light,
    n.deep,
    n.rem,
    n.score,
    n.quality,
    n.routine,
    n.hrv,
    n.hr,
    n.rr,
    n.bedTemp,
    n.roomTemp,
    n.tnt,
    n.processing ? 1 : 0,
    JSON.stringify(data),
  );
}

export function log(provider: string | null, level: 'info' | 'warn' | 'error', message: string) {
  q.run('INSERT INTO sync_log(provider, level, message) VALUES(?, ?, ?)', provider, level, message);
  q.run('DELETE FROM sync_log WHERE id < (SELECT MAX(id) - 500 FROM sync_log)');
  if (level !== 'info') console.warn(`[${provider ?? 'app'}] ${message}`);
}
