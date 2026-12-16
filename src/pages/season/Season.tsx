import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { addDays, differenceInCalendarDays, parseISO, startOfWeek, subDays } from 'date-fns';
import { CalendarPlus, ChevronUp, Flag } from 'lucide-react';
import type { PlannedWorkout, PmcPoint, Preferences, RaceEvent } from '../../../shared/types';
import { http, qs, useApi } from '../../lib/api';
import { fmtDate, iso } from '../../lib/format';
import { activityTitle, sessionBrief } from '../../lib/session';
import { isGapEntry, type JournalGap, type JournalPage, type JournalWeek } from '../../lib/weeks';
import { useFitness, useForecast, type FitnessDay } from '../../lib/forecast';
import { usePlanOutlook } from '../../components/plan';
import { AddRace } from '../../components/planning';
import { Button, Card, Empty, PageHeader, Segmented, Select, Skeleton } from '../../components/ui';
import { FitnessChart, FtpChart } from './SeasonChart';
import { HowItWorks, RaceDayCard } from './RaceDay';
import { Timeline, type ChipAct, type ChipPlan, type DayModel, type TimelineEntry, type WeekModel } from './Timeline';
import { SeasonYear } from './Year';
import { SeasonForm } from './Form';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** how many weeks behind you show before you ask for more */
const PAST_SHOWN = 3;
/** how far back the charts look */
const CHART_WEEKS = 14;

interface CalendarData {
  planned: PlannedWorkout[];
  events: RaceEvent[];
}

/**
 * Season: your training as one timeline. The weeks behind you, reviewed, with the FTP each one
 * built; this week; the weeks ahead as TrainerRoad has planned them — and where they take you on
 * race day. This app doesn't plan your riding: it shows where TrainerRoad's plan leads.
 */
export function Season() {
  const loc = useLocation();
  const lens: SeasonLens = loc.pathname.startsWith('/season/year') ? 'year' : loc.pathname.startsWith('/season/form') ? 'form' : 'weeks';
  const tabs = <Lens active={lens} />;
  return <div>{lens === 'year' ? <SeasonYear lens={tabs} /> : lens === 'form' ? <SeasonForm lens={tabs} /> : <SeasonTimeline lens={tabs} />}</div>;
}

type SeasonLens = 'weeks' | 'form' | 'year';
const LENSES: { id: SeasonLens; to: string; label: string; title: string }[] = [
  { id: 'weeks', to: '/season', label: 'Weeks', title: 'The weeks behind and ahead' },
  { id: 'form', to: '/season/form', label: 'PMC', title: 'Fitness, fatigue and form: the performance management chart' },
  { id: 'year', to: '/season/year', label: 'The year', title: 'The year zoomed out' },
];

