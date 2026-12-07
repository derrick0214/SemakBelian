import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { pairingCandidates, suggestPairings, validatePairs } from '../src/agents/document.pairing.js';
import { chatJson, ilmuConfig, IlmuError, parseJsonReply } from '../src/services/ilmu.service.js';
import type { DocumentLine, ReconciliationInput } from '../../shared/types/reconciliation.js';

const line = (lineNumber: number, rawName: string, quantity = '1', unit = 'CTN'): DocumentLine =>
  ({ lineNumber, rawName, quantity, unit, unitPrice: '1.00', netAmount: quantity + '.00' });

const malay: ReconciliationInput = {
  poLines: [line(1, 'Cooking Oil 5L', '20'), line(2, 'Rice 10kg', '10', 'BAG'), line(3, 'Sugar 1kg', '5', 'PKT')],
  doLines: [line(1, 'Cooking Oil 5L', '18'), line(2, 'Rice 10kg', '10', 'BAG'), line(3, 'Sugar 1kg', '5', 'PKT')],
  invoiceLines: [line(1, 'Minyak Masak 5L', '20'), line(2, 'Beras 10kg', '10', 'BAG'), line(3, 'Gula Pasir 2kg', '5', 'PKT')],
};

describe('Document Agent pairing', () => {
  it('offers only unmatched lines and the PO lines each document still lacks', () => {
    const c = pairingCandidates(malay);
    expect(c.invoice.map((l) => l.rawName)).toEqual(['Minyak Masak 5L', 'Beras 10kg', 'Gula Pasir 2kg']);
    expect(c.do).toEqual([]);
    expect([...c.openFor.invoice]).toEqual([1, 2, 3]);
    expect([...c.openFor.do]).toEqual([]);
  });

  it('keeps valid pairs and drops invented, duplicate, malformed and already-matched ones', () => {
    const c = pairingCandidates(malay);
    const kept = validatePairs({ pairs: [
      { document: 'invoice', line: 1, poLine: 1, confidence: 'high', reason: 'same oil' },
      { document: 'invoice', line: 2, poLine: 1, confidence: 'high', reason: 'second use of PO line 1' },
      { document: 'invoice', line: 99, poLine: 2, confidence: 'high', reason: 'invented line' },
      { document: 'invoice', line: 2, poLine: 7, confidence: 'high', reason: 'invented PO line' },
      { document: 'do', line: 1, poLine: 1, confidence: 'high', reason: 'DO already matches' },
      { document: 'invoice', line: 3, poLine: null, confidence: 'low', reason: 'different size' },
      { document: 'invoice', line: 2, poLine: 2, confidence: 'certain', reason: 'bad confidence' },
      'not an object',
    ] }, c);
    expect(kept).toEqual([{
      role: 'invoice', lineNumber: 1, rawName: 'Minyak Masak 5L', poLineNumber: 1, poRawName: 'Cooking Oil 5L',
      productKey: 'Cooking Oil 5L', confidence: 'high', reason: 'same oil', unitDiffers: false,
    }]);
    expect(validatePairs({ nope: true }, c)).toEqual([]);
    expect(validatePairs(null, c)).toEqual([]);
  });

  it('flags a unit difference so finance knows a conversion may follow', () => {
    const input = { ...malay, invoiceLines: [line(1, 'Minyak Masak 5L', '240', 'BTL')] };
    const [pair] = validatePairs({ pairs: [{ document: 'invoice', line: 1, poLine: 1, confidence: 'medium', reason: 'bottles' }] }, pairingCandidates(input));
    expect(pair.unitDiffers).toBe(true);
  });

  it('does not call the model when every line already matches', async () => {
    let called = false;
    const result = await suggestPairings({ ...malay, invoiceLines: malay.poLines }, async () => { called = true; return {}; });
    expect(called).toBe(false);
    expect(result).toEqual({ candidates: 0, suggestions: [] });
  });

  it('sends names, quantities and units but no prices', async () => {
    let prompt = '';
    await suggestPairings(malay, async (_system, user) => { prompt = user; return { pairs: [] }; });
    expect(prompt).toContain('1. Minyak Masak 5L | 20 CTN');
    expect(prompt).not.toMatch(/RM|1\.00/);
  });
});

describe('ILMU client', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  async function mock(replies: Array<{ status: number; body: unknown; headers?: Record<string, string> }>) {
    const seen: Array<{ headers: Record<string, string | string[] | undefined>; body: Record<string, unknown> }> = [];
    server = createServer((req, res) => {
      let data = '';
      req.on('data', (chunk) => { data += chunk; });
      req.on('end', () => {
        seen.push({ headers: req.headers, body: JSON.parse(data) });
        const reply = replies[Math.min(seen.length - 1, replies.length - 1)];
        res.writeHead(reply.status, { 'Content-Type': 'application/json', ...reply.headers });
        res.end(JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const config = ilmuConfig({ ILMU_API_KEY: 'sk-test', ILMU_BASE_URL: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1/`, ILMU_TIMEOUT_MS: '5000' })!;
    return { config, seen };
  }
  const ok = (content: string) => ({ status: 200, body: { model: 'ilmu-mini-v3.3', choices: [{ message: { content } }], usage: { total_tokens: 10 } } });

  it('is off without a key and defaults to the pay-as-you-go model', () => {
    expect(ilmuConfig({})).toBeNull();
    expect(ilmuConfig({ ILMU_API_KEY: 'sk-x' })).toMatchObject({ baseUrl: 'https://api.ilmu.ai/v1', model: 'ilmu-mini-v3.3' });
  });

  it('parses JSON with or without a markdown fence', () => {
    expect(parseJsonReply('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('sends JSON mode, the key and the no-capture header', async () => {
    const { config, seen } = await mock([ok('{"pairs":[]}')]);
    const reply = await chatJson(config, 'system', 'user');
    expect(reply.data).toEqual({ pairs: [] });
    expect(seen[0].headers.authorization).toBe('Bearer sk-test');
    expect(seen[0].headers['x-ilmu-no-capture']).toBe('true');
    expect(seen[0].body).toMatchObject({ model: 'ilmu-mini-v3.3', temperature: 0, response_format: { type: 'json_object' } });
  });

  it('retries a rate limit and then succeeds', async () => {
    const { config, seen } = await mock([
      { status: 429, body: { error: { code: 'rate_limit_exceeded' } }, headers: { 'x-ilmu-error-code': 'rate_limit.exceeded', 'retry-after': '0' } },
      ok('{"pairs":[]}'),
    ]);
    await expect(chatJson(config, 's', 'u')).resolves.toMatchObject({ data: { pairs: [] } });
    expect(seen).toHaveLength(2);
  });

  it('does not retry a used-up quota, a missing balance or a model outside the plan', async () => {
    for (const [status, header, text] of [
      [429, 'billing.token_quota_exhausted', 'monthly quota'], [402, 'billing.no_allocation', 'balance'], [403, '', 'not available on the current plan'],
    ] as const) {
      const { config, seen } = await mock([{ status, body: { error: { code: 'x' } }, headers: header ? { 'x-ilmu-error-code': header } : {} }]);
      const failure = await chatJson(config, 's', 'u').catch((e) => e);
      expect(failure).toBeInstanceOf(IlmuError);
      expect(failure.message).toContain(text);
      expect(seen).toHaveLength(1);
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it('rejects a reply that is not JSON', async () => {
    const { config } = await mock([ok('Sure! Here are the pairs.')]);
    await expect(chatJson(config, 's', 'u')).rejects.toThrow('not JSON');
  });
});
