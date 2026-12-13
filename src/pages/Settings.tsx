import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { subDays } from 'date-fns';
import { CheckCircle2, AlertTriangle, RefreshCw, Unplug, Webhook, Trash2, Sparkles, Calculator } from 'lucide-react';
import type { Preferences, Thresholds } from '../../shared/types';
import { HR_ZONES, PACE_ZONES, POWER_ZONES, zoneBounds } from '../../shared/analytics/zones';
import { apiUrl, http, useAction, useApi } from '../lib/api';
import { fmtDate, fmtPaceSec, iso } from '../lib/format';
import { Badge, Button, Card, Field, Input, PageHeader, Segmented, Select, Tabs, buttonClass } from '../components/ui';
import { ImportDropzone } from '../components/Import';
import { useStatus } from '../components/Layout';

type Tab = 'connections' | 'athlete' | 'import' | 'preferences' | 'data';

const paceToText = (speed: number, per: number) => fmtPaceSec(per / speed);
const textToSpeed = (txt: string, per: number) => {
  const [m, s] = txt.split(':').map(Number);
  const secs = (m || 0) * 60 + (s || 0);
  return secs > 0 ? per / secs : null;
};

function StravaCard() {
  const provider = 'strava';
  const { data: status } = useStatus();
  const c = status?.connections.find((x) => x.provider === provider);
  const sync = useAction(() => http('/sync', { method: 'POST' }), { success: 'Sync started' });
  const disconnect = useAction(() => http(`/auth/${provider}/disconnect`, { method: 'POST' }), { success: 'Strava disconnected' });
  const webhook = useAction(() => http('/webhooks/strava/subscribe', { method: 'POST' }), { quietErrors: true, success: 'Webhook enabled: new activities arrive as soon as Strava has them' });
  const name = 'Strava';
  const brand = '#fc4c02';
  if (!c) return null;
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-bold text-white" style={{ background: brand }}>
            {name[0]}
          </span>
          {name}
        </span>
      }
      actions={c.connected ? <Badge color="var(--good)">Connected</Badge> : c.configured ? <Badge>Not connected</Badge> : <Badge color="var(--warning)">Not configured</Badge>}
    >
      {c.connected ? (
        <>
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <div>
              <div className="text-[11px] text-muted uppercase">Athlete</div>
              {c.athleteName ?? '–'}
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">Last sync</div>
              {c.lastSyncAt ? fmtDate(c.lastSyncAt, 'd MMM HH:mm') : 'pending'}
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">Queue</div>
              {c.pending} jobs
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">Webhook</div>
              {c.webhook ? 'Active — instant sync' : 'Polling only'}
            </div>
          </div>
          {c.lastError && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-surface-2 p-2.5 text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              {c.lastError}
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={sync.isPending} onClick={() => sync.mutate(undefined)}>
              Sync now
            </Button>
            {!c.webhook && (
              <Button size="sm" icon={<Webhook className="h-3.5 w-3.5" />} loading={webhook.isPending} onClick={() => webhook.mutate(undefined)} title="Requires PUBLIC_URL reachable from the internet">
                Enable webhook
              </Button>
            )}
            <Button size="sm" variant="danger" icon={<Unplug className="h-3.5 w-3.5" />} onClick={() => confirm(`Disconnect ${name}? Synced activities are kept.`) && disconnect.mutate(undefined)}>
              Disconnect
            </Button>
          </div>
          {webhook.error && <p className="mt-2 text-xs text-critical">{(webhook.error as Error).message}</p>}
        </>
      ) : c.configured ? (
        <>
          <p className="mb-3 text-xs text-ink-2">
            Authorise read access to your activities. History is backfilled newest-first within Strava’s rate limits (≈200 activities/hour), then new activities sync automatically.
          </p>
          <a href={apiUrl(`/auth/${provider}/start`)} className={buttonClass('primary')} style={{ background: brand }}>
            Connect {name}
          </a>
        </>
      ) : (
        <ol className="list-decimal space-y-1 pl-4 text-xs text-ink-2">
          <li>
            Create an API application at <b>strava.com/settings/api</b>.
          </li>
          <li>
            Set the Authorization Callback Domain to <code className="rounded bg-surface-3 px-1">{status?.apiUrl ? new URL(status.apiUrl).hostname : ''}</code>.
          </li>
          <li>
            Put <code className="rounded bg-surface-3 px-1">STRAVA_CLIENT_ID</code> and <code className="rounded bg-surface-3 px-1">STRAVA_CLIENT_SECRET</code> in <code className="rounded bg-surface-3 px-1">.env</code> and restart.
          </li>
          <li>For instant sync, expose the app publicly (e.g. a tunnel) and enable the webhook after connecting.</li>
        </ol>
      )}
    </Card>
  );
}

