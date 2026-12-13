import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { parseISO } from 'date-fns';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { FTP_SOURCES, valueOn, type FtpAgreement, type FtpEvent, type FtpPoint, type ZoneLevel } from '../../shared/analytics/trainerroad';
import { useApi } from '../lib/api';
import { alpha, useTokens } from '../lib/theme';
import { fmtDate, fmtDuration, fmtNum, iso } from '../lib/format';
import { Card, PageHeader, SportIcon, Spinner, Stat } from '../components/ui';
import { Chart, axisStyle, legendStyle, tipRow, tooltipStyle, valueAxis } from '../components/Chart';
import { surveyFailed, surveyText, type TrainerRoadRide } from '../components/trainerroad';
import { PlanWeeksChart, UnplannedNote, complianceText, usePlanOutlook, type FtpPath, type PlanOutlook } from '../components/plan';

interface Forecast {
  date: string;
  trainerRoad: number;
  app: number | null;
  range: [number, number] | null;
  days: number;
}

interface Insights {
  status: { mode: 'account' | 'calendar' | null; lastSyncAt: string | null; lastError: string | null; accountError: string | null; syncing: boolean };
  read: string | null;
  ftp: { trainerRoad: number | null; app: number | null; events: FtpEvent[]; agreement: FtpAgreement | null; since: string | null; forecasts: Forecast[]; plannedThrough: string | null; appSeries: FtpPoint[]; from: string } | null;
  ai: { can: boolean | null; reason: string | null; status: string | null; modelVersion: string | null; detected: number | null; next: string | null; changed: string | null; lastViewed: string | null } | null;
  levels: ZoneLevel[];
  levelsAt: string | null;
  plan: {
    name: string | null;
    volume: unknown;
    start: string | null;
    end: string | null;
    current: { name: string; start: string | null; end: string | null } | null;
    phases: { name: string | null; plan: string | null; volume: unknown; start: string; end: string | null }[];
  } | null;
  rides: TrainerRoadRide[];
}

const KIND: Record<FtpEvent['kind'], string> = {
  applied: 'Applied',
  detected: 'Not applied',
  pending: 'Waiting for you to accept it',
  predicted: 'Predicted',
};
/** AI FTP Detection's status, in words */
const AI_STATUS: Record<string, string> = {
  CanPredict: 'has what it needs',
  NoData: 'has no data yet',
  NoRecentData: 'needs more recent rides',
  NoActivities: 'has no rides to go on',
};
const signed = (x: number, unit = ' W') => `${x > 0.5 ? '+' : x < -0.5 ? '−' : ''}${Math.abs(Math.round(x))}${unit}`;
const pct = (x: number) => `${x > 0.005 ? '+' : x < -0.005 ? '−' : ''}${Math.abs(Math.round(x * 100))}%`;

