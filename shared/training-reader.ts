import type { Sport } from './types';

/** Public totals only. Never return activity rows, personal settings or integration status. */
export interface SportTotal {
  date: string;
  sport: Sport;
  count: number;
  seconds: number;
  distance: number;
  load: number | null;
}

export interface TrainingSummary {
  today: string;
  history: SportTotal[];
  planned: SportTotal[];
  trend: { date: string; fitness: number; fatigue: number; form: number; projected: boolean }[];
}
