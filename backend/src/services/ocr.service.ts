import { execFile } from 'node:child_process';
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { createWorker, OEM, PSM } from 'tesseract.js';

const run = promisify(execFile);
const require = createRequire(import.meta.url);

export type ReadImageText = (image: Uint8Array) => Promise<string>;

export function localOcr(): ReadImageText | undefined {
  if (process.env.OCR_ENABLED === '0') return undefined;
  const executable = process.env.TESSERACT_PATH?.trim();
  if (!executable) return readBundledImage;
  const languages = process.env.TESSERACT_LANGUAGES?.trim() || 'eng';
  return async (image) => {
    const directory = await mkdtemp(join(tmpdir(), 'semakbelian-ocr-'));
    const file = join(directory, 'document-image');
    try {
      await writeFile(file, image);
      const { stdout } = await run(executable, [file, 'stdout', '-l', languages, '--psm', '6'], {
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      });
      return stdout;
    } finally {
      await rm(file, { force: true });
      await rmdir(directory);
    }
  };
}

async function readBundledImage(image: Uint8Array): Promise<string> {
  const { code, gzip, langPath } = require('@tesseract.js-data/eng') as {
    code: 'eng'; gzip: boolean; langPath: string;
  };
  const worker = await createWorker(code, OEM.LSTM_ONLY, { gzip, langPath, cacheMethod: 'none' });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    const result = await worker.recognize(Buffer.from(image));
    return result.data.text;
  } finally {
    await worker.terminate();
  }
}
