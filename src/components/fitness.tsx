/**
 * The fitness model's pieces, wherever they show: how sure a forecast is, the kinds of riding a
 * ride (or a fortnight) was made of, and what one ride did to your FTP.
 */
import { useMemo } from 'react';
import clsx from 'clsx';
import { AlertTriangle, Flag } from 'lucide-react';
import { alpha, useTokens } from '../lib/theme';
import { ARRIVES, BAND_HINT, BAND_LABEL, bandColor, completionMatters, signed, wattsDelta, type Bands, type ForecastData, type RideEffect } from '../lib/forecast';
import { Chart, axisStyle, tipRow, tooltipStyle, valueAxis } from './Chart';
import { formColor } from './charts';
import { TrChip } from './plan';
import { fmtDate } from '../lib/format';

/**
 * A forecast's range on one line: four in five forecasts like it landed inside the light band,
 * half inside the dark one; the dot is the middle, the tick where you are now.
 */
export function RangeBar({ mid, lo, hi, lo80, hi80, now, className }: { mid: number; lo: number; hi: number; lo80: number; hi80: number; now?: number | null; className?: string }) {
  const t = useTokens();
  const a = Math.min(lo80, now ?? lo80);
  const b = Math.max(hi80, now ?? hi80);
  const pad = Math.max(2, (b - a) * 0.08);
  const x = (v: number) => `${((v - (a - pad)) / (b - a + 2 * pad)) * 100}%`;
  const w = (p: number, q: number) => `${((q - p) / (b - a + 2 * pad)) * 100}%`;
  return (
    <div className={clsx('select-none', className)}>
      <div className="relative h-3">
        <div className="absolute inset-y-0 rounded-full" style={{ left: x(lo80), width: w(lo80, hi80), background: alpha(t.power, t.dark ? 0.2 : 0.14) }} />
        <div className="absolute inset-y-0 rounded-full" style={{ left: x(lo), width: w(lo, hi), background: alpha(t.power, t.dark ? 0.45 : 0.32) }} />
        {now != null && <div className="absolute -inset-y-1 w-[2px] -translate-x-1/2 rounded-full bg-ink-2" style={{ left: x(now) }} title={`Now: ${Math.round(now)} W`} />}
        <div className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface shadow-sm" style={{ left: x(mid), background: t.power }} />
      </div>
      <div className="tnum relative mt-1.5 h-4 text-[10.5px] text-muted">
        <span className="absolute -translate-x-1/2" style={{ left: x(lo80) }}>
          {Math.round(lo80)}
        </span>
        <span className="absolute -translate-x-1/2" style={{ left: x(hi80) }}>
          {Math.round(hi80)}
        </span>
        {now != null && Math.abs(now - mid) > (b - a) * 0.12 && Math.abs(now - lo80) > (b - a) * 0.12 && Math.abs(now - hi80) > (b - a) * 0.12 && (
          <span className="absolute -translate-x-1/2 font-medium text-ink-2" style={{ left: x(now) }}>
            now
          </span>
        )}
      </div>
    </div>
  );
}

