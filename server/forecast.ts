/**
 * The next four weeks under the plan: TrainerRoad's planned workouts — this app doesn't plan your
 * riding — ridden forward through the PMC (fitness, fatigue, form) and through the fitness model
 * (FTP, with the range its forecasts have actually landed in). Twice: as the plan is written, and
 * at the completion you've managed lately, since few plans are ridden to the letter. No further
 * than four weeks: past that, TrainerRoad's planned TSS isn't final. A race inside them gets its
 * own day; one further out is named, with the forecast stopping short of it.
 */
import { addDays, differenceInCalendarDays, format, parseISO, subDays } from 'date-fns';
import { formZone } from '../shared/analytics/pmc';
import { ompd } from '../shared/analytics/models';
import type { RaceEvent } from '../shared/types';
import { FITNESS_PRIOR } from '../shared/analytics/fitness-prior';
import { getPreferences, q, rowToEvent, thresholdsFor } from './db';
import { dailyLoads, pmc, today } from './aggregate';
import { estimateModel, rideEstimates } from './estimates';
import { fitnessReport, ftpAhead } from './fitness';
import { trainerRoadFtp, trainerRoadPlan } from './trainerroad-insights';
import { PLAN_HORIZON_DAYS, planHorizon, unplannedStretches } from './plan-source';

const iso = (d: Date) => format(d, 'yyyy-MM-dd');

export interface ForecastRequest {
  eventId?: number | null;
}

