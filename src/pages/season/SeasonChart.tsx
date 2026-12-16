import { useMemo } from 'react';
import { parseISO } from 'date-fns';
import type { PmcPoint, RaceEvent } from '../../../shared/types';
import { alpha, useTokens, type Tokens } from '../../lib/theme';
import { fmtDate } from '../../lib/format';
import { completionMatters, signed, type FitnessDay, type ForecastData } from '../../lib/forecast';
import { Chart, axisStyle, legendStyle, tipRow, tooltipStyle, valueAxis } from '../../components/Chart';
import { formColor } from '../../components/charts';
import type { PlanPhase } from '../../components/plan';
import { niceBounds, showsFtp } from '../../components/fitness';

const zoneOf = (tsb: number, ctl: number) => {
  const rel = ctl > 5 ? tsb / ctl : tsb / 30;
  return rel >= 0.25 ? 'transition' : rel >= 0.05 ? 'fresh' : rel >= -0.1 ? 'neutral' : rel >= -0.3 ? 'optimal' : 'overload';
};
const PRIORITY_RANK: Record<string, number> = { A: 0, B: 1, C: 2 };
const ts = (date: string) => parseISO(date).getTime();
const dayOf = (x: number) => new Date(x).toISOString().slice(0, 10);

/** Today and every race in range, as vertical marks. */
function marks(t: Tokens, today: string | undefined, races: RaceEvent[], height: number) {
  return {
    symbol: 'none',
    silent: true,
    data: [
      ...(today ? [{ xAxis: ts(today), lineStyle: { color: t.ink2, type: 'solid', width: 1 }, label: { formatter: 'Today', color: t.ink2, fontSize: 10, fontWeight: 600, position: 'insideEndTop' } }] : []),
      ...races.map((e) => ({ xAxis: ts(e.date), lineStyle: { color: e.priority === 'A' ? t.critical : alpha(t.critical, 0.55), type: e.priority === 'A' ? 'solid' : 'dashed', width: 1 }, label: { formatter: `${e.priority} · ${e.name}`, color: t.ink2, fontSize: 10, position: 'insideEndTop', width: height - 14, overflow: 'truncate' } })),
    ],
  };
}

/** A click anywhere on the plot picks the day under it. */
function pickHandlers(onPick: ((date: string) => void) | undefined, grids: number[]) {
  if (!onPick) return {};
  return {
    onEvents: {
      click: (p: any) => {
        const x = p?.value?.[0] ?? p?.data?.value?.[0];
        if (x != null) onPick(dayOf(x));
      },
    },
    onReady: (chart: any) => {
      chart.getZr().on('click', (e: any) => {
        if (e.target) return;
        const pt = [e.offsetX, e.offsetY];
        for (const gi of grids) {
          if (chart.containPixel({ gridIndex: gi }, pt)) {
            const v = chart.convertFromPixel({ gridIndex: gi }, pt) as number[];
            if (v?.[0] != null) onPick(dayOf(v[0]));
            return;
          }
        }
      });
    },
  };
}

/**
 * The season in fitness and form: as they were, then ridden forward on TrainerRoad's plan — as
 * written, and (dashed) at the share of it you've been riding — with form underneath, the plan's
 * phases behind, and every race marked. A click picks that week out of the timeline below.
 */
