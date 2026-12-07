/**
 * End-to-end smoke test: generate PDFs, start server, upload, reconcile.
 * Run: npx tsx demo-data/smoke.ts
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const backendRoot = dirname(here);

async function waitForServer(url: string, tries = 30): Promise<void> {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // Node fetch can throw on TLS/agent quirks; use http module as fallback check.
      await new Promise<void>((resolve, reject) => {
        import('node:http').then(({ get }) => {
          const req = get(url, (res) => { res.resume(); resolve(); });
          req.on('error', reject);
          req.end();
        });
      }).catch(() => { /* still down */ });
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Server did not start');
}

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const tsxCli = require.resolve('tsx/cli', { paths: [backendRoot] });

const server = spawn(process.execPath, [tsxCli, 'src/index.ts'], {
  cwd: backendRoot,
  stdio: 'inherit',
});

try {
  await waitForServer('http://localhost:3001/api/v1/health');

  function part(boundary: string, name: string, filename: string, buf: Buffer): Uint8Array {
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: application/pdf\r\n\r\n`;
    return new Uint8Array([...Buffer.from(head, 'utf8'), ...buf, ...Buffer.from('\r\n', 'utf8')]);
  }

  const boundary = '----sb-smoke';
  const chunks: Uint8Array[] = [];
  for (const [field, file] of [
    ['po', 'PO-1001.pdf'],
    ['do', 'DO-1001.pdf'],
    ['invoice', 'INV-1001.pdf'],
  ] as const) {
    chunks.push(part(boundary, field, file, readFileSync(join(here, file))));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  const body = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
  let offset = 0;
  for (const c of chunks) { body.set(c, offset); offset += c.length; }

  const res = await fetch('http://localhost:3001/api/v1/reconciliations', {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body,
  });
  const json = await res.json();
  if (!res.ok) {
    console.log('ERROR BODY:', JSON.stringify(json, null, 1));
    console.log('SMOKE TEST FAIL — HTTP', res.status);
    process.exitCode = 1;
  } else {
    console.log('STATUS:', res.status);
    console.log('REC:', json.reconciliationId, json.status);
    console.log('EXTRACTION:', JSON.stringify(json.extraction, null, 1));
    console.log('SNAPSHOT:', JSON.stringify(json.snapshot, null, 1));

    const payable = json.snapshot?.payableAmount;
    const net = json.snapshot?.netDifference;
    const qtyDiff = json.snapshot?.quantityDifferenceTotal;
    const priceDiff = json.snapshot?.priceDifferenceTotal;
    // 3-line sample: oil RM180 disputed; rice + sugar clean.
    // payable = 18×40 + 10×25 + 5×2 = 980; invoice 1160; net 180 (90 qty + 90 price).
    const pass = payable === '980.00' && net === '180.00' && qtyDiff === '90.00' && priceDiff === '90.00';
    console.log(pass ? 'SMOKE TEST PASS — RM180 net difference (90 qty + 90 price) reproduced end-to-end' : `SMOKE TEST FAIL (payable=${payable}, net=${net})`);
    process.exitCode = pass ? 0 : 1;
  }
} catch (err) {
  console.error('SMOKE TEST ERROR:', (err as Error).message);
  process.exitCode = 1;
} finally {
  server.kill();
}
