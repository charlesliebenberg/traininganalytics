import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { formZone } from '../../../shared/analytics/pmc';
import { useTokens } from '../../lib/theme';
import { fmtDate } from '../../lib/format';
import { ARRIVES, completionMatters, signed, wattsDelta, type ForecastData } from '../../lib/forecast';
import { formColor } from '../../components/charts';
import { PlanLine, RangeBar } from '../../components/fitness';

/**
 * Race day under TrainerRoad's plan: the FTP it leaves you with and how sure that is, the form you
 * arrive in, and the power that FTP carries — with what's worth knowing about the plan as it stands.
 * Without a race, the same for the end of the forecast.
 */
export function RaceDayCard({ d }: { d: ForecastData }) {
  const t = useTokens();
  const r = d.raceDay;
  const last = d.ahead[d.ahead.length - 1];
  if (!r && !last) return null;
  const w = r ? r.written : { ctl: last.ctl, tsb: last.tsb, form: formZone(last.tsb, last.ctl).id, formLabel: formZone(last.tsb, last.ctl).label, ftp: last.ftp, lo: last.lo, hi: last.hi, lo80: last.lo80, hi80: last.hi80, p5: null, p20: null, p60: null };
  const usual = r?.usual ?? (last.ctlUsual != null ? { ctl: last.ctlUsual, tsb: last.tsbUsual ?? 0, form: formZone(last.tsbUsual ?? 0, last.ctlUsual).id, formLabel: '', ftp: last.ftpUsual } : null);
  const when = r ? 'on race day' : `on ${fmtDate(d.end, 'd MMM')}`;
  const now = d.now.ftp;
  const showUsual = completionMatters(d.plan?.completion) && usual;
  return (
    <section className="card overflow-hidden" aria-label={r ? 'Race day' : 'Where the plan takes you'}>
      <div className="grid lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1fr)]">
        {/* FTP, and how sure */}
        <div className="border-b border-line p-5 lg:border-r lg:border-b-0">
          <div className="eyebrow flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: t.power }} />
            FTP {when}
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="figure text-[44px] text-ink">{w.ftp ?? '–'}</span>
            <span className="text-[14px] font-medium text-muted">W</span>
            {w.ftp != null && now != null && <span className={clsx('tnum text-[14px] font-semibold', w.ftp - now > 0.5 ? 'text-good-text' : w.ftp - now < -0.5 ? 'text-serious' : 'text-muted')}>{wattsDelta(w.ftp - now)} on today</span>}
          </div>
          {w.lo != null && w.hi != null && w.lo80 != null && w.hi80 != null && w.ftp != null && (
            <>
              <p className="mt-1 text-[12.5px] text-ink-2">
                Likely {w.lo}–{w.hi} W; four in five forecasts like it landed within {w.lo80}–{w.hi80} W.
              </p>
              <RangeBar className="mt-3 max-w-md" mid={w.ftp} lo={w.lo} hi={w.hi} lo80={w.lo80} hi80={w.hi80} now={now} />
            </>
          )}
          {showUsual && usual?.ftp != null && (
            <p className="mt-2 text-[12.5px] text-muted">
              At the {Math.round(d.plan!.completion! * 100)}% you usually ride: <span className="tnum font-medium text-ink-2">{usual.ftp} W</span>
            </p>
          )}
        </div>

        {/* form */}
        <div className="border-b border-line p-5 lg:border-r lg:border-b-0">
          <div className="eyebrow">Form {r ? 'on race morning' : 'then'}</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="figure text-[44px] text-ink">{signed(w.tsb)}</span>
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
              <span className="h-2 w-2 rounded-full" style={{ background: formColor(t, w.form) }} />
              {w.formLabel}
            </span>
          </div>
          <p className="mt-1 text-[12.5px] text-ink-2">
            {r ? `You arrive ${ARRIVES[w.form] ?? w.formLabel.toLowerCase()}` : `${ARRIVES[w.form] ?? w.formLabel}`}, fitness {Math.round(w.ctl)} <span className="text-muted">(today {Math.round(d.now.ctl)})</span>.
          </p>
          {showUsual && usual && (
            <p className="mt-2 text-[12.5px] text-muted">
              At your usual completion: form <span className="tnum font-medium text-ink-2">{signed(usual.tsb)}</span>, fitness {Math.round(usual.ctl)}.
            </p>
          )}
        </div>

        {/* power on the day */}
        <div className="p-5">
          <div className="eyebrow">Power {r ? 'on the day' : 'then'}</div>
          {w.p5 != null || w.p20 != null || w.p60 != null ? (
            <dl className="mt-2.5 space-y-2">
              {(
                [
                  ['5 minutes', w.p5],
                  ['20 minutes', w.p20],
                  ['An hour', w.p60],
                ] as const
              ).map(([k, v]) =>
                v != null ? (
                  <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line/70 pb-2 last:border-0">
                    <dt className="text-[12.5px] text-ink-2">{k}</dt>
                    <dd className="figure text-[19px]">
                      {v}
                      <span className="ml-0.5 text-[11px] font-medium text-muted">W</span>
                    </dd>
                  </div>
                ) : null,
              )}
            </dl>
          ) : (
            <p className="mt-2.5 text-[12.5px] text-muted">Your power-duration curve, scaled to the FTP forecast, shows here for a race.</p>
          )}
          <p className="mt-2 text-[11.5px] text-muted">Your power curve now, scaled by the FTP forecast.</p>
        </div>
      </div>

      {/* the plan it rides, and what to know about it */}
      <div className="space-y-2 border-t border-line bg-surface-2/40 px-5 py-3.5">
        <PlanLine d={d} />
        {d.notes.map((n) => (
          <p key={n} className="flex items-start gap-2 text-[12.5px] text-ink-2">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
            {n}
          </p>
        ))}
      </div>
    </section>
  );
}

/** How the forecast is made, for anyone who wants to know before trusting it. */
export function HowItWorks({ d }: { d: ForecastData }) {
  const m = d.model;
  const tr = d.plan?.source === 'trainerroad';
  return (
    <div className="grid gap-x-8 gap-y-3 text-[13px] leading-relaxed text-ink-2 md:grid-cols-2">
      <p>
        <b className="font-semibold text-ink">The days ahead are {tr ? 'TrainerRoad’s' : 'your calendar’s'}.</b> This app doesn’t plan your riding: every workout planned{tr ? ' in TrainerRoad' : ''} is ridden forward at its planned TSS, and a day with nothing planned counts as rest.
      </p>
      <p>
        <b className="font-semibold text-ink">Fitness and form</b> are the same performance-management numbers as everywhere in the app, carried forward day by day.
      </p>
      <p>
        <b className="font-semibold text-ink">FTP</b> comes from the fitness model: every ride adds fitness by how much of it was below, around and above threshold, which fades
        {m ? ` (half of it in about ${Math.round(m.tauFitness * Math.LN2)} days for you)` : ''}, less a little fatigue. It learned how riders respond from {m?.source.replace('GoldenCheetah OpenData: ', 'the GoldenCheetah OpenData of ') ?? 'public data'}, then fitted itself to your {m ? `${m.n.toLocaleString()} days with power` : 'riding'}.{' '}
        <Link to="/performance/fitness" className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline">
          Your fitness, day by day <ArrowRight className="h-3 w-3" />
        </Link>
      </p>
      <p>
        <b className="font-semibold text-ink">The range is measured, not assumed:</b> it’s how far the same model’s forecasts landed from what 424 riders it hadn’t seen then did, when they rode hard enough to show it. Not modelled: illness, heat, travel, or the extra sharpness of a taper.
      </p>
    </div>
  );
}