/** The two FTPs through time: each one's in effect, AI FTP Detection's finds, and what each expects next. */
function FtpChart({ f, path }: { f: NonNullable<Insights['ftp']>; path: FtpPath[] }) {
  const t = useTokens();
  const option = useMemo(() => {
    const today = iso(new Date());
    const x = (d: string) => parseISO(d).getTime();
    const tr = t.series[3];
    // TrainerRoad's FTP over its current stretch: an earlier one, left a year or more unchanged, isn't drawn
    const applied = f.events.filter((e) => e.kind === 'applied' && (!f.since || e.date >= f.since));
    const appLine = f.app != null ? [...f.appSeries.map((p) => [x(p.date), p.value]), [x(today), f.app]] : [];
    const trLine = applied.length ? [...applied.map((e) => [x(e.date), e.value]), [x(today), applied[applied.length - 1].value]] : [];
    const found = f.events.filter((e) => (e.kind === 'detected' || e.kind === 'pending') && e.date >= f.from);
    const ahead = (from: number | null, to: (p: Forecast) => number | null) =>
      f.forecasts.flatMap((p) => (from != null && to(p) != null ? [[x(today), from], [x(p.date), to(p)], null] : []));
    const series: Record<string, unknown>[] = [
      { type: 'line', name: 'This app', step: 'end', data: appLine, showSymbol: false, lineStyle: { color: t.accent, width: 2 }, itemStyle: { color: t.accent } },
      { type: 'line', name: 'TrainerRoad', step: 'end', data: trLine, showSymbol: false, lineStyle: { color: tr, width: 2 }, itemStyle: { color: tr } },
      { type: 'scatter', name: 'AI FTP Detection', data: found.map((e) => [x(e.date), e.value]), symbol: 'diamond', symbolSize: 11, itemStyle: { color: tr } },
      { type: 'line', name: 'TrainerRoad’s prediction', data: ahead(f.trainerRoad, (p) => p.trainerRoad), connectNulls: false, symbol: 'circle', symbolSize: 6, lineStyle: { color: tr, type: 'dashed' }, itemStyle: { color: tr } },
      // this app's own outlook, week by week as far as rides are planned (else to TrainerRoad's prediction)
      path.length && f.app != null
        ? { type: 'line', name: 'This app’s forecast', data: [[x(today), f.app], ...path.map((p) => [x(p.date), p.value])], showSymbol: false, lineStyle: { color: t.accent, type: 'dashed' }, itemStyle: { color: t.accent } }
        : { type: 'line', name: 'This app’s forecast', data: ahead(f.app, (p) => p.app), connectNulls: false, symbol: 'circle', symbolSize: 6, lineStyle: { color: t.accent, type: 'dashed' }, itemStyle: { color: t.accent } },
      // the plausible models' range
      ...(path.length
        ? [
            { type: 'line', stack: 'range', silent: true, showSymbol: false, data: path.map((p) => [x(p.date), p.low]), lineStyle: { opacity: 0 }, tooltip: { show: false } },
            { type: 'line', stack: 'range', silent: true, showSymbol: false, data: path.map((p) => [x(p.date), p.high - p.low]), lineStyle: { opacity: 0 }, areaStyle: { color: alpha(t.accent, 0.14) }, tooltip: { show: false } },
          ]
        : f.forecasts
            .filter((p) => p.range)
            .map((p) => ({ type: 'line', name: 'This app’s forecast', data: [[x(p.date), p.range![0]], [x(p.date), p.range![1]]], showSymbol: false, silent: true, lineStyle: { color: alpha(t.accent, 0.3), width: 8 }, tooltip: { show: false } }))),
    ];
    return {
      animation: false,
      // the legend gets its own row: on a phone it spans the width and would sit on the axis name
      grid: { left: 52, right: 16, top: 60, bottom: 28 },
      legend: { ...legendStyle(t), data: ['This app', 'TrainerRoad', ...(found.length ? ['AI FTP Detection'] : []), ...(f.forecasts.length ? ['TrainerRoad’s prediction'] : []), ...(path.length || f.forecasts.length ? ['This app’s forecast'] : [])] },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (ps: { axisValue: number }[]) => {
          const d = iso(new Date(ps[0].axisValue));
          const a = d <= today ? valueOn(f.appSeries, d) : null;
          const r = d <= today ? valueOn(applied, d) : null;
          const ev = f.events.filter((e) => e.date === d);
          return `<b>${fmtDate(d, 'EEE d MMM yyyy')}</b>${a != null ? tipRow(t.accent, 'This app', `${a} W`) : ''}${r != null ? tipRow(tr, 'TrainerRoad', `${r} W`) : ''}${ev.map((e) => tipRow('transparent', KIND[e.kind], `${e.value} W`)).join('')}`;
        },
      },
      xAxis: { type: 'time', ...axisStyle(t, { grid: false }), axisLabel: { color: t.muted, fontSize: 11, hideOverlap: true, formatter: (v: number) => fmtDate(new Date(v), 'd MMM') } },
      yAxis: valueAxis(t, { scale: true, minInterval: 1, name: 'FTP (W)', nameTextStyle: { color: t.ink2, fontSize: 11, align: 'left', padding: [0, 0, 0, -40] } }),
      series,
    };
  }, [f, path, t]);
  return <Chart option={option} height={300} />;
}

