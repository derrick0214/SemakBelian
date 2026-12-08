// Contract check: every route is documented in docs/openapi.json, and every response the
// server actually sends (status, error code, body shape) matches that document.
// Usage (after `npm run build`): node backend/demo-data/verify-contract.mjs
// It starts its own server in workspace mode on a temporary local PGlite database, or on DATABASE_URL
// (an empty PostgreSQL database) to exercise real concurrent connections.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { createServer } from 'node:http';
import { malayInvoiceSample, splitDeliverySample } from './synthetic-pdf.mjs';

const backend = fileURLToPath(new URL('../', import.meta.url));
const spec = JSON.parse(await readFile(new URL('../../docs/openapi.json', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, 'openapi');

// ── 1. Every route in the source is documented, and every documented route exists. ──
const sources = {
  'src/routes/reconciliations.ts': /router\.(get|post|patch|put|delete)\('([^']+)'/g,
  'src/index.ts': /app\.(get|post|patch|put|delete)\('\/api\/v1([^']+)'/g,
  'src/routes/accounts.ts': /router\.(get|post|patch|put|delete)\('([^']+)'/g,
};
const implemented = new Set();
for (const [file, pattern] of Object.entries(sources)) {
  const text = await readFile(join(backend, file), 'utf8');
  for (const [, method, path] of text.matchAll(pattern)) implemented.add(method.toUpperCase() + ' ' + path.replace(/:(\w+)/g, '{$1}'));
}
const documented = new Set();
for (const [path, item] of Object.entries(spec.paths)) {
  for (const method of Object.keys(item)) documented.add(method.toUpperCase() + ' ' + path.replace(/\{\w+\}/g, '{id}'));
}
const normalise = (route) => route.replace(/\{\w+\}/g, '{id}');
const undocumented = [...implemented].map(normalise).filter((route) => !documented.has(route));
const missing = [...documented].filter((route) => ![...implemented].map(normalise).includes(route));
assert.deepEqual(undocumented, [], 'Routes missing from docs/openapi.json');
assert.deepEqual(missing, [], 'Documented routes the server does not implement');
console.log(`  ok  ${documented.size} routes implemented and documented`);

// ── 2. A mock ILMU API, then a workspace-mode server that uses it. ──
let ilmuMode = 'pairs';
const ilmuRequests = [];
const visionQueue = [];
let inventedOnce = false;
const narrativeReply = (figure) => JSON.stringify({
  summary: `The invoice is RM180.00 above the reference amount of RM980.00${figure ? `; expect a credit note of ${figure}` : ''}.`,
  findings: [
    { type: 'QUANTITY_OVERBILLING', productKey: 'Cooking Oil 5L', explanation: '2 more cartons were billed than the signed DO shows, RM90.00.' },
    { type: 'PRICE_MISMATCH', productKey: 'Cooking Oil 5L', explanation: 'RM45.00 per carton was billed against RM40.00 on the PO.' },
    { type: 'UNAUTHORIZED_ITEM', productKey: 'Invented', explanation: 'Must be dropped.' },
  ],
  supplierMessage: { subject: 'Query on INV-1001', body: 'Please review INV-1001 against PO-1001 and DO-1001.' },
});
const ilmu = createServer((req, res) => {
  let data = '';
  req.on('data', (chunk) => { data += chunk; });
  req.on('end', () => {
    ilmuRequests.push({ headers: req.headers, body: JSON.parse(data) });
    const reply = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (ilmuMode === 'quota') return reply(429, { error: { code: 'rate_limit_exceeded' } }, { 'x-ilmu-error-code': 'billing.token_quota_exhausted' });
    const body = JSON.parse(data);
    const system = typeof body.messages[0].content === 'string' ? body.messages[0].content : '';
    if (body.model === 'ilmu-vision-v1.3') {
      if (ilmuMode === 'vision-down') return reply(503, { error: { code: 'service_unavailable' } }, { 'retry-after': '0' });
      return reply(200, { model: 'ilmu-vision-v1.3', choices: [{ message: { content: visionQueue.shift() ?? '' } }] });
    }
    if (system.includes('Audit Agent')) {
      const invent = ilmuMode === 'invent-figure' || (ilmuMode === 'invent-once' && (inventedOnce = !inventedOnce));
      return reply(200, { model: 'ilmu-mini-v3.3', choices: [{ message: { content: narrativeReply(invent ? 'RM200.00' : '') } }] });
    }
    if (system.includes('Intelligence Agent')) {
      const facts = JSON.parse(body.messages[1].content);
      const first = facts[0];
      const summary = ilmuMode === 'invent-figure' ? 'Switching supplier could save RM350.00 a month.' : `${first.productKey} is at ${first.latestPrice}.`;
      return reply(200, { model: 'ilmu-mini-v3.3', choices: [{ message: { content: JSON.stringify({ summary,
        items: [{ supplierId: first.supplierId, productKey: first.productKey, insight: `Latest approved price ${first.latestPrice}.`, suggestion: 'Confirm the agreed price for next month.' }] }) } }] });
    }
    const content = ilmuMode === 'garbage' ? 'Sure, here are the pairs!' : JSON.stringify({ pairs: [
      { document: 'invoice', line: 1, poLine: 1, confidence: 'high', reason: 'Minyak masak is cooking oil, both 5L' },
      { document: 'invoice', line: 2, poLine: 2, confidence: 'high', reason: 'Beras is rice, both 10kg' },
      { document: 'invoice', line: 3, poLine: 3, confidence: 'medium', reason: 'Gula pasir is sugar, both 1kg' },
      { document: 'invoice', line: 9, poLine: 1, confidence: 'high', reason: 'invented line that must be dropped' },
    ] });
    reply(200, { model: 'ilmu-mini-v3.3', choices: [{ message: { content } }], usage: { total_tokens: 1 } });
  });
});
await new Promise((resolve) => ilmu.listen(0, '127.0.0.1', resolve));
const tenants = ['contract-a', 'contract-b', 'contract-c'].map((id) => ({ id, token: randomBytes(24).toString('hex') }));
const [A, B, C] = tenants;
const directory = await mkdtemp(join(tmpdir(), 'semak-contract-'));
const server = spawn(process.execPath, ['dist/backend/src/index.js'], {
  cwd: backend, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? '', PGLITE_DIR: process.env.DATABASE_URL ? '' : directory, PORT: '0', HOST: '127.0.0.1', NODE_ENV: 'test', OCR_ENABLED: '0', SEMAK_TENANTS: JSON.stringify(tenants),
    ILMU_API_KEY: 'sk-contract-test', ILMU_BASE_URL: `http://127.0.0.1:${ilmu.address().port}/v1`, ILMU_MODEL: 'ilmu-mini-v3.3', ILMU_TIMEOUT_MS: '5000', NODE_USE_ENV_PROXY: '' },
});
server.stderr.on('data', (chunk) => process.stderr.write(chunk));
const base = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Server did not start')), 25_000);
  server.once('exit', (code) => { clearTimeout(timer); reject(new Error('Server exited: ' + code)); });
  server.stdout.on('data', (chunk) => {
    const match = String(chunk).match(/listening on 127\.0\.0\.1:(\d+)/);
    if (match) { clearTimeout(timer); resolve('http://127.0.0.1:' + match[1] + '/api/v1'); }
  });
});