export function forecast(r: ForecastRequest = {}) {
  const t = today();
  const prefs = getPreferences();
  const weekOf = (d: string) => {
    const x = parseISO(d);
    return iso(subDays(x, (x.getDay() - prefs.weekStart + 7) % 7));
  };

  // the goal: the race asked for, else the next A race, else the next event; the forecast runs to
  // it when it's within four weeks, and to four weeks otherwise
  const events: RaceEvent[] = q.all('SELECT * FROM events WHERE date > ? ORDER BY date', t).map(rowToEvent);
  const race = events.find((e) => e.id === r.eventId) ?? events.find((e) => e.priority === 'A') ?? events[0] ?? null;
  const horizonEnd = planHorizon(t);
  const raceWithin = !!race && race.date <= horizonEnd;
  const end = raceWithin ? race!.date : horizonEnd;
  if (differenceInCalendarDays(parseISO(end), parseISO(t)) < 1) return null;

  const fit = fitnessReport(iso(subDays(parseISO(t), 7)));
  const plan = fit?.plan ?? null;
  const completion = plan?.completion ?? null;

  // fitness, fatigue and form: the plan as written, and at your usual completion
  const from = iso(subDays(parseISO(t), 42));
  const written = pmc(from, end);
  const planned = dailyLoads(iso(addDays(parseISO(t), 1)), end).filter((l) => l.planned > 0);
  const short = completion != null ? new Map(planned.map((l) => [l.date, l.planned * (completion - 1)])) : null;
  const usual = short ? pmc(from, end, null, short) : written;
  const now = written.find((p) => p.date === t) ?? written.filter((p) => !p.projected).pop();
  if (!now) return null;
  const usualBy = new Map(usual.map((p) => [p.date, p]));
  const fitBy = new Map((fit?.days ?? []).map((d) => [d.date, d]));
  const ahead = written
    .filter((p) => p.date > t)
    .map((p) => {
      const u = usualBy.get(p.date);
      const f = fitBy.get(p.date);
      return { date: p.date, load: Math.round(p.tss), ctl: round1(p.ctl), atl: round1(p.atl), tsb: round1(p.tsb), ctlUsual: u ? round1(u.ctl) : null, tsbUsual: u ? round1(u.tsb) : null, ftp: f?.mid ?? null, lo: f?.lo ?? null, hi: f?.hi ?? null, lo80: f?.lo80 ?? null, hi80: f?.hi80 ?? null, ftpUsual: f?.usual ?? null };
    });

  // a day ahead: form and FTP, and the power that FTP carries at 5, 20 and 60 minutes
  const est = rideEstimates(t).now;
  const pd = est ? estimateModel(est) : null;
  const at = (d: number, ratio: number) => (pd ? Math.round(ompd(d, pd) * ratio) : null);
  const dayAhead = (date: string) => {
    const w = written.find((p) => p.date === date);
    if (!w) return null;
    const u = usualBy.get(date);
    const ftp = ftpAhead(date);
    const z = formZone(w.tsb, w.ctl);
    const zu = u ? formZone(u.tsb, u.ctl) : z;
    return {
      date,
      days: differenceInCalendarDays(parseISO(date), parseISO(t)),
      written: { ctl: round1(w.ctl), tsb: round1(w.tsb), form: z.id, formLabel: z.label, ftp: ftp?.mid ?? null, lo: ftp?.lo ?? null, hi: ftp?.hi ?? null, lo80: ftp?.lo80 ?? null, hi80: ftp?.hi80 ?? null, p5: ftp ? at(300, ftp.ratio) : null, p20: ftp ? ftp.p20 : null, p60: ftp ? at(3600, ftp.ratio) : null },
      usual: u ? { ctl: round1(u.ctl), tsb: round1(u.tsb), form: zu.id, formLabel: zu.label, ftp: ftp?.usual ?? null } : null,
    };
  };
  // race day, when it's within the forecast; and wherever the forecast ends
  const raceDay = raceWithin ? dayAhead(race!.date) : null;
  const horizon = dayAhead(end);

  // the weeks: what the plan has in them, what's been ridden this week, and its phase
  const thisWeek = weekOf(t);
  const phases = (trainerRoadPlan()?.phases ?? []) as { name: string | null; start: string | null; end: string | null }[];
  const byWeek = new Map<string, number>();
  for (const l of planned) byWeek.set(weekOf(l.date), (byWeek.get(weekOf(l.date)) ?? 0) + l.planned);
  const doneThisWeek = written.filter((p) => p.date >= thisWeek && p.date <= t && !p.projected).reduce((s, p) => s + p.tss, 0);
  const weeks: { start: string; planned: number; done: number | null; phase: string | null; ctl: number | null; tsb: number | null; ftp: number | null }[] = [];
  for (let w = thisWeek; w <= end; w = iso(addDays(parseISO(w), 7))) {
    const last = [iso(addDays(parseISO(w), 6)), end].sort()[0];
    const p = written.find((x) => x.date === last);
    weeks.push({
      start: w,
      planned: Math.round(byWeek.get(w) ?? 0),
      done: w === thisWeek ? Math.round(doneThisWeek) : null,
      phase: phases.find((ph) => ph.start && ph.start <= w && (!ph.end || ph.end >= w))?.name ?? null,
      ctl: p ? round1(p.ctl) : null,
      tsb: p ? round1(p.tsb) : null,
      ftp: fitBy.get(last)?.mid ?? null,
    });
  }

  // what's worth knowing about the plan as it stands: where it's empty, and how you'd arrive
  const gaps = plan?.source ? unplannedStretches(t, end) : [];
  const span = (g: { from: string; to: string }) => (g.from === g.to ? format(parseISO(g.from), 'd MMM') : `${format(parseISO(g.from), g.from.slice(0, 7) === g.to.slice(0, 7) ? 'd' : 'd MMM')}–${format(parseISO(g.to), 'd MMM')}`);
  const who = plan?.source === 'trainerroad' ? 'TrainerRoad has' : 'There is';
  const notes: string[] = [];
  if (plan?.through && plan.through < end && !plan.beyond.workouts) notes.push(`${plan.source === 'trainerroad' ? "TrainerRoad's plan" : 'The plan'} runs to ${format(parseISO(plan.through), 'd MMM')}: the days after it count as rest.`);
  for (const g of gaps.filter((g) => !plan?.through || g.from <= plan.through)) notes.push(`${who} nothing planned ${span(g)}: the forecast counts ${g.days} days as rest.`);
  if (raceDay?.written.form === 'transition') notes.push('As written, you arrive very fresh: more rest than the race needs, and some fitness given up for it.');
  if (raceDay?.written.form === 'overload' || raceDay?.written.form === 'optimal') notes.push('As written, you arrive still carrying training fatigue.');
  if (completion != null && completion < 0.85) notes.push(`Lately you've ridden ${Math.round(completion * 100)}% of the plan's load: the forecast at your usual completion allows for it.`);

  const th = thresholdsFor(t);
  const zone = formZone(now.tsb, now.ctl);
  const tr = trainerRoadFtp();
  return {
    today: t,
    end,
    race: race ? { id: race.id, name: race.name, date: race.date, priority: race.priority } : null,
    events: events.map((e) => ({ id: e.id, name: e.name, date: e.date, priority: e.priority })),
    now: { ctl: now.ctl, atl: now.atl, tsb: now.tsb, form: zone.id, formLabel: zone.label, ftp: fit?.now.ftp ?? (th.ftp || null), weight: th.weight },
    plan,
    ahead,
    raceDay,
    /** where the forecast ends: race day, or four weeks out */
    horizon,
    horizonDays: PLAN_HORIZON_DAYS,
    /** a race further out than the forecast goes */
    raceBeyond: !!race && !raceWithin,
    weeks,
    gaps,
    notes,
    trainerRoad: tr.current != null || tr.others.length ? { now: tr.current, predicted: tr.others.filter((o) => o.kind === 'predicted' && o.date > t).map((o) => ({ date: o.date, value: o.value })) } : null,
    model: fit ? { source: FITNESS_PRIOR.source, tauFitness: fit.fit.tauFitness, tauFatigue: fit.fit.tauFatigue, fortnight: fit.fit.fortnight, n: fit.fit.n } : null,
  };
}

const round1 = (v: number) => Math.round(v * 10) / 10;
