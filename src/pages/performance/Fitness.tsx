import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { parseISO, subDays } from 'date-fns';
import { ArrowRight } from 'lucide-react';
import { FITNESS_PRIOR } from '../../../shared/analytics/fitness-prior';
import { alpha, useTokens } from '../../lib/theme';
import { useInspect, useInspectLink } from '../../lib/inspect';
import { fmtDate, iso } from '../../lib/format';
import { activityTitle, typeColor, TYPE_LABEL } from '../../lib/session';
import { BAND_HINT, BAND_LABEL, bandColor, useFitness, useForecast, useSignature, wattsDelta, type FitnessDay, type FitnessReport } from '../../lib/forecast';
import { Chart, axisStyle, legendStyle, tipRow, tooltipStyle, valueAxis } from '../../components/Chart';
import { BandSplit, niceBounds, RangeBar, showsFtp } from '../../components/fitness';
import { Card, PageHeader, Segmented, Skeleton } from '../../components/ui';

type Span = '90' | '180' | '365' | '730' | 'all';
const SPANS: { value: Span; label: string }[] = [
  { value: '90', label: '3 mo' },
  { value: '180', label: '6 mo' },
  { value: '365', label: '1 yr' },
  { value: '730', label: '2 yr' },
  { value: 'all', label: 'All' },
];

/**
 * Your fitness, day by day: the FTP your riding has built — every ride adding fitness by how hard
 * it was, fading over weeks, less fatigue — checked against the best 20 minutes you actually rode,
 * and carried forward on TrainerRoad's plan. With what holds it up now, the rides that built it,
 * how you respond to each kind of riding, and how the model was chosen.
 */