/** What a ride, or a stretch of riding, was made of: its load below, around and above threshold. */
export function BandSplit({ bands, legend = true, className, height = 8 }: { bands: Bands; legend?: boolean; className?: string; height?: number }) {
  const t = useTokens();
  const total = bands[0] + bands[1] + bands[2];
  if (total <= 0) return null;
  return (
    <div className={className}>
      <div className="flex gap-[2px] overflow-hidden rounded-full" style={{ height }} role="img" aria-label={bands.map((v, i) => `${Math.round(v)} TSS ${BAND_LABEL[i].toLowerCase()}`).join(', ')}>
        {bands.map((v, i) => (v > 0 ? <div key={i} style={{ flexGrow: v, background: bandColor(t, i) }} title={`${BAND_LABEL[i]} (${BAND_HINT[i]}): ${Math.round(v)} TSS`} /> : null))}
      </div>
      {legend && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-ink-2">
          {bands.map((v, i) =>
            Math.round(v) > 0 ? (
              <span key={i} className="inline-flex items-center gap-1.5" title={BAND_HINT[i]}>
                <span className="h-2 w-2 rounded-full" style={{ background: bandColor(t, i) }} />
                <span className="tnum font-medium text-ink">{Math.round(v)}</span> TSS {BAND_LABEL[i].toLowerCase()}
              </span>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}

const dayWord = (n: number) => (n === 1 ? '1 day' : `${n} days`);

/**
 * What one ride did to your FTP, as the fitness model has it: the fitness it added (by the kinds
 * of riding in it), the fatigue, how each fades, and what's left of it today.
 */
export function RideEffectView({ e, compact = false }: { e: RideEffect; compact?: boolean }) {
  const t = useTokens();
  const top = e.share.indexOf(Math.max(...e.share));
  const left = e.now;
  const option = useMemo(() => {
    const xs = e.net.map((_, k) => k + 1);
    const marked = e.age >= 1 && e.age <= e.net.length ? e.age : null;
    return {
      animation: false,
      grid: { left: 34, right: 10, top: 12, bottom: 22 },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (ps: any) => {
          const p = (Array.isArray(ps) ? ps : [ps])[0];
          return p ? `<div style="font-weight:600;margin-bottom:4px">${p.value[0] === 1 ? 'The morning after' : `${p.value[0]} days on`}</div>${tipRow(t.power, 'Left of it', wattsDelta(p.value[1], 1))}` : '';
        },
      },
      xAxis: { type: 'value', min: 1, max: xs.length, interval: 7, ...axisStyle(t, { grid: false }), axisLabel: { color: t.muted, fontSize: 10, formatter: (v: number) => (v === 1 ? 'day 1' : `${Math.round((v - 1) / 7)} wk`) } },
      yAxis: valueAxis(t, { splitNumber: 2, axisLabel: { color: t.muted, fontSize: 10, formatter: (v: number) => `${v > 0 ? '+' : ''}${v}` } }),
      series: [
        {
          type: 'line',
          showSymbol: false,
          smooth: 0.2,
          data: xs.map((x, k) => [x, e.net[k]]),
          lineStyle: { color: t.power, width: 2 },
          itemStyle: { color: t.power },
          areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: alpha(t.power, 0.22) }, { offset: 1, color: alpha(t.power, 0.02) }] } },
          markLine: marked
            ? { symbol: 'none', silent: true, data: [{ xAxis: marked, lineStyle: { color: t.ink2, width: 1 }, label: { formatter: 'today', color: t.ink2, fontSize: 10, fontWeight: 600, position: 'insideEndTop' } }] }
            : undefined,
        },
      ],
    };
  }, [e, t]);
  return (
    <div>
      <div className={clsx('grid gap-3', compact ? 'grid-cols-3' : 'grid-cols-3 sm:gap-4')}>
        <div>
          <div className="text-[11.5px] text-muted">Added to FTP</div>
          <div className="figure mt-1 text-[22px] text-ink">{wattsDelta(e.gain, 1)}</div>
          <div className="mt-0.5 text-[11px] text-muted">the morning after</div>
        </div>
        <div>
          <div className="text-[11.5px] text-muted">{left != null ? 'Left of it today' : 'Today'}</div>
          <div className="figure mt-1 text-[22px] text-ink">{left != null ? wattsDelta(left, 1) : '≈ 0 W'}</div>
          <div className="mt-0.5 text-[11px] text-muted">{e.age >= 1 ? `${dayWord(e.age)} on` : 'counts from tomorrow'}</div>
        </div>
        <div>
          <div className="text-[11.5px] text-muted">Half gone in</div>
          <div className="figure mt-1 text-[22px] text-ink">{e.halfLife} d</div>
          <div className="mt-0.5 text-[11px] text-muted">fatigue {wattsDelta(-e.fatigue, 1)}, {e.fatigueHalfLife} d</div>
        </div>
      </div>
      <div className="-mx-1 mt-3">
        <Chart option={option} height={compact ? 110 : 130} />
      </div>
      <p className="mt-2 text-[12px] leading-5 text-ink-2">
        {e.gain >= 0.05 ? (
          <>
            {Math.round(e.share[top] * 100)}% of what it added came from riding {BAND_LABEL[top].toLowerCase()} ({BAND_HINT[top]}).{' '}
          </>
        ) : null}
        Your FTP then was {e.ftpThen} W. The model learned how much each kind of riding adds, and how fast it fades, from 424 riders’ data and then from yours.
      </p>
      <BandSplit bands={e.bands} className="mt-3" />
    </div>
  );
}

/**
 * Race day under TrainerRoad's plan, in a panel's width: FTP and how sure, the form you arrive in,
 * the plan it rides and what's worth knowing about it.
 */