interface SleepStatus {
  configured: boolean;
  connected: boolean;
  syncing: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  nights: number;
  first: string | null;
  last: string | null;
  historyDone: boolean;
  everyHours: number;
  account: string | null;
}

function EightSleepCard() {
  const { data: s } = useApi<SleepStatus>('/sleep/status', { refetchInterval: (q) => (q.state.data?.syncing ? 3000 : 30000) });
  const sync = useAction((full: boolean) => http('/sleep/sync', { method: 'POST', json: { full } }), { quietErrors: true });
  if (!s) return null;
  const code = (x: string) => <code className="rounded bg-surface-3 px-1">{x}</code>;
  const badge = s.syncing ? <Badge>Syncing…</Badge> : !s.configured ? <Badge color="var(--warning)">Not configured</Badge> : s.lastError ? <Badge color="var(--warning)">Sync failed</Badge> : s.connected ? <Badge color="var(--good)">Connected</Badge> : <Badge>Not synced yet</Badge>;
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ink text-[11px] font-bold text-surface">8</span>
          Eight Sleep
        </span>
      }
      actions={badge}
    >
      {s.configured ? (
        <>
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <div>
              <div className="text-[11px] text-muted uppercase">Nights</div>
              {s.nights && s.first && s.last ? `${s.nights} · ${fmtDate(s.first, 'MMM yyyy')} – ${fmtDate(s.last, 'd MMM')}` : 'none yet'}
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">Last sync</div>
              {s.lastSyncAt ? fmtDate(s.lastSyncAt, 'd MMM HH:mm') : 'pending'}
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">Schedule</div>
              every {s.everyHours} h
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">History</div>
              {s.historyDone ? 'all read' : s.syncing ? 'reading…' : 'not finished yet'}
            </div>
          </div>
          {s.lastError && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-surface-2 p-2.5 text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              {s.lastError}
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={sync.isPending || s.syncing} onClick={() => sync.mutate(false)}>
              Sync now
            </Button>
            <Button size="sm" variant="ghost" disabled={s.syncing} onClick={() => confirm('Read your whole Eight Sleep history again?') && sync.mutate(true)}>
              Read history again
            </Button>
          </div>
          {sync.error && <p className="mt-2 text-xs text-critical">{(sync.error as Error).message}</p>}
          <p className="mt-3 text-[11px] text-muted">
            Sleep score, time asleep and its stages, HRV, heart rate and breathing asleep, from {s.account ? `the Eight Sleep account ${s.account}` : 'your Eight Sleep account'} through the API its app uses. It isn’t an official API, so a change on Eight Sleep’s side can break it until this is updated.
          </p>
        </>
      ) : (
        <ol className="list-decimal space-y-1 pl-4 text-xs text-ink-2">
          <li>
            Set {code('EIGHT_SLEEP_EMAIL')} and {code('EIGHT_SLEEP_PASSWORD')} (your Eight Sleep login) in the server’s environment: on Render, your service → Environment; locally, {code('.env')}.
          </li>
          <li>
            Set {code('EIGHT_SLEEP_CLIENT_ID')} and {code('EIGHT_SLEEP_CLIENT_SECRET')}: the Eight Sleep app’s own client ID and secret, which its sign-in needs. The open-source clients carry them, e.g. {code('KNOWN_CLIENT_ID')} and {code('KNOWN_CLIENT_SECRET')} in the Home Assistant integration’s{' '}
            <a className="text-accent hover:underline" href="https://github.com/lukas-clarke/eight_sleep/blob/main/custom_components/eight_sleep/pyEight/constants.py" target="_blank" rel="noreferrer">
              pyEight/constants.py
            </a>
            .
          </li>
          <li>Redeploy. Your nights then sync every 2 hours, your history first. Your password stays in the server’s environment, never in the database or its snapshots.</li>
        </ol>
      )}
    </Card>
  );
}