export function Fitness() {
  const t = useTokens();
  const [span, setSpan] = useState<Span>('365');
  const [mode, setMode] = useState<'ftp' | 'parts'>('ftp');
  const today = iso(new Date());
  const from = span === 'all' ? '2000-01-01' : iso(subDays(parseISO(today), Number(span)));
  const r = useFitness(from);
  const f = useForecast();
  const data = r.data;
  if (r.isLoading && !data) return <Skeleton className="h-[640px] !rounded-2xl" />;
  if (!data)
    return (
      <Card>
        <p className="py-10 text-center text-[13px] text-muted">The fitness model needs a few months of rides with power to learn from.</p>
      </Card>
    );
  const n = data.now;
  const ahead = data.days.filter((x) => x.ahead);
  const end = ahead[ahead.length - 1];

  return (
    <div className="space-y-4">
      <PageHeader title="Your fitness, day by day" subtitle="The FTP your riding has built: what each ride added, what holds it up now, and where TrainerRoad’s plan takes it." />
      {/* ---- now: FTP, how it's moving, and what holds it up ---- */}
      <section className="card grid overflow-hidden lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="border-b border-line p-6 lg:border-r lg:border-b-0">
          <div className="eyebrow flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: t.power }} />
            FTP
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="figure text-[52px] text-ink">{Math.round(n.ftp)}</span>
            <span className="text-[16px] font-medium text-muted">W</span>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4">
            {(
              [
                ['7', 'This week'],
                ['28', '4 weeks'],
                ['90', '90 days'],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <div className="text-[11.5px] text-muted">{label}</div>
                <div className={clsx('figure mt-1 text-[20px]', n.change[k] >= 0.5 ? 'text-good-text' : n.change[k] <= -0.5 ? 'text-serious' : 'text-ink')}>{wattsDelta(n.change[k])}</div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[12px] text-muted">
            Your riding, by the fitness model: {wattsDelta(n.fromRiding['28'], Math.abs(n.fromRiding['28']) < 10 ? 1 : 0)} in 4 weeks, {wattsDelta(n.fromRiding['90'], Math.abs(n.fromRiding['90']) < 10 ? 1 : 0)} in 90 days.
          </p>
          {end?.mid != null && end.lo != null && end.hi != null && end.lo80 != null && end.hi80 != null && (
            <div className="mt-4 border-t border-line pt-4">
              <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
                <span className="text-ink-2">
                  In {Math.round(data.plan.horizonDays / 7)} weeks ({fmtDate(end.date, 'd MMM')}), riding {data.plan.source === 'trainerroad' ? 'TrainerRoad’s plan' : 'your plan'}
                </span>
                <span className="tnum font-semibold text-ink">≈ {end.mid} W</span>
              </div>
              <RangeBar className="mt-2.5" mid={end.mid} lo={end.lo} hi={end.hi} lo80={end.lo80} hi80={end.hi80} now={n.ftp} />
              <Link to="/season" className="mt-1 inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink">
                {f.data?.race ? `To ${f.data.race.name}` : 'The weeks ahead'} <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}
        </div>
        <HoldsUp report={data} />
      </section>

      <RideSignature />

      {/* ---- day by day ---- */}
      <Card
        title={mode === 'ftp' ? 'Your FTP, day by day' : 'What built it'}
        subtitle={
          mode === 'ftp'
            ? 'Your FTP as it stood each day — the one that day’s zones and TSS used, never rewritten by a later ride — then where the fitness model takes it on the plan: each ride adds fitness by how hard it was, which fades over weeks. Dots: your hard 20-minute efforts at 95 %, which FTP can’t sit below. Below: the load behind it. Click a day to open it.'
            : 'The FTP each kind of riding holds up, day by day, and the fatigue it costs, as the fitness model reads your riding now (in today’s watts); below, the load that built it. Click a day to open it.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              size="sm"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'ftp', label: 'FTP' },
                { value: 'parts', label: 'What built it' },
              ]}
            />
            <Segmented size="sm" value={span} onChange={setSpan} options={SPANS} />
          </div>
        }
      >
        <HistoryChart days={data.days} today={data.today} mode={mode} height={400} />
      </Card>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Rides report={data} />
        <div className="flex min-w-0 flex-col gap-4">
          <Response report={data} />
          <HowGood />
        </div>
      </div>
    </div>
  );
}

/** What your FTP is made of now: the riding the model remembers, by kind, less fatigue, on its baseline. */
function HoldsUp({ report }: { report: FitnessReport }) {
  const t = useTokens();
  const n = report.now;
  const rows = [
    ...n.fitness.map((v, i) => ({ label: BAND_LABEL[i], hint: BAND_HINT[i], v, color: bandColor(t, i) })),
    { label: 'Fatigue', hint: 'what the last couple of weeks still cost', v: n.fatigue, color: t.atl },
  ];
  const max = Math.max(...rows.map((r) => Math.abs(r.v)), 1);
  const riding = n.fitness[0] + n.fitness[1] + n.fitness[2];
  return (
    <div className="p-6">
      <div className="eyebrow">What holds it up</div>
      <p className="mt-2 text-[13px] leading-6 text-ink-2">
        The riding of the last few months holds up about <b className="tnum font-semibold text-ink">{Math.round(riding)} W</b> of your FTP; with none of it, the model puts you near {n.base} W. Each kind of riding’s share:
      </p>
      <div className="mt-4 space-y-3">
        {rows.map((r) => (
          <div key={r.label} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_3.5rem] items-center gap-3">
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-medium text-ink">{r.label}</div>
              <div className="truncate text-[11px] text-muted">{r.hint}</div>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surface-3">
              <div className="h-full rounded-full" style={{ width: `${(Math.abs(r.v) / max) * 100}%`, background: r.color }} />
            </div>
            <div className="tnum text-right text-[13px] font-semibold text-ink">{wattsDelta(r.v)}</div>
          </div>
        ))}
      </div>
      <p className="mt-4 text-[12px] text-muted">
        Riding {BAND_LABEL[n.fitness.indexOf(Math.max(...n.fitness))].toLowerCase()} holds up the most of it now. Per TSS, each kind’s effect is in “How you respond”.
      </p>
    </div>
  );
}

/** FTP (or what built it) day by day, with the load behind it underneath, and the forecast ahead. */
function HistoryChart({ days, today, mode, height }: { days: FitnessDay[]; today: string; mode: 'ftp' | 'parts'; height: number }) {
  const t = useTokens();
  const { open } = useInspect();
  const option = useMemo(() => {
    const ts = (d: string) => parseISO(d).getTime();
    const past = days.filter((x) => !x.ahead);
    const ahead = days.filter((x) => x.ahead && x.mid != null);
    const last = past[past.length - 1];
    const top = 44;
    const gap = 40;
    const avail = height - top - 26 - gap;
    const h1 = Math.round(avail * 0.7);
    const grids = [
      { left: 48, right: 56, top, height: h1 },
      { left: 48, right: 56, top: top + h1 + gap, height: avail - h1 },
    ];
    const mark = { symbol: 'none', silent: true, data: [{ xAxis: ts(today), lineStyle: { color: t.ink2, width: 1 }, label: { formatter: 'Today', color: t.ink2, fontSize: 10, fontWeight: 600, position: 'insideEndTop' } }] };
    const top0: any[] = [];
    if (mode === 'ftp') {
      const band = (lo: 'lo' | 'lo80', hi: 'hi' | 'hi80', name: string, a: number) => [
        { type: 'line', name: `${name}-lo`, stack: name, silent: true, showSymbol: false, data: [...(last ? [[ts(last.date), last.ftp]] : []), ...ahead.map((x) => [ts(x.date), x[lo]])], lineStyle: { opacity: 0 }, tooltip: { show: false } },
        { type: 'line', name: `${name}-hi`, stack: name, silent: true, showSymbol: false, data: [...(last ? [[ts(last.date), 0]] : []), ...ahead.map((x) => [ts(x.date), (x[hi] ?? 0) - (x[lo] ?? 0)])], lineStyle: { opacity: 0 }, areaStyle: { color: alpha(t.power, a) }, tooltip: { show: false } },
      ];
      top0.push(
        ...band('lo80', 'hi80', 'b80', t.dark ? 0.1 : 0.08),
        ...band('lo', 'hi', 'b50', t.dark ? 0.16 : 0.13),
        // as it stood each day: it changes on the day of the ride that moved it
        { type: 'line', name: 'FTP', showSymbol: false, step: 'end', z: 5, data: past.map((x) => [ts(x.date), x.ftp]), lineStyle: { color: t.power, width: 2.25 }, itemStyle: { color: t.power }, markLine: mark },
        { type: 'scatter', name: 'Best 20 min', symbolSize: 4.5, z: 4, data: past.filter(showsFtp).map((x) => [ts(x.date), x.best]), itemStyle: { color: alpha(t.power, 0.4), borderColor: alpha(t.power, 0.75), borderWidth: 1 } },
        ...(ahead.length ? [{ type: 'line', name: 'Forecast', showSymbol: false, smooth: 0.15, z: 5, data: [...(last ? [[ts(last.date), last.ftp]] : []), ...ahead.map((x) => [ts(x.date), x.mid])], lineStyle: { color: t.power, width: 2.25, type: [6, 4] }, itemStyle: { color: t.power } }] : []),
      );
    } else {
      // the three kinds of riding stacked, fatigue below the line
      for (let k = 0; k < 3; k++)
        top0.push({ type: 'line', name: BAND_LABEL[k], stack: 'parts', showSymbol: false, smooth: 0.15, data: days.map((x) => [ts(x.date), x.fitness[k]]), lineStyle: { width: 0 }, itemStyle: { color: bandColor(t, k) }, areaStyle: { color: alpha(bandColor(t, k), [0.55, 0.65, 0.8][k]) }, ...(k === 0 ? { markLine: mark } : {}) });
      top0.push({ type: 'line', name: 'Fatigue', showSymbol: false, smooth: 0.15, data: days.map((x) => [ts(x.date), x.fatigue]), lineStyle: { width: 0 }, itemStyle: { color: t.atl }, areaStyle: { color: alpha(t.atl, 0.5) } });
    }
    const bars = [0, 1, 2].map((k) => ({
      type: 'bar',
      name: `load-${k}`,
      stack: 'load',
      xAxisIndex: 1,
      yAxisIndex: 1,
      barMaxWidth: 6,
      data: days.map((d) => ({ value: [ts(d.date), d.bands[k]], itemStyle: { color: alpha(bandColor(t, k), d.ahead ? 0.35 : 0.9) } })),
      itemStyle: { color: bandColor(t, k) },
      tooltip: { show: false },
    }));
    const byDate = new Map(days.map((d) => [d.date, d]));
    const values = mode === 'ftp' ? [...past.map((d) => d.ftp), ...past.filter(showsFtp).map((d) => d.best!), ...ahead.flatMap((d) => [d.lo80 ?? d.mid!, d.hi80 ?? d.mid!])].filter((v) => v > 50) : [];
    const yb = values.length ? niceBounds(values) : null;
    return {
      animation: false,
      grid: grids,
      axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { color: t.lineStrong, width: 1 } },
      legend: { ...legendStyle(t), left: 0, right: 'auto', data: mode === 'ftp' ? ['FTP', 'Best 20 min', ...(ahead.length ? ['Forecast'] : [])] : [...BAND_LABEL, 'Fatigue'] },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (ps: any) => {
          const v = (Array.isArray(ps) ? ps : [ps])[0]?.value?.[0];
          if (v == null) return '';
          const d = byDate.get(new Date(v).toISOString().slice(0, 10));
          if (!d) return '';
          const head = `<div style="font-weight:600;margin-bottom:4px">${fmtDate(d.date, 'EEE d MMM yyyy')}${d.ahead ? ' · forecast' : ''}</div>`;
          const load = d.load ? tipRow(t.lineStrong, d.ahead ? 'Planned' : 'Load', `${d.load} TSS (${d.bands.map((b, k) => `${b} ${['below', 'around', 'above'][k]}`).filter((s) => !s.startsWith('0 ')).join(', ')})`) : tipRow(t.lineStrong, d.ahead ? 'Planned' : 'Load', 'rest');
          if (mode === 'parts') return `${head}${d.fitness.map((w, k) => tipRow(bandColor(t, k), BAND_LABEL[k], wattsDelta(w, 1))).join('')}${tipRow(t.atl, 'Fatigue', wattsDelta(d.fatigue, 1))}${load}`;
          if (d.ahead) return `${head}${tipRow(t.power, 'Forecast', `${d.mid} W`)}${tipRow(alpha(t.power, 0.3), 'Likely', `${d.lo}–${d.hi} W`)}${load}`;
          return `${head}${tipRow(t.power, 'FTP', `${Math.round(d.ftp)} W`)}${showsFtp(d) ? tipRow(alpha(t.power, 0.5), 'Best 20 min', `${d.best20} W (${d.best} W as FTP)`) : ''}${load}`;
        },
      },
      xAxis: grids.map((_, i) => ({ type: 'time', gridIndex: i, min: days.length ? ts(days[0].date) : undefined, max: days.length ? ts(days[days.length - 1].date) : undefined, ...axisStyle(t, { grid: false }), axisLine: { show: i === 1, lineStyle: { color: t.lineStrong } }, axisLabel: { show: i === 1, color: t.muted, fontSize: 11, hideOverlap: true } })),
      yAxis: [
        valueAxis(t, {
          gridIndex: 0,
          name: mode === 'ftp' ? 'FTP' : 'W of FTP',
          minInterval: 1,
          ...(mode === 'ftp' && yb ? yb : {}),
          nameTextStyle: { color: t.muted, fontSize: 10, align: 'left', padding: [0, 0, 0, -36] },
          axisLabel: { color: t.muted, fontSize: 11, formatter: mode === 'ftp' ? '{value} W' : '{value}' },
        }),
        valueAxis(t, { gridIndex: 1, name: 'TSS', splitNumber: 2, nameTextStyle: { color: t.muted, fontSize: 10, align: 'left', padding: [0, 0, 0, -36] } }),
      ],
      series: [...top0.map((s) => ({ ...s, xAxisIndex: 0, yAxisIndex: 0 })), ...bars],
    };
  }, [days, today, mode, t, height]);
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