export function FitnessChart({ history, d, events, phases, height = 340, onPick }: { history: PmcPoint[]; d: ForecastData | null; events: RaceEvent[]; phases: PlanPhase[]; height?: number; onPick?: (date: string) => void }) {
  const t = useTokens();
  const option = useMemo(() => {
    const past = history.filter((p) => !p.projected);
    const now = past[past.length - 1];
    const end = d?.end ?? now?.date;
    const usual = completionMatters(d?.plan?.completion) && d?.ahead.some((p) => p.ctlUsual != null);
    const top = 48;
    const gap = 30;
    const avail = height - top - 28 - gap;
    const h1 = Math.round(avail * 0.64);
    const grids = [
      { left: 40, right: 30, top, height: h1 },
      { left: 40, right: 30, top: top + h1 + gap, height: avail - h1 },
    ];
    const line = (color: string, width: number, type: 'solid' | 'dashed' | 'dotted' = 'solid') => ({ type: 'line' as const, showSymbol: false, smooth: 0.25, lineStyle: { color, width, type, cap: 'round' as const }, itemStyle: { color }, emphasis: { disabled: true } });
    const from = past[0]?.date;
    const races = events.filter((e) => from && e.date >= from && (!end || e.date <= end)).sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    const ahead = d?.ahead ?? [];
    const series: any[] = [
      {
        ...line(t.ctl, 2.5),
        name: 'Fitness',
        data: past.map((p) => [ts(p.date), p.ctl]),
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: alpha(t.ctl, 0.16) }, { offset: 1, color: alpha(t.ctl, 0.01) }] } },
        markLine: marks(t, now?.date, races, h1),
        markArea: {
          silent: true,
          label: { color: t.muted, fontSize: 10, position: 'insideBottomLeft', distance: [6, 6] },
          // TrainerRoad's phases that overlap the chart, cut to it, alternating in shade
          data: phases
            .filter((p) => p.start && p.end && from && p.end >= from && (!end || p.start <= end))
            .map((p, i) => [{ xAxis: ts(p.start! < from! ? from! : p.start!), name: p.name ?? '', itemStyle: { color: alpha(t.ink2, i % 2 ? (t.dark ? 0.05 : 0.03) : t.dark ? 0.09 : 0.055) } }, { xAxis: ts(end && p.end! > end ? end : p.end!) }]),
        },
      },
      { ...line(alpha(t.atl, 0.8), 1.5), name: 'Fatigue', data: past.map((p) => [ts(p.date), p.atl]) },
      ...(now && ahead.length
        ? [
            {
              ...line(t.ctl, 2.5),
              name: 'As planned',
              z: 6,
              data: [[ts(now.date), now.ctl], ...ahead.map((p) => [ts(p.date), p.ctl])],
              lineStyle: { color: t.ctl, width: 2.5, type: [6, 4], cap: 'round' },
              endLabel: { show: true, formatter: (p: any) => `${Math.round(p.value[1])}`, color: t.ink, fontSize: 11, fontWeight: 600, distance: 4 },
            },
            { ...line(alpha(t.atl, 0.6), 1.25, 'dashed'), name: 'Fatigue ahead', data: [[ts(now.date), now.atl], ...ahead.map((p) => [ts(p.date), p.atl])] },
            ...(usual ? [{ ...line(alpha(t.ctl, 0.55), 1.5, 'dotted'), name: 'At your usual completion', data: [[ts(now.date), now.ctl], ...ahead.map((p) => [ts(p.date), p.ctlUsual])] }] : []),
          ]
        : []),
      {
        type: 'bar',
        name: 'Form',
        xAxisIndex: 1,
        yAxisIndex: 1,
        barMaxWidth: 5,
        barCategoryGap: '30%',
        data: [...past.map((p) => ({ date: p.date, tsb: p.tsb, ctl: p.ctl, ahead: false })), ...ahead.map((p) => ({ date: p.date, tsb: p.tsb, ctl: p.ctl, ahead: true }))].map((p) => ({
          value: [ts(p.date), Math.round(p.tsb * 10) / 10],
          itemStyle: { color: alpha(formColor(t, zoneOf(p.tsb, p.ctl)), p.ahead ? 0.5 : 0.95), borderRadius: 2 },
        })),
      },
    ];
    const hist = new Map(past.map((p) => [p.date, p]));
    const fwd = new Map(ahead.map((p) => [p.date, p]));
    return {
      animation: false,
      grid: grids,
      axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { color: t.lineStrong, width: 1 } },
      legend: { ...legendStyle(t), left: 0, right: 'auto', data: ['Fitness', 'Fatigue', ...(ahead.length ? ['As planned'] : []), ...(usual ? ['At your usual completion'] : [])] },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (ps: any) => {
          const x = (Array.isArray(ps) ? ps : [ps])[0]?.value?.[0];
          if (x == null) return '';
          const date = dayOf(x);
          const race = races.find((e) => e.date === date);
          const head = `<div style="font-weight:600;margin-bottom:4px">${fmtDate(date, 'EEE d MMM yyyy')}${race ? ` · ${race.priority} ${race.name}` : ''}</div>`;
          const h = hist.get(date);
          if (h) return `${head}${tipRow(t.ctl, 'Fitness', h.ctl.toFixed(1))}${tipRow(t.atl, 'Fatigue', h.atl.toFixed(1))}${tipRow(formColor(t, zoneOf(h.tsb, h.ctl)), 'Form', signed(h.tsb, 1))}${tipRow(t.lineStrong, 'Load', `${Math.round(h.tss)} TSS`)}`;
          const r = fwd.get(date);
          if (!r) return head;
          return `${head}${tipRow(t.ctl, 'Fitness', r.ctl.toFixed(1))}${tipRow(t.atl, 'Fatigue', r.atl.toFixed(1))}${tipRow(formColor(t, zoneOf(r.tsb, r.ctl)), 'Form', signed(r.tsb, 1))}${tipRow(t.lineStrong, 'Planned', r.load ? `${r.load} TSS` : 'rest')}${usual && r.ctlUsual != null ? tipRow(alpha(t.ctl, 0.55), 'At your usual completion', `${r.ctlUsual.toFixed(1)} · form ${signed(r.tsbUsual ?? 0, 1)}`) : ''}<div style="opacity:.6;font-size:11px;margin-top:6px">Click to see the week</div>`;
        },
      },
      xAxis: grids.map((_, i) => ({ type: 'time', gridIndex: i, min: from ? ts(from) : undefined, max: end ? ts(end) : undefined, ...axisStyle(t, { grid: false }), axisLine: { show: i === 1, lineStyle: { color: t.lineStrong } }, axisLabel: { show: i === 1, color: t.muted, fontSize: 11, hideOverlap: true } })),
      yAxis: [
        valueAxis(t, { gridIndex: 0, name: 'Fitness', nameTextStyle: { color: t.muted, fontSize: 10, align: 'left', padding: [0, 0, 0, -28] }, scale: true, splitNumber: 3 }),
        valueAxis(t, { gridIndex: 1, name: 'Form', nameTextStyle: { color: t.muted, fontSize: 10, align: 'left', padding: [0, 0, 0, -28] }, splitNumber: 2 }),
      ],
      series: series.map((s) => (s.type === 'line' ? { ...s, xAxisIndex: 0, yAxisIndex: 0 } : s)),
    };
  }, [history, d, events, phases, t, height]);
  return <Chart option={option} height={height} {...pickHandlers(onPick, [0, 1])} />;
}