interface TrainerRoadStatus {
  mode: 'account' | 'calendar' | null;
  readBy: 'account' | 'calendar' | null;
  account: string | null;
  syncing: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  /** with a login: why the account couldn't be read, the plan coming from the calendar export instead */
  accountError: string | null;
  /** the calendar export is set up */
  calendar: boolean;
  upcoming: number;
  through: string | null;
  next: { date: string; title: string } | null;
  races: number;
  everyMinutes: number;
}

const CALENDAR_SYNC = 'https://www.trainerroad.com/profile/calendar-sync';

function TrainerRoadCard() {
  const { data: s } = useApi<TrainerRoadStatus>('/trainerroad/status', { refetchInterval: (q) => (q.state.data?.syncing ? 3000 : 60000) });
  const sync = useAction(() => http('/trainerroad/sync', { method: 'POST' }), { quietErrors: true });
  if (!s) return null;
  const code = (x: string) => <code className="rounded bg-surface-3 px-1">{x}</code>;
  const badge = s.syncing ? <Badge>Syncing…</Badge> : !s.mode ? <Badge color="var(--warning)">Not configured</Badge> : s.lastError ? <Badge color="var(--warning)">Sync failed</Badge> : s.accountError ? <Badge color="var(--warning)">Plan only</Badge> : s.lastSyncAt ? <Badge color="var(--good)">Connected</Badge> : <Badge>Not synced yet</Badge>;
  const blocked = /bot protection/i.test(`${s.lastError ?? ''} ${s.accountError ?? ''}`);
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-ink text-[10px] font-bold text-surface">TR</span>
          TrainerRoad
        </span>
      }
      actions={badge}
    >
      {s.mode ? (
        <>
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <div>
              <div className="text-[11px] text-muted uppercase">Plan</div>
              {s.upcoming ? `${s.upcoming} workout${s.upcoming === 1 ? '' : 's'} ahead${s.through ? `, to ${fmtDate(s.through, 'd MMM')}` : ''}` : 'nothing ahead yet'}
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">Next</div>
              {s.next ? `${fmtDate(s.next.date, 'EEE d MMM')} · ${s.next.title}` : '–'}
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">Races</div>
              {s.races || 'none ahead'}
            </div>
            <div>
              <div className="text-[11px] text-muted uppercase">Last sync</div>
              {s.lastSyncAt ? `${fmtDate(s.lastSyncAt, 'd MMM HH:mm')} · every ${s.everyMinutes} min` : 'pending'}
            </div>
          </div>
          {s.lastError && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-surface-2 p-2.5 text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              <span>
                {s.lastError}.
                {blocked && !s.calendar && (
                  <>
                    {' '}
                    It’s TrainerRoad’s own feed for calendar apps, on a page that isn’t in TrainerRoad’s menus:{' '}
                    <a className="text-accent hover:underline" href={CALENDAR_SYNC} target="_blank" rel="noreferrer">
                      trainerroad.com/profile/calendar-sync
                    </a>
                    . Copy the calendar URL there (not your calendar page’s address), add it on Render (your service → Environment) and redeploy. It brings each workout’s length, TSS and IF, without intervals; the login is still tried first at every sync.
                  </>
                )}
              </span>
            </div>
          )}
          {!s.lastError && s.accountError && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-surface-2 p-2.5 text-xs">
              <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              <span>
                Your account couldn’t be read ({s.accountError}), so the plan came from the calendar export: each workout’s length, TSS and IF, without intervals. The TrainerRoad page’s FTP, levels and ride surveys wait until the account can be read again; every sync tries it first.
              </span>
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={sync.isPending || s.syncing} onClick={() => sync.mutate(undefined)}>
              Sync now
            </Button>
          </div>
          {sync.error && <p className="mt-2 text-xs text-critical">{(sync.error as Error).message}</p>}
          <p className="mt-3 text-[11px] text-muted">
            {s.mode === 'account'
              ? `From your TrainerRoad account${s.account ? ` (${s.account})` : ''}: each workout with its intervals and the races the plan is built around, plus its FTP, AI FTP Detection, progression levels and how your rides felt (the TrainerRoad page), through the API TrainerRoad’s web app uses. It isn’t an official API, so a change on TrainerRoad’s side can break it until this is updated.`
              : 'From TrainerRoad’s calendar export: each workout’s length, TSS, IF and description, but not its intervals. Set your TrainerRoad login instead to get those.'}{' '}
            TrainerRoad stays in charge of the plan: move or change workouts there, and this calendar follows.
          </p>
        </>
      ) : (
        <ol className="list-decimal space-y-1 pl-4 text-xs text-ink-2">
          <li>
            Set {code('TRAINERROAD_USERNAME')} and {code('TRAINERROAD_PASSWORD')} (your TrainerRoad login) in the server’s environment: on Render, your service → Environment; locally, {code('.env')}. This reads each workout with its intervals, and your races with their priority.
          </li>
          <li>
            Or, without giving this app your password: copy the calendar URL from{' '}
            <a className="text-accent hover:underline" href="https://www.trainerroad.com/profile/calendar-sync" target="_blank" rel="noreferrer">
              TrainerRoad’s Calendar Sync page
            </a>{' '}
            (trainerroad.com/profile/calendar-sync, not in TrainerRoad’s menus){' '}
            into {code('TRAINERROAD_CALENDAR_URL')}. The workouts come with their length, TSS and IF, but not their intervals.
          </li>
          <li>Redeploy. The plan then syncs every hour into the calendar, the dashboard and the fitness projection, and follows TrainerRoad as it adapts.</li>
        </ol>
      )}
    </Card>
  );
}

