import { createHash } from 'node:crypto';
import multer from 'multer';
import type { DocumentRole } from '../../../shared/types/reconciliation.js';
import { ALL_ROLES } from '../engines/roles.js';

/**
 * File upload guardrails (blueprint §16): type, size and magic-byte checks.
 * Extension alone is never trusted.
 */

export const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_ROLES: DocumentRole[] = ALL_ROLES;

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: ALL_ROLES.length },
});

export interface FileCheckResult {
  ok: boolean;
  reason?: string;
  sha256: string;
}

/** Magic-byte sniffing so a renamed .exe or text file is rejected. */
function sniffMagic(buf: Buffer): 'pdf' | 'jpeg' | 'png' | null {
  if (buf.length < 8) return null;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  return null;
}

export function validateUpload(role: string, file: Express.Multer.File): FileCheckResult {
  const sha256 = createHash('sha256').update(file.buffer).digest('hex');
  if (!ALLOWED_ROLES.includes(role as DocumentRole)) {
    return { ok: false, reason: `Invalid document role "${role}"`, sha256 };
  }
  if (!ALLOWED_MIME.includes(file.mimetype as (typeof ALLOWED_MIME)[number])) {
    return { ok: false, reason: `Unsupported MIME type ${file.mimetype}`, sha256 };
  }
  const kind = sniffMagic(file.buffer);
  if (!kind) {
    return { ok: false, reason: 'File content does not look like a valid PDF/JPEG/PNG', sha256 };
  }
  if (file.mimetype !== (kind === 'pdf' ? 'application/pdf' : `image/${kind}`)) {
    return { ok: false, reason: 'MIME does not match expected document types', sha256 };
  }
  return { ok: true, sha256 };
}
