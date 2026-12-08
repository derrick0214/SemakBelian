import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import reconciliationsRouter from './routes/reconciliations.js';
import { migrate, openDatabase } from './services/database.service.js';
import { migrateLegacyState } from './services/legacy-migration.service.js';
import { bindWorkspace, insertPrice, organisation } from './services/workspace.service.js';
import { cookieName, workspaceAccess } from './services/workspace-access.service.js';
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
const identify = persistent ? workspaceAccess(process.env.SEMAK_TENANTS) : () => 'demo';
// Demo mode runs on an in-memory database, so every mode uses the same SQL storage.
const database = await openDatabase(databaseUrl, databaseDirectory);
try {
  const applied = await migrate(database);
  if (applied.length) console.log('Applied database migrations: ' + applied.join(', '));
  for (const line of await migrateLegacyState(database)) console.log('Moved v1 workspace data to the business tables: ' + line);
  if (!persistent) {
    // The demo workspace starts with one approved price, so the price comparison has a baseline.
    const orgId = await organisation(database, 'demo', true);
    await database.transaction((sql) => insertPrice(sql, orgId, {
      observationId: '00000000-0000-4000-8000-00000000d001', sourceLineId: 'seed-line-1', branchId: 'branch-subang', supplierId: 'supplier-a',
      productKey: 'Cooking Oil 5L', unit: 'CTN', currency: 'MYR', pricingBasis: 'standard', quantity: '20', unitPrice: '40.00',
      purchaseDate: '2026-11-01', isDemo: true,
    }, null));
  }
} catch (error) {
  await database.close().catch(() => undefined);
  throw error;
}
/** Which AI features the browser may show. All need ILMU_API_KEY; vision can be turned off on its own. */
function aiFeatures() {
  const config = ilmuConfig();
  return { aiPairing: Boolean(config), aiNarrative: Boolean(config), aiInsights: Boolean(config), aiVision: Boolean(config?.visionModel) };
}
const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production', path: '/api/v1' };

app.get('/api/v1/session', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ authRequired: persistent, workspace: identify(req.get('Authorization'), req.get('Cookie')), features: aiFeatures() });
});
app.post('/api/v1/session', (req, res) => {
  const token = req.body?.token;
  const workspace = persistent && typeof token === 'string' ? identify('Bearer ' + token, undefined) : null;
  if (!workspace) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Workspace token is invalid', requestId: res.locals.requestId } });
    return;
  }
  res.set('Cache-Control', 'no-store');
  res.cookie(cookieName, token, cookieOptions).json({ authRequired: true, workspace, features: aiFeatures() });
});
app.delete('/api/v1/session', (_req, res) => {
  res.clearCookie(cookieName, cookieOptions).status(204).end();
});
app.use('/api/v1', bindWorkspace(database, identify, !persistent), reconciliationsRouter);

app.use('/api/v1', (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint', requestId: res.locals.requestId } });
});

const frontend = resolve(process.env.FRONTEND_DIST ?? '../frontend/dist');
if (existsSync(resolve(frontend, 'index.html'))) app.use(express.static(frontend));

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
  console.log(`SemakBelian backend listening on ${host}:${typeof address === 'object' && address ? address.port : port}`);
});
{
  const shutdown = () => server.close(() => {
    void database.close().catch((error) => { console.error(error); process.exitCode = 1; });
  });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
