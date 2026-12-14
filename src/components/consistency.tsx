/**
 * Consistency, as TrainerRoad scores it (shared/analytics/consistency.ts): the score on its scale,
 * the weeks behind it, and how it has moved; and looking ahead, the score as the next weeks are
 * done, from the plan or as you set them (a break, an easy week).
 */
import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { addDays, parseISO } from 'date-fns';
import { CONSISTENCY_BANDS, consistencyBand, hoursToHold, projectedScores, type ConsistencyBand } from '../../shared/analytics/consistency';
import { useApi } from '../lib/api';
import { alpha, useTokens, type Tokens } from '../lib/theme';
import { fmtDate } from '../lib/format';
import { Chart, axisStyle, tipRow, tooltipStyle, valueAxis } from './Chart';
import { Button, Card, Segmented, Skeleton } from './ui';

export interface AheadWeek {
  start: string;
  /** done so far: the week under way only */
  done: { hours: number; ride: number };
  /** still planned, from today on */
  planned: { hours: number; ride: number };
  sessions: { date: string; title: string; sport: string; hours: number }[];
}

export interface ConsistencyData {
  through: string;
  main: number;
  ride: { score: number; band: ConsistencyBand } | null;
  all: { score: number; band: ConsistencyBand } | null;
  windows: { weeks: number; ride: number | null; all: number | null; rideHours: number; allHours: number }[];
  weeks: { start: string; hours: number; ride: number }[];
  history: { week: string; ride: number | null; all: number | null }[];
  /** the week under way and those after it, to the end of the four weeks the plan is followed for */
  ahead?: { horizon: string; source: 'trainerroad' | 'calendar' | null; weeks: AheadWeek[] };
  typical: number;
  plan: number;
}

type What = 'ride' | 'all';
type Mode = 'plan' | 'easy' | 'off';
/** a week ahead as you set it: easy or off for both riding and all training, or hours of your own for one */
type WeekChange = { mode?: Exclude<Mode, 'plan'>; ride?: number; all?: number };

/** TrainerRoad's colours for the bands: red, purple, light blue, blue */
const bandHex = (t: Tokens, b: ConsistencyBand) => ({ erratic: t.critical, uneven: t.series[6], moderate: t.series[0], steady: t.series[0] })[b];
export const bandColor = (t: Tokens, b: ConsistencyBand) => (b === 'moderate' ? alpha(bandHex(t, b), 0.55) : bandHex(t, b));
/** a band's colour for its name in words: the light band's too pale to read */
const bandInk = (t: Tokens, b: ConsistencyBand) => bandHex(t, b);

/** an easy week: TrainerRoad's recovery week, 40% under your usual */
const EASY = 0.6;
const fmtH = (h: number) => `${Math.round(h * 10) / 10}`;
const halfHour = (h: number) => Math.round(h * 2) / 2;
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const weeksList = (starts: string[]) => {
  const d = starts.map((s) => fmtDate(s, 'd MMM'));
  return d.length === 1 ? `the week of ${d[0]}` : `the weeks of ${d.slice(0, -1).join(', ')} and ${d[d.length - 1]}`;
};

const stored = <T,>(key: string, fallback: T): T => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v ?? fallback;
  } catch {
    return fallback;
  }
};
const store = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
};

