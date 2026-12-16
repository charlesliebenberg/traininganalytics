/**
 * Your fitness and the race ahead, as the server works them out: your FTP day by day from your
 * riding and what each ride did to it (server/fitness.ts), and where TrainerRoad's plan takes you
 * (server/forecast.ts). This app doesn't plan your riding: the days ahead are TrainerRoad's.
 */
import type { SessionType } from '../../shared/analytics/session';
import type { Tokens } from './theme';
import { qs, useApi } from './api';

export type Bands = [number, number, number];

export interface PlanInfo {
  source: 'trainerroad' | 'calendar' | null;
  /** workouts planned from today to the horizon, and the last day with one */
  workouts: number;
  through: string | null;
  /** as far as anything is forecast: four weeks, as far as TrainerRoad's planned TSS is final */
  horizon: string;
  horizonDays: number;
  /** what the plan has past the horizon, not used */
  beyond: { workouts: number; through: string | null };
  /** of the planned load in the last eight weeks, the share ridden (null without enough of it) */
  completion: number | null;
  completionWorkouts: number;
}

export interface FitnessDay {
  date: string;
  /**
   * FTP that day as it stood then — the one its rides' zones and TSS used, never rewritten by a
   * later ride; ahead, the fitness model's (see mid)
   */
  ftp: number;
  /** W of FTP built by riding below, around and above threshold, and the fatigue carried */
  fitness: Bands;
  fatigue: number;
  /** the day's best 20 minutes, W */
  best20: number | null;
  /** the same as FTP, the classic way (95 %): what FTP can't sit below */
  best: number | null;
  load: number;
  /** the day's load below, around and above threshold (ahead: as planned) */
  bands: Bands;
  ahead?: boolean;
  mid?: number;
  lo?: number;
  hi?: number;
  lo80?: number;
  hi80?: number;
  usual?: number;
}

export interface FitnessRide {
  id: number;
  date: string;
  name: string;
  /** the planned workout it was, if any: the better name for a device's "Afternoon Ride" */
  plannedTitle: string | null;
  type: SessionType | null;
  tss: number | null;
  bands: Bands;
  /** the fitness it added at its peak, W of FTP */
  gain: number;
  /** what's left of it this morning, fitness net of fatigue */
  now: number;
}

export interface FitnessReport {
  today: string;
  source: string;
  fit: { tauFitness: number; tauFatigue: number; slopes: number[]; fortnight: [number, number]; n: number };
  now: {
    ftp: number;
    capacity: number;
    /** how FTP moved over the last 7, 28 and 90 days, as it stood each day */
    change: Record<'7' | '28' | '90', number>;
    /** what the fitness model puts down to your riding over them, W of FTP */
    fromRiding: Record<'7' | '28' | '90', number>;
    fitness: Bands;
    fatigue: number;
    base: number;
  };
  plan: PlanInfo;
  days: FitnessDay[];
  rides: FitnessRide[];
}

export interface RideEffect {
  bands: Bands;
  gain: number;
  fatigue: number;
  halfLife: number;
  fatigueHalfLife: number;
  /** fitness net of fatigue, W of FTP, each day after the ride */
  net: number[];
  share: Bands;
  age: number;
  now: number | null;
  ftpThen: number;
}

export interface RaceForm {
  ctl: number;
  tsb: number;
  form: string;
  formLabel: string;
  ftp: number | null;
}

export interface DayAhead {
  date: string;
  days: number;
  written: RaceForm & { lo: number | null; hi: number | null; lo80: number | null; hi80: number | null; p5: number | null; p20: number | null; p60: number | null };
  usual: RaceForm | null;
}

export interface ForecastData {
  today: string;
  end: string;
  race: { id: number; name: string; date: string; priority: string } | null;
  events: { id: number; name: string; date: string; priority: string }[];
  now: { ctl: number; atl: number; tsb: number; form: string; formLabel: string; ftp: number | null; weight: number };
  plan: PlanInfo | null;
  ahead: { date: string; load: number; ctl: number; atl: number; tsb: number; ctlUsual: number | null; tsbUsual: number | null; ftp: number | null; lo: number | null; hi: number | null; lo80: number | null; hi80: number | null; ftpUsual: number | null }[];
  /** race day, when it's within the forecast */
  raceDay: DayAhead | null;
  /** where the forecast ends: race day, or four weeks out */
  horizon: DayAhead | null;
  horizonDays: number;
  /** the race is further out than the forecast goes */
  raceBeyond: boolean;
  weeks: { start: string; planned: number; done: number | null; phase: string | null; ctl: number | null; tsb: number | null; ftp: number | null }[];
  gaps: { from: string; to: string; days: number }[];
  notes: string[];
  trainerRoad: { now: number | null; predicted: { date: string; value: number }[] } | null;
  model: { source: string; tauFitness: number; tauFatigue: number; fortnight: [number, number]; n: number } | null;
}

