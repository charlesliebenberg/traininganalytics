import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { cors } from 'hono/cors';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from './config';
import { api } from './api';
import { applyFamilyEdition } from './family-edition';
import { familyReader } from './family-reader';
import { wijngaards, wijngaardsReader } from './wijngaards';
import { applyWijngaardsEdition, editions as wijngaardsEditions, wijngaardsDocuments } from './wijngaards-edition';
import { trainingReader } from './training-reader';
import { family } from './family';
import { authEnabled, requireAuth, session } from './auth';
import { startScheduler } from './sync';
import { startSleepSync } from './providers/eightsleep';
import { startTrainerRoadSync } from './providers/trainerroad';
import { ingestEvents } from './ingest';
import { refreshOnNewDay, scheduleEstimateRefresh, upgradeMetrics } from './estimates';
import { warmAerobic } from './aerobic';
import { warmEffortSeries } from './efforts';
import { applyTimezone, athleteTimezone, log } from './db';

applyTimezone(athleteTimezone());
if (config.production) {
  applyFamilyEdition();
  try {
    for (let revision = 1; revision <= wijngaardsEditions.length; revision++) {
      if (applyWijngaardsEdition(undefined, revision)) console.info('Published Wijngaards edition', revision);
    }
  } catch {
    console.warn('Wijngaards publication skipped. The previous edition was preserved.');
  }
}

const app = new Hono();

// Allow a frontend hosted on another domain (e.g. Vercel/Netlify without a proxy) to call the API.
const origins = new Set([config.publicUrl, ...config.corsOrigins]);
app.use('/api/*', cors({ origin: (o) => (origins.has(o) ? o : null), credentials: true }));
app.use('/api/*', compress());
app.route('/wijngaards/public', wijngaardsDocuments);
app.route('/api/family-reader', familyReader);
app.route('/api/wijngaards-reader', wijngaardsReader);
app.route('/api/training-reader', trainingReader);
app.use('/api/*', requireAuth);
app.route('/api/session', session);
app.route('/api/family', family);
app.route('/api/wijngaards', wijngaards);
app.route('/api', api);
// an unknown API path is an error, not the app's HTML shell (which a client would take for success)
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

// When the frontend has been built (single-service deploys, `npm start` locally), serve it too.
const dist = resolve(process.cwd(), 'dist');
if (existsSync(dist)) {
  // built files carry a content hash in their names, so they can be cached for good; the page
  // itself is checked every time, so a deploy reaches open browsers on their next load
  app.use('/assets/*', async (c, next) => {
    await next();
    if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
  });
  app.use('/*', serveStatic({ root: './dist' }));
  // a built file that isn't there (an old chunk, after a deploy) is missing, not the app's page
  app.all('/assets/*', (c) => c.text('Not found', 404));
  const index = readFileSync(resolve(dist, 'index.html'), 'utf8');
  app.get('*', (c) => {
    c.header('Cache-Control', 'no-cache');
    if (c.req.path === '/training' || c.req.path.startsWith('/liebenbergs/') ||
        c.req.path === '/wijngaards' || c.req.path.startsWith('/wijngaards-editor') || c.req.path.startsWith('/wijngaards/')) {
      c.header('Referrer-Policy', 'no-referrer');
      c.header('X-Robots-Tag', 'noindex, nofollow');
    }
    return c.html(index);
  });
}

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Training Analytics API listening on http://localhost:${info.port}`);
  console.log(`Open ${config.publicUrl}`);
  if (config.production && !authEnabled()) console.warn('WARNING: APP_PASSWORD is not set — anyone who can reach this server can read and change your data.');
  startScheduler();
  startSleepSync();
  startTrainerRoadSync();
  ingestEvents.onSaved.push(() => {
    scheduleEstimateRefresh();
    scheduleWarm();
  });
  // thresholds are estimated for every day up to today
  setInterval(refreshOnNewDay, 10 * 60_000);
  // after a metrics change, rebuild stored activities once (in the background); otherwise
  // just refresh the threshold estimates
  setTimeout(() => {
    upgradeMetrics()
      .then((did) => {
        if (!did) scheduleEstimateRefresh(0);
        scheduleWarm();
      })
      .catch((e) => log(null, 'error', `Metrics upgrade failed: ${(e as Error).message}`));
  }, 3000);
});

/** Steady stretches for new activities and the aerobic models, computed off the request path. */
let warmTimer: NodeJS.Timeout | null = null;
function scheduleWarm() {
  if (warmTimer) clearTimeout(warmTimer);
  warmTimer = setTimeout(() => {
    warmTimer = null;
    warmAerobic()
      .catch((e) => log(null, 'error', `Aerobic model failed: ${(e as Error).message}`))
      .then(() => warmEffortSeries())
      .catch((e) => log(null, 'error', `Best-effort series failed: ${(e as Error).message}`));
  }, 8000);
}
