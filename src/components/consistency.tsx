/**
 * Consistency, as TrainerRoad scores it (shared/analytics/consistency.ts): the score on its scale,
 * the weeks behind it, and how it has moved.
 */
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { parseISO } from 'date-fns';
import { CONSISTENCY_BANDS, consistencyBand, type ConsistencyBand } from '../../shared/analytics/consistency';
import { useApi } from '../lib/api';
import { alpha, useTokens, type Tokens } from '../lib/theme';
import { fmtDate } from '../lib/format';
import { Chart, axisStyle, tipRow, tooltipStyle, valueAxis } from './Chart';
import { Card, Segmented, Skeleton } from './ui';

export interface ConsistencyData {
  through: string;
  main: number;
  ride: { score: number; band: ConsistencyBand } | null;
  all: { score: number; band: ConsistencyBand } | null;
  windows: { weeks: number; ride: number | null; all: number | null; rideHours: number; allHours: number }[];
  weeks: { start: string; hours: number; ride: number }[];
  history: { week: string; ride: number | null; all: number | null }[];
  typical: number;
  plan: number;
}

/** TrainerRoad's colours for the bands: red, purple, light blue, blue */
const bandHex = (t: Tokens, b: ConsistencyBand) => ({ erratic: t.critical, uneven: t.series[6], moderate: t.series[0], steady: t.series[0] })[b];
export const bandColor = (t: Tokens, b: ConsistencyBand) => (b === 'moderate' ? alpha(bandHex(t, b), 0.55) : bandHex(t, b));

export function ConsistencyCard({ className }: { className?: string }) {
  const t = useTokens();
  const { data, isLoading } = useApi<ConsistencyData | null>('/consistency');
  const [what, setWhat] = useState<'ride' | 'all'>('ride');
  const weeks = useMemo(() => (data ? data.weeks.slice(-data.main) : []), [data]);
  if (isLoading) return <Skeleton className={clsx('h-[420px] !rounded-2xl', className)} />;
  const now = data?.[what];
  const hours = (w: { hours: number; ride: number }) => (what === 'ride' ? w.ride : w.hours);
  const mean = weeks.length ? weeks.reduce((s, w) => s + hours(w), 0) / weeks.length : 0;
  return (
    <Card
      className={className}
      title="Consistency"
      subtitle={data ? `How evenly your hours spread week to week, scored as TrainerRoad does · the last ${data.main} complete weeks, to ${fmtDate(data.through, 'd MMM')}` : 'How evenly your hours spread week to week, scored as TrainerRoad does'}
      actions={
        <Segmented
          size="sm"
          value={what}
          onChange={setWhat}
          options={[
            { value: 'ride', label: 'Riding' },
            { value: 'all', label: 'All training' },
          ]}
        />
      }
    >
      {!data || !now ? (
        <p className="py-8 text-center text-[13px] text-muted">A consistency score needs at least a complete week of training.</p>
      ) : (
        <>
          <div className="grid gap-5 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:items-center">
            <div>
              <div className="flex items-baseline gap-2">
                <span className="figure text-[52px] text-ink">{now.score}</span>
                <span className="text-[13px] text-muted">/ 100</span>
              </div>
              <span className="mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide text-white uppercase" style={{ background: bandColor(t, now.band) }}>
                {consistencyBand(now.score).label}
              </span>
              <p className="mt-2 text-[12.5px] text-ink-2">
                {consistencyBand(now.score).hint} · {mean.toFixed(1)} h a week on average.
              </p>
            </div>
            <Scale score={now.score} typical={data.typical} plan={data.plan} />
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <div>
              <div className="mb-1 text-[12px] font-medium text-ink-2">The weeks behind it</div>
              <WeeksChart weeks={weeks} hours={hours} mean={mean} />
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
                      <span className="text-[11px] font-semibold" style={{ color: bandColor(t, consistencyBand(s).id) }}>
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

/** The 0–100 scale in its four bands, with you, the typical athlete and a plan with recovery weeks on it. */
function Scale({ score, typical, plan }: { score: number; typical: number; plan: number }) {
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
        <div className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface shadow" style={{ left: `${score}%`, background: bandColor(t, consistencyBand(score).id) }} title={`You: ${score}`} />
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
          You, {score}
        </span>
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

function WeeksChart({ weeks, hours, mean }: { weeks: ConsistencyData['weeks']; hours: (w: ConsistencyData['weeks'][number]) => number; mean: number }) {
  const t = useTokens();
  const option = useMemo(
    () => ({
      animation: false,
      grid: { left: 30, right: 8, top: 14, bottom: 22 },
      tooltip: { trigger: 'axis', ...tooltipStyle(t), formatter: (ps: any) => `<b>Week of ${fmtDate(weeks[ps[0].dataIndex].start, 'd MMM')}</b>${tipRow(t.series[0], 'Hours', `${hours(weeks[ps[0].dataIndex]).toFixed(1)} h`)}` },
      xAxis: { type: 'category', data: weeks.map((w) => fmtDate(w.start, 'd MMM')), ...axisStyle(t, { grid: false }), axisLabel: { color: t.muted, fontSize: 10, hideOverlap: true } },
      yAxis: valueAxis(t, { splitNumber: 3, axisLabel: { color: t.muted, fontSize: 10, formatter: '{value} h' } }),
      series: [
        {
          type: 'bar',
          barMaxWidth: 18,
          data: weeks.map((w) => ({ value: Math.round(hours(w) * 10) / 10, itemStyle: { color: hours(w) < mean / 2 ? alpha(t.critical, 0.7) : alpha(t.series[0], 0.75), borderRadius: [3, 3, 0, 0] } })),
          markLine: { symbol: 'none', silent: true, data: [{ yAxis: Math.round(mean * 10) / 10 }], lineStyle: { color: t.ink2, type: 'dashed', width: 1 }, label: { color: t.ink2, fontSize: 10, formatter: 'average {c} h', position: 'insideEndTop' } },
        },
      ],
    }),
    [weeks, hours, mean, t],
  );
  return <Chart option={option} height={170} />;
}

function HistoryChart({ history, what }: { history: ConsistencyData['history']; what: 'ride' | 'all' }) {
  const t = useTokens();
  const option = useMemo(
    () => ({
      animation: false,
      grid: { left: 30, right: 8, top: 14, bottom: 22 },
      tooltip: { trigger: 'axis', ...tooltipStyle(t), formatter: (ps: any) => { const h = history[ps[0].dataIndex]; const s = h[what]; return `<b>To the week of ${fmtDate(h.week, 'd MMM yyyy')}</b>${s != null ? tipRow(bandColor(t, consistencyBand(s).id), 'Score', `${s} · ${consistencyBand(s).label}`) : ''}`; } },
      xAxis: { type: 'time', ...axisStyle(t, { grid: false }), axisLabel: { color: t.muted, fontSize: 10, hideOverlap: true } },
      yAxis: valueAxis(t, { min: 0, max: 100, interval: 25, axisLabel: { color: t.muted, fontSize: 10 } }),
      series: [
        {
          type: 'line',
          showSymbol: false,
          data: history.map((h) => [parseISO(h.week).getTime(), h[what]]),
          lineStyle: { color: t.ink2, width: 2 },
          itemStyle: { color: t.ink2 },
          // the bands behind the line
          markArea: { silent: true, data: CONSISTENCY_BANDS.map((b) => [{ yAxis: b.min, itemStyle: { color: alpha(bandHex(t, b.id), b.id === 'moderate' ? 0.04 : 0.08) } }, { yAxis: b.max }]) },
        },
      ],
    }),
    [history, what, t],
  );
  return <Chart option={option} height={170} />;
}