/** The rides of the last six weeks, by what they still hold up today. */
function Rides({ report }: { report: FitnessReport }) {
  const t = useTokens();
  const inspectLink = useInspectLink();
  const [all, setAll] = useState(false);
  const rides = [...report.rides].sort((a, b) => b.now - a.now);
  const shown = all ? rides : rides.slice(0, 10);
  const total = rides.reduce((s, r) => s + r.now, 0);
  return (
    <Card title="The rides that built it" subtitle={`Your last six weeks of riding, by what each still holds up today: ${wattsDelta(total)} of FTP between them. Open one to see what it did.`} pad={false}>
      {!rides.length ? (
        <p className="px-5 pb-5 text-[13px] text-muted">No rides with power in the last six weeks.</p>
      ) : (
        <div className="divide-y divide-line">
          {shown.map((r) => (
            <Link key={r.id} {...inspectLink('a', r.id)} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-5 py-3 hover:bg-surface-2/60 sm:grid-cols-[minmax(0,1fr)_7rem_auto]">
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.type ? typeColor(t, r.type) : t.sport.ride }} />
                  <span className="truncate text-[13.5px] font-medium text-ink">{activityTitle(r)}</span>
                </span>
                <span className="mt-0.5 block truncate pl-4 text-[12px] text-muted">
                  {fmtDate(r.date, 'EEE d MMM')} · {r.tss != null ? `${Math.round(r.tss)} TSS` : ''}
                  {r.type ? ` · ${TYPE_LABEL[r.type]}` : ''}
                </span>
              </span>
              <BandSplit bands={r.bands} legend={false} height={6} className="col-span-2 sm:col-span-1" />
              <span className="tnum row-start-1 text-right sm:row-start-auto">
                <span className="block text-[13.5px] font-semibold" style={{ color: t.power }}>
                  {wattsDelta(r.now, 1)}
                </span>
                <span className="block text-[11px] text-muted">of {wattsDelta(r.gain, 1)} added</span>
              </span>
            </Link>
          ))}
        </div>
      )}
      {rides.length > 10 && (
        <button type="button" onClick={() => setAll((x) => !x)} className="w-full border-t border-line py-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-surface-2 hover:text-ink">
          {all ? 'Fewer' : `All ${rides.length} rides`}
        </button>
      )}
    </Card>
  );
}