export function ConsistencyCard({ className }: { className?: string }) {
  const t = useTokens();
  const { data, isLoading } = useApi<ConsistencyData | null>('/consistency');
  const [what, setWhat] = useState<What>('ride');
  const [view, setView] = useState<'now' | 'ahead'>(() => (stored<string>('consistency.view', 'now') === 'ahead' ? 'ahead' : 'now'));
  const [changes, setChanges] = useState<Record<string, WeekChange>>(() => stored('consistency.ahead', {}));
  const weeks = useMemo(() => (data ? data.weeks.slice(-data.main) : []), [data]);
  const canLookAhead = !!data?.ahead?.weeks.length;
  if (isLoading) return <Skeleton className={clsx('h-[420px] !rounded-2xl', className)} />;
  const now = data?.[what];
  const hours = (w: { hours: number; ride: number }) => (what === 'ride' ? w.ride : w.hours);
  const average = mean(weeks.map(hours));
  const ahead = view === 'ahead' && canLookAhead;
  const pickView = (v: 'now' | 'ahead') => {
    setView(v);
    store('consistency.view', v);
  };
  const change = (next: Record<string, WeekChange>) => {
    // weeks gone by drop off
    const first = data?.ahead?.weeks[0]?.start ?? '';
    const kept = Object.fromEntries(Object.entries(next).filter(([k]) => k >= first));
    setChanges(kept);
    store('consistency.ahead', kept);
  };
  return (
    <Card
      className={className}
      title="Consistency"
      subtitle={
        !data
          ? 'How evenly your hours spread week to week, scored as TrainerRoad does'
          : ahead
            ? `The ${data.main}-week score as the weeks ahead are done, to ${fmtDate(addDays(parseISO(data.ahead!.weeks[data.ahead!.weeks.length - 1].start), 6), 'd MMM')}: ${data.ahead!.source === 'trainerroad' ? 'TrainerRoad’s plan' : 'the plan'} for them, or what you set`
            : `How evenly your hours spread week to week, scored as TrainerRoad does · the last ${data.main} complete weeks, to ${fmtDate(data.through, 'd MMM')}`
      }
      actions={
        <>
          {canLookAhead && (
            <Segmented
              size="sm"
              value={ahead ? 'ahead' : 'now'}
              onChange={pickView}
              options={[
                { value: 'now', label: 'So far' },
                { value: 'ahead', label: 'Ahead', title: 'The score over the next weeks, with a break or easy weeks if you’re taking them' },
              ]}
            />
          )}
          <Segmented
            size="sm"
            value={what}
            onChange={setWhat}
            options={[
              { value: 'ride', label: 'Riding' },
              { value: 'all', label: 'All training' },
            ]}
          />
        </>
      }
    >
      {!data || !now ? (
        <p className="py-8 text-center text-[13px] text-muted">A consistency score needs at least a complete week of training.</p>
      ) : ahead ? (
        <Ahead data={data} what={what} now={now.score} changes={changes} onChange={change} />
      ) : (
        <>
          <div className="grid gap-5 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:items-center">
            <div>
              <div className="flex items-baseline gap-2">
                <span className="figure text-[52px] text-ink">{now.score}</span>
                <span className="text-[13px] text-muted">/ 100</span>
              </div>
              <BandChip score={now.score} />
              <p className="mt-2 text-[12.5px] text-ink-2">
                {consistencyBand(now.score).hint} · {average.toFixed(1)} h a week on average.
              </p>
            </div>
            <Scale score={now.score} typical={data.typical} plan={data.plan} />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <div>
              <div className="mb-1 text-[12px] font-medium text-ink-2">The weeks behind it</div>
              <WeeksChart weeks={weeks.map((w) => ({ start: w.start, hours: hours(w) }))} mean={average} />
            </div>
            <div>
              <div className="mb-1 text-[12px] font-medium text-ink-2">The {data.main}-week score, week by week</div>
              <HistoryChart history={data.history} what={what} />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {data.windows.map((w) => {
              const s = w[what];
              return (
                <div key={w.weeks} className={clsx('rounded-xl border px-3 py-2', w.weeks === data.main ? 'border-line-strong' : 'border-line')}>
                  <div className="text-[11px] text-muted">Last {w.weeks} weeks</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="figure text-[19px] text-ink">{s ?? '–'}</span>
                    {s != null && (
                      <span className="text-[11px] font-semibold" style={{ color: bandInk(t, consistencyBand(s).id) }}>
                        {consistencyBand(s).label}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted">{(what === 'ride' ? w.rideHours : w.allHours).toFixed(1)} h a week</div>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-[11.5px] leading-5 text-muted">
            Score = 100 − (SD of weekly hours ÷ average weekly hours × 100), floored at 0: 100 is the same hours every week. Weeks without training count, the week under way doesn’t until it’s done.
          </p>
        </>
      )}
    </Card>
  );
}

function BandChip({ score }: { score: number }) {
  const t = useTokens();
  const b = consistencyBand(score);
  return (
    <span
      className="mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase"
      style={b.id === 'moderate' ? { background: alpha(bandHex(t, b.id), 0.16), color: bandInk(t, b.id) } : { background: bandColor(t, b.id), color: '#fff' }}
    >
      {b.label}
    </span>
  );
}

/**
 * The weeks ahead, each as planned (with what's done of this one) or as you set it, and the score as
 * each is done: what a break does to it, how long it stays in it, and the least that holds it.
 */
function Ahead({ data, what, now, changes, onChange }: { data: ConsistencyData; what: What; now: number; changes: Record<string, WeekChange>; onChange: (c: Record<string, WeekChange>) => void }) {
  const t = useTokens();
  const plan = data.ahead!;
  const hours = (w: { hours: number; ride: number }) => (what === 'ride' ? w.ride : w.hours);
  const done = data.weeks.map(hours);
  const usual = mean(done.slice(-data.main));
  const rows = plan.weeks.map((w) => {
    const floor = hours(w.done);
    const planned = floor + hours(w.planned);
    const c = changes[w.start];
    const easy = Math.max(floor, halfHour(usual * EASY));
    const own = c?.[what];
    const value = own != null ? Math.max(floor, own) : c?.mode === 'easy' ? easy : c?.mode === 'off' ? floor : planned;
    const mode: Mode | 'own' = own != null ? 'own' : (c?.mode ?? 'plan');
    return { w, floor, planned, easy, value, mode };
  });
  const values = rows.map((r) => r.value);
  const scores = projectedScores(done, values, data.main).map((s) => (s == null ? null : Math.round(s)));
  const last = scores[scores.length - 1];
  const end = fmtDate(addDays(parseISO(plan.weeks[plan.weeks.length - 1].start), 6), 'd MMM');
  // weeks under half your usual, or set under the plan: what a break is made of
  const light = rows.map((r, i) => (r.value < usual / 2 || r.value < r.planned - 0.01 ? i : -1)).filter((i) => i >= 0);
  const band = consistencyBand(now);
  const holds = scores.every((s) => s != null && s >= band.min);
  const hold = light.length && !holds && band.min > 0 ? hoursToHold(done, values, light, band.min, { window: data.main, floors: rows.map((r) => r.floor) }) : null;
  const lastLight = light.length ? plan.weeks[light[light.length - 1]].start : null;
  const changed = Object.keys(changes).length > 0;
  const verb = what === 'ride' ? 'Riding' : 'Training';
  // the twelve weeks behind the last score: the complete ones, then those ahead
  const window = [...data.weeks.slice(-(data.main - rows.length)).map((w) => ({ start: w.start, hours: hours(w) })), ...rows.map((r) => ({ start: r.w.start, hours: r.value, ahead: true }))];
  const set = (start: string, c: WeekChange | null) => {
    const next = { ...changes };
    if (c) next[start] = c;
    else delete next[start];
    onChange(next);
  };

  return (
    <>
      <div className="grid gap-5 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:items-center">
        <div>
          <div className="text-[11.5px] font-medium text-muted">By {end}</div>
          <div className="flex items-baseline gap-2">
            <span className="figure text-[52px] text-ink">{last ?? '–'}</span>
            <span className="text-[13px] text-muted">/ 100</span>
            {last != null && last !== now && (
              <span className={clsx('text-[13px] font-semibold', last < now ? 'text-critical' : 'text-good-text')}>
                {last < now ? '−' : '+'}
                {Math.abs(last - now)}
              </span>
            )}
          </div>
          {last != null && <BandChip score={last} />}
          <p className="mt-2 text-[12.5px] text-ink-2">
            {now} now, {band.label.toLowerCase()}. {usual.toFixed(1)} h a week is your usual.
          </p>
        </div>
        {last != null && <Scale score={last} was={now} label={`By ${end}`} typical={data.typical} plan={data.plan} />}
      </div>

      {light.length > 0 && lastLight && (
        <div className="mt-4 rounded-xl border border-line bg-surface-2/60 px-3.5 py-2.5 text-[12.5px] leading-5 text-ink-2">
          {holds ? (
            <>
              You stay <b className="text-ink">{band.label.toLowerCase()}</b> through {weeksList(light.map((i) => plan.weeks[i].start))}.{' '}
            </>
          ) : hold != null ? (
            <>
              {verb} at least <b className="text-ink">{fmtH(hold)} h</b> in {light.length > 1 ? 'each of ' : ''}
              {weeksList(light.map((i) => plan.weeks[i].start))} keeps you <b className="text-ink">{band.label.toLowerCase()}</b> ({band.min}+) through {light.length > 1 ? 'them' : 'it'}.{' '}
            </>
          ) : null}
          {light.length > 1 ? 'They stay' : 'It stays'} in your {data.main}-week score until {fmtDate(addDays(parseISO(lastLight), data.main * 7 + 6), 'd MMM')}.
        </div>
      )}

      <div className="mt-4 divide-y divide-line rounded-xl border border-line">
        {rows.map((r, i) => {
          const s = scores[i];
          const first = i === 0;
          const label = fmtDate(r.w.start, 'd MMM');
          const sessions = r.w.sessions.filter((x) => what === 'all' || x.sport === 'ride');
          return (
            <div key={r.w.start} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto_5.5rem_5.5rem]">
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-ink">
                  Week of {label}
                  {first && <span className="ml-1.5 text-[11px] font-normal text-muted">this week</span>}
                </div>
                <div className="truncate text-[11.5px] text-muted" title={sessions.map((x) => `${fmtDate(x.date, 'EEE d')}: ${x.title}, ${fmtH(x.hours)} h`).join('\n')}>
                  {first && r.floor > 0 && <>{fmtH(r.floor)} h done · </>}
                  {fmtH(hours(r.w.planned))} h {plan.source === 'trainerroad' ? 'in TrainerRoad' : 'planned'}
                  {sessions.length > 0 && <>: {sessions.map((x) => x.title).join(', ')}</>}
                </div>
              </div>
              {/* on a phone: the score beside the week, then how you'll ride it below */}
              <div className="order-3 col-span-2 flex items-center justify-between gap-2 sm:order-none sm:col-span-1 sm:contents">
                <Segmented
                  size="sm"
                  value={r.mode}
                  onChange={(m) => set(r.w.start, m === 'plan' ? null : { mode: m as Exclude<Mode, 'plan'> })}
                  options={[
                    { value: 'plan', label: 'Plan', title: `As planned: ${fmtH(r.planned)} h` },
                    { value: 'easy', label: 'Easy', title: `An easy week, 40% under your usual: ${fmtH(r.easy)} h` },
                    { value: 'off', label: 'Off', title: first && r.floor > 0 ? `Nothing more this week: ${fmtH(r.floor)} h` : 'A week off' },
                  ]}
                />
                <label className="flex items-center gap-1.5 text-[12px] text-muted">
                  <HoursInput value={r.value} onChange={(h) => set(r.w.start, { ...changes[r.w.start], [what]: h })} label={`Hours in the week of ${label}`} />h
                </label>
              </div>
              <div className="order-2 flex items-baseline justify-end gap-1.5 sm:order-none" title={s != null ? `The ${data.main}-week score once the week of ${label} is done` : undefined}>
                <span className="text-[11px] text-muted">→</span>
                <span className="figure text-[17px] text-ink">{s ?? '–'}</span>
                {s != null && (
                  <span className="text-[11px] font-semibold" style={{ color: bandInk(t, consistencyBand(s).id) }}>
                    {consistencyBand(s).label}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {changed && (
        <div className="mt-2 flex justify-end">
          <Button size="sm" variant="ghost" onClick={() => onChange({})}>
            Back to the plan
          </Button>
        </div>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <div>
          <div className="mb-1 text-[12px] font-medium text-ink-2">The {data.main} weeks to {end}</div>
          <WeeksChart weeks={window} mean={mean(window.map((w) => w.hours))} />
        </div>
        <div>
          <div className="mb-1 text-[12px] font-medium text-ink-2">The {data.main}-week score, and where it’s heading</div>
          <HistoryChart history={data.history.slice(-26)} what={what} ahead={rows.map((r, i) => ({ week: r.w.start, score: scores[i] }))} />
        </div>
      </div>

      <p className="mt-3 text-[11.5px] leading-5 text-muted">
        Each week starts as {plan.source === 'trainerroad' ? 'TrainerRoad plans it' : 'planned'}, with what you’ve done of this one; easy is 40% under your usual. The plan is followed for four weeks. Setting a week here doesn’t change the plan: the PMC and FTP forecasts follow {plan.source === 'trainerroad' ? 'TrainerRoad' : 'the plan'}, so put a break there too.
      </p>
    </>
  );
}

/** Hours, typed: the score follows as you type; what you typed stays while it reads the same. */
function HoursInput({ value, onChange, label }: { value: number; onChange: (h: number) => void; label: string }) {
  const [text, setText] = useState(fmtH(value));
  useEffect(() => {
    setText((cur) => (cur.trim() !== '' && Number(cur) === Math.round(value * 10) / 10 ? cur : fmtH(value)));
  }, [value]);
  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      step={0.5}
      aria-label={label}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const h = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(h) && h >= 0 && h <= 80) onChange(h);
      }}
      onBlur={() => setText(fmtH(value))}
      className="tnum h-8 w-[4.25rem] rounded-lg border border-line bg-surface px-2 text-right text-[13px] text-ink shadow-sm hover:border-line-strong focus:border-accent focus:ring-3 focus:ring-accent-soft focus:outline-none"
    />
  );
}

/** The 0–100 scale in its four bands, with you, the typical athlete and a plan with recovery weeks on it. */
function Scale({ score, was, label = 'You', typical, plan }: { score: number; was?: number; label?: string; typical: number; plan: number }) {
  const t = useTokens();
  return (
    <div className="pt-2">
      <div className="relative">
        <div className="flex h-3.5 gap-[3px] overflow-hidden rounded-full">
          {CONSISTENCY_BANDS.map((b) => (
            <div key={b.id} style={{ flexGrow: b.max - b.min, background: bandColor(t, b.id) }} title={`${b.label} (${b.min}–${b.max}): ${b.hint}`} />
          ))}
        </div>
        {[typical, plan].map((v) => (
          <div key={v} className="absolute -top-1.5 h-6 w-[2px] -translate-x-1/2 rounded-full bg-ink" style={{ left: `${v}%` }} />
        ))}
        {was != null && was !== score && <div className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] bg-surface shadow-sm" style={{ left: `${was}%`, borderColor: bandColor(t, consistencyBand(was).id) }} title={`Now: ${was}`} />}
        <div className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface shadow" style={{ left: `${score}%`, background: bandColor(t, consistencyBand(score).id) }} title={`${label}: ${score}`} />
      </div>
      <div className="tnum relative mt-1.5 h-4 text-[10.5px] text-muted">
        {[0, 20, 45, 65, 100].map((v) => (
          <span key={v} className={clsx('absolute', v === 0 ? '' : v === 100 ? '-translate-x-full' : '-translate-x-1/2')} style={{ left: `${v}%` }}>
            {v}
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full border-2 border-surface shadow" style={{ background: bandColor(t, consistencyBand(score).id) }} />
          {label}, {score}
        </span>
        {was != null && was !== score && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full border-2 bg-surface" style={{ borderColor: bandColor(t, consistencyBand(was).id) }} />
            Now, {was}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-[2px] rounded-full bg-ink" />~{typical} the typical athlete
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-[2px] rounded-full bg-ink" />~{plan} a plan with a 40%-lighter recovery week
        </span>
      </div>
    </div>
  );
}

/** Each week's hours, those ahead outlined, against the average; weeks under half of it in red. */
function WeeksChart({ weeks, mean }: { weeks: { start: string; hours: number; ahead?: boolean }[]; mean: number }) {
  const t = useTokens();
  const option = useMemo(
    () => ({
      animation: false,
      grid: { left: 30, right: 8, top: 14, bottom: 22 },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (ps: any) => {
          const w = weeks[ps[0].dataIndex];
          return `<b>Week of ${fmtDate(w.start, 'd MMM')}</b>${tipRow(t.series[0], w.ahead ? 'Hours, ahead' : 'Hours', `${w.hours.toFixed(1)} h`)}`;
        },
      },
      xAxis: { type: 'category', data: weeks.map((w) => fmtDate(w.start, 'd MMM')), ...axisStyle(t, { grid: false }), axisLabel: { color: t.muted, fontSize: 10, hideOverlap: true } },
      yAxis: valueAxis(t, { splitNumber: 3, axisLabel: { color: t.muted, fontSize: 10, formatter: '{value} h' } }),
      series: [
        {
          type: 'bar',
          barMaxWidth: 18,
          data: weeks.map((w) => {
            const c = w.hours < mean / 2 ? t.critical : t.series[0];
            return { value: Math.round(w.hours * 10) / 10, itemStyle: w.ahead ? { color: alpha(c, 0.18), borderColor: alpha(c, 0.9), borderWidth: 1.5, borderType: 'dashed', borderRadius: [3, 3, 0, 0] } : { color: alpha(c, c === t.critical ? 0.7 : 0.75), borderRadius: [3, 3, 0, 0] } };
          }),
          markLine: { symbol: 'none', silent: true, data: [{ yAxis: Math.round(mean * 10) / 10 }], lineStyle: { color: t.ink2, type: 'dashed', width: 1 }, label: { color: t.ink2, fontSize: 10, formatter: 'average {c} h', position: 'insideEndTop' } },
        },
      ],
    }),
    [weeks, mean, t],
  );
  return <Chart option={option} height={170} />;
}

function HistoryChart({ history, what, ahead }: { history: ConsistencyData['history']; what: What; ahead?: { week: string; score: number | null }[] }) {
  const t = useTokens();
  const option = useMemo(() => {
    const lastPoint = history[history.length - 1];
    const tip = (label: string, s: number | null) => `<b>${label}</b>${s != null ? tipRow(bandColor(t, consistencyBand(s).id), 'Score', `${s} · ${consistencyBand(s).label}`) : ''}`;
    return {
      animation: false,
      grid: { left: 30, right: 8, top: 14, bottom: 22 },
      tooltip: {
        trigger: 'item',
        ...tooltipStyle(t),
        formatter: (p: any) => (p.seriesIndex === 1 ? tip(`Once the week of ${fmtDate(ahead![p.dataIndex - 1]?.week ?? lastPoint.week, 'd MMM')} is done`, p.value[1]) : tip(`To the week of ${fmtDate(history[p.dataIndex].week, 'd MMM yyyy')}`, history[p.dataIndex][what])),
      },
      xAxis: { type: 'time', ...axisStyle(t, { grid: false }), axisLabel: { color: t.muted, fontSize: 10, hideOverlap: true } },
      yAxis: valueAxis(t, { min: 0, max: 100, interval: 25, axisLabel: { color: t.muted, fontSize: 10 } }),
      series: [
        {
          type: 'line',
          showSymbol: false,
          symbolSize: 6,
          data: history.map((h) => [parseISO(h.week).getTime(), h[what]]),
          lineStyle: { color: t.ink2, width: 2 },
          itemStyle: { color: t.ink2 },
          // the bands behind the line
          markArea: { silent: true, data: CONSISTENCY_BANDS.map((b) => [{ yAxis: b.min, itemStyle: { color: alpha(bandHex(t, b.id), b.id === 'moderate' ? 0.04 : 0.08) } }, { yAxis: b.max }]) },
        },
        ...(ahead?.length && lastPoint
          ? [
              {
                type: 'line',
                symbol: 'circle',
                symbolSize: 7,
                data: [[parseISO(lastPoint.week).getTime(), lastPoint[what]], ...ahead.map((a) => [parseISO(a.week).getTime(), a.score])],
                lineStyle: { color: t.ink2, width: 2, type: 'dashed' },
                itemStyle: { color: t.surface, borderColor: t.ink2, borderWidth: 2 },
              },
            ]
          : []),
      ],
    };
  }, [history, what, ahead, t]);
  return <Chart option={option} height={170} />;
}