// ── 3. Call helper that validates each response against the document. ──
const exercised = new Set();
const resolveRef = (node) => {
  while (node?.$ref) node = node.$ref.split('/').slice(1).reduce((value, key) => value[key], spec);
  return node;
};
function operationFor(method, path) {
  const bare = path.split('?')[0];
  for (const [template, item] of Object.entries(spec.paths)) {
    const pattern = new RegExp('^' + template.replace(/\{\w+\}/g, '[^/]+') + '$');
    if (pattern.test(bare) && item[method.toLowerCase()]) return { template, operation: item[method.toLowerCase()] };
  }
  return null;
}
async function call(method, path, { tenant, body, form, headers = {}, expect, code } = {}) {
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(30_000) };
  if (tenant) init.headers.Authorization = 'Bearer ' + tenant.token;
  if (form) init.body = form;
  else if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await fetch(base + path, init);
  const label = `${method} ${path} → ${res.status}`;
  const requestId = res.headers.get('x-request-id');
  assert.ok(requestId, label + ' has no X-Request-Id');
  const type = res.headers.get('content-type') ?? '';
  const raw = Buffer.from(await res.arrayBuffer());
  const data = type.includes('application/json') ? JSON.parse(raw.toString('utf8')) : raw;
  if (expect !== undefined) assert.equal(res.status, expect, label + ' ' + (Buffer.isBuffer(data) ? '' : JSON.stringify(data)));
  if (res.status >= 400) {
    assert.ok(ajv.validate({ $ref: 'openapi#/components/schemas/Error' }, data), label + ' error body ' + ajv.errorsText());
    assert.equal(data.error.requestId, requestId, label + ' requestId differs from X-Request-Id');
    if (code) assert.equal(data.error.code, code, label + ' ' + JSON.stringify(data));
  }
  const found = operationFor(method, path);
  if (!found) {
    assert.equal(res.status, 404, label + ' is not documented');
    return { status: res.status, data, headers: res.headers };
  }
  exercised.add(method + ' ' + found.template);
  const response = resolveRef(found.operation.responses[res.status]);
  assert.ok(response, `${label}: status ${res.status} is not documented for ${method} ${found.template}`);
  if (res.status >= 400) {
    const codes = [...(response.description ?? '').matchAll(/`([A-Z_]+)`/g)].map((match) => match[1]);
    if (codes.length) assert.ok(codes.includes(data.error.code), `${label}: code ${data.error.code} is not documented (${codes.join(', ')})`);
  }
  const media = response.content && Object.keys(response.content).find((key) => type.startsWith(key));
  if (response.content) assert.ok(media, `${label}: content type ${type} is not documented`);
  if (media === 'application/json') {
    const segment = (value) => encodeURIComponent(String(value).replace(/~/g, '~0').replace(/\//g, '~1'));
    const inline = found.operation.responses[res.status];
    const location = inline.$ref ?? '#/' + ['paths', found.template, method.toLowerCase(), 'responses', res.status].map(segment).join('/');
    const pointer = 'openapi' + location + '/content/' + segment(media) + '/schema';
    assert.ok(ajv.validate({ $ref: pointer }, data), label + ' body: ' + ajv.errorsText() + ' ' + JSON.stringify(data).slice(0, 400));
  }
  return { status: res.status, data, headers: res.headers };
}
const pdfs = {};
for (const name of ['PO-1001.pdf', 'DO-1001.pdf', 'INV-1001.pdf']) pdfs[name] = await readFile(new URL('./' + name, import.meta.url));
function uploadForm({ clean = false, invoiceNumber, branch = true, files = ['po', 'do', 'invoice'], poReference = {} } = {}) {
  const form = new FormData();
  if (branch) { form.set('branchId', 'branch-one'); form.set('supplierId', 'supplier-one'); }
  for (const [role, name] of [['po', 'PO-1001.pdf'], ['do', 'DO-1001.pdf'], ['invoice', 'INV-1001.pdf']]) {
    if (!files.includes(role)) continue;
    let bytes = pdfs[name];
    if (poReference[role]) {
      const text = bytes.toString('latin1').replace('Ref: PO-1001', 'Ref: ' + poReference[role]);
      assert.equal(text.length, bytes.length);
      bytes = Buffer.from(text, 'latin1');
    }
    if (role === 'invoice' && (clean || invoiceNumber)) {
      let text = bytes.toString('latin1');
      if (clean) text = text.replace('20 CTN RM45.00 RM900.00', '18 CTN RM40.00 RM720.00');
      if (invoiceNumber) text = text.replace('INV-1001', invoiceNumber);
      bytes = Buffer.from(text, 'latin1');
    }
    form.set(role, new Blob([bytes], { type: 'application/pdf' }), name);
  }
  return form;
}
const pass = (text) => console.log('  ok  ' + text);

try {
  // Session and auth
  assert.equal((await call('GET', '/health', { expect: 200 })).data.ok, true);
  const session = (await call('GET', '/session', { expect: 200 })).data;
  assert.equal(session.workspace, null);
  assert.deepEqual(session.features, { aiPairing: true, aiNarrative: true, aiInsights: true, aiVision: true });
  await call('POST', '/session', { body: { token: 'wrong-token-wrong-token-wrong-token' }, expect: 401, code: 'UNAUTHENTICATED' });
  const signedIn = await call('POST', '/session', { body: { token: A.token }, expect: 200 });
  assert.equal(signedIn.data.workspace, A.id);
  assert.match(signedIn.headers.get('set-cookie'), /semak_workspace=.*HttpOnly/i);
  await call('DELETE', '/session', { expect: 204 });
  await call('GET', '/reconciliations', { expect: 401, code: 'UNAUTHENTICATED' });
  pass('health, session sign-in and sign-out, 401 without a token');

  // Stateless engine endpoints
  const cases = (await call('GET', '/demo-cases', { tenant: A, expect: 200 })).data.cases;
  await call('POST', '/demo-cases/' + cases[0].id + '/reconcile', { tenant: A, expect: 200 });
  await call('POST', '/demo-cases/no-such-case/reconcile', { tenant: A, expect: 404, code: 'NOT_FOUND' });
  const line = { lineNumber: 1, rawName: 'Rice 10kg', quantity: '2', unit: 'BAG', unitPrice: '30.00', netAmount: '60.00' };
  await call('POST', '/reconcile', { tenant: A, body: { poLines: [line], doLines: [line], invoiceLines: [line] }, expect: 200 });
  await call('POST', '/reconcile', { tenant: A, body: { poLines: [] }, expect: 400, code: 'VALIDATION_ERROR' });
  pass('demo cases and structured reconcile');

  // Upload, validation and idempotent replay
  await call('POST', '/reconciliations', { tenant: A, form: uploadForm({ branch: false }), expect: 400, code: 'VALIDATION_ERROR' });
  const bad = new FormData();
  bad.set('po', new Blob([Buffer.from('MZ not a pdf at all')], { type: 'application/pdf' }), 'po.pdf');
  await call('POST', '/reconciliations', { tenant: A, form: bad, expect: 400, code: 'FILE_REJECTED' });
  await call('POST', '/reconciliations', { tenant: A, form: new FormData(), expect: 400, code: 'VALIDATION_ERROR' });
  const uploadKey = randomUUID();
  const sample = (await call('POST', '/reconciliations', { tenant: A, form: uploadForm(), headers: { 'Idempotency-Key': uploadKey }, expect: 202 })).data;
  assert.equal(sample.snapshot.netDifference, '180.00');
  assert.equal(sample.snapshot.payableAmount, '980.00');
  const replay = await call('POST', '/reconciliations', { tenant: A, form: uploadForm(), headers: { 'Idempotency-Key': uploadKey }, expect: 202 });
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(replay.data, sample);
  await call('POST', '/reconciliations', { tenant: A, form: uploadForm({ clean: true }), headers: { 'Idempotency-Key': uploadKey }, expect: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
  await call('POST', '/reconciliations', { tenant: A, form: uploadForm(), headers: { 'Idempotency-Key': ' bad key ' }, expect: 400, code: 'VALIDATION_ERROR' });
  const listed = (await call('GET', '/reconciliations', { tenant: A, expect: 200 })).data.records;
  assert.equal(listed.filter((record) => record.id === sample.reconciliationId).length, 1);
  assert.equal(listed.length, 1, 'a replayed upload must not create a second record');
  pass('upload RM180 sample; same Idempotency-Key replays without a new record; different files → IDEMPOTENCY_KEY_REUSED');

  const rec = '/reconciliations/' + sample.reconciliationId;
  await call('GET', rec, { tenant: A, expect: 200 });
  await call('GET', rec + '/documents/po/preview', { tenant: A, expect: 200 });
  await call('GET', rec + '/documents/receipt/preview', { tenant: A, expect: 404, code: 'NOT_FOUND' });
  await call('GET', rec + '/export', { tenant: A, expect: 409, code: 'NO_SNAPSHOT' });
  await call('GET', '/reconciliations/' + randomUUID(), { tenant: A, expect: 404, code: 'NOT_FOUND' });
  await call('GET', rec, { tenant: B, expect: 404, code: 'NOT_FOUND' });
  pass('record, preview, export-before-audit, unknown id and other workspace');

  // Corrections require the current revision
  // A correction that keeps the value, so the RM180 sample stays intact.
  const detail = (await call('GET', rec, { tenant: A })).data;
  const sameName = { role: 'invoice', lineNumber: 1, field: 'rawName', value: detail.input.invoiceLines[0].rawName, reason: 'contract check' };
  await call('PATCH', rec + '/inputs', { tenant: A, body: { changedBy: 'fin', changes: [sameName] }, expect: 400, code: 'VALIDATION_ERROR' });
  await call('PATCH', rec + '/inputs', { tenant: A, body: { expectedRevision: 99, changedBy: 'fin', changes: [sameName] }, expect: 409, code: 'REVISION_CONFLICT' });
  const patched = (await call('PATCH', rec + '/inputs', { tenant: A, body: { expectedRevision: detail.revision, changedBy: 'fin', changes: [sameName] }, expect: 200 })).data;
  assert.equal(patched.snapshot.netDifference, '180.00');
  await call('PATCH', rec + '/inputs', { tenant: A, body: { expectedRevision: patched.revision, changedBy: 'fin', changes: [{ ...sameName, lineNumber: 99 }] }, expect: 404, code: 'NOT_FOUND' });
  await call('POST', rec + '/conversions', { tenant: A, body: { productKey: 'x', fromUnit: 'CTN', toUnit: 'BTL', numerator: '12', denominator: '1', confirmedBy: 'fin' }, expect: 400, code: 'VALIDATION_ERROR' });
  await call('POST', rec + '/conversions', { tenant: A, body: { expectedRevision: 1, productKey: 'x', fromUnit: 'CTN', toUnit: 'BTL', numerator: '12', denominator: '1', confirmedBy: 'fin' }, expect: 409, code: 'REVISION_CONFLICT' });
  await call('POST', rec + '/conversions', { tenant: A, body: { expectedRevision: patched.revision, productKey: 'x', fromUnit: 'CTN', toUnit: 'CTN', numerator: '1', denominator: '1', confirmedBy: 'fin' }, expect: 400, code: 'VALIDATION_ERROR' });
  pass('corrections and conversions: missing revision → 400, old revision → 409 REVISION_CONFLICT');

  // Concurrent writes with the same revision: exactly one wins, the rest get a documented 409.
  const racers = await Promise.all(Array.from({ length: 5 }, () => call('PATCH', rec + '/inputs', {
    tenant: A, body: { expectedRevision: patched.revision, changedBy: 'fin', changes: [sameName] } })));
  assert.equal(racers.filter((r) => r.status === 200).length, 1, JSON.stringify(racers.map((r) => r.status)));
  assert.ok(racers.every((r) => r.status === 200 || (r.status === 409 && ['STATE_CONFLICT', 'REVISION_CONFLICT'].includes(r.data.error.code))));
  const afterRace = (await call('GET', rec, { tenant: A, expect: 200 })).data;
  assert.equal(afterRace.revision, patched.revision + 1);
  assert.equal(afterRace.inputChanges.length, patched.changes.length + 1);
  pass('5 concurrent edits on one revision: 1 saved, 4 rejected with 409, history has exactly one new entry');

  // Audit and review
  const firstAudit = (await call('POST', rec + '/reconcile', { tenant: A, body: {}, expect: 200 })).data;
  await call('POST', rec + '/reconcile', { tenant: A, body: { expectedRevision: 1 }, expect: 409, code: 'REVISION_CONFLICT' });
  const audit = (await call('POST', rec + '/reconcile', { tenant: A, expect: 200 })).data;
  assert.equal(audit.snapshot.netDifference, '180.00');
  const decisions = audit.findings.map(({ type, productKey }) => ({ type, productKey, status: 'needs_information', note: 'Ask supplier' }));
  const reviewBody = { expectedRevision: audit.revision, auditRunId: audit.auditRunId, decision: 'hold', reviewedBy: 'Contract reviewer', receiptConfirmed: true, findingDecisions: decisions };
  await call('POST', rec + '/reviews', { tenant: A, body: { ...reviewBody, expectedRevision: undefined }, expect: 400, code: 'VALIDATION_ERROR' });
  const stale = await call('POST', rec + '/reviews', { tenant: A, body: { ...reviewBody, expectedRevision: firstAudit.revision }, expect: 409, code: 'REVISION_CONFLICT' });
  assert.deepEqual(stale.data.error.details, { currentRevision: audit.revision, currentStatus: 'finance_review' });
  await call('POST', rec + '/reviews', { tenant: A, body: { ...reviewBody, auditRunId: firstAudit.auditRunId }, expect: 409, code: 'STALE_AUDIT_RUN' });
  await call('POST', rec + '/reviews', { tenant: A, body: { ...reviewBody, decision: 'pay' }, expect: 400, code: 'VALIDATION_ERROR' });
  const blocked = await call('POST', rec + '/reviews', { tenant: A, body: { ...reviewBody, decision: 'approve' }, expect: 409, code: 'UNRESOLVED_FINDINGS' });
  assert.ok(blocked.data.error.details.unresolved.length >= 2);
  const reviewKey = randomUUID();
  const held = (await call('POST', rec + '/reviews', { tenant: A, body: reviewBody, headers: { 'Idempotency-Key': reviewKey }, expect: 200 })).data;
  assert.equal(held.status, 'on_hold');
  const heldAgain = await call('POST', rec + '/reviews', { tenant: A, body: reviewBody, headers: { 'Idempotency-Key': reviewKey }, expect: 200 });
  assert.equal(heldAgain.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(heldAgain.data, held);
  const duplicate = await call('POST', rec + '/reviews', { tenant: A, body: reviewBody, expect: 409, code: 'REVISION_CONFLICT' });
  assert.deepEqual(duplicate.data.error.details, { currentRevision: held.revision, currentStatus: 'on_hold' });
  await call('POST', rec + '/reviews', { tenant: A, body: { ...reviewBody, expectedRevision: held.revision }, expect: 409, code: 'INVALID_STATE' });
  assert.match((await call('GET', rec + '/export', { tenant: A, expect: 200 })).data.toString('utf8'), /180\.00/);
  pass('review: missing revision 400, old revision 409 with current revision/status, stale audit run, unresolved findings, hold, replay, double submit');

  await call('POST', rec + '/retry', { tenant: A, body: {}, expect: 400, code: 'VALIDATION_ERROR' });
  await call('POST', rec + '/retry', { tenant: A, body: { expectedRevision: held.revision }, expect: 409, code: 'INVALID_STATE' });
  const garbled = new FormData();
  garbled.set('branchId', 'branch-one');
  garbled.set('supplierId', 'supplier-one');
  garbled.set('po', new Blob([Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(400, 'x')])], { type: 'application/pdf' }), 'po.pdf');
  const failed = (await call('POST', '/reconciliations', { tenant: A, form: garbled, expect: 202 })).data;
  assert.equal(failed.status, 'failed');
  await call('POST', '/reconciliations/' + failed.reconciliationId + '/reconcile', { tenant: A, expect: 409, code: 'NO_VALID_INPUT' });
  await call('POST', '/reconciliations/' + failed.reconciliationId + '/retry', { tenant: A, body: { expectedRevision: failed.revision }, expect: 200 });
  pass('retry: failed record retried; non-failed record → INVALID_STATE');

  // Clean invoice: conversion, approval rules, duplicate invoice, read-only
  const clean = (await call('POST', '/reconciliations', { tenant: A, form: uploadForm({ clean: true, invoiceNumber: 'INV-1002' }), expect: 202 })).data;
  const cleanPath = '/reconciliations/' + clean.reconciliationId;
  const converted = (await call('POST', cleanPath + '/conversions', { tenant: A, body: { expectedRevision: clean.revision, productKey: 'Unused item', fromUnit: 'CTN', toUnit: 'BTL', numerator: '12', denominator: '1', confirmedBy: 'fin' }, expect: 200 })).data;
  const cleanAudit = (await call('POST', cleanPath + '/reconcile', { tenant: A, body: { expectedRevision: converted.revision }, expect: 200 })).data;
  const approve = { expectedRevision: cleanAudit.revision, auditRunId: cleanAudit.auditRunId, decision: 'approve', reviewedBy: 'Contract reviewer', findingDecisions: [] };
  await call('POST', cleanPath + '/reviews', { tenant: A, body: { ...approve, receiptConfirmed: false }, expect: 409, code: 'RECEIPT_UNCONFIRMED' });
  const approved = (await call('POST', cleanPath + '/reviews', { tenant: A, body: { ...approve, receiptConfirmed: true }, expect: 200 })).data;
  assert.equal(approved.status, 'approved');
  assert.equal(approved.intelligence.comparisons.length, 3);
  await call('PATCH', cleanPath + '/inputs', { tenant: A, body: { expectedRevision: approved.revision, changedBy: 'fin', changes: [sameName] }, expect: 409, code: 'READ_ONLY' });
  await call('POST', cleanPath + '/reconcile', { tenant: A, expect: 409, code: 'READ_ONLY' });
  const again = (await call('POST', '/reconciliations', { tenant: A, form: uploadForm({ clean: true, invoiceNumber: 'INV-1002' }), expect: 202 })).data;
  const againAudit = (await call('POST', '/reconciliations/' + again.reconciliationId + '/reconcile', { tenant: A, expect: 200 })).data;
  await call('POST', '/reconciliations/' + again.reconciliationId + '/reviews', { tenant: A, body: { ...approve, expectedRevision: againAudit.revision, auditRunId: againAudit.auditRunId, receiptConfirmed: true }, expect: 409, code: 'DUPLICATE_INVOICE' });
  const otherWorkspace = (await call('POST', '/reconciliations', { tenant: B, form: uploadForm({ clean: true, invoiceNumber: 'INV-1002' }), expect: 202 })).data;
  const otherAudit = (await call('POST', '/reconciliations/' + otherWorkspace.reconciliationId + '/reconcile', { tenant: B, expect: 200 })).data;
  await call('POST', '/reconciliations/' + otherWorkspace.reconciliationId + '/reviews', { tenant: B, body: { ...approve, expectedRevision: otherAudit.revision, auditRunId: otherAudit.auditRunId, receiptConfirmed: true }, expect: 200 });
  await call('POST', cleanPath + '/reviews', { tenant: B, body: approve, expect: 404, code: 'NOT_FOUND' });
  pass('approval: receipt required, price comparisons, read-only after approval, duplicate invoice blocked, other workspace independent');

  // A DO or invoice that cites another PO: shown for review, approval refused, hold still allowed.
  for (const [role, number] of [['invoice', 'INV-1003'], ['do', 'INV-1004']]) {
    const wrong = (await call('POST', '/reconciliations', { tenant: A, form: uploadForm({ clean: true, invoiceNumber: number, poReference: { [role]: 'PO-1009' } }), expect: 202 })).data;
    assert.equal(wrong.extraction[role].poReference, 'PO-1009');
    assert.equal(wrong.extraction.po.documentNumber, 'PO-1001');
    assert.equal(wrong.snapshot.netDifference, '0.00', 'amounts agree, so only the reference check can stop approval');
    const wrongPath = '/reconciliations/' + wrong.reconciliationId;
    const wrongAudit = (await call('POST', wrongPath + '/reconcile', { tenant: A, expect: 200 })).data;
    const wrongReview = { ...approve, expectedRevision: wrongAudit.revision, auditRunId: wrongAudit.auditRunId, receiptConfirmed: true };
    await call('POST', wrongPath + '/reviews', { tenant: A, body: wrongReview, expect: 409, code: 'PO_REFERENCE_MISMATCH' });
    assert.equal((await call('GET', wrongPath, { tenant: A, expect: 200 })).data.status, 'finance_review');
    assert.equal((await call('POST', wrongPath + '/reviews', { tenant: A, body: { ...wrongReview, decision: 'hold' }, expect: 200 })).data.status, 'on_hold');
  }
  assert.ok((await call('GET', '/intelligence/price-history', { tenant: A, expect: 200 })).data.observations.every((item) => item.sourceLineId.startsWith(clean.reconciliationId)));
  pass('DO or invoice citing PO-1009 against PO-1001: reference shown, approval → 409 PO_REFERENCE_MISMATCH, no price written, hold allowed');

  // AI pairing (Document Agent → mock ILMU): suggestions only, applied by finance with productId.
  const malay = malayInvoiceSample('INV-2001');
  const malayForm = new FormData();
  malayForm.set('branchId', 'branch-one');
  malayForm.set('supplierId', 'supplier-one');
  for (const role of ['po', 'do', 'invoice']) malayForm.set(role, new Blob([malay[role]], { type: 'application/pdf' }), role + '.pdf');
  const unpaired = (await call('POST', '/reconciliations', { tenant: A, form: malayForm, expect: 202 })).data;
  assert.equal(unpaired.snapshot.netDifference, '1160.00');
  assert.ok(unpaired.snapshot.findings.every((finding) => finding.type === 'UNAUTHORIZED_ITEM'));
  const pairPath = '/reconciliations/' + unpaired.reconciliationId;
  const before = ilmuRequests.length;
  const suggested = (await call('POST', pairPath + '/pairing-suggestions', { tenant: A, expect: 200 })).data;
  assert.equal(ilmuRequests.length, before + 1);
  const sent = ilmuRequests.at(-1);
  assert.equal(sent.headers['x-ilmu-no-capture'], 'true');
  assert.equal(sent.headers.authorization, 'Bearer sk-contract-test');
  assert.deepEqual(sent.body.response_format, { type: 'json_object' });
  assert.ok(!/RM\d|45\.00|900\.00/.test(JSON.stringify(sent.body.messages)), 'prices must not be sent to the model');
  assert.equal(suggested.unmatchedLines, 3);
  assert.deepEqual(suggested.suggestions.map((x) => [x.lineNumber, x.productKey]), [[1, 'Cooking Oil 5L'], [2, 'Rice 10kg'], [3, 'Sugar 1kg']]);
  assert.equal((await call('GET', pairPath, { tenant: A, expect: 200 })).data.revision, unpaired.revision, 'suggestions must not change the record');
  const paired = (await call('PATCH', pairPath + '/inputs', { tenant: A, expect: 200, body: { expectedRevision: suggested.revision, changedBy: 'fin',
    changes: suggested.suggestions.map((x) => ({ role: x.role, lineNumber: x.lineNumber, field: 'productId', value: x.productKey, reason: 'ILMU: ' + x.reason })) } })).data;
  assert.equal(paired.snapshot.payableAmount, '980.00');
  assert.equal(paired.snapshot.netDifference, '180.00');
  assert.equal(paired.snapshot.quantityDifferenceTotal, '90.00');
  assert.equal(paired.snapshot.priceDifferenceTotal, '90.00');
  const pairedDetail = (await call('GET', pairPath, { tenant: A, expect: 200 })).data;
  assert.equal(pairedDetail.input.invoiceLines[0].rawName, 'Minyak Masak 5L', 'the supplier name is kept');
  assert.equal(pairedDetail.inputChanges.filter((c) => c.field === 'productId').length, 3);
  const nothingLeft = (await call('POST', pairPath + '/pairing-suggestions', { tenant: A, expect: 200 })).data;
  assert.equal(ilmuRequests.length, before + 1, 'no model call when every line matches');
  assert.deepEqual([nothingLeft.unmatchedLines, nothingLeft.suggestions.length], [0, 0]);
  pass('AI pairing: Malay invoice RM1160 unmatched → 3 suggestions (invented line dropped, no prices sent, no-capture header) → confirmed → RM180');

  const another = (await call('POST', '/reconciliations', { tenant: A, form: (() => { const f = new FormData(); f.set('branchId', 'b'); f.set('supplierId', 's');
    const docs = malayInvoiceSample('INV-2002'); for (const r of ['po', 'do', 'invoice']) f.set(r, new Blob([docs[r]], { type: 'application/pdf' }), r + '.pdf'); return f; })(), expect: 202 })).data;
  ilmuMode = 'quota';
  const quota = await call('POST', '/reconciliations/' + another.reconciliationId + '/pairing-suggestions', { tenant: A, expect: 503, code: 'AI_UNAVAILABLE' });
  assert.match(quota.data.error.message, /quota/);
  ilmuMode = 'garbage';
  await call('POST', '/reconciliations/' + another.reconciliationId + '/pairing-suggestions', { tenant: A, expect: 503, code: 'AI_UNAVAILABLE' });
  ilmuMode = 'pairs';
  await call('POST', '/reconciliations/' + another.reconciliationId + '/reconcile', { tenant: A, expect: 200 });
  await call('POST', cleanPath + '/pairing-suggestions', { tenant: A, expect: 409, code: 'READ_ONLY' });
  await call('POST', '/reconciliations/' + failed.reconciliationId + '/pairing-suggestions', { tenant: A, expect: 409, code: 'NO_VALID_INPUT' });
  await call('POST', pairPath + '/pairing-suggestions', { tenant: B, expect: 404, code: 'NOT_FOUND' });
  pass('AI failures (used-up quota, non-JSON reply) → 503 AI_UNAVAILABLE and the audit still runs; approved, failed and foreign records refused');

  // Audit Agent write-up on the held RM180 sample.
  await call('POST', rec + '/audit-narrative', { tenant: A, body: { language: 'fr' }, expect: 400, code: 'VALIDATION_ERROR' });
  await call('POST', '/reconciliations/' + unpaired.reconciliationId + '/audit-narrative', { tenant: A, body: {}, expect: 409, code: 'NO_SNAPSHOT' });
  const narrated = (await call('POST', rec + '/audit-narrative', { tenant: A, body: { language: 'ms' }, expect: 200 })).data;
  assert.equal(narrated.language, 'ms');
  assert.deepEqual(narrated.narrative.findings.map((f) => f.type), ['QUANTITY_OVERBILLING', 'PRICE_MISMATCH']);
  const narrativeSent = ilmuRequests.at(-1).body;
  assert.match(narrativeSent.messages[0].content, /Bahasa Malaysia/);
  assert.match(narrativeSent.messages[1].content, /"difference": "RM180\.00"/);
  assert.equal(ilmuRequests.at(-1).headers['x-ilmu-no-capture'], 'true');
  ilmuMode = 'invent-figure';
  const askedBefore = ilmuRequests.length;
  const invented = await call('POST', rec + '/audit-narrative', { tenant: A, expect: 503, code: 'AI_UNAVAILABLE' });
  assert.match(invented.data.error.message, /RM200\.00/);
  assert.equal(ilmuRequests.length, askedBefore + 2, 'a rejected draft is asked for once more, then refused');
  ilmuMode = 'invent-once';
  const recovered = (await call('POST', rec + '/audit-narrative', { tenant: A, body: { language: 'en' }, expect: 200 })).data;
  assert.ok(recovered.narrative.summary.includes('RM180.00') && !recovered.narrative.summary.includes('RM200.00'));
  ilmuMode = 'pairs';
  pass('Audit Agent write-up: language chosen, engine figures sent, invented finding dropped; a draft with RM200.00 is asked again, then refused; a good second answer is shown');

  // Intelligence Agent insights from approved prices.
  const insight = (await call('POST', '/intelligence/insights', { tenant: A, body: { language: 'zh' }, expect: 200 })).data;
  assert.ok(insight.facts.length >= 3 && insight.facts.every((f) => f.observations >= 1));
  assert.equal(insight.insights.items.length, 1);
  ilmuMode = 'invent-figure';
  assert.match((await call('POST', '/intelligence/insights', { tenant: A, expect: 503, code: 'AI_UNAVAILABLE' })).data.error.message, /RM350\.00/);
  ilmuMode = 'pairs';
  const insightB = (await call('POST', '/intelligence/insights', { tenant: B, body: {}, expect: 200 })).data;
  assert.ok(insightB.facts.every((f) => f.supplierId === 'supplier-one' && f.observations === 1), 'B sees only its own approved prices');
  const callsBefore = ilmuRequests.length;
  const noPrices = (await call('POST', '/intelligence/insights', { tenant: C, expect: 200 })).data;
  assert.deepEqual([noPrices.facts, noPrices.insights, noPrices.model], [[], null, null]);
  assert.equal(ilmuRequests.length, callsBefore, 'no model call without approved prices');
  pass('Intelligence Agent insights: facts from approved prices returned with the text, per workspace; none → no model call; an invented RM350.00 saving is refused');

  // Scanned documents read by the ILMU vision model, parsed by the rule-based parser.
  const fixtures = new URL('./ocr-fixtures/', import.meta.url);
  const transcripts = {
    po: 'ABC SUPPLIES SDN BHD\nPURCHASE ORDER\nPO No: PO-1001 Date: 01/12/2026\n| 1 | Cooking Oil 5L | 20 | CTN | RM40.00 | RM800.00 |\n| 2 | Rice 10kg | 10 | BAG | RM25.00 | RM250.00 |\n| 3 | Sugar 1kg | 5 | PKT | RM2.00 | RM10.00 |',
    do: 'DELIVERY ORDER\nDO No: DO-1001 Ref: PO-1001 Date: 02/12/2026\n1 Cooking Oil 5L 18 CTN\n2 Rice 10kg 10 BAG\n3 Sugar 1kg 5 PKT',
    invoice: '```\nSUPPLIER INVOICE\n**Invoice No: INV-3001** Ref: PO-1001 Date: 03/12/2026\n1 Cooking Oil 5L 20 CTN RM45.00 RM900.00\n2 Rice 10kg 10 BAG RM25.00 RM250.00\n3 Sugar 1kg 5 PKT RM2.00 RM10.00\n```',
  };
  visionQueue.push(transcripts.po, transcripts.do, transcripts.invoice);
  const scanForm = new FormData();
  scanForm.set('branchId', 'branch-one');
  scanForm.set('supplierId', 'supplier-one');
  for (const role of ['po', 'do', 'invoice']) {
    const name = { po: 'PO-1001.png', do: 'DO-1001.png', invoice: 'INV-1001.png' }[role];
    scanForm.set(role, new Blob([await readFile(new URL(name, fixtures))], { type: 'image/png' }), name);
  }
  const visionBefore = ilmuRequests.length;
  const scanned = (await call('POST', '/reconciliations', { tenant: A, form: scanForm, expect: 202 })).data;
  const visionCalls = ilmuRequests.slice(visionBefore);
  assert.equal(visionCalls.length, 3);
  assert.ok(visionCalls.every((c) => c.body.model === 'ilmu-vision-v1.3' && c.body.messages[0].content[1].image_url.url.startsWith('data:image/png;base64,')));
  assert.ok(visionCalls.every((c) => c.headers['x-ilmu-no-capture'] === 'true' && !c.body.response_format));
  for (const role of ['po', 'do', 'invoice']) {
    assert.equal(scanned.extraction[role].source, 'ai_vision');
    assert.equal(scanned.extraction[role].lineCount, 3);
    assert.ok(scanned.extraction[role].missingFields.includes('aiTranscriptionReview'));
  }
  assert.equal(scanned.extraction.invoice.documentNumber, 'INV-3001');
  assert.equal(scanned.snapshot.netDifference, '180.00');
  assert.equal(scanned.snapshot.payableAmount, '980.00');
  ilmuMode = 'vision-down';
  const fallback = new FormData();
  fallback.set('branchId', 'b');
  fallback.set('supplierId', 's');
  fallback.set('po', new Blob([await readFile(new URL('PO-1001.png', fixtures))], { type: 'image/png' }), 'PO-1001.png');
  const noVision = (await call('POST', '/reconciliations', { tenant: A, form: fallback, expect: 202 })).data;
  assert.equal(noVision.status, 'failed', 'with ILMU down and local OCR off, the file is kept for retry');
  assert.match(noVision.extraction.po.error, /retried|failed/i);
  ilmuMode = 'pairs';
  pass('ILMU vision: 3 PNG scans transcribed (markdown and pipes cleaned), parsed to 9 lines, RM180 reproduced, flagged for review; ILMU down → failed record kept for retry');

  // Concurrency across records: different records never block each other; one invoice is approved once.
  const twin = async (number) => {
    const made = (await call('POST', '/reconciliations', { tenant: A, form: uploadForm({ clean: true, invoiceNumber: number }), expect: 202 })).data;
    const audited = (await call('POST', '/reconciliations/' + made.reconciliationId + '/reconcile', { tenant: A, expect: 200 })).data;
    return { path: '/reconciliations/' + made.reconciliationId, audited };
  };
  const [left, right] = [await twin('INV-1006'), await twin('INV-1007')];
  const edits = await Promise.all([left, right].map(({ path, audited }) => call('PATCH', path + '/inputs', { tenant: A,
    body: { expectedRevision: audited.revision, changedBy: 'fin', changes: [{ role: 'po', lineNumber: 1, field: 'rawName', value: 'Cooking Oil 5L' }] } })));
  assert.deepEqual(edits.map((r) => r.status), [200, 200], 'edits to two different records at the same moment both succeed');
  const [first, second] = [await twin('INV-1008'), await twin('INV-1008')];
  const racing = await Promise.all([first, second].map(({ path, audited }) => call('POST', path + '/reviews', { tenant: A, body: {
    expectedRevision: audited.revision, auditRunId: audited.auditRunId, decision: 'approve', reviewedBy: 'fin', receiptConfirmed: true, findingDecisions: [] } })));
  assert.deepEqual(racing.map((r) => r.status).sort(), [200, 409], JSON.stringify(racing.map((r) => r.data)));
  assert.equal(racing.find((r) => r.status === 409).data.error.code, 'DUPLICATE_INVOICE');
  pass('two records edited at once both save; two approvals of one invoice at once → exactly one approved, the other DUPLICATE_INVOICE');

  // Logs and prices
  assert.ok((await call('GET', '/agents/runs', { tenant: A, expect: 200 })).data.runs.length > 0);
  assert.ok((await call('GET', '/agents/runs?reconciliationId=' + clean.reconciliationId, { tenant: A, expect: 200 })).data.runs.every((run) => run.reconciliationId === clean.reconciliationId));
  const prices = (await call('GET', '/intelligence/price-history', { tenant: A, expect: 200 })).data;
  assert.equal(prices.observations.length, 6, 'INV-1002 and the winning INV-1008 approval, 3 lines each');
  await call('GET', '/no-such-endpoint', { tenant: A, expect: 404, code: 'NOT_FOUND' });
  pass('agent runs, price history, unknown endpoint');

  // A delivery over two trips, a return note and a credit note (workspace B)
  const split = splitDeliverySample('INV-3001');
  const splitForm = new FormData();
  splitForm.set('branchId', 'branch-one'); splitForm.set('supplierId', 'supplier-one');
  for (const [role, bytes] of Object.entries(split)) splitForm.set(role, new Blob([bytes], { type: 'application/pdf' }), role + '.pdf');
  const splitUpload = (await call('POST', '/reconciliations', { tenant: B, form: splitForm, expect: 202 })).data;
  assert.deepEqual(Object.fromEntries(Object.entries(splitUpload.extraction).map(([role, x]) => [role, x.documentNumber])),
    { po: 'PO-3001', do: 'DO-3001', invoice: 'INV-3001', do2: 'DO-3002', return: 'RN-3001', credit: 'CN-3001' });
  const splitPath = '/reconciliations/' + splitUpload.reconciliationId;
  const splitRecord = (await call('GET', splitPath, { tenant: B, expect: 200 })).data;
  assert.deepEqual([splitRecord.input.do2Lines.length, splitRecord.input.returnLines.length, splitRecord.input.creditLines.length], [1, 1, 1]);
  assert.equal(splitRecord.snapshot.creditTotal, '80.00');
  assert.equal(splitRecord.snapshot.netDifference, '0.00');
  const splitAudit = (await call('POST', splitPath + '/reconcile', { tenant: B, expect: 200 })).data;
  assert.deepEqual(splitAudit.findings.map((f) => [f.type, f.amount, f.creditedAmount, f.remainingAmount]), [['QUANTITY_OVERBILLING', '80.00', '80.00', '0.00']]);
  assert.match(splitAudit.findings[0].description, /DO 12 \+ 8, 2 returned, so 18 received/);
  assert.equal((await call('GET', splitPath + '/documents/credit/preview', { tenant: B, expect: 200 })).data.subarray(0, 5).toString(), '%PDF-');
  await call('GET', splitPath + '/documents/receipt/preview', { tenant: B, expect: 404, code: 'NOT_FOUND' });
  const splitApproved = (await call('POST', splitPath + '/reviews', { tenant: B, body: { expectedRevision: splitAudit.revision, auditRunId: splitAudit.auditRunId,
    decision: 'approve', reviewedBy: 'Contract reviewer', receiptConfirmed: true, findingDecisions: [] }, expect: 200 })).data;
  assert.equal(splitApproved.status, 'approved');
  pass('two delivery orders add up, a return note subtracts, a credit note settles the difference → approved without an explanation');

  // Duplicate-invoice warnings and prices across branches (workspace B)
  const dupA = (await call('POST', '/reconciliations', { tenant: B, form: uploadForm({ invoiceNumber: 'INV-4001' }), expect: 202 })).data;
  const dupB = (await call('POST', '/reconciliations', { tenant: B, form: uploadForm({ invoiceNumber: 'INV-4001' }), expect: 202 })).data;
  const dupC = (await call('POST', '/reconciliations', { tenant: B, form: uploadForm({ invoiceNumber: 'INV/4001' }), expect: 202 })).data;
  const warningsOf = async (id) => (await call('GET', '/reconciliations/' + id, { tenant: B, expect: 200 })).data.duplicateWarnings;
  assert.deepEqual((await warningsOf(dupC.reconciliationId)).map((w) => [w.reconciliationId, w.reason]),
    [[dupB.reconciliationId, 'similar_number'], [dupA.reconciliationId, 'similar_number']]);
  const warningsA = await warningsOf(dupA.reconciliationId);
  assert.deepEqual(warningsA.map((w) => [w.reconciliationId, w.reason, w.invoiceNumber]), [[dupC.reconciliationId, 'similar_number', 'INV/4001'], [dupB.reconciliationId, 'same_number', 'INV-4001']]);
  // A different number with the same total and date (every INV-1001 copy has the same lines and date).
  const sameTotal = (await call('POST', '/reconciliations', { tenant: B, form: uploadForm({ invoiceNumber: 'INV-9999' }), expect: 202 })).data;
  const totalWarnings = await warningsOf(sameTotal.reconciliationId);
  assert.ok(totalWarnings.length > 0 && totalWarnings.every((w) => w.reason === 'same_total_and_date' && w.invoiceTotal === '1160.00'), JSON.stringify(totalWarnings));
  assert.deepEqual(await warningsOf(splitUpload.reconciliationId), []);
  await call('GET', '/reconciliations/' + dupA.reconciliationId, { tenant: A, expect: 404, code: 'NOT_FOUND' });
  pass('duplicate warnings: same number, a number that differs only in punctuation, same total and date; other workspaces never see them');

  const pricesBefore = (await call('GET', '/intelligence/branch-prices', { tenant: B, expect: 200 })).data;
  assert.deepEqual(pricesBefore.comparisons, [], 'one branch so far');
  assert.deepEqual(pricesBefore.results.creditNotes, { total: '80.00', invoices: 1 }, 'the approved split delivery carried an RM80 credit note');
  // Branch two buys the oil at RM38: PO at RM40, the invoice at RM38 (a discount), approved with an explanation.
  const cheaper = uploadForm({ invoiceNumber: 'INV-5001' });
  cheaper.set('branchId', 'branch-two');
  const invoiceBytes = Buffer.from(pdfs['INV-1001.pdf'].toString('latin1').replace('20 CTN RM45.00 RM900.00', '18 CTN RM38.00 RM684.00').replace('INV-1001', 'INV-5001'), 'latin1');
  cheaper.set('invoice', new Blob([invoiceBytes], { type: 'application/pdf' }), 'INV-5001.pdf');
  const cheap = (await call('POST', '/reconciliations', { tenant: B, form: cheaper, expect: 202 })).data;
  const cheapAudit = (await call('POST', `/reconciliations/${cheap.reconciliationId}/reconcile`, { tenant: B, expect: 200 })).data;
  assert.deepEqual(cheapAudit.findings.map((f) => [f.type, f.amount]), [['PRICE_MISMATCH', '-36.00']]);
  await call('POST', `/reconciliations/${cheap.reconciliationId}/reviews`, { tenant: B, body: { expectedRevision: cheapAudit.revision, auditRunId: cheapAudit.auditRunId,
    decision: 'approve', reviewedBy: 'Contract reviewer', receiptConfirmed: true, note: 'Agreed promotion price',
    findingDecisions: [{ type: 'PRICE_MISMATCH', productKey: 'Cooking Oil 5L', status: 'explained', note: 'Agreed promotion price' }] }, expect: 200 });
  const pricesAfter = (await call('GET', '/intelligence/branch-prices', { tenant: B, expect: 200 })).data;
  const oil = pricesAfter.comparisons.find((c) => c.productKey === 'Cooking Oil 5L');
  assert.equal(oil.lowestBranchId, 'branch-two');
  assert.equal(oil.lowestPrice, '38.00');
  const dearer = oil.branches.find((b) => b.branchId === 'branch-one');
  assert.equal(dearer.latestPrice, '40.00');
  assert.equal(dearer.estimatedSaving, (2 * Number(dearer.windowQuantity)).toFixed(2));
  assert.equal(oil.estimatedSaving, dearer.estimatedSaving);
  assert.deepEqual((await call('GET', '/intelligence/branch-prices', { tenant: C, expect: 200 })).data.comparisons, [], 'C has no approved prices');
  const dash = (await call('GET', '/dashboard', { tenant: B, expect: 200 })).data;
  assert.equal(dash.kpis.invoicesChecked, dash.trend.at(-1).checks);
  assert.equal(dash.kpis.detected, dash.breakdown.reduce((s, b) => s + Number(b.amount), 0).toFixed(2));
  assert.ok(dash.alerts.some((a) => a.kind === 'branch_gap' && a.lowBranchId === 'branch-two'));
  assert.equal((await call('GET', '/dashboard?branch=branch-two', { tenant: B, expect: 200 })).data.kpis.invoicesChecked, 1);
  const report = (await call('GET', '/reports/monthly', { tenant: B, expect: 200 })).data;
  assert.equal(report.totals.checks, report.rows.length);
  assert.equal(report.totals.invoiced, dash.kpis.invoiced);
  pass('branch prices: RM38 at branch two against RM40 at branch one gives an estimated saving; credit notes on approved invoices are counted separately');

  // Personal accounts and roles (workspace C, signed in by its workspace token as the owner)
  const cookieOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('semak_session=') && c.length > 20);
  const as = (cookie) => ({ headers: { Cookie: cookie } });
  assert.deepEqual((await call('GET', '/people', { tenant: C, expect: 200 })).data.people, []);
  const person = (email, name, role, branches) => ({ email, name, role, branches, password: 'first-password-' + name.length });
  await call('POST', '/people', { tenant: C, body: person('not-an-email', 'Nobody', 'finance'), expect: 400, code: 'VALIDATION_ERROR' });
  await call('POST', '/people', { tenant: C, body: person('ben@c.test', 'Ben', 'branch_manager', []), expect: 400, code: 'VALIDATION_ERROR' });
  await call('POST', '/people', { tenant: C, body: person('fatimah@c.test', 'Fatimah Finance', 'finance'), expect: 201 });
  await call('POST', '/people', { tenant: C, body: person('ben@c.test', 'Ben', 'branch_manager', ['Branch-Two']), expect: 201 });
  const people = (await call('POST', '/people', { tenant: C, body: person('ada@c.test', 'Ada Admin', 'admin'), expect: 201 })).data.people;
  assert.deepEqual(people.map((p) => [p.name, p.role, p.branches]), [['Ada Admin', 'admin', []], ['Ben', 'branch_manager', ['Branch-Two']], ['Fatimah Finance', 'finance', []]]);
  await call('POST', '/people', { tenant: C, body: person('FATIMAH@c.test', 'Again', 'finance'), expect: 409, code: 'EMAIL_TAKEN' });
  await call('POST', '/people', { tenant: A, body: person('fatimah@c.test', 'Other workspace', 'finance'), expect: 409, code: 'EMAIL_TAKEN' });
  assert.deepEqual((await call('GET', '/people', { tenant: A, expect: 200 })).data.people, [], 'workspace A does not see C\'s people');
  const signIn = async (email, password, expect = 200) => {
    const res = await call('POST', '/session', { body: { email, password }, expect });
    return expect === 200 ? { cookie: cookieOf(res), session: res.data } : res;
  };
  await signIn('ben@c.test', 'wrong-password-here', 401);
  const ben = await signIn('BEN@c.test', 'first-password-3');
  assert.deepEqual(ben.session.actor, { kind: 'user', name: 'Ben', email: 'ben@c.test', role: 'branch_manager', branches: ['Branch-Two'] });
  assert.equal(ben.session.workspace, C.id);
  assert.equal((await call('GET', '/session', { ...as(ben.cookie), expect: 200 })).data.actor.name, 'Ben');
  pass('admin creates finance, branch manager and admin accounts; duplicate email → EMAIL_TAKEN; sign-in by email and password');

  const ownerRecord = (await call('POST', '/reconciliations', { tenant: C, form: uploadForm({ invoiceNumber: 'INV-3001' }), expect: 202 })).data;
  await call('POST', '/reconciliations', { ...as(ben.cookie), form: uploadForm({ invoiceNumber: 'INV-3002' }), expect: 403, code: 'FORBIDDEN' });
  const benForm = uploadForm({ invoiceNumber: 'INV-3003' });
  benForm.set('branchId', 'branch-two');
  const benRecord = (await call('POST', '/reconciliations', { ...as(ben.cookie), form: benForm, expect: 202 })).data;
  const benAudit = (await call('POST', `/reconciliations/${benRecord.reconciliationId}/reconcile`, { ...as(ben.cookie), expect: 200 })).data;
  const holdBody = (audit) => ({ expectedRevision: audit.revision, auditRunId: audit.auditRunId, decision: 'hold', reviewedBy: 'Somebody else', receiptConfirmed: true,
    findingDecisions: audit.findings.map((f) => ({ type: f.type, productKey: f.productKey, status: 'needs_information' })) });
  await call('POST', `/reconciliations/${benRecord.reconciliationId}/reviews`, { ...as(ben.cookie), body: holdBody(benAudit), expect: 403, code: 'FORBIDDEN' });
  await call('POST', `/reconciliations/${benRecord.reconciliationId}/conversions`, { ...as(ben.cookie), body: { expectedRevision: benAudit.revision,
    productKey: 'Cooking Oil 5L', fromUnit: 'CTN', toUnit: 'BTL', numerator: '4', denominator: '1' }, expect: 403, code: 'FORBIDDEN' });
  await call('GET', `/reconciliations/${ownerRecord.reconciliationId}`, { ...as(ben.cookie), expect: 404, code: 'NOT_FOUND' });
  assert.deepEqual((await call('GET', '/reconciliations', { ...as(ben.cookie), expect: 200 })).data.records.map((r) => r.id), [benRecord.reconciliationId]);
  assert.ok((await call('GET', '/agents/runs', { ...as(ben.cookie), expect: 200 })).data.runs.every((r) => r.reconciliationId === benRecord.reconciliationId));
  await call('GET', '/people', { ...as(ben.cookie), expect: 403, code: 'FORBIDDEN' });
  pass('a branch manager checks deliveries for their branch only, cannot approve, hold, confirm conversions or manage people');

  const fatimah = await signIn('fatimah@c.test', 'first-password-15');
  const changed = (await call('PATCH', `/reconciliations/${benRecord.reconciliationId}/inputs`, { ...as(fatimah.cookie), body: { expectedRevision: benAudit.revision,
    changes: [{ role: 'po', lineNumber: 1, field: 'rawName', value: 'Cooking Oil 5L' }] }, expect: 200 })).data;
  const reAudit = (await call('POST', `/reconciliations/${benRecord.reconciliationId}/reconcile`, { ...as(fatimah.cookie), expect: 200 })).data;
  const heldByFatimah = (await call('POST', `/reconciliations/${benRecord.reconciliationId}/reviews`, { ...as(fatimah.cookie), body: holdBody(reAudit), expect: 200 })).data;
  assert.equal(heldByFatimah.review.reviewedBy, 'Fatimah Finance', 'the account name is recorded, not the typed one');
  assert.match(heldByFatimah.review.reviewedByUserId, /^[0-9a-f-]{36}$/);
  const saved = (await call('GET', `/reconciliations/${benRecord.reconciliationId}`, { ...as(fatimah.cookie), expect: 200 })).data;
  assert.equal(saved.review.reviewedBy, 'Fatimah Finance');
  assert.equal(saved.review.reviewedByUserId, heldByFatimah.review.reviewedByUserId);
  assert.equal(saved.inputChanges.at(-1).changedBy, 'Fatimah Finance');
  assert.ok(changed.revision > benAudit.revision);
  pass('finance edits and holds; the record carries the account name and user id');

  await call('POST', '/me/password', { ...as(fatimah.cookie), body: { currentPassword: 'wrong-current-pw', newPassword: 'a-brand-new-password' }, expect: 403, code: 'WRONG_PASSWORD' });
  await call('POST', '/me/password', { ...as(fatimah.cookie), body: { currentPassword: 'first-password-15', newPassword: 'short' }, expect: 400, code: 'VALIDATION_ERROR' });
  const otherSession = await signIn('fatimah@c.test', 'first-password-15');
  await call('POST', '/me/password', { ...as(fatimah.cookie), body: { currentPassword: 'first-password-15', newPassword: 'a-brand-new-password' }, expect: 204 });
  assert.equal((await call('GET', '/session', { ...as(fatimah.cookie), expect: 200 })).data.actor.name, 'Fatimah Finance', 'this session stays signed in');
  await call('GET', '/reconciliations', { ...as(otherSession.cookie), expect: 401, code: 'UNAUTHENTICATED' });
  await call('POST', '/me/password', { tenant: C, body: { currentPassword: 'x', newPassword: 'a-brand-new-password' }, expect: 409, code: 'NOT_A_PERSON' });
  await signIn('fatimah@c.test', 'a-brand-new-password');
  pass('changing your own password signs out your other sessions');

  const benId = people.find((p) => p.name === 'Ben').id;
  const adaId = people.find((p) => p.name === 'Ada Admin').id;
  const ada = await signIn('ada@c.test', 'first-password-9');
  await call('PATCH', '/people/' + adaId, { ...as(ada.cookie), body: { disabled: true }, expect: 409, code: 'SELF_CHANGE' });
  await call('PATCH', '/people/' + adaId, { ...as(ada.cookie), body: { role: 'finance' }, expect: 409, code: 'SELF_CHANGE' });
  await call('PATCH', '/people/' + benId, { ...as(ada.cookie), body: { role: 'branch_manager', branches: [] }, expect: 400, code: 'VALIDATION_ERROR' });
  await call('PATCH', '/people/' + randomUUID(), { ...as(ada.cookie), body: { disabled: true }, expect: 404, code: 'NOT_FOUND' });
  await call('PATCH', '/people/' + benId, { tenant: A, body: { disabled: true }, expect: 404, code: 'NOT_FOUND' });
  const afterDisable = (await call('PATCH', '/people/' + benId, { ...as(ada.cookie), body: { disabled: true }, expect: 200 })).data.people;
  assert.equal(afterDisable.find((p) => p.id === benId).disabled, true);
  await call('GET', '/reconciliations', { ...as(ben.cookie), expect: 401, code: 'UNAUTHENTICATED' });
  await signIn('ben@c.test', 'first-password-3', 401);
  await call('PATCH', '/people/' + benId, { ...as(ada.cookie), body: { disabled: false, role: 'finance', password: 'reset-by-admin-1' }, expect: 200 });
  const benAgain = await signIn('ben@c.test', 'reset-by-admin-1');
  assert.deepEqual([benAgain.session.actor.role, benAgain.session.actor.branches], ['finance', null]);
  assert.equal((await call('GET', `/reconciliations/${ownerRecord.reconciliationId}`, { ...as(benAgain.cookie), expect: 200 })).data.id, ownerRecord.reconciliationId);
  await call('DELETE', '/session', { ...as(benAgain.cookie), expect: 204 });
  await call('GET', '/reconciliations', { ...as(benAgain.cookie), expect: 401, code: 'UNAUTHENTICATED' });
  pass('admins cannot lock themselves out; disabling signs a person out; re-enabling and a password reset work; sign-out ends the session');

  for (let i = 0; i < 8; i += 1) await signIn('nobody@c.test', 'wrong-password-' + i, 401);
  await call('POST', '/session', { body: { email: 'nobody@c.test', password: 'still-wrong-pw' }, expect: 429, code: 'TOO_MANY_ATTEMPTS' });
  pass('eight wrong sign-ins for one email in 15 minutes → TOO_MANY_ATTEMPTS');

  const notExercised = [...documented].filter((route) => ![...exercised].map(normalise).includes(route));
  assert.deepEqual(notExercised, [], 'Documented operations this check did not call');
  console.log(`Contract verification passed: ${exercised.size} operations called, every response matched docs/openapi.json.`);
} finally {
  if (server.exitCode === null) { const done = once(server, 'exit'); server.kill(); await done; }
  ilmu.close();
  await rm(directory, { recursive: true, force: true });
}
