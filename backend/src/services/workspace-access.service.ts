import { createHash, timingSafeEqual } from 'node:crypto';

export const cookieName = 'semak_workspace';

export function workspaceAccess(config: string | undefined) {
  const data: unknown = JSON.parse(config ?? '[]');
  if (!Array.isArray(data) || !data.length) throw new Error('Set SEMAK_TENANTS for a persistent workspace');
  const ids = new Set<string>();
  const secrets = new Set<string>();
  const tenants = data.map((entry: unknown) => {
    if (typeof entry !== 'object' || !entry || !('id' in entry) || !('token' in entry) ||
      typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,63}$/.test(entry.id) ||
      typeof entry.token !== 'string' || !/^[\x21-\x7e]{32,256}$/.test(entry.token) ||
      ids.has(entry.id) || secrets.has(entry.token)) {
      throw new Error('Use unique workspace IDs and unique tokens of at least 32 characters in SEMAK_TENANTS');
    }
    ids.add(entry.id);
    secrets.add(entry.token);
    return { id: entry.id, digest: hash(entry.token) };
  });
  return (authorization: string | undefined, cookie: string | undefined) => {
    let token = authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (authorization === undefined && cookie) {
      const match = cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith(cookieName + '='));
      try { token = match ? decodeURIComponent(match.slice(cookieName.length + 1)) : undefined; }
      catch { return null; }
    }
    if (!token || token.length > 256) return null;
    const candidate = hash(token);
    return tenants.find((tenant) => timingSafeEqual(tenant.digest, candidate))?.id ?? null;
  };
}

function hash(value: string) {
  return createHash('sha256').update(value).digest();
}