function SyncLog() {
  const { data } = useApi<{ id: number; at: string; provider: string | null; level: string; message: string }[]>('/sync/log', { refetchInterval: 10000 });
  return (
    <Card title="Sync log" pad={false}>
      <div className="max-h-72 overflow-y-auto px-5 pb-4 font-mono text-[11px]">
        {!data?.length && <p className="py-4 text-muted">Nothing yet.</p>}
        {data?.map((l) => (
          <div key={l.id} className="flex gap-3 border-b border-line/60 py-1 last:border-0">
            <span className="shrink-0 text-muted">{l.at.slice(5, 16)}</span>
            <span className={l.level === 'error' ? 'text-critical' : l.level === 'warn' ? 'text-warning' : 'text-ink-2'}>
              {l.provider ? `[${l.provider}] ` : ''}
              {l.message}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Shown under a field whose value is currently being replaced by the automatic estimate. */
function autoHint(source: string | undefined, value: string) {
  if (source !== 'auto') return undefined;
  return (
    <span>
      Auto: <b className="text-ink-2">{value}</b> in use ·{' '}
      <Link to="/performance/thresholds" className="text-accent hover:underline">
        details
      </Link>
    </span>
  );
}

function AthleteTab() {
  const { data } = useApi<{ history: Thresholds[]; current: Thresholds; manual: Thresholds; defaults: Thresholds }>('/thresholds');
  const [form, setForm] = useState<Thresholds | null>(null);
  const [runPace, setRunPace] = useState('');
  const [css, setCss] = useState('');
  useEffect(() => {
    if (data && !form) {
      const { sources: _s, weightDate: _w, ...m } = data.manual;
      // the weight in use, which may be a newer weigh-in than the last entry here: saving
      // must not put an old weight back
      setForm({ ...m, weight: data.current.weight, date: iso(new Date()) });
      setRunPace(paceToText(m.runThresholdSpeed, 1000));
      setCss(paceToText(m.swimCss, 100));
    }
  }, [data, form]);
  const save = useAction(() => http('/thresholds', { method: 'PUT', json: { ...form, runThresholdSpeed: textToSpeed(runPace, 1000) ?? form!.runThresholdSpeed, swimCss: textToSpeed(css, 100) ?? form!.swimCss } }), { success: 'Thresholds saved' });
  const del = useAction((date: string) => http(`/thresholds/${date}`, { method: 'DELETE' }), { success: 'Entry removed' });
  const recalc = useAction(() => http('/recalculate', { method: 'POST', json: {} }), { success: 'Recalculating every activity…' });
  if (!form || !data) return null;
  const num = (k: keyof Thresholds) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Number(e.target.value) });
  const cur = data.current;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Thresholds" subtitle="Entries apply from their date onwards, so historical TSS stays correct as you get fitter">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Effective from">
            <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </Field>
          <Field label="FTP (W)" hint={autoHint(cur.sources?.ftp, `${cur.ftp} W`)}>
            <Input type="number" value={form.ftp} onChange={num('ftp')} />
          </Field>
          <Field label="W′ (J)" hint={autoHint(cur.wPrime !== data.manual.wPrime ? cur.sources?.ftp : undefined, `${(cur.wPrime / 1000).toFixed(1)} kJ`) ?? 'anaerobic capacity'}>
            <Input type="number" value={form.wPrime} onChange={num('wPrime')} />
          </Field>
          <Field label="Weight (kg)" hint={cur.sources?.weight === 'trainerroad' && cur.weightDate ? <>TrainerRoad: <b className="text-ink-2">{cur.weight} kg</b> on {fmtDate(cur.weightDate, 'd MMM yyyy')}</> : cur.weightDate && cur.weightDate < iso(subDays(new Date(), 180)) ? `Set ${fmtDate(cur.weightDate, 'd MMM yyyy')}: still right? W/kg uses it` : undefined}>
            <Input type="number" step={0.1} value={form.weight} onChange={num('weight')} />
          </Field>
          <Field label="LTHR bike (bpm)" hint={autoHint(cur.sources?.hr, `${cur.lthr} bpm`)}>
            <Input type="number" value={form.lthr} onChange={num('lthr')} />
          </Field>
          <Field label="LTHR run (bpm)" hint={autoHint(cur.sources?.hr, `${cur.runLthr} bpm`)}>
            <Input type="number" value={form.runLthr} onChange={num('runLthr')} />
          </Field>
          <Field label="Max HR" hint={autoHint(cur.sources?.hr, `${cur.maxHr} bpm`)}>
            <Input type="number" value={form.maxHr} onChange={num('maxHr')} />
          </Field>
          <Field label="Resting HR">
            <Input type="number" value={form.restHr} onChange={num('restHr')} />
          </Field>
          <Field label="Run threshold pace" hint={autoHint(cur.sources?.run, `${paceToText(cur.runThresholdSpeed, 1000)}/km`) ?? 'min:sec per km'}>
            <Input value={runPace} onChange={(e) => setRunPace(e.target.value)} />
          </Field>
          <Field label="Swim CSS" hint={autoHint(cur.sources?.swim, `${paceToText(cur.swimCss, 100)}/100m`) ?? 'min:sec per 100 m'}>
            <Input value={css} onChange={(e) => setCss(e.target.value)} />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>
            Save thresholds
          </Button>
          <Button icon={<Calculator className="h-4 w-4" />} loading={recalc.isPending} onClick={() => recalc.mutate(undefined)} title="Recompute TSS, zones and curves for every activity">
            Recalculate all activities
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-muted">After changing thresholds, recalculate so TSS, IF and zones reflect the new values.</p>
        {data.history.length > 0 && (
          <table className="tnum mt-5 w-full text-xs">
            <thead>
              <tr className="border-b border-line text-left text-[11px] text-muted uppercase">
                <th className="py-1.5 font-medium">From</th>
                <th className="font-medium">FTP</th>
                <th className="font-medium">LTHR</th>
                <th className="font-medium">Run pace</th>
                <th className="font-medium">Weight</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...data.history].reverse().map((h) => (
                <tr key={h.date} className="border-b border-line/60 last:border-0">
                  <td className="py-1.5">{fmtDate(h.date, 'd MMM yyyy')}</td>
                  <td>{h.ftp} W</td>
                  <td>{h.lthr}</td>
                  <td>{paceToText(h.runThresholdSpeed, 1000)}/km</td>
                  <td>{h.weight} kg</td>
                  <td className="text-right">
                    <button onClick={() => confirm(`Remove the thresholds set from ${fmtDate(h.date)}? Activities from then on use the entry before it once you recalculate.`) && del.mutate(h.date)} className="rounded p-1 text-muted hover:text-critical" aria-label={`Remove the entry from ${fmtDate(h.date)}`} title="Remove this entry">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card title="Current zones">
        <div className="grid gap-5 sm:grid-cols-2">
          <ZoneTable title={`Power · FTP ${cur.ftp} W`} rows={zoneBounds(cur.ftp, POWER_ZONES).map((z) => [z.id, z.name, `${Math.round(z.low)}–${Number.isFinite(z.high) ? Math.round(z.high) : '∞'} W`])} />
          <ZoneTable title={`Heart rate · LTHR ${cur.lthr}`} rows={zoneBounds(cur.lthr, HR_ZONES).map((z) => [z.id, z.name, `${Math.round(z.low)}–${Number.isFinite(z.high) ? Math.round(z.high) : '∞'}`])} />
          <ZoneTable
            title={`Run pace · ${paceToText(cur.runThresholdSpeed, 1000)}/km`}
            rows={zoneBounds(cur.runThresholdSpeed, PACE_ZONES).map((z) => [z.id, z.name, !z.low ? `slower than ${paceToText(z.high, 1000)}` : Number.isFinite(z.high) ? `${paceToText(z.low, 1000)} – ${paceToText(z.high, 1000)}` : `faster than ${paceToText(z.low, 1000)}`])}
          />
        </div>
      </Card>
    </div>
  );
}

function ZoneTable({ title, rows }: { title: string; rows: string[][] }) {
  return (
    <div>
      <div className="mb-1.5 text-xs font-medium text-ink-2">{title}</div>
      <table className="tnum w-full text-xs">
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className="border-b border-line/60 last:border-0">
              <td className="py-1 pr-2 font-medium">{r[0]}</td>
              <td className="pr-2 text-ink-2">{r[1]}</td>
              <td className="text-right">{r[2]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every IANA time zone the browser knows, with the one set first if it's somehow not among them. */
function zones(current?: string): string[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {}
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [...new Set([...(current ? [current] : []), ...(all.length ? all : [here, 'UTC'])])];
}

function PreferencesTab() {
  const { data } = useApi<Preferences>('/preferences');
  const save = useAction((p: Partial<Preferences>) => http('/preferences', { method: 'PUT', json: p }), { success: 'Preferences saved' });
  if (!data) return null;
  return (
    <Card title="Preferences" className="max-w-2xl">
      <div className="grid grid-cols-2 gap-4">
        <Field label="Name">
          <Input defaultValue={data.athleteName} onBlur={(e) => e.target.value !== data.athleteName && save.mutate({ athleteName: e.target.value })} />
        </Field>
        <Field label="Units">
          <Segmented value={data.units} onChange={(units) => save.mutate({ units })} options={[{ value: 'metric', label: 'Metric' }, { value: 'imperial', label: 'Imperial' }]} />
        </Field>
        <Field label="Fitness (CTL) time constant" hint="days — 42 is the TrainingPeaks default">
          <Input type="number" min={7} max={120} defaultValue={data.ctlDays} onBlur={(e) => Number(e.target.value) !== data.ctlDays && Number(e.target.value) > 0 && save.mutate({ ctlDays: Number(e.target.value) })} />
        </Field>
        <Field label="Fatigue (ATL) time constant" hint="days — 7 is standard">
          <Input type="number" min={2} max={30} defaultValue={data.atlDays} onBlur={(e) => Number(e.target.value) !== data.atlDays && Number(e.target.value) > 0 && save.mutate({ atlDays: Number(e.target.value) })} />
        </Field>
        <Field label="Week starts on">
          <Select value={data.weekStart} onChange={(e) => save.mutate({ weekStart: Number(e.target.value) as 0 | 1 })}>
            <option value={1}>Monday</option>
            <option value={0}>Sunday</option>
          </Select>
        </Field>
        <Field label="Crank length (mm)" hint="used for quadrant analysis">
          <Input type="number" step={0.5} defaultValue={data.crankLength} onBlur={(e) => Number(e.target.value) !== data.crankLength && Number(e.target.value) > 0 && save.mutate({ crankLength: Number(e.target.value) })} />
        </Field>
        <Field label="Time zone" hint="Your training days follow it: today, weeks and the dates of imported files" className="col-span-2">
          <Select value={data.timezone ?? ''} onChange={(e) => e.target.value && save.mutate({ timezone: e.target.value })}>
            {!data.timezone && <option value="">Where you last rode</option>}
            {zones(data.timezone).map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Card>
  );
}

function DataTab() {
  const { data: status } = useStatus();
  const load = useAction(() => http('/demo', { method: 'POST' }), { success: 'Generating the demo athlete…' });
  const clear = useAction(() => http('/demo', { method: 'DELETE' }), { success: 'Demo data removed' });
  const recalc = useAction(() => http('/recalculate', { method: 'POST', json: {} }), { success: 'Recalculating every activity…' });
  return (
    <div className="grid max-w-4xl gap-4 md:grid-cols-2">
      <Card title="Demo athlete" subtitle="18 months of simulated training for exploring the app">
        <div className="flex flex-wrap gap-2">
          <Button icon={<Sparkles className="h-4 w-4" />} loading={load.isPending || status?.job?.kind === 'demo'} onClick={() => load.mutate(undefined)}>
            {status?.demo ? 'Regenerate demo data' : 'Load demo data'}
          </Button>
          {status?.demo && (
            <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} loading={clear.isPending} onClick={() => confirm('Remove all demo activities, plans and events?') && clear.mutate(undefined)}>
              Remove demo data
            </Button>
          )}
        </div>
        {status?.job && <p className="mt-2 text-xs text-muted">{status.job.message}</p>}
      </Card>
      <Card title="Recalculate" subtitle="Recompute every metric, curve and zone with current thresholds">
        <Button icon={<Calculator className="h-4 w-4" />} loading={recalc.isPending || status?.job?.kind === 'recalculate'} onClick={() => recalc.mutate(undefined)}>
          Recalculate {status?.activityCount} activities
        </Button>
        {status?.job?.kind === 'recalculate' && <p className="mt-2 text-xs text-muted">{status.job.message}</p>}
      </Card>
    </div>
  );
}

export function Settings() {
  const [params, setParams] = useSearchParams();
  // the tab lives in the URL, so a link can open one and back/forward moves between them
  const tab: Tab = (['connections', 'athlete', 'import', 'preferences', 'data'] as Tab[]).find((t) => t === params.get('tab')) ?? 'connections';
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const connected = params.get('connected');
  const error = params.get('error');
  return (
    <div>
      <PageHeader eyebrow="Settings" title="Your setup" subtitle="Where your data comes from, the numbers your zones and load are worked out from, and how the app reads to you" />
      {(connected || error) && (
        <div className={`card mb-4 flex items-center gap-2 px-4 py-3 text-[13px] ${error ? 'text-critical' : ''}`}>
          {error ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4 text-good" />}
          {error ? `Connection failed: ${error}` : 'Connected to Strava — your history is syncing in the background.'}
          <button className="ml-auto text-xs text-muted hover:text-ink" onClick={() => setParams({ tab }, { replace: true })}>
            Dismiss
          </button>
        </div>
      )}
      <div className="mb-4">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'connections', label: 'Connections' },
            { value: 'athlete', label: 'Athlete and zones' },
            { value: 'import', label: 'Import files' },
            { value: 'preferences', label: 'Preferences' },
            { value: 'data', label: 'Data' },
          ]}
        />
      </div>
      {tab === 'connections' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <StravaCard />
          <EightSleepCard />
          <TrainerRoadCard />
          <SyncLog />
        </div>
      )}
      {tab === 'athlete' && <AthleteTab />}
      {tab === 'import' && (
        <Card title="Import activity files" className="max-w-3xl">
          <ImportDropzone />
        </Card>
      )}
      {tab === 'preferences' && <PreferencesTab />}
      {tab === 'data' && <DataTab />}
    </div>
  );
}
