import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Minimal .env loader (no dependency): KEY=VALUE lines, existing env wins.
for (const file of ['.env.local', '.env']) {
  const p = resolve(process.cwd(), file);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const v = m[2].replace(/^["']|["']$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

const env = process.env;
const port = Number(env.PORT ?? 8787);
const production = env.NODE_ENV === 'production';

export const config = {
  port,
  production,
  /** Where the web app is opened (frontend). OAuth flows return the browser here. */
  publicUrl: (env.PUBLIC_URL ?? (production ? `http://localhost:${port}` : 'http://localhost:5173')).replace(/\/$/, ''),
  /**
   * Public base URL that reaches this API server. Defaults to PUBLIC_URL, which is right when the
   * frontend proxies /api (Vercel/Netlify rewrites, Vite dev). Set it when the frontend calls the
   * API on another domain directly.
   */
  apiUrl: (env.API_URL ?? env.PUBLIC_URL ?? (production ? `http://localhost:${port}` : 'http://localhost:5173')).replace(/\/$/, ''),
  /** Password protecting the app. Strongly recommended for any deployment reachable from the internet. */
  appPassword: env.APP_PASSWORD ?? '',
  /** Optional read-only API token (GET requests only), e.g. for pulling a snapshot to test against. */
  readToken: (env.READ_TOKEN ?? '').trim(),
  /** Extra origins allowed to call the API cross-origin (comma separated). PUBLIC_URL is always allowed. */
  corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean),
  dataDir: resolve(env.DATA_DIR ?? './data'),
  syncIntervalMinutes: Number(env.SYNC_INTERVAL_MINUTES ?? 15),
  strava: {
    clientId: env.STRAVA_CLIENT_ID ?? '',
    clientSecret: env.STRAVA_CLIENT_SECRET ?? '',
    verifyToken: env.STRAVA_WEBHOOK_VERIFY_TOKEN ?? 'training-analytics',
  },
  /**
   * Eight Sleep has no public API: sign-in is the account's email and password with the Eight
   * Sleep app's own client ID and secret (as the open-source clients use). The password stays
   * in the environment — never in the database, which snapshots copy.
   */
  eightSleep: {
    email: (env.EIGHT_SLEEP_EMAIL ?? '').trim(),
    password: env.EIGHT_SLEEP_PASSWORD ?? '',
    clientId: (env.EIGHT_SLEEP_CLIENT_ID ?? '').trim(),
    clientSecret: (env.EIGHT_SLEEP_CLIENT_SECRET ?? '').trim(),
    /** hours between syncs */
    syncHours: Math.max(1, Number(env.EIGHT_SLEEP_SYNC_HOURS ?? 2) || 2),
  },
  /**
   * TrainerRoad, one of two ways: the account's login (the plan with each workout's intervals,
   * through the private API TrainerRoad's web app uses), or the calendar export's private URL
   * (the plan without intervals). With both, the login is read first and the export is the fallback.
   */
  trainerRoad: {
    username: (env.TRAINERROAD_USERNAME ?? '').trim(),
    password: env.TRAINERROAD_PASSWORD ?? '',
    calendarUrl: calendarFeedUrl(env.TRAINERROAD_CALENDAR_URL ?? ''),
    /** minutes between syncs */
    syncMinutes: Math.max(15, Number(env.TRAINERROAD_SYNC_MINUTES ?? 60) || 60),
  },
};

/**
 * TrainerRoad's calendar feed URL, however it was copied: a webcal:// address, or a calendar app's
 * "subscribe" link around it (Google Calendar's ?cid=, Outlook's ?url=).
 */
export function calendarFeedUrl(raw: string): string {
  let u = raw.trim();
  try {
    const p = new URL(u.replace(/^webcals?:\/\//i, 'https://'));
    const inner = p.searchParams.get('cid') ?? p.searchParams.get('url');
    if (inner && /^(webcals?|https?):\/\//i.test(inner)) u = inner.trim();
  } catch {
    // not a URL: left for the sync to say so
  }
  return u.replace(/^webcals?:\/\//i, 'https://');
}

export const stravaConfigured = () => !!(config.strava.clientId && config.strava.clientSecret);
export const eightSleepConfigured = () => !!(config.eightSleep.email && config.eightSleep.password && config.eightSleep.clientId && config.eightSleep.clientSecret);
/** How TrainerRoad is read: with the account's login, from the calendar export, or not at all. */
export const trainerRoadMode = (): 'account' | 'calendar' | null =>
  config.trainerRoad.username && config.trainerRoad.password ? 'account' : config.trainerRoad.calendarUrl ? 'calendar' : null;
