import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { useTokens } from '../../lib/theme';
import { fmtDate } from '../../lib/format';
import { ARRIVES, completionMatters, signed, wattsDelta, type ForecastData } from '../../lib/forecast';
import { formColor } from '../../components/charts';
import { BeyondNote, PlanLine, RangeBar } from '../../components/fitness';

/**
 * Where TrainerRoad's plan takes you: race day when it's within four weeks, else four weeks out
 * (past that its planned TSS isn't final). The FTP it leaves you with and how sure that is, the
 * form you arrive in, the power you'd show, and what's worth knowing about the plan as it stands.
 */
export function RaceDayCard({ d }: { d: ForecastData }) {
  const t = useTokens();
  const r = d.raceDay ?? d.horizon;
  if (!r) return null;
  const race = !!d.raceDay;
  const w = r.written;
  const usual = r.usual;
  const when = race ? 'on race day' : `in ${Math.round(r.days / 7)} weeks · ${fmtDate(r.date, 'd MMM')}`;
  const now = d.now.ftp;
  const showUsual = completionMatters(d.plan?.completion) && usual;
  return (
    <section className="card overflow-hidden" aria-label={race ? 'Race day' : 'Four weeks out'}>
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
          <div className="eyebrow">Form {race ? 'on race morning' : 'then'}</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="figure text-[44px] text-ink">{signed(w.tsb)}</span>
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
              <span className="h-2 w-2 rounded-full" style={{ background: formColor(t, w.form) }} />
              {w.formLabel}
            </span>
          </div>
          <p className="mt-1 text-[12.5px] text-ink-2">
            {race ? `You arrive ${ARRIVES[w.form] ?? w.formLabel.toLowerCase()}` : `${(ARRIVES[w.form] ?? w.formLabel).replace(/^./, (c) => c.toUpperCase())}`}, fitness {Math.round(w.ctl)} <span className="text-muted">(today {Math.round(d.now.ctl)})</span>.
          </p>
          {showUsual && usual && (
            <p className="mt-2 text-[12.5px] text-muted">
              At your usual completion: form <span className="tnum font-medium text-ink-2">{signed(usual.tsb)}</span>, fitness {Math.round(usual.ctl)}.
            </p>
          )}
        </div>

        {/* power then */}
        <div className="p-5">
          <div className="eyebrow">Power {race ? 'on the day' : 'then'}</div>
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
            <p className="mt-2.5 text-[12.5px] text-muted">Your power-duration curve, carried forward with the forecast, shows here.</p>
          )}
          <p className="mt-2 text-[11.5px] text-muted">20 minutes: what you’d show in a hard fortnight, from your recent best and the model. 5 minutes and the hour: your power curve, scaled by the FTP forecast.</p>
        </div>
      </div>

      {/* the plan it rides, and what to know about it */}
      <div className="space-y-2 border-t border-line bg-surface-2/40 px-5 py-3.5">
        <PlanLine d={d} />
        {d.raceBeyond && d.race && <BeyondNote d={d} />}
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
        <b className="font-semibold text-ink">The next four weeks are {tr ? 'TrainerRoad’s' : 'your calendar’s'}, and no more.</b> This app doesn’t plan your riding: every workout planned{tr ? ' in TrainerRoad' : ''} in the next four weeks is ridden forward at its planned TSS, and a day with nothing planned counts as rest. Past four weeks {tr ? 'TrainerRoad’s' : 'the'} planned TSS isn’t final, so the forecast stops there; a race further out comes into view four weeks before it.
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
        <b className="font-semibold text-ink">The range is measured, not assumed:</b> it’s how far forecasts made this way, 1 to 4 weeks out, landed from what 424 riders the model hadn’t learned from then did, when they rode hard enough to show it. Not modelled: illness, heat, travel, or the extra sharpness of a taper.
      </p>
    </div>
  );
}