/** The race ahead (the next A race, or the one asked for) under TrainerRoad's plan. */
export const useForecast = (eventId: number | null = null, enabled = true) => useApi<ForecastData | null>(enabled ? `/forecast${qs({ event: eventId })}` : null, { staleTime: 60_000, placeholderData: (p) => p });

/** Your fitness day by day, from `from` (a year back by default) to the end of the plan. */
export const useFitness = (from?: string) => useApi<FitnessReport | null>(`/fitness${qs({ from: from ?? null })}`, { staleTime: 60_000, placeholderData: (p) => p });

/**
 * The ride-signature model (server/ride-signature.ts): trees that read what each ride showed —
 * power curve, NP, heart rate — as well as its load. Its forecast of the best 20 minutes you'd ride
 * in a hard fortnight, one to four weeks ahead under the plan, beside the fitness model's.
 */
export interface SignatureReport {
  today: string;
  plan: { source: PlanInfo['source']; horizon: string };
  /** W; `both` is the two forecasts' geometric mean */
  forecasts: { h: number; date: string; trees: number | null; fitness: number | null; both: number | null }[];
  /** what it read this morning: W, and heart rate as % of the year's highest 1-minute heart rate */
  reads: {
    best20: number | null;
    best20Date: string | null;
    best20Hr: number | null;
    best20Recent: number | null;
    best20RecentHr: number | null;
    /** the best 10 minutes of the last two weeks (an interval session's best work) and the heart rate it took */
    best10Recent: number | null;
    best10RecentDate: string | null;
    best10RecentHr: number | null;
    /** the most power per heart rate at a best 10 minutes in six weeks came in the last two */
    best10PerHrHigh: boolean;
    best5: number | null;
    best5Hr: number | null;
    best5Long: number | null;
    best60: number | null;
    np60: number | null;
    /** NP per heartbeat against what your intensity predicts, last 2 and 6 weeks, % */
    efficiency14: number | null;
    efficiency42: number | null;
    /** median on rides of 75+ minutes, last 6 weeks, % */
    decoupling: number | null;
    topHr: number | null;
    /** of the last six weeks' rides, the share with heart rate, % */
    hrShare: number | null;
  } | null;
  model: {
    riders: number;
    trees: number;
    /** off by, on average (% of the actual), at 1-4 weeks: on you, and on 106 riders it never saw */
    error: Record<'me' | 'others', Record<'trees' | 'shipped' | 'both', number[]>>;
    /** share of what the trees lean on, % */
    families: Record<'load' | 'curve' | 'heart', number>;
  };
}

export const useSignature = () => useApi<SignatureReport | null>('/fitness/signature', { staleTime: 60_000 });

/** The three kinds of riding the model tells apart, by power against FTP. */
export const BAND_LABEL = ['Below threshold', 'Around threshold', 'Above threshold'] as const;
export const BAND_SHORT = ['Endurance', 'Threshold', 'VO2+'] as const;
export const BAND_HINT = ['under 90% of FTP', '90–120% of FTP', 'over 120% of FTP'] as const;
/** the session colours: endurance blue, threshold green, VO2 purple */
export const bandColor = (t: Tokens, i: number) => [t.series[0], t.series[2], t.series[6]][i];

/** Usual completion worth showing apart from the plan as written: more than 5% off it. */
export const completionMatters = (c: number | null | undefined) => c != null && Math.abs(c - 1) > 0.05;

/** How a form zone arrives at a race, in words. */
export const ARRIVES: Record<string, string> = { transition: 'very fresh', fresh: 'fresh', neutral: 'neither fresh nor tired', optimal: 'still tired from training', overload: 'overreached' };

export const signed = (v: number, digits = 0) => {
  const r = Number(v.toFixed(digits));
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(digits)}`;
};

/** "+3 W", "−1.5 W", "±0 W" */
export const wattsDelta = (v: number, digits = 0) => (Number(v.toFixed(digits)) === 0 ? '±0 W' : `${signed(v, digits)} W`);
