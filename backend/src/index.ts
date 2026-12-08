import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import reconciliationsRouter from './routes/reconciliations.js';
import { migrate, openDatabase } from './services/database.service.js';
import { migrateLegacyState } from './services/legacy-migration.service.js';
import { bindWorkspace } from './services/workspace.service.js';
import { demoIsEmpty, demoResetDue, emptyDemo, seedBaselinePrice, seedSamples } from './services/demo.service.js';
import { access } from './services/accounts.service.js';
import { peopleRoutes, sessionRoutes } from './routes/accounts.js';
import { ilmuConfig } from './services/ilmu.service.js';

const app = express();
app.use('/api/v1', (_req, res, next) => {
  res.locals.requestId = randomUUID();
  res.set('X-Request-Id', res.locals.requestId);
  next();
});
app.use(express.json({ limit: '10mb' }));

app.get('/api/v1/health', (_req, res) => {
  res.json({ ok: true, service: 'semakbelian-backend', version: '0.1.0' });
});

const databaseUrl = process.env.DATABASE_URL?.trim();
const databaseDirectory = process.env.PGLITE_DIR?.trim();
const persistent = Boolean(databaseUrl || databaseDirectory);
// Demo mode: no sign-in, one shared demo workspace. Without a database setting it runs on an
// in-memory database; SEMAK_DEMO=1 runs it on the configured database instead, which needs far
// less memory than the in-memory engine and keeps the demo across restarts (reset daily, demo.service.ts).
const demoOnDatabase = persistent && process.env.SEMAK_DEMO === '1';
const demo = !persistent || demoOnDatabase;
const database = await openDatabase(databaseUrl, databaseDirectory);
const auth = access(database, !demo, process.env.SEMAK_TENANTS);
try {
  const applied = await migrate(database);
  if (applied.length) console.log('Applied database migrations: ' + applied.join(', '));
  for (const line of await migrateLegacyState(database)) console.log('Moved v1 workspace data to the business tables: ' + line);
  // The in-memory demo starts with one approved price, so the price comparison has a baseline.
  // The demo on a database gets months of sample checks instead (demo.service.ts).
  if (demo && !demoOnDatabase) await seedBaselinePrice(database);
} catch (error) {
  await database.close().catch(() => undefined);
  throw error;
}
/** Which AI features the browser may show. All need ILMU_API_KEY; vision can be turned off on its own. */
function aiFeatures() {
  const config = ilmuConfig();
  return { aiPairing: Boolean(config), aiNarrative: Boolean(config), aiInsights: Boolean(config), aiVision: Boolean(config?.visionModel) };
}
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);
app.use('/api/v1', sessionRoutes(database, auth, !demo, aiFeatures));
app.use('/api/v1', bindWorkspace(database, auth.identify, demo), peopleRoutes(database), reconciliationsRouter);

app.use('/api/v1', (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint', requestId: res.locals.requestId } });
});

// Find the built web app whichever folder the server was started from: FRONTEND_DIST if set,
// otherwise next to this file (compiled dist/backend/src or tsx src), then relative to the working folder.
const frontendCandidates = [
  process.env.FRONTEND_DIST,
  fileURLToPath(new URL('../../../../frontend/dist', import.meta.url)),
  fileURLToPath(new URL('../../frontend/dist', import.meta.url)),
  resolve('../frontend/dist'),
  resolve('frontend/dist'),
].filter((path): path is string => Boolean(path));
const frontend = frontendCandidates.find((path) => existsSync(resolve(path, 'index.html')));
if (frontend) {
  app.use(express.static(frontend));
} else {
  console.warn('The web app is not built, so only the API is served. Run "npm run build" in the project folder, then start again.');
  app.get('/', (_req, res) => {
    res.status(503).type('html').send('<!doctype html><meta charset="utf-8"><title>SemakBelian</title>' +
      '<body style="font:16px system-ui;max-width:40em;margin:10vh auto;padding:0 20px;color:#1F2A44">' +
      '<h1>The web app has not been built yet</h1><p>The server is running, but the page files are missing. ' +
      'Stop the server, run <code>npm run build</code> in the SemakBelian folder, check it ends without errors, then start the server again.</p>');
  });
}

const sendError: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const requestId = res.locals.requestId ?? randomUUID();
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'Each document must be 10 MB or smaller', requestId } });
  if (err?.name === 'MulterError' || err?.status === 400) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Check the uploaded file fields or request body', requestId } });
  }
  console.error(err);
  return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'The request could not be processed', requestId } });
};
app.use(sendError);

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST || '127.0.0.1';
const server = app.listen(port, host, () => {
  const address = server.address();
  const bound = typeof address === 'object' && address ? address.port : port;
  console.log(`SemakBelian backend listening on ${host}:${bound}`);
  if (demoOnDatabase) startDemoUpkeep(`http://127.0.0.1:${bound}/api/v1`);
});

/** Empties and refills the demo workspace after 03:00 Malaysia time each day, and fills it when it is empty. */
function startDemoUpkeep(base: string) {
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const due = await demoResetDue(database);
      if (due) await emptyDemo(database);
      if (due || await demoIsEmpty(database)) {
        await seedSamples(base, database);
        console.log(due ? 'Reset the demo workspace and added the sample checks' : 'Added the sample checks to the empty demo workspace');
      }
    } catch (error) {
      console.error('Demo workspace upkeep failed:', (error as Error).message);
    } finally {
      busy = false;
    }
  };
  void check();
  setInterval(() => void check(), 10 * 60 * 1000).unref();
}
{
  const shutdown = () => server.close(() => {
    void database.close().catch((error) => { console.error(error); process.exitCode = 1; });
  });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