/**
 * FTP: as it stood each day (never rewritten by a later ride), your best 20 minutes at 95 % as
 * dots against it, then where the fitness model takes it on TrainerRoad's plan — the middle of
 * the forecast drawn, half of forecasts like it landing in the darker band and four in five in the
 * lighter one — with TrainerRoad's own numbers.
 */
export function FtpChart({ days, d, events, height = 340, onPick }: { days: FitnessDay[]; d: ForecastData | null; events: RaceEvent[]; height?: number; onPick?: (date: string) => void }) {
  const t = useTokens();
  const option = useMemo(() => {
    const end = d?.end;
    const shown = days.filter((x) => !end || x.date <= end);
    const past = shown.filter((x) => !x.ahead);
    const ahead = shown.filter((x) => x.ahead && x.mid != null);
    const last = past[past.length - 1];
    const today = d?.today ?? last?.date;
    const usual = completionMatters(d?.plan?.completion) && ahead.some((x) => x.usual != null && x.usual !== x.mid);
    const from = shown[0]?.date;
    const races = events.filter((e) => from && e.date >= from && (!end || e.date <= end)).sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    const start = last ? [[ts(last.date), last.ftp]] : [];
    const band = (lo: keyof FitnessDay, hi: keyof FitnessDay, name: string, a: number) => [
      { type: 'line', name: `${name}-lo`, stack: name, silent: true, showSymbol: false, smooth: 0.2, data: [...(last ? [[ts(last.date), last.ftp]] : []), ...ahead.map((x) => [ts(x.date), x[lo] as number])], lineStyle: { opacity: 0 }, tooltip: { show: false }, z: 1 },
      { type: 'line', name: `${name}-hi`, stack: name, silent: true, showSymbol: false, smooth: 0.2, data: [...(last ? [[ts(last.date), 0]] : []), ...ahead.map((x) => [ts(x.date), (x[hi] as number) - (x[lo] as number)])], lineStyle: { opacity: 0 }, areaStyle: { color: alpha(t.power, a) }, tooltip: { show: false }, z: 1 },
    ];
    const series: any[] = [
      ...band('lo80', 'hi80', 'b80', t.dark ? 0.1 : 0.08),
      ...band('lo', 'hi', 'b50', t.dark ? 0.16 : 0.13),
      {
        type: 'line',
        name: 'FTP',
        showSymbol: false,
        // as it stood each day: it changes on the day of the ride that moved it
        step: 'end',
        z: 5,
        data: past.map((x) => [ts(x.date), x.ftp]),
        lineStyle: { color: t.power, width: 2.5, cap: 'round' },
        itemStyle: { color: t.power },
        markLine: marks(t, today, races, height - 90),
      },
      {
        type: 'scatter',
        name: 'Best 20 min',
        symbolSize: 5,
        z: 4,
        data: past.filter(showsFtp).map((x) => [ts(x.date), x.best]),
        itemStyle: { color: alpha(t.power, 0.45), borderColor: alpha(t.power, 0.8), borderWidth: 1 },
      },
      ...(ahead.length
        ? [
            {
              type: 'line',
              name: 'Forecast',
              showSymbol: false,
              smooth: 0.2,
              z: 6,
              data: [...start, ...ahead.map((x) => [ts(x.date), x.mid])],
              lineStyle: { color: t.power, width: 2.5, type: [6, 4], cap: 'round' },
              itemStyle: { color: t.power },
              endLabel: { show: true, formatter: (p: any) => `${Math.round(p.value[1])} W`, color: t.ink, fontSize: 11, fontWeight: 600, distance: 4 },
            },
          ]
        : []),
      ...(usual ? [{ type: 'line', name: 'At your usual completion', showSymbol: false, smooth: 0.2, z: 5, data: [...start, ...ahead.map((x) => [ts(x.date), x.usual])], lineStyle: { color: alpha(t.power, 0.6), width: 1.5, type: 'dotted' }, itemStyle: { color: alpha(t.power, 0.6) } }] : []),
    ];
    if (d?.trainerRoad && (d.trainerRoad.now != null || d.trainerRoad.predicted.length)) {
      series.push({
        type: 'scatter',
        name: 'TrainerRoad',
        symbol: 'diamond',
        symbolSize: 11,
        z: 7,
        itemStyle: { color: t.series[3], borderColor: t.surface, borderWidth: 2 },
        data: [...(d.trainerRoad.now != null && today ? [{ value: [ts(today), d.trainerRoad.now], label: 'its FTP now' }] : []), ...d.trainerRoad.predicted.filter((p) => !end || p.date <= end).map((p) => ({ value: [ts(p.date), p.value], label: `predicted for ${fmtDate(p.date, 'd MMM')}` }))],
        tooltip: { trigger: 'item', formatter: (p: any) => `<b>TrainerRoad</b>${tipRow(t.series[3], p.data.label, `${p.value[1]} W`)}` },
      });
    }
    const values = [...past.map((x) => x.ftp), ...past.filter(showsFtp).map((x) => x.best!), ...ahead.flatMap((x) => [x.lo80 ?? x.mid!, x.hi80 ?? x.mid!]), ...(d?.trainerRoad?.predicted.filter((p) => !end || p.date <= end).map((p) => p.value) ?? []), ...(d?.trainerRoad?.now ? [d.trainerRoad.now] : [])].filter((v) => v > 50);
    const yb = values.length ? niceBounds(values) : null;
    const byDate = new Map(shown.map((x) => [x.date, x]));
    return {
      animation: false,
      grid: { left: 48, right: 58, top: 48, bottom: 28 },
      legend: { ...legendStyle(t), left: 0, right: 'auto', data: ['FTP', 'Best 20 min', ...(ahead.length ? ['Forecast'] : []), ...(usual ? ['At your usual completion'] : []), ...(series.some((s) => s.name === 'TrainerRoad') ? ['TrainerRoad'] : [])] },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (ps: any) => {
          const x = (Array.isArray(ps) ? ps : [ps])[0]?.value?.[0];
          if (x == null) return '';
          const date = dayOf(x);
          const p = byDate.get(date);
          const race = races.find((e) => e.date === date);
          const head = `<div style="font-weight:600;margin-bottom:4px">${fmtDate(date, 'EEE d MMM yyyy')}${race ? ` · ${race.priority} ${race.name}` : ''}</div>`;
          if (!p) return head;
          if (!p.ahead) return `${head}${tipRow(t.power, 'FTP', `${Math.round(p.ftp)} W`)}${showsFtp(p) ? tipRow(alpha(t.power, 0.5), 'Best 20 min', `${p.best20} W (${p.best} W as FTP)`) : ''}${tipRow(t.lineStrong, 'Load', p.load ? `${p.load} TSS` : 'rest')}`;
          return `${head}${tipRow(t.power, 'Forecast', `${p.mid} W`)}${tipRow(alpha(t.power, 0.3), 'Likely', `${p.lo}–${p.hi} W`)}${tipRow(alpha(t.power, 0.15), '4 in 5', `${p.lo80}–${p.hi80} W`)}${usual && p.usual != null ? tipRow(alpha(t.power, 0.6), 'At your usual completion', `${p.usual} W`) : ''}${tipRow(t.lineStrong, 'Planned', p.load ? `${p.load} TSS` : 'rest')}`;
        },
      },
      xAxis: { type: 'time', min: from ? ts(from) : undefined, max: end ? ts(end) : undefined, ...axisStyle(t, { grid: false }), axisLabel: { color: t.muted, fontSize: 11, hideOverlap: true } },
      yAxis: valueAxis(t, { name: 'FTP', ...(yb ?? {}), nameTextStyle: { color: t.muted, fontSize: 10, align: 'left', padding: [0, 0, 0, -36] }, axisLabel: { color: t.muted, fontSize: 11, formatter: '{value} W' } }),
      series,
    };
  }, [days, d, events, t, height]);
  return <Chart option={option} height={height} {...pickHandlers(onPick, [0])} />;
}