function Lens({ active }: { active: SeasonLens }) {
  return (
    <div className="inline-flex rounded-[10px] bg-surface-2 p-0.5" role="group" aria-label="View">
      {LENSES.map((l) => (
        <Link key={l.id} to={l.to} title={l.title} aria-pressed={active === l.id} className={clsx('rounded-lg px-3 py-1 text-[12.5px] font-medium', active === l.id ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink')}>
          {l.label}
        </Link>
      ))}
    </div>
  );
}

function SeasonTimeline({ lens }: { lens: React.ReactNode }) {
  const [params, setParams] = useSearchParams();
  const prefs = useApi<Preferences>('/preferences');
  const weekStart = (prefs.data?.weekStart ?? 1) as 0 | 1;
  const raceParam = Number(params.get('race')) || null;
  const wanted = params.get('week');
  const setParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v == null) p.delete(k);
    else p.set(k, v);
    setParams(p, { replace: true });
  };

  // ---- the race ahead under TrainerRoad's plan, and your fitness day by day ----
  const f = useForecast(raceParam);
  const d = f.data ?? null;
  const fitness = useFitness();
  const today = d?.today ?? iso(new Date());
  const fitDays = fitness.data?.days;
  const fitBy = useMemo(() => new Map((fitDays ?? []).map((x) => [x.date, x])), [fitDays]);

  // ---- the weeks: behind you from the journal, ahead from the calendar ----
  const thisWeek = iso(startOfWeek(parseISO(today), { weekStartsOn: weekStart }));
  const lastWeek = iso(startOfWeek(parseISO(d?.end ?? iso(addDays(parseISO(today), 56))), { weekStartsOn: weekStart }));
  const journal = useInfiniteQuery<JournalPage>({
    queryKey: ['/journal'],
    queryFn: ({ pageParam }) => http<JournalPage>(`/journal${qs({ before: pageParam as string | null })}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.next,
  });
  const cal = useApi<CalendarData>(`/calendar${qs({ from: thisWeek, to: iso(addDays(parseISO(lastWeek), 6)) })}`, { placeholderData: (p) => p });
  const events = useApi<RaceEvent[]>('/events');
  const outlook = usePlanOutlook();
  const history = useApi<PmcPoint[]>(`/pmc${qs({ from: iso(subDays(parseISO(today), 7 * CHART_WEEKS)), to: today })}`);
  const [pastShown, setPastShown] = useState(PAST_SHOWN);
  const [adding, setAdding] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const journalEntries = useMemo(() => journal.data?.pages.flatMap((p) => p.weeks) ?? [], [journal.data]);
  const pastAll = useMemo(() => journalEntries.filter((e) => (isGapEntry(e) ? e.to < thisWeek : e.start < thisWeek)).reverse(), [journalEntries, thisWeek]);
  const entries = useMemo<TimelineEntry[]>(() => {
    const eventsOn = (date: string) => (events.data ?? []).filter((e) => e.date === date).map((e) => ({ id: e.id, name: e.name, priority: e.priority }));
    const raceDate = d?.race?.date ?? null;
    const inWeek = (ws: string, date: string | null) => !!date && date >= ws && date <= iso(addDays(parseISO(ws), 6));
    const chipAct = (a: JournalWeek['daily'][number]['acts'][number]): ChipAct => ({ id: a.id, sport: a.sport, title: activityTitle(a), brief: sessionBrief({ sport: a.sport, sessionType: a.type, sessionLong: a.long, mainSet: a.mainSet }), tss: a.tss, moving: a.moving, type: a.type, felt: a.felt });
    // FTP going into a week and coming out of it. Behind today a day's FTP is the one in force that
    // day, its rides counted: from the day before the week to its last day (or today). Ahead, the
    // forecast's middle the morning the week starts and the morning after it ends
    const ftpOn = (date: string) => {
      const x: FitnessDay | undefined = fitBy.get(date);
      return x ? (x.ahead ? (x.mid ?? null) : x.ftp) : null;
    };
    const behind = (date: string) => !!fitBy.get(date) && !fitBy.get(date)!.ahead;
    const dayBefore = (date: string) => iso(subDays(parseISO(date), 1));
    const weekFtp = (ws: string) => {
      const after = iso(addDays(parseISO(ws), 7));
      const endOn = [after, iso(addDays(parseISO(today), 1)), ...(d?.end && d.end >= ws ? [d.end] : [])].filter((x) => x >= ws).sort()[0];
      const end = ftpOn(behind(endOn) ? dayBefore(endOn) : endOn);
      const start = ftpOn(behind(ws) ? dayBefore(ws) : ws);
      return { ftp: end, ftpDelta: end != null && start != null ? end - start : null };
    };
    const fromJournal = (w: JournalWeek, when: 'past' | 'now'): WeekModel => {
      const days: DayModel[] = w.daily.map((day) => ({
        date: day.date,
        acts: day.acts.map(chipAct),
        plans: w.planned.filter((p) => p.date === day.date && !p.done).map((p): ChipPlan => ({ id: p.id, sport: p.sport, title: p.title, tss: p.tss, duration: p.duration, missed: p.missed, followed: p.source === 'trainerroad' })),
        races: eventsOn(day.date),
      }));
      const warn = w.review.notes.filter((n) => n.tone === 'warn');
      return {
        start: w.start,
        end: w.end,
        when,
        phase: w.phase,
        days,
        done: w.review.stats.tss,
        planned: w.planned.reduce((s, p) => s + (p.tss ?? 0), 0),
        hours: w.review.stats.hours,
        ctl: w.pmc.ctl1,
        ctlDelta: w.pmc.ctl0 != null && w.pmc.ctl1 != null ? w.pmc.ctl1 - w.pmc.ctl0 : null,
        tsb: w.pmc.tsb1,
        ...weekFtp(w.start),
        review: w.review,
        highlights: [...w.review.signals.slice(0, 2), ...warn.slice(0, 1)],
        raceWeek: inWeek(w.start, raceDate),
      };
    };
    const ahead = (ws: string, when: 'now' | 'ahead'): WeekModel => {
      const days: DayModel[] = Array.from({ length: 7 }, (_, i) => {
        const date = iso(addDays(parseISO(ws), i));
        const plans: ChipPlan[] = (cal.data?.planned ?? [])
          .filter((p) => p.date === date && !p.activityId)
          .map((p) => ({ id: p.id, sport: p.sport, title: p.title, tss: p.plannedTss, duration: p.plannedDuration, missed: date < today, followed: p.source === 'trainerroad', structure: p.structure }));
        return { date, acts: [], plans, races: eventsOn(date) };
      });
      const fw = d?.weeks.find((x) => x.start === ws);
      const prev = d?.weeks.find((x) => x.start === iso(subDays(parseISO(ws), 7)));
      const planned = days.reduce((s, x) => s + x.plans.reduce((a, p) => a + (p.tss ?? 0), 0), 0);
      const seconds = days.reduce((s, x) => s + x.plans.reduce((a, p) => a + (p.duration ?? 0), 0), 0);
      return {
        start: ws,
        end: iso(addDays(parseISO(ws), 6)),
        when,
        phase: fw?.phase ?? null,
        days,
        done: when === 'now' ? 0 : null,
        planned,
        hours: seconds ? seconds / 3600 : null,
        ctl: fw?.ctl ?? null,
        ctlDelta: fw?.ctl != null && prev?.ctl != null ? fw.ctl - prev.ctl : null,
        tsb: fw?.tsb ?? null,
        ...weekFtp(ws),
        review: null,
        highlights: [],
        raceWeek: inWeek(ws, raceDate),
      };
    };
    const past: TimelineEntry[] = pastAll.slice(-pastShown).map((e) => (isGapEntry(e) ? (e as JournalGap) : fromJournal(e, 'past')));
    const cur = journalEntries.find((e): e is JournalWeek => !isGapEntry(e) && e.start === thisWeek);
    const now = cur ? fromJournal(cur, 'now') : ahead(thisWeek, 'now');
    const future: WeekModel[] = [];
    for (let ws = iso(addDays(parseISO(thisWeek), 7)); ws <= lastWeek; ws = iso(addDays(parseISO(ws), 7))) future.push(ahead(ws, 'ahead'));
    return [...past, now, ...future];
  }, [pastAll, pastShown, journalEntries, thisWeek, lastWeek, cal.data, events.data, d, fitBy, today]);

  // ---- going to a week: from a link (?week=), the chart, or "earlier weeks" ----
  const goToWeek = (date: string) => {
    const ws = iso(startOfWeek(parseISO(date), { weekStartsOn: weekStart }));
    if (ws < thisWeek) {
      const idx = pastAll.findIndex((e) => !isGapEntry(e) && e.start === ws);
      if (idx >= 0) setPastShown((n) => Math.max(n, pastAll.length - idx));
    }
    setFlash(ws);
    requestAnimationFrame(() => setTimeout(() => document.getElementById(`week-${ws}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 30));
    setTimeout(() => setFlash((x) => (x === ws ? null : x)), 1800);
  };
  const gone = useRef<string | null>(null);
  useEffect(() => {
    if (!wanted || gone.current === wanted || !journal.data) return;
    const ws = iso(startOfWeek(parseISO(wanted), { weekStartsOn: weekStart }));
    const loaded = ws >= thisWeek || pastAll.some((e) => (isGapEntry(e) ? e.from <= ws && e.to >= ws : e.start <= ws));
    if (!loaded && journal.hasNextPage && !journal.isFetchingNextPage) {
      journal.fetchNextPage();
      return;
    }
    gone.current = wanted;
    goToWeek(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, journal.data, journal.hasNextPage, journal.isFetchingNextPage, pastAll, thisWeek, weekStart]);
  const earlier = () => {
    const next = pastShown + 4;
    if (pastAll.length < next && journal.hasNextPage && !journal.isFetchingNextPage) journal.fetchNextPage();
    setPastShown(next);
  };
  const moreBehind = pastAll.length > pastShown || journal.hasNextPage;

  const [chartLens, setChartLens] = useState<'ftp' | 'fitness'>('ftp');
  const chartFrom = iso(subDays(parseISO(today), 7 * CHART_WEEKS));
  const ftpDays = useMemo(() => (fitDays ?? []).filter((x) => x.date >= chartFrom), [fitDays, chartFrom]);
  const dayNames = Array.from({ length: 7 }, (_, i) => DAY_NAMES[(i + weekStart) % 7]);
  const daysTo = d?.race ? differenceInCalendarDays(parseISO(d.race.date), parseISO(today)) : null;
  const upcoming = (events.data ?? []).filter((e) => e.date > today);
  const loading = f.isLoading || journal.isLoading;
  const usual = d?.plan?.completion != null && Math.abs(d.plan.completion - 1) > 0.05;

  return (
    <>
      <PageHeader
        eyebrow="Season"
        title={d?.race ? `Towards ${d.race.name}` : 'The weeks ahead'}
        subtitle={
          d?.race ? (
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1 font-medium text-ink-2">
                <Flag className="h-3.5 w-3.5 text-critical" />
                {d.race.priority} race · {fmtDate(d.race.date, 'EEEE d MMMM yyyy')}
              </span>
              <span>
                · {daysTo} days to go{d.plan?.source === 'trainerroad' ? ' · riding TrainerRoad’s plan' : ''}
              </span>
            </span>
          ) : (
            'Your weeks behind and ahead. Add a race to see where TrainerRoad’s plan takes you on the day.'
          )
        }
        actions={
          <>
            {lens}
            {upcoming.length > 1 && (
              <Select value={String(d?.race?.id ?? '')} onChange={(e) => setParam('race', e.target.value || null)} aria-label="Race" className="max-w-52">
                {upcoming.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.priority} · {e.name} · {fmtDate(e.date, 'd MMM')}
                  </option>
                ))}
              </Select>
            )}
            <Button icon={<CalendarPlus className="h-4 w-4" />} onClick={() => setAdding(true)}>
              Add a race
            </Button>
          </>
        }
      />

      {/* ---- race day, under TrainerRoad's plan ---- */}
      {d ? (
        <div className="mb-4">
          <RaceDayCard d={d} />
        </div>
      ) : loading ? (
        <Skeleton className="mb-4 h-[236px] !rounded-2xl" />
      ) : null}

      {/* ---- the picture ---- */}
      <Card
        className="mb-4"
        title={chartLens === 'ftp' ? 'FTP' : 'Fitness and form'}
        subtitle={
          chartLens === 'ftp'
            ? `As it stood each day over the last ${CHART_WEEKS} weeks (never rewritten by a later ride), your hard 20-minute efforts at 95 % against it, then where the fitness model takes it on TrainerRoad’s plan over the next four weeks${usual ? ' (dotted: at the share you usually ride)' : ''}. Shaded: where half, and four in five, of forecasts like it landed.`
            : `The last ${CHART_WEEKS} weeks as ridden, then the next four weeks of TrainerRoad’s plan ridden forward${usual ? ' (dotted: at the share you usually ride)' : ''} · click a day to find its week`
        }
        actions={
          <Segmented
            size="sm"
            value={chartLens}
            onChange={setChartLens}
            options={[
              { value: 'ftp', label: 'FTP' },
              { value: 'fitness', label: 'Fitness' },
            ]}
          />
        }
      >
        {chartLens === 'ftp' ? (
          fitness.data ? (
            <FtpChart days={ftpDays} d={d} events={events.data ?? []} onPick={goToWeek} height={330} />
          ) : fitness.isLoading ? (
            <Skeleton className="h-[330px]" />
          ) : (
            <p className="py-16 text-center text-[13px] text-muted">The fitness model needs rides with power to learn from.</p>
          )
        ) : history.data ? (
          <FitnessChart history={history.data} d={d} events={events.data ?? []} phases={outlook.data?.plan?.phases ?? []} onPick={goToWeek} height={330} />
        ) : (
          <Skeleton className="h-[330px]" />
        )}
      </Card>

      {/* ---- the weeks ---- */}
      {loading && !journal.data ? (
        <Skeleton className="h-96 !rounded-2xl" />
      ) : !journalEntries.length && !cal.data?.planned.length ? (
        <Card>
          <Empty icon={<CalendarPlus />} title="Nothing here yet">
            Every week you train shows up here with its review, and every workout TrainerRoad plans with where it takes you. <Link to="/settings?tab=import" className="text-accent hover:underline">Import activities</Link> or connect Strava.
          </Empty>
        </Card>
      ) : (
        <Timeline
          entries={entries}
          today={today}
          dayNames={dayNames}
          flash={flash}
          foot={
            d?.plan?.beyond.workouts ? (
              <div className="flex items-center gap-3 border-t border-line bg-surface-2/40 px-4 py-3 text-[12px] text-muted">
                <span className="h-px flex-1 bg-line" />
                <span className="max-w-2xl text-center">
                  {d.plan.source === 'trainerroad' ? 'TrainerRoad’s plan' : 'The plan'} goes on to {fmtDate(d.plan.beyond.through!, 'd MMM')} ({d.plan.beyond.workouts} more workouts). Its TSS past four weeks isn’t final, so the season looks four weeks ahead.
                </span>
                <span className="h-px flex-1 bg-line" />
              </div>
            ) : undefined
          }
          head={
            moreBehind ? (
              <button type="button" onClick={earlier} className="flex w-full items-center justify-center gap-1.5 border-b border-line py-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
                <ChevronUp className="h-4 w-4" />
                {journal.isFetchingNextPage ? 'Loading earlier weeks…' : 'Earlier weeks'}
              </button>
            ) : undefined
          }
        />
      )}

      {/* ---- how it's worked out ---- */}
      {d && (
        <Card className="mt-4" title="How the forecast works">
          <HowItWorks d={d} />
        </Card>
      )}
      {adding && <AddRace date={iso(addDays(parseISO(today), 28))} onClose={() => setAdding(false)} />}
    </>
  );
}