export function RaceDayCompact({ d }: { d: ForecastData }) {
  const t = useTokens();
  const r = d.raceDay ?? d.horizon;
  if (!r) return null;
  const race = !!d.raceDay;
  const w = r.written;
  const now = d.now.ftp;
  const usual = completionMatters(d.plan?.completion) ? r.usual : null;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="text-[11.5px] text-muted">{race ? 'FTP on the day' : `FTP in ${Math.round(r.days / 7)} weeks`}</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="figure text-[26px] text-ink">{w.ftp ?? '–'}</span>
            <span className="text-[12px] font-medium text-muted">W</span>
            {w.ftp != null && now != null && <span className={clsx('tnum text-[12px] font-semibold', w.ftp - now > 0.5 ? 'text-good-text' : w.ftp - now < -0.5 ? 'text-serious' : 'text-muted')}>{wattsDelta(w.ftp - now)}</span>}
          </div>
          {w.lo != null && w.hi != null && <div className="mt-0.5 text-[11.5px] text-muted">likely {w.lo}–{w.hi} W</div>}
        </div>
        <div>
          <div className="text-[11.5px] text-muted">{race ? 'Form on race morning' : `Form on ${fmtDate(r.date, 'd MMM')}`}</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="figure text-[26px] text-ink">{signed(w.tsb)}</span>
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-2">
              <span className="h-2 w-2 rounded-full" style={{ background: formColor(t, w.form) }} />
              {w.formLabel}
            </span>
          </div>
          <div className="mt-0.5 text-[11.5px] text-muted">
            {race ? 'arrives ' : ''}
            {ARRIVES[w.form] ?? w.formLabel.toLowerCase()} · fitness {Math.round(w.ctl)}
          </div>
        </div>
      </div>
      {w.ftp != null && w.lo != null && w.hi != null && w.lo80 != null && w.hi80 != null && <RangeBar mid={w.ftp} lo={w.lo} hi={w.hi} lo80={w.lo80} hi80={w.hi80} now={now} />}
      {usual && (
        <p className="text-[12px] text-muted">
          At the {Math.round(d.plan!.completion! * 100)}% of the plan you usually ride: FTP {usual.ftp ?? '–'} W, form {signed(usual.tsb)}.
        </p>
      )}
      {d.raceBeyond && d.race && <BeyondNote d={d} className="rounded-xl bg-surface-2 px-3 py-2 !text-[12px]" />}
      {d.notes.map((n) => (
        <p key={n} className="flex items-start gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[12px] text-ink-2">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
          {n}
        </p>
      ))}
    </div>
  );
}

/** The plan the forecast rides, in a line: whose, how much of it, and how much of it you ride. */
export function PlanLine({ d, className }: { d: ForecastData; className?: string }) {
  const p = d.plan;
  if (!p?.source) return <p className={clsx('text-[12.5px] text-muted', className)}>Nothing is planned ahead: the forecast counts every day as rest. Plan your riding in TrainerRoad and it shows here within the hour.</p>;
  const tr = p.source === 'trainerroad';
  return (
    <p className={clsx('flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px] text-ink-2', className)}>
      {tr && <TrChip />}
      <span>
        <b className="font-semibold text-ink">{tr ? 'TrainerRoad’s plan' : 'Your calendar'}</b>: {p.workouts} workout{p.workouts === 1 ? '' : 's'} in the next {Math.round(p.horizonDays / 7)} weeks
        {p.beyond.workouts ? `, then ${p.beyond.workouts} more to ${fmtDate(p.beyond.through!, 'd MMM')} that the forecast leaves out: ${tr ? 'TrainerRoad’s' : 'their'} TSS past ${Math.round(p.horizonDays / 7)} weeks isn’t final` : ''}.
      </span>
      {p.completion != null && (
        <span className="text-muted">
          Lately you’ve ridden {Math.round(p.completion * 100)}% of its load ({p.completionWorkouts} workouts in 8 weeks){completionMatters(p.completion) ? ': the dotted lines ride it at that rate.' : '.'}
        </span>
      )}
    </p>
  );
}


/** A day's best 20 minutes is evidence of FTP when it was a real effort: within 15% of the model's line. */
export const showsFtp = (d: { best: number | null; ftp: number }) => d.best != null && d.best >= 0.85 * d.ftp;

/** Round axis bounds and a tick step for watts: 5, 10, 20, 25 or 50 W apart, four or five ticks. */
export function niceBounds(values: number[], ticks = 4) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const step = [5, 10, 20, 25, 50, 100].find((s) => (hi - lo) / s <= ticks) ?? 100;
  return { min: Math.floor((lo - step * 0.25) / step) * step, max: Math.ceil((hi + step * 0.25) / step) * step, interval: step };
}

/** A race further out than the forecast goes: named, with why the forecast stops short of it. */
export function BeyondNote({ d, className }: { d: ForecastData; className?: string }) {
  if (!d.race || !d.raceBeyond) return null;
  const days = Math.round((Date.parse(`${d.race.date}T00:00:00Z`) - Date.parse(`${d.today}T00:00:00Z`)) / 86400000);
  return (
    <p className={clsx('flex items-start gap-2 text-[12.5px] text-ink-2', className)}>
      <Flag className="mt-0.5 h-3.5 w-3.5 shrink-0 text-critical" />
      <span>
        {d.race.name} is {days} days away, further than the forecast goes: TrainerRoad’s planned TSS is only final {Math.round(d.horizonDays / 7)} weeks ahead, so race day comes into view {fmtDate(new Date(Date.parse(`${d.race.date}T00:00:00Z`) - d.horizonDays * 86400000).toISOString().slice(0, 10), 'd MMM')}.
      </span>
    </p>
  );
}
