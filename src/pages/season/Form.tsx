import { useMemo, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { addDays, parseISO, subDays } from 'date-fns';
import type { PmcPoint, RaceEvent } from '../../../shared/types';
import { formZone } from '../../../shared/analytics/pmc';
import { qs, useApi } from '../../lib/api';
import { alpha, useTokens } from '../../lib/theme';
import { useInspect } from '../../lib/inspect';
import { fmtDate, iso } from '../../lib/format';
import { completionMatters, signed, useForecast, type ForecastData } from '../../lib/forecast';
import { Chart, axisStyle, legendStyle, tipRow, tooltipStyle, valueAxis } from '../../components/Chart';
import { FormLegend, formColor } from '../../components/charts';
import { RampChart } from '../../components/load';
import { ConsistencyCard } from '../../components/consistency';
import { Card, PageHeader, Segmented, Skeleton } from '../../components/ui';

type Span = '42' | '90' | '180' | '365' | '730' | 'all';
const SPANS: { value: Span; label: string }[] = [
  { value: '42', label: '6 wk' },
  { value: '90', label: '3 mo' },
  { value: '180', label: '6 mo' },
  { value: '365', label: '1 yr' },
  { value: '730', label: '2 yr' },
  { value: 'all', label: 'All' },
];

/**
 * Fitness, fatigue and form — the performance management chart: as ridden, over any span of your
 * history, and over the next four weeks of TrainerRoad's plan (as far as its planned TSS is final),
 * as written and at the share of it you usually ride. With where you are now, your peak, how fast
 * fitness is moving week to week, and how consistent your weeks have been.
 */
export function SeasonForm({ lens }: { lens: ReactNode }) {
  const t = useTokens();
  const [span, setSpan] = useState<Span>('180');
  const today = iso(new Date());
  const from = span === 'all' ? '2000-01-01' : iso(subDays(parseISO(today), Number(span)));
  // to past the horizon: the server stops the projection at four weeks
  const pmc = useApi<PmcPoint[]>(`/pmc${qs({ from, to: iso(addDays(parseISO(today), 35)) })}`, { placeholderData: (p) => p });
  const all = useApi<PmcPoint[]>(`/pmc${qs({ from: '2000-01-01', to: today })}`);
  const f = useForecast();
  const events = useApi<RaceEvent[]>('/events');
  const points = pmc.data ?? [];
  const past = points.filter((p) => !p.projected);
  // today as the rest of the app has it (today's planned workout in, if it's still to ride)
  const now = points.find((p) => p.date === today) ?? past[past.length - 1];
  const weekAgo = now ? points.find((p) => p.date === iso(subDays(parseISO(now.date), 7))) : undefined;
  // the highest fitness you've had, today's included
  const peak = useMemo(() => [...(all.data ?? []).filter((p) => !p.projected), ...(now ? [now] : [])].reduce<PmcPoint | null>((m, p) => (!m || p.ctl > m.ctl ? p : m), null), [all.data, now]);
  const d = f.data ?? null;
  const end = d?.raceDay ?? d?.horizon ?? null;
  const zone = now ? formZone(now.tsb, now.ctl) : null;

  return (
    <>
      <PageHeader
        eyebrow="Season"
        title="Fitness, fatigue and form"
        subtitle="Your performance management chart: as ridden, and over the next four weeks of TrainerRoad’s plan"
        actions={lens}
      />

      {/* ---- where you are ---- */}
      <section className="card mb-4 grid grid-cols-2 gap-px overflow-hidden bg-line sm:grid-cols-3 xl:grid-cols-6" aria-label="Now">
        <Fig label="Fitness" dot={t.ctl} value={now ? Math.round(now.ctl) : '–'} sub="CTL · the last 42 days" />
        <Fig label="Fatigue" dot={t.atl} value={now ? Math.round(now.atl) : '–'} sub="ATL" />
        <Fig label="Form" dot={zone ? formColor(t, zone.id) : t.tsb} value={now ? signed(now.tsb) : '–'} sub={zone ? zone.label : 'TSB'} />
        <Fig label="Ramp" value={now && weekAgo ? <Delta v={now.ctl - weekAgo.ctl} suffix="" /> : '–'} sub={now && weekAgo ? `fitness in 7 days · ${rampWord(now.ctl - weekAgo.ctl)}` : 'fitness in 7 days'} />
        <Fig label="Peak fitness" value={peak ? Math.round(peak.ctl) : '–'} sub={peak ? (now && peak.date === now.date ? 'today: your highest yet' : `${fmtDate(peak.date, 'd MMM yyyy')}${now ? ` · now ${Math.round((now.ctl / peak.ctl) * 100)}%` : ''}`) : ''} />
        <Fig
          label={end && d?.raceDay ? 'On race day' : `In ${end ? Math.round(end.days / 7) : 4} weeks`}
          value={end ? Math.round(end.written.ctl) : '–'}
          sub={end ? `form ${signed(end.written.tsb)} · ${end.written.formLabel.toLowerCase()}` : 'needs TrainerRoad’s plan'}
        />
      </section>

      {/* ---- the chart ---- */}
      <Card
        className="mb-4"
        title="Performance management chart"
        subtitle={`Fitness (42-day load), fatigue (7-day) and form (their difference) day by day, the day’s load beneath${d?.plan?.source ? ', then TrainerRoad’s next four weeks, dashed' + (completionMatters(d.plan.completion) ? ` (dotted: at the ${Math.round(d.plan.completion! * 100)}% of it you usually ride)` : '') : ''}. Click a day to open it.`}
        actions={<Segmented size="sm" value={span} onChange={setSpan} options={SPANS} />}
      >
        {pmc.isLoading && !pmc.data ? <Skeleton className="h-[440px]" /> : <PmcChart points={points} d={d} events={events.data ?? []} height={440} />}
        <div className="mt-3">
          <FormLegend />
        </div>
      </Card>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <Card title="Ramp" subtitle="Fitness gained or lost each week: up to 5 a week is a solid build; above 8, injury and illness risk climb">
          {past.length ? <RampChart points={past} /> : <Skeleton className="h-[220px]" />}
        </Card>
        <ConsistencyCard />
      </div>
    </>
  );
}

const rampWord = (r: number) => (r > 8 ? 'very steep' : r > 5 ? 'steep' : r >= 1 ? 'building' : r > -1 ? 'holding' : 'losing fitness');

function Delta({ v, suffix }: { v: number; suffix: string }) {
  return (
    <span className={clsx(v > 0.5 ? 'text-good-text' : v < -0.5 ? 'text-serious' : 'text-muted')}>
      {signed(v, 1)}
      <span className="text-muted">{suffix}</span>
    </span>
  );
}

function Fig({ label, value, sub, dot }: { label: string; value: ReactNode; sub: ReactNode; dot?: string }) {
  return (
    <div className="min-w-0 bg-surface px-5 py-4">
      <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
        {dot && <span className="h-2 w-2 rounded-full" style={{ background: dot }} />}
        {label}
      </div>
      <div className="figure mt-1 text-[26px] text-ink">{value}</div>
      <div className="mt-0.5 truncate text-[11.5px] text-muted">{sub}</div>
    </div>
  );
}

const zoneOf = (tsb: number, ctl: number) => formZone(tsb, ctl).id;

/**
 * Fitness and fatigue as lines with the day's load beneath, form as bars in its zones' colours;
 * the projection dashed, and at your usual completion dotted; today and every race marked.
 */
function PmcChart({ points, d, events, height }: { points: PmcPoint[]; d: ForecastData | null; events: RaceEvent[]; height: number }) {
  const t = useTokens();
  const { open } = useInspect();
  const option = useMemo(() => {
    const ts = (date: string) => parseISO(date).getTime();
    const past = points.filter((p) => !p.projected);
    const future = points.filter((p) => p.projected);
    const last = past[past.length - 1];
    const first = points[0]?.date;
    const end = points[points.length - 1]?.date;
    const usual = completionMatters(d?.plan?.completion) ? (d?.ahead ?? []).filter((p) => p.ctlUsual != null) : [];
    const races = events.filter((e) => first && end && e.date >= first && e.date <= end);
    const top = 44;
    const gap = 30;
    const avail = height - top - 26 - gap;
    const h1 = Math.round(avail * 0.62);
    const grids = [
      { left: 44, right: 44, top, height: h1 },
      { left: 44, right: 44, top: top + h1 + gap, height: avail - h1 },
    ];
    const line = (color: string, width: number, type: 'solid' | 'dashed' | 'dotted' = 'solid') => ({ type: 'line', showSymbol: false, smooth: 0.2, lineStyle: { color, width, type, cap: 'round' }, itemStyle: { color }, xAxisIndex: 0, yAxisIndex: 0, emphasis: { disabled: true } });
    const from = (p: PmcPoint | undefined) => (p ? [[ts(p.date), p.ctl]] : []);
    const series: any[] = [
      {
        type: 'bar',
        name: 'Load',
        xAxisIndex: 0,
        yAxisIndex: 1,
        barMaxWidth: 6,
        itemStyle: { color: alpha(t.ink2, 0.3) },
        data: points.map((p) => ({ value: [ts(p.date), Math.round(p.tss)], itemStyle: { color: alpha(t.ink2, p.projected ? 0.1 : 0.2), borderRadius: [2, 2, 0, 0] } })),
        z: 1,
      },
      {
        ...line(t.ctl, 2.5),
        name: 'Fitness',
        data: past.map((p) => [ts(p.date), p.ctl]),
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: alpha(t.ctl, 0.16) }, { offset: 1, color: alpha(t.ctl, 0.01) }] } },
        z: 4,
        markLine: {
          symbol: 'none',
          silent: true,
          data: [
            ...(last ? [{ xAxis: ts(last.date), lineStyle: { color: t.ink2, width: 1 }, label: { formatter: 'Today', color: t.ink2, fontSize: 10, fontWeight: 600, position: 'insideEndTop' } }] : []),
            ...races.map((e) => ({ xAxis: ts(e.date), lineStyle: { color: e.priority === 'A' ? t.critical : alpha(t.critical, 0.55), type: e.priority === 'A' ? 'solid' : 'dashed', width: 1 }, label: { formatter: `${e.priority} · ${e.name}`, color: t.ink2, fontSize: 10, position: 'insideEndTop' } })),
          ],
        },
      },
      { ...line(alpha(t.atl, 0.85), 1.5), name: 'Fatigue', data: past.map((p) => [ts(p.date), p.atl]), z: 3 },
      ...(future.length
        ? [
            { ...line(t.ctl, 2.5, 'dashed'), name: 'Fitness, planned', data: [...from(last), ...future.map((p) => [ts(p.date), p.ctl])], z: 4 },
            { ...line(alpha(t.atl, 0.7), 1.5, 'dashed'), name: 'Fatigue, planned', data: [...(last ? [[ts(last.date), last.atl]] : []), ...future.map((p) => [ts(p.date), p.atl])], z: 3 },
          ]
        : []),
      ...(usual.length ? [{ ...line(alpha(t.ctl, 0.55), 1.5, 'dotted'), name: 'At your usual completion', data: [...from(last), ...usual.map((p) => [ts(p.date), p.ctlUsual])], z: 3 }] : []),
      {
        type: 'bar',
        name: 'Form',
        xAxisIndex: 1,
        yAxisIndex: 2,
        barMaxWidth: 6,
        data: points.map((p) => ({ value: [ts(p.date), Math.round(p.tsb * 10) / 10], itemStyle: { color: alpha(formColor(t, zoneOf(p.tsb, p.ctl)), p.projected ? 0.45 : 0.95), borderRadius: 2 } })),
      },
    ];
    const byDate = new Map(points.map((p) => [p.date, p]));
    const usualBy = new Map(usual.map((p) => [p.date, p]));
    const raceOn = new Map(races.map((e) => [e.date, e]));
    return {
      animation: false,
      grid: grids,
      axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { color: t.lineStrong, width: 1 } },
      legend: { ...legendStyle(t), left: 0, right: 'auto', data: ['Fitness', 'Fatigue', 'Load', ...(future.length ? ['Fitness, planned'] : []), ...(usual.length ? ['At your usual completion'] : [])] },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (ps: any) => {
          const x = (Array.isArray(ps) ? ps : [ps])[0]?.value?.[0];
          if (x == null) return '';
          const date = new Date(x).toISOString().slice(0, 10);
          const p = byDate.get(date);
          if (!p) return '';
          const z = formZone(p.tsb, p.ctl);
          const race = raceOn.get(date);
          const u = usualBy.get(date);
          return `<div style="font-weight:600;margin-bottom:4px">${fmtDate(date, 'EEE d MMM yyyy')}${p.projected ? ' · planned' : ''}${race ? ` · ${race.priority} ${race.name}` : ''}</div>${tipRow(t.ctl, 'Fitness', p.ctl.toFixed(1))}${tipRow(t.atl, 'Fatigue', p.atl.toFixed(1))}${tipRow(formColor(t, z.id), 'Form', `${signed(p.tsb, 1)} · ${z.label}`)}${tipRow(alpha(t.ink2, 0.3), p.projected ? 'Planned' : 'Load', p.tss ? `${Math.round(p.tss)} TSS` : 'rest')}${u && u.ctlUsual != null ? tipRow(alpha(t.ctl, 0.55), 'At your usual completion', `${u.ctlUsual.toFixed(1)} · form ${signed(u.tsbUsual ?? 0, 1)}`) : ''}`;
        },
      },
      xAxis: grids.map((_, i) => ({ type: 'time', gridIndex: i, min: first ? ts(first) : undefined, max: end ? ts(end) : undefined, ...axisStyle(t, { grid: false }), axisLine: { show: i === 1, lineStyle: { color: t.lineStrong } }, axisLabel: { show: i === 1, color: t.muted, fontSize: 11, hideOverlap: true } })),
      yAxis: [
        valueAxis(t, { gridIndex: 0, name: 'Fitness · fatigue', scale: true, splitNumber: 4, nameTextStyle: { color: t.muted, fontSize: 10, align: 'left', padding: [0, 0, 0, -36] } }),
        { type: 'value', gridIndex: 0, position: 'right', name: 'TSS', max: (v: { max: number }) => Math.max(100, Math.ceil((v.max * 2.6) / 100) * 100), splitLine: { show: false }, axisLabel: { color: t.muted, fontSize: 10 }, nameTextStyle: { color: t.muted, fontSize: 10 }, axisLine: { show: false }, axisTick: { show: false } },
        valueAxis(t, { gridIndex: 1, name: 'Form', splitNumber: 2, nameTextStyle: { color: t.muted, fontSize: 10, align: 'left', padding: [0, 0, 0, -36] } }),
      ],
      series,
    };
  }, [points, d, events, t, height]);
  return (
    <Chart
      option={option}
      height={height}
      onReady={(chart) => {
        chart.getZr().on('click', (e: any) => {
          const pt = [e.offsetX, e.offsetY];
          for (const gi of [0, 1]) {
            if (chart.containPixel({ gridIndex: gi }, pt)) {
              const v = chart.convertFromPixel({ gridIndex: gi }, pt) as number[];
              if (v?.[0] != null) open('d', new Date(v[0]).toISOString().slice(0, 10));
              return;
            }
          }
        });
      }}
    />
  );
}