/**
 * A second opinion from what each ride showed: the ride-signature model's forecast of the best 20
 * minutes you'd ride in a hard fortnight, beside the fitness model's and the two together; what it
 * reads in your recent riding; and how good it has been, honestly.
 */
function RideSignature() {
  const t = useTokens();
  const r = useSignature();
  const s = r.data;
  if (r.isLoading) return <Skeleton className="h-[360px] !rounded-2xl" />;
  if (!s) return null;
  const reads = s.reads;
  const err = s.model.error;
  const range = (v: number[]) => `${v[0].toFixed(1)}–${v[v.length - 1].toFixed(1)}%`;
  const parts = [
    { k: 'load', label: 'Load and recent bests', color: t.ctl },
    { k: 'curve', label: 'Power curve and NP', color: t.power },
    { k: 'heart', label: 'Heart rate', color: t.hr },
  ] as const;
  const hrNote = (pct: number | null) => (pct == null ? 'no heart rate' : `at ${Math.round(pct)}% of your top heart rate${pct >= 93 ? ', close to flat out' : pct < 88 ? ', short of flat out' : ''}`);
  const cell = (v: number | null, strong = false) => (
    <>
      <span className={strong ? 'font-semibold text-ink' : 'text-ink-2'}>{v != null ? `${v} W` : '–'}</span>
      {v != null && reads?.best20 != null && <span className="block text-[11px] text-muted">{wattsDelta(v - reads.best20)}</span>}
    </>
  );
  return (
    <Card title="A second opinion, from what your rides show" subtitle={`Trees learned from ${s.model.riders} riders’ rides read each ride’s power curve, NP and heart rate, as well as its load. Both models forecast the same thing: the best 20 minutes you’d ride in a hard fortnight, not the FTP line.`}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          {reads?.best20 != null && (
            <p className="text-[13px] leading-5 text-ink-2">
              Your best 20 minutes of the last six weeks: <b className="tnum font-semibold text-ink">{reads.best20} W</b>
              {reads.best20Date && <> ({fmtDate(reads.best20Date, 'd MMM')})</>}
              {reads.best20Hr != null && <>, {hrNote(reads.best20Hr)}</>}.
            </p>
          )}
          {s.forecasts.length ? (
            <table className="tnum mt-3 w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-[11.5px] text-muted">
                  <th className="py-2 pr-2 text-left font-medium">Ahead</th>
                  <th className="px-2 py-2 text-right font-medium">Ride signatures</th>
                  <th className="px-2 py-2 text-right font-medium">Fitness model</th>
                  <th className="py-2 pl-2 text-right font-medium">Both</th>
                </tr>
              </thead>
              <tbody>
                {s.forecasts.map((f) => (
                  <tr key={f.h} className="border-b border-line/60 align-top last:border-0">
                    <td className="py-2 pr-2 text-ink-2">
                      {f.h / 7} {f.h === 7 ? 'week' : 'weeks'}
                      <span className="block text-[11px] text-muted">{fmtDate(f.date, 'EEE d MMM')}</span>
                    </td>
                    <td className="px-2 py-2 text-right">{cell(f.trees, true)}</td>
                    <td className="px-2 py-2 text-right">{cell(f.fitness)}</td>
                    <td className="py-2 pl-2 text-right">{cell(f.both)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="mt-3 text-[13px] text-muted">Forecasts ahead need TrainerRoad’s plan: like the fitness model, the trees read the riding planned.</p>
          )}
          <p className="mt-3 text-[12px] leading-5 text-muted">
            Off by {range(err.me.trees)} on your history, one to four weeks out (the fitness model: {range(err.me.shipped)}; the two together: {range(err.me.both)}). On 106 riders it never saw, {range(err.others.trees)} ({range(err.others.shipped)}).
          </p>
        </div>

        <div className="min-w-0">
          <div className="eyebrow">What it reads</div>
          {reads ? (
            <dl className="mt-1 text-[13px]">
              {(
                [
                  ['Best 20 min, last 2 weeks', reads.best20Recent != null ? `${reads.best20Recent} W` : '–', reads.best20Recent != null ? hrNote(reads.best20RecentHr) : 'no 20-minute effort'],
                  [
                    'Best 10 min, last 2 weeks',
                    reads.best10Recent != null ? `${reads.best10Recent} W` : '–',
                    reads.best10Recent == null
                      ? 'no 10-minute effort'
                      : [reads.best10RecentDate ? fmtDate(reads.best10RecentDate, 'd MMM') : null, reads.best10RecentHr != null ? `at ${Math.round(reads.best10RecentHr)}% of your top heart rate` : null, reads.best10PerHrHigh ? 'your most power per heartbeat over 10 minutes in six weeks' : null].filter(Boolean).join(' · '),
                  ],
                  ['Best 5 min, last 6 weeks', reads.best5 != null ? `${reads.best5} W` : '–', [reads.best5Hr != null ? `at ${Math.round(reads.best5Hr)}% of your top heart rate` : null, reads.best5Long != null ? `${reads.best5Long} W over 13 weeks` : null].filter(Boolean).join(' · ')],
                  ['Best hour, last 6 weeks', reads.best60 != null ? `${reads.best60} W` : '–', reads.np60 != null ? `highest NP of an hour or more: ${reads.np60} W` : ''],
                  [
                    'Efficiency, last 2 weeks',
                    reads.efficiency14 != null ? `${reads.efficiency14 > 0 ? '+' : ''}${reads.efficiency14.toFixed(1)}%` : '–',
                    `power per heartbeat against your year at the same intensity${reads.efficiency42 != null ? ` · 6 weeks: ${reads.efficiency42 > 0 ? '+' : ''}${reads.efficiency42.toFixed(1)}%` : ''}`,
                  ],
                  ['Decoupling, long rides', reads.decoupling != null ? `${reads.decoupling.toFixed(1)}%` : '–', 'heart rate drift against power on rides over 75 minutes, last 6 weeks'],
                  ['Heart rate', reads.hrShare != null ? `${Math.round(reads.hrShare)}% of rides` : '–', `riding days with it, last 6 weeks${reads.topHr != null ? ` · top 1 minute this year: ${reads.topHr} bpm` : ''}`],
                ] as const
              ).map(([label, value, note]) => (
                <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-b border-line/60 py-2 last:border-0">
                  <dt className="text-ink-2">
                    {label}
                    {note && <span className="block text-[11px] leading-4 text-muted">{note}</span>}
                  </dt>
                  <dd className="tnum text-right font-semibold text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-2 text-[13px] text-muted">It needs a best 20 minutes in the last three months to read from.</p>
          )}
        </div>
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="eyebrow">What the trees lean on</span>
          <span className="text-[11.5px] text-muted">
            {s.model.trees} trees, {s.model.riders} riders
          </span>
        </div>
        <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-surface-2">
          {parts.map((p) => (
            <div key={p.k} style={{ width: `${s.model.families[p.k]}%`, background: p.color }} />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2">
          {parts.map((p) => (
            <span key={p.k} className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
              {p.label} <b className="tnum font-semibold text-ink">{s.model.families[p.k]}%</b>
            </span>
          ))}
        </div>
        <p className="mt-3 text-[12px] leading-5 text-muted">
          Reading each ride helps, a little. On riders the trees never saw, it took about 0.1 points off their error, one to four weeks out. That’s small, but it held up in cross-validation. On your history it took off 0.1–0.4. Heart rate during a ride’s best 20 minutes added almost nothing over the power curve. An interval session’s best 10 minutes, and the heart rate they took, added a little more. Expect it mostly to agree with the fitness model. Where they differ, the two together have been closest on your history.
        </p>
      </div>
    </Card>
  );
}

/** How you respond: what 100 TSS of each kind of riding adds, for you and for the typical rider. */
function Response({ report }: { report: FitnessReport }) {
  const t = useTokens();
  const fit = report.fit;
  const typical = FITNESS_PRIOR.fits.find((x) => x.tauFitness === fit.tauFitness && x.tauFatigue === fit.tauFatigue) ?? FITNESS_PRIOR.fits[FITNESS_PRIOR.fits.length - 1];
  const a1 = Math.exp(-1 / fit.tauFitness);
  const ftp = report.now.ftp;
  const per100 = (slope: number) => ftp * (Math.exp(((slope * 100) / 1000) * a1) - 1);
  return (
    <Card title="How you respond" subtitle="What 100 TSS of each kind of riding adds to your FTP the morning after, learned from 424 riders and then from you">
      <table className="tnum w-full text-[13px]">
        <thead>
          <tr className="border-b border-line text-left text-[11.5px] text-muted">
            <th className="py-2 pr-2 font-medium">100 TSS ridden…</th>
            <th className="px-2 py-2 text-right font-medium">You</th>
            <th className="py-2 pl-2 text-right font-medium">Typical rider</th>
          </tr>
        </thead>
        <tbody>
          {[0, 1, 2].map((k) => (
            <tr key={k} className="border-b border-line/60">
              <td className="py-2 pr-2">
                <span className="flex items-center gap-2 text-ink">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: bandColor(t, k) }} />
                  {BAND_LABEL[k].toLowerCase()}
                </span>
                <span className="block pl-4 text-[11px] text-muted">{BAND_HINT[k]}</span>
              </td>
              <td className="px-2 py-2 text-right font-semibold text-ink">{wattsDelta(per100(fit.slopes[k]), 1)}</td>
              <td className="py-2 pl-2 text-right text-ink-2">{wattsDelta(per100(typical.slopes[k]), 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="mt-3 space-y-1.5 text-[12.5px] leading-5 text-ink-2">
        <li>
          Half of what a ride adds is gone in about <b className="font-semibold text-ink">{Math.round(fit.tauFitness * Math.LN2)} days</b>; its fatigue, in {Math.round(fit.tauFatigue * Math.LN2)}.
        </li>
        <li>
          Your FTP shows when you ride hard: the model reads it from your kind of good fortnight, <b className="font-semibold text-ink">{fit.fortnight[0]} days ridden, {fit.fortnight[1]} of them hard</b>.
        </li>
        <li className="text-muted">Per TSS, steady riding builds about as much FTP as threshold work, and riding above threshold the least: what it builds mostly isn’t FTP. That’s what your riding and 424 riders’ say on average — not a prescription.</li>
      </ul>
    </Card>
  );
}

/**
 * How it was chosen, and how good it is, one to four weeks out (as far as anything is forecast):
 * ml/four_weeks.py, in short. Error is how far a forecast landed from the best 20 minutes ridden,
 * in fortnights ridden near one's best (mean absolute %, of the actual).
 */
const RESULTS: { name: string; note: string; me: number[]; others: number[]; app?: string }[] = [
  { name: 'Recent best and the model, half each', note: 'the model’s change, on a level halfway between your best of the last six weeks and the model’s own', me: [3.7, 4.0, 4.1, 4.3], others: [5.2, 5.5, 5.8, 6.1], app: '20-minute power' },
  { name: 'Ride signatures', note: 'trees that read each ride’s power curve, NP and heart rate, as well as its load', me: [3.4, 3.7, 4.0, 4.2], others: [4.8, 5.0, 5.4, 5.7], app: 'second opinion' },
  { name: 'Ride signatures and the model, together', note: 'the two forecasts above, averaged', me: [3.5, 3.7, 3.8, 4.1], others: [4.9, 5.1, 5.5, 5.8] },
  { name: 'The same trees, on load alone', note: 'without what each ride showed', me: [3.8, 4.0, 4.1, 4.3], others: [4.9, 5.1, 5.4, 5.7] },
  { name: 'A blend of the two', note: 'the model and your six-week best, averaged', me: [3.8, 4.1, 4.3, 4.5], others: [5.1, 5.4, 5.7, 6.0] },
  { name: 'The model’s change, on today’s FTP', note: 'your FTP carried forward by what the model expects', me: [4.9, 4.9, 4.9, 5.0], others: [6.1, 6.4, 6.7, 7.0], app: 'the FTP line' },
  { name: 'Best of the last 6 weeks', note: 'assumes nothing changes', me: [4.6, 5.0, 5.2, 5.3], others: [5.5, 5.9, 6.5, 7.0] },
  { name: 'The model alone', note: 'at its own level', me: [4.9, 5.2, 5.3, 5.5], others: [7.1, 7.3, 7.5, 7.6] },
  { name: 'Gradient-boosted trees, first round', note: 'on load and recent bests, trained on every fortnight', me: [5.4, 5.6, 6.0, 6.1], others: [5.5, 5.6, 5.9, 6.1] },
  { name: 'The previous model', note: 'capacity from long-term load', me: [4.9, 5.2, 5.6, 5.8], others: [7.3, 7.8, 8.2, 8.5] },
];

function HowGood() {
  const [who, setWho] = useState<'me' | 'others'>('me');
  return (
    <Card
      title="How it was chosen"
      subtitle="Every forecast 1–4 weeks ahead from the riding before it, checked against the best 20 minutes actually ridden. Lower is better."
      actions={
        <Segmented
          size="sm"
          value={who}
          onChange={setWho}
          options={[
            { value: 'me', label: 'You' },
            { value: 'others', label: '106 other riders' },
          ]}
        />
      }
    >
      <div className="overflow-x-auto">
        <table className="tnum w-full min-w-[420px] text-[12.5px]">
          <thead>
            <tr className="border-b border-line text-[11.5px] text-muted">
              <th className="py-2 pr-2 text-left font-medium">Off by, on average</th>
              {['1 wk', '2 wk', '3 wk', '4 wk'].map((h) => (
                <th key={h} className="px-1.5 py-2 text-right font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {RESULTS.map((r) => {
              const v = r[who];
              return (
                <tr key={r.name} className={clsx('border-b border-line/60 last:border-0', r.app && 'bg-accent-soft/40')}>
                  <td className="py-2 pr-2">
                    <span className={clsx('flex flex-wrap items-center gap-x-1.5', r.app ? 'font-semibold text-ink' : 'text-ink-2')}>
                      {r.name}
                      {r.app && <span className="rounded bg-accent/15 px-1 text-[10px] font-semibold text-accent">{r.app}</span>}
                    </span>
                    <span className="block text-[11px] text-muted">{r.note}</span>
                  </td>
                  {v.map((x, i) => {
                    const best = Math.min(...RESULTS.map((q) => q[who][i]));
                    return (
                      <td key={i} className={clsx('px-1.5 py-2 text-right', x === best ? 'font-semibold text-good-text' : r.app ? 'text-ink' : 'text-ink-2')}>
                        {x.toFixed(1)}%
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[12px] leading-5 text-muted">
        {who === 'me'
          ? 'Closest on your history: the ride-signature trees one and two weeks out, and the trees and the fitness model together three and four weeks out. Of the fitness model’s own forecasts, the one shown is closest: what you’ve ridden lately and what the model says you’re capable of, together, moved by the model’s change. Damping the change (half of it, or none) made every forecast worse, so the FTP line carries all of it; it starts from your FTP, a threshold rather than a best 20 minutes. A network fine-tuned to you and a pretrained forecasting model were well behind in the first round (7.8–15.9% two to four weeks out).'
          : 'On riders they never saw, the ride-signature trees lead by 0.3–0.4 points. Most of that is how they’re trained, on fortnights ridden near one’s best and reading the model’s change: the same trees on load alone do nearly as well. What each ride showed adds about 0.1 points. The fitness model stays the main one because it says what each ride did; trees can’t. Repeating your recent best is hard to beat a week out and falls behind after.'}
      </p>
    </Card>
  );
}