function FtpCard({ f, ai, outlook }: { f: NonNullable<Insights['ftp']>; ai: Insights['ai']; outlook: PlanOutlook | undefined }) {
  const path = outlook?.ftp.app?.path ?? [];
  const end = path[path.length - 1] ?? null;
  const diff = f.trainerRoad != null && f.app != null ? f.trainerRoad - f.app : null;
  const a = f.agreement;
  // records from before TrainerRoad's current stretch: left out of the comparison, and folded in the table
  const [showEarlier, setShowEarlier] = useState(false);
  const earlier = f.since ? f.events.filter((e) => e.date < f.since!) : [];
  const recent = f.events.filter((e) => !earlier.includes(e));
  const years = earlier.length ? [...new Set([earlier[0].date.slice(0, 4), earlier[earlier.length - 1].date.slice(0, 4)])].join('–') : null;
  const row = (e: FtpEvent) => (
    <tr key={`${e.date}-${e.kind}-${e.value}`} className="border-b border-line/60 last:border-0">
      <td className="py-1.5 whitespace-nowrap">{fmtDate(e.date, 'd MMM yyyy')}</td>
      <td className="pl-3 text-right whitespace-nowrap">{e.value} W</td>
      <td className="pl-3 text-right whitespace-nowrap">{e.app != null ? `${e.app} W` : '–'}</td>
      <td className="pl-3 text-right whitespace-nowrap">{e.diff != null ? signed(e.diff) : '–'}</td>
      <td className="pl-4 text-ink-2">
        {KIND[e.kind]}
        {/* 0: from before TrainerRoad kept a source */}
        {Number(e.source) > 0 && FTP_SOURCES[Number(e.source)] ? <span className="text-muted"> · {FTP_SOURCES[Number(e.source)]}</span> : null}
        {e.lowConfidence ? ' (low confidence)' : ''}
      </td>
    </tr>
  );
  return (
    <Card
      title="FTP: TrainerRoad’s and this app’s"
      subtitle="TrainerRoad’s FTP as you, a test or AI FTP Detection set it, what AI FTP Detection found and predicts, against this app’s own daily estimate from your power (Thresholds)"
      actions={
        <Link to="/season" className="flex items-center gap-1 text-xs text-accent hover:underline">
          Race-day forecast <ArrowRight className="h-3 w-3" />
        </Link>
      }
    >
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="TrainerRoad" value={f.trainerRoad ?? '–'} unit="W" sub="in use there" />
        {ai?.detected != null || !f.forecasts.length ? (
          <Stat label="AI FTP Detection" value={ai?.detected ?? '–'} unit="W" sub={ai?.detected != null && f.trainerRoad != null ? `${signed(ai.detected - f.trainerRoad)} on TrainerRoad’s` : 'nothing found'} />
        ) : (
          <Stat label="AI FTP prediction" value={f.forecasts[0].trainerRoad} unit="W" sub={`for ${fmtDate(f.forecasts[0].date, 'd MMM')}`} />
        )}
        <Stat label="This app" value={f.app ?? '–'} unit="W" sub="today’s estimate" />
        <Stat label="Difference" value={diff != null ? signed(diff, '') : '–'} unit="W" sub={diff != null && f.app ? `TrainerRoad’s, ${pct(diff / f.app)}` : undefined} />
      </div>
      {!f.forecasts.length && end && f.app != null && (
        <p className="mt-4 text-[13px] leading-relaxed text-ink-2">
          AI FTP has no prediction out now{ai?.next ? `; it can run again from ${fmtDate(ai.next, 'd MMM')}` : ''}. This app’s fitness model, riding TrainerRoad’s plan to {fmtDate(end.date, 'd MMM')}, expects <b className="text-ink">{end.value} W</b>
          {end.low !== end.high ? ` (${end.low}–${end.high} W)` : ''} by then, from {f.app} W now.
        </p>
      )}
      {f.forecasts.map((p) => (
        <p key={p.date} className="mt-4 text-[13px] leading-relaxed text-ink-2">
          TrainerRoad predicts <b className="text-ink">{p.trainerRoad} W</b> by {fmtDate(p.date, 'EEE d MMM')}, in {p.days} days.{' '}
          {p.app != null ? (
            <>
              This app’s fitness model, riding TrainerRoad’s plan until then, expects <b className="text-ink">{p.app} W</b>
              {p.range && p.range[0] !== p.range[1] ? ` (likely ${p.range[0]}–${p.range[1]} W)` : ''}
              {Math.abs(p.trainerRoad - p.app) < 1 ? ': the same.' : `: TrainerRoad’s is ${Math.abs(Math.round(p.trainerRoad - p.app))} W ${p.trainerRoad > p.app ? 'higher' : 'lower'}.`}
            </>
          ) : (
            p.days > 28 ? 'This app forecasts four weeks ahead at most: TrainerRoad’s planned TSS isn’t final past that.' : 'This app’s fitness model can’t say yet: it needs more rides with power to learn from.'
          )}
          {f.plannedThrough && f.plannedThrough < p.date ? ` TrainerRoad’s plan runs out on ${fmtDate(f.plannedThrough, 'd MMM')}; after that the forecast counts no riding.` : ''}
        </p>
      ))}
      <div className="mt-4">
        <FtpChart f={f} path={path} />
      </div>
      {a && f.since && (
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Since {fmtDate(f.since, 'd MMM yyyy')}, TrainerRoad’s FTP has been{' '}
          {Math.abs(a.mean) < 0.5 ? 'level with this app’s on average' : `${Math.abs(Math.round(a.mean))} W (${Math.abs(Math.round(a.meanPct * 100))}%) ${a.mean < 0 ? 'under' : 'over'} this app’s on average`}, {Math.round(a.meanAbs)} W apart either way on a
          typical day ({a.days} days).
          {years ? ` Its FTPs from ${years} are left out: a year or more went by without a change, so they weren’t being kept up.` : ''}
        </p>
      )}
      {f.events.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="tnum w-full min-w-[480px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[11px] tracking-wide whitespace-nowrap text-muted uppercase">
                <th className="py-1.5 font-medium">Date</th>
                <th className="pl-3 text-right font-medium">TrainerRoad</th>
                <th className="pl-3 text-right font-medium">This app</th>
                <th className="pl-3 text-right font-medium">Difference</th>
                <th className="pl-4 font-medium">From</th>
              </tr>
            </thead>
            <tbody>
              {[...recent].reverse().map(row)}
              {earlier.length > 0 && (
                <tr className="border-b border-line/60 last:border-0">
                  <td colSpan={5} className="py-1.5">
                    <button type="button" onClick={() => setShowEarlier((x) => !x)} className="text-xs text-accent hover:underline">
                      {showEarlier ? 'Hide' : 'Show'} {earlier.length} from {years}
                    </button>
                  </td>
                </tr>
              )}
              {showEarlier && [...earlier].reverse().map(row)}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function AiCard({ ai }: { ai: NonNullable<Insights['ai']> }) {
  return (
    <Card title="AI FTP Detection" subtitle={`TrainerRoad’s model of your FTP from your rides${ai.modelVersion ? ` · model ${ai.modelVersion}` : ''}`}>
      <div className="grid grid-cols-2 gap-3 text-[13px]">
        <div>
          <div className="text-[11px] text-muted uppercase">Now</div>
          {ai.can == null ? '–' : ai.can ? `can run${ai.status ? `; ${AI_STATUS[ai.status] ?? ai.status}` : ''}` : `can’t run${ai.reason ? `: ${ai.reason}` : ''}`}
        </div>
        <div>
          <div className="text-[11px] text-muted uppercase">Next</div>
          {ai.next ? fmtDate(ai.next, 'EEE d MMM') : '–'}
        </div>
        <div>
          <div className="text-[11px] text-muted uppercase">Finds</div>
          {ai.detected != null ? `${ai.detected} W` : '–'}
        </div>
        <div>
          <div className="text-[11px] text-muted uppercase">FTP last changed</div>
          {ai.changed ? fmtDate(ai.changed, 'EEE d MMM') : '–'}
        </div>
      </div>
    </Card>
  );
}

function LevelsCard({ levels, at }: { levels: ZoneLevel[]; at: string | null }) {
  const t = useTokens();
  return (
    <Card title="Progression levels" subtitle={`TrainerRoad’s 1–10 for what you can do in each zone; the tick is where it expects you by the end of the plan${at ? ` · ${fmtDate(at, 'd MMM')}` : ''}`}>
      <div className="space-y-3">
        {levels.map((l) => (
          <div key={l.id} className="text-[13px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium">{l.zone}</span>
              <span className="tnum">
                <b>{l.level != null ? l.level.toFixed(1) : '–'}</b>
                {l.predicted != null && <span className="text-muted"> → {l.predicted.toFixed(1)}</span>}
              </span>
            </div>
            <div className="relative mt-1 h-1.5 rounded-full bg-surface-3">
              {l.level != null && <div className="h-full rounded-full" style={{ width: `${Math.min(100, l.level * 10)}%`, background: t.accent }} />}
              {l.predicted != null && <div className="absolute top-[-3px] h-3 w-0.5 rounded" style={{ left: `${Math.min(100, l.predicted * 10)}%`, background: t.ink2 }} />}
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              {l.changed?.to != null ? `${l.changed.from != null ? `${l.changed.from.toFixed(1)} → ` : ''}${l.changed.to.toFixed(1)}${l.changed.date ? ` on ${fmtDate(l.changed.date, 'd MMM')}` : ''}` : ''}
              {l.ai?.to != null && l.ai.from != null && l.ai.to !== l.ai.from ? `${l.changed?.to != null ? ' · ' : ''}${l.ai.to.toFixed(1)} with AI FTP Detection’s FTP` : ''}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function PlanCard({ plan, outlook }: { plan: NonNullable<Insights['plan']>; outlook: PlanOutlook | undefined }) {
  const today = iso(new Date());
  return (
    <Card title={plan.name ?? 'Plan'} subtitle={[plan.volume ? `${String(plan.volume)} volume` : null, plan.start && plan.end ? `${fmtDate(plan.start, 'd MMM')} – ${fmtDate(plan.end, 'd MMM yyyy')}` : null].filter(Boolean).join(' · ') || undefined}>
      <div className="space-y-1.5 text-[13px]">
        {plan.phases.map((p) => {
          const now = p.start <= today && (!p.end || p.end >= today);
          return (
            <div key={`${p.start}-${p.name}`} className={now ? 'font-medium text-ink' : 'text-ink-2'}>
              {p.name ?? p.plan ?? 'Phase'}
              {p.plan && p.plan !== p.name ? <span className="text-muted"> · {p.plan}</span> : null}
              <span className="text-muted">
                {' '}
                · {fmtDate(p.start, 'd MMM')}
                {p.end ? ` – ${fmtDate(p.end, 'd MMM')}` : ''}
                {now ? ' · now' : ''}
              </span>
            </div>
          );
        })}
        {!plan.phases.length && plan.current && (
          <div>
            {plan.current.name} now{plan.current.end ? `, to ${fmtDate(plan.current.end, 'd MMM')}` : ''}
          </div>
        )}
      </div>
      {outlook && outlook.weeks.length > 0 && (
        <div className="mt-3">
          <PlanWeeksChart weeks={outlook.weeks.filter((w) => w.when !== 'past' || w.planned.n > 0)} height={140} />
          {outlook.compliance && <p className="mt-1 text-xs text-muted">Followed: {complianceText(outlook.compliance)}.</p>}
          <div className="mt-1.5">
            <UnplannedNote o={outlook} />
          </div>
        </div>
      )}
    </Card>
  );
}

function RidesCard({ rides }: { rides: TrainerRoadRide[] }) {
  return (
    <Card title="Your rides and runs, as TrainerRoad saw them" subtitle="The last four weeks: TrainerRoad’s TSS from its FTP, how you said each ride felt in its survey, and the same activity here" pad={false}>
      <div className="overflow-x-auto px-5 pb-4">
        <table className="tnum w-full min-w-[640px] text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-[11px] tracking-wide text-muted uppercase">
              <th className="py-1.5 font-medium">Date</th>
              <th className="font-medium">Workout</th>
              <th className="text-right font-medium">TSS there</th>
              <th className="text-right font-medium">TSS here</th>
              <th className="pl-4 font-medium">How it felt</th>
            </tr>
          </thead>
          <tbody>
            {rides.map((r) => (
              <tr key={r.id} className="border-b border-line/60 align-top last:border-0">
                <td className="py-1.5 whitespace-nowrap">{r.started ? fmtDate(r.started.slice(0, 10), 'EEE d MMM') : '–'}</td>
                <td>
                  <SportIcon sport={r.sport} className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />
                  {r.activity ? (
                    <Link to={`/activities/${r.activity.id}`} className="text-accent hover:underline">
                      {r.name ?? r.activity.name}
                    </Link>
                  ) : (
                    (r.name ?? '–')
                  )}
                  {r.duration ? <span className="text-muted"> · {fmtDuration(r.duration, { short: true })}</span> : null}
                </td>
                <td className="text-right" title={r.if != null ? `IF ${r.if.toFixed(2)} by TrainerRoad’s FTP` : undefined}>
                  {fmtNum(r.tss)}
                </td>
                <td className="text-right">{r.activity ? fmtNum(r.activity.tss) : '–'}</td>
                <td className={clsx('pl-4', r.survey && surveyFailed(r.survey) ? 'font-medium text-critical' : 'text-ink-2')}>{r.survey ? surveyText(r.survey) : <span className="text-muted">not answered</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rides.length && <p className="py-6 text-center text-xs text-muted">No rides recorded in TrainerRoad in the last four weeks.</p>}
      </div>
    </Card>
  );
}

export function TrainerRoad() {
  // what TrainerRoad says changes with a sync, not by the minute
  const outlook = usePlanOutlook();
  const { data: d, isLoading } = useApi<Insights>('/trainerroad/insights', { refetchInterval: (q) => (q.state.data?.status.syncing ? 3000 : false) });
  const header = <PageHeader title="TrainerRoad" subtitle="TrainerRoad’s view of you beside this app’s: FTP and AI FTP Detection against this app’s model, progression levels, your plan, and how your rides felt" />;
  if (isLoading || !d) return <>{header}<Spinner /></>;
  const s = d.status;
  if (!d.read) {
    const message = !s.mode
      ? 'TrainerRoad isn’t set up yet. Connect it to see its view of you next to this app’s.'
      : s.mode === 'calendar'
        ? 'TrainerRoad is read from its calendar export, which carries the plan only. FTP, AI FTP Detection, progression levels and ride ratings need the TrainerRoad login.'
        : s.lastError
          ? `TrainerRoad couldn’t be read: ${s.lastError}.`
          : 'TrainerRoad hasn’t been read yet. The first sync runs within the hour.';
    const features = [
      ['FTP, side by side', 'TrainerRoad’s FTP and AI FTP Detection against this app’s daily estimate, and how closely they agree'],
      ['Its forecast and ours', 'Where TrainerRoad predicts your FTP by a date, beside this app’s fitness model riding the same plan'],
      ['Progression levels', 'Your levels by zone, where the plan expects them, and what accepting a detected FTP would do'],
      ['How rides felt', 'TrainerRoad’s TSS beside this app’s, with your post-ride survey on each activity'],
    ];
    return (
      <>
        {header}
        <Card>
          <div className="flex flex-col gap-5 md:flex-row md:items-start">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-[13px] font-bold text-ink">TR</div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start gap-2">
                {s.lastError && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />}
                <p className="text-[14px] font-medium text-ink">{message}</p>
              </div>
              {(!s.mode || s.mode === 'calendar') && (
                <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                  {features.map(([title, text]) => (
                    <li key={title} className="rounded-lg bg-surface-2 p-3">
                      <div className="text-[13px] font-medium text-ink">{title}</div>
                      <div className="mt-0.5 text-xs text-muted">{text}</div>
                    </li>
                  ))}
                </ul>
              )}
              <Link to="/settings?tab=connections" className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[13px] font-medium text-white hover:brightness-110">
                {s.mode ? 'Open TrainerRoad settings' : 'Set up TrainerRoad'} <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </Card>
      </>
    );
  }
  return (
    <>
      {header}
      {s.mode !== 'account' && (
        <p className="mb-4 rounded-lg bg-surface-2 p-2.5 text-xs text-ink-2">
          Showing saved TrainerRoad data. <Link to="/settings?tab=connections" className="text-accent hover:underline">Connect your account in Settings</Link> to resume updates.
        </p>
      )}
      {(s.lastError || s.accountError) && (
        <div className="mb-4 flex items-start gap-2 rounded-lg bg-surface-2 p-2.5 text-xs">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
          <span>
            {s.lastError ? `The last sync failed (${s.lastError})` : `Your account couldn’t be read at the last sync (${s.accountError}); the plan still came in from the calendar export`}: what’s here is from {fmtDate(d.read, 'd MMM HH:mm')}.{' '}
            <Link to="/settings?tab=connections" className="text-accent hover:underline">
              TrainerRoad settings
            </Link>
          </span>
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">{d.ftp && <FtpCard f={d.ftp} ai={d.ai} outlook={outlook.data} />}</div>
        <div className="flex min-w-0 flex-col gap-4">
          {d.ai && <AiCard ai={d.ai} />}
          {d.levels.length > 0 && <LevelsCard levels={d.levels} at={d.levelsAt} />}
          {d.plan && <PlanCard plan={d.plan} outlook={outlook.data} />}
        </div>
      </div>
      <div className="mt-4">
        <RidesCard rides={d.rides} />
      </div>
    </>
  );
}
