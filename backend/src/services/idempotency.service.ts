import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { tenantState } from './tenant-state.service.js';

/**
 * Optional Idempotency-Key support for write requests (implementation-contract.md §5).
 * The first successful response for a key is stored with the workspace state, in the same
 * save as the change it describes. A retry with the same key and the same request returns
 * that stored response with `Idempotent-Replayed: true`. The same key with a different
 * request returns 409 IDEMPOTENCY_KEY_REUSED. Keys are scoped per workspace and endpoint.
 */

export interface IdempotencyRecord {
  fingerprint: string;
  status: number;
  body: unknown;
  at: string;
}

const MAX_RECORDS = 500;
const KEY_PATTERN = /^[\x21-\x7e]{1,128}$/;

function fingerprint(req: Request) {
  const hash = createHash('sha256').update(req.method + ' ' + req.originalUrl.split('?')[0] + '\n');
  hash.update(JSON.stringify(req.body ?? null));
  const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  for (const field of Object.keys(files).sort()) {
    for (const file of files[field]) {
      hash.update('\n' + field + ':' + file.mimetype + ':' + file.originalname + ':');
      hash.update(file.buffer);
    }
  }
  return hash.digest('hex');
}

export const idempotent: RequestHandler = (req, res, next) => {
  const key = req.get('Idempotency-Key');
  if (key === undefined) return next();
  if (!KEY_PATTERN.test(key)) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Idempotency-Key must be 1-128 visible ASCII characters', requestId: res.locals.requestId } });
    return;
  }
  const state = tenantState();
  const records = (state.idempotency ??= {});
  const scope = req.method + ' ' + req.originalUrl.split('?')[0] + ' ' + key;
  const print = fingerprint(req);
  const previous = Object.hasOwn(records, scope) ? records[scope] : undefined;
  if (previous) {
    if (previous.fingerprint !== print) {
      res.status(409).json({ error: { code: 'IDEMPOTENCY_KEY_REUSED', message: 'This Idempotency-Key was already used for a different request', requestId: res.locals.requestId } });
      return;
    }
    res.set('Idempotent-Replayed', 'true');
    res.status(previous.status).json(previous.body);
    return;
  }
  const send = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode < 300) {
      records[scope] = { fingerprint: print, status: res.statusCode, body, at: new Date().toISOString() };
      const keys = Object.keys(records);
      if (keys.length > MAX_RECORDS) {
        keys.sort((a, b) => records[a].at.localeCompare(records[b].at));
        for (const old of keys.slice(0, keys.length - MAX_RECORDS)) delete records[old];
      }
    }
    return send(body);
  };
  next();
};
