import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Database } from './database.service.js';
import { cookieName as workspaceCookie, workspaceAccess } from './workspace-access.service.js';
import { organisation } from './workspace.service.js';

/**
 * Personal accounts (database/migrations/002_accounts.sql).
 *
 * Who is asking is an Actor. A person signs in with email and password and gets a session
 * cookie (or a Bearer token starting "sbs_" for scripts). The workspace token from SEMAK_TENANTS
 * still signs in as the workspace owner, so a new workspace can create its first accounts; in
 * demo mode an unsigned visitor is the demo owner. Roles:
 *   admin           everything, and manages people
 *   finance         checks deliveries and approves or holds invoices, in every branch
 *   branch_manager  checks deliveries for their own branches; cannot approve or hold
 */

export type Role = 'admin' | 'finance' | 'branch_manager';
export const ROLES: Role[] = ['admin', 'finance', 'branch_manager'];

export interface Actor {
  kind: 'user' | 'token' | 'demo';
  /** Workspace key (organizations.org_key). */
  workspace: string;
  userId: string | null;
  name: string;
  email: string | null;
  role: Role;
  /** Branch codes a branch manager may see; null means every branch. */
  branches: string[] | null;
}

export const sessionCookie = 'semak_session';
const SESSION_HOURS = 12;
const SESSION_PREFIX = 'sbs_';

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const COST = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 32, COST);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [scheme, n, r, p, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await scrypt(password, Buffer.from(salt, 'base64url'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: COST.maxmem });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** A hash of a password nobody knows, so unknown emails take as long as wrong passwords. */
const dummyHash = hashPassword(randomBytes(18).toString('base64url'));

const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export const isRole = (value: unknown): value is Role => typeof value === 'string' && (ROLES as string[]).includes(value);
export const passwordProblem = (password: unknown) =>
  typeof password !== 'string' || password.length < 10 || password.length > 200 ? 'Use a password of 10 to 200 characters' : null;
export const emailProblem = (email: unknown) =>
  typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? 'Enter a valid email address' : null;

export function cleanBranches(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((b) => typeof b !== 'string' || !b.trim() || b.length > 80)) return null;
  const seen = new Map<string, string>();
  for (const b of value as string[]) seen.set(b.trim().toLowerCase(), b.trim());
  return [...seen.values()];
}

/** Whether the actor may see records of this branch. */
export function seesBranch(actor: Actor, branchCode: string) {
  return actor.branches === null || actor.branches.some((b) => b.toLowerCase() === branchCode.trim().toLowerCase());
}

// ── Sign-in throttling: 8 failures per email, or 30 per address (a restaurant's staff may share one), in 15 minutes ──

const WINDOW_MS = 15 * 60 * 1000;
const limit = (key: string) => (key.startsWith('ip:') ? 30 : 8);
const failures = new Map<string, number[]>();
function recent(key: string) {
  const now = Date.now();
  const list = (failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length) failures.set(key, list); else failures.delete(key);
  return list;
}
export function throttled(keys: string[]) {
  return keys.some((key) => recent(key).length >= limit(key));
}
function fail(keys: string[]) {
  for (const key of keys) failures.set(key, [...recent(key), Date.now()]);
}

// ── Sessions ──────────────────────────────────────────────────────────────

interface UserRow { user_id: string; email: string; display_name: string; password_hash: string; disabled_at: Date | null; org_id: string; org_key: string; role: Role; branch_codes: string[] }

const userQuery = `select u.user_id, u.email, u.display_name, u.password_hash, u.disabled_at, m.org_id, o.org_key, m.role, m.branch_codes
  from users u join memberships m on m.user_id = u.user_id join organizations o on o.org_id = m.org_id`;

function toActor(row: UserRow): Actor {
  return {
    kind: 'user', workspace: row.org_key, userId: row.user_id, name: row.display_name, email: row.email, role: row.role,
    branches: row.role === 'branch_manager' ? [...row.branch_codes] : null,
  };
}

export type SignIn = { ok: true; token: string; actor: Actor } | { ok: false; reason: 'invalid' | 'throttled' };

export async function signIn(db: Database, email: string, password: string, address: string): Promise<SignIn> {
  const keys = ['email:' + email.trim().toLowerCase(), 'ip:' + address];
  if (throttled(keys)) return { ok: false, reason: 'throttled' };
  const { rows } = await db.query<UserRow>(`${userQuery} where lower(u.email) = lower($1)`, [email.trim()]);
  const row = rows[0];
  const valid = await verifyPassword(password, row?.password_hash ?? await dummyHash);
  if (!row || !valid || row.disabled_at) {
    fail(keys);
    return { ok: false, reason: 'invalid' };
  }
  const token = SESSION_PREFIX + randomBytes(32).toString('base64url');
  await db.query(`delete from user_sessions where user_id = $1 and expires_at < now()`, [row.user_id]);
  await db.query(`insert into user_sessions (session_digest, user_id, org_id, expires_at) values ($1, $2, $3, now() + interval '${SESSION_HOURS} hours')`,
    [digest(token), row.user_id, row.org_id]);
  return { ok: true, token, actor: toActor(row) };
}

export async function signOut(db: Database, token: string | undefined) {
  if (token?.startsWith(SESSION_PREFIX)) await db.query('delete from user_sessions where session_digest = $1', [digest(token)]);
}

async function sessionActor(db: Database, token: string): Promise<Actor | null> {
  if (!token.startsWith(SESSION_PREFIX) || token.length > 100) return null;
  const { rows } = await db.query<UserRow>(
    `${userQuery} join user_sessions s on s.user_id = u.user_id and s.org_id = m.org_id
     where s.session_digest = $1 and s.expires_at > now() and u.disabled_at is null`, [digest(token)]);
  return rows[0] ? toActor(rows[0]) : null;
}

export const sessionHours = SESSION_HOURS;

function cookieValue(cookie: string | undefined, name: string) {
  const match = cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(name + '='));
  if (!match) return undefined;
  try { return decodeURIComponent(match.slice(name.length + 1)); } catch { return undefined; }
}

export function sessionToken(authorization: string | undefined, cookie: string | undefined) {
  const bearer = authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (bearer?.startsWith(SESSION_PREFIX)) return bearer;
  return authorization === undefined ? cookieValue(cookie, sessionCookie) : undefined;
}

export type Identify = (authorization: string | undefined, cookie: string | undefined) => Promise<Actor | null>;

/**
 * How requests are identified. persistent: workspaces come from SEMAK_TENANTS and someone must
 * sign in. Otherwise (demo mode) a visitor who has not signed in is the demo workspace's owner.
 */
export function access(db: Database, persistent: boolean, tenants: string | undefined) {
  const workspaceToken = persistent ? workspaceAccess(tenants) : null;
  const owner = (workspace: string, kind: 'token' | 'demo'): Actor => ({
    kind, workspace, userId: null, name: kind === 'demo' ? 'Demo user' : 'Workspace owner', email: null, role: 'admin', branches: null,
  });
  const identify: Identify = async (authorization, cookie) => {
    const session = sessionToken(authorization, cookie);
    if (session) {
      const person = await sessionActor(db, session);
      // In demo mode an expired personal session falls back to the demo owner.
      if (person || workspaceToken || authorization) return person;
      return owner('demo', 'demo');
    }
    if (workspaceToken) {
      // A personal session cookie takes the place of the workspace cookie.
      const key = workspaceToken(authorization, authorization === undefined ? cookie : undefined);
      return key ? owner(key, 'token') : null;
    }
    return authorization ? null : owner('demo', 'demo');
  };
  const checkToken = (token: string) => {
    const key = workspaceToken?.('Bearer ' + token, undefined);
    return key ? owner(key, 'token') : null;
  };
  return { identify, checkToken, workspaceCookie };
}

// ── People in a workspace ─────────────────────────────────────────────────

export interface Person { id: string; email: string; name: string; role: Role; branches: string[]; disabled: boolean; createdAt: string }

export async function listPeople(db: Database, workspaceKey: string, demo: boolean): Promise<Person[]> {
  const orgId = await organisation(db, workspaceKey, demo);
  const { rows } = await db.query<{ user_id: string; email: string; display_name: string; role: Role; branch_codes: string[]; disabled_at: Date | null; created_at: Date }>(
    `select u.user_id, u.email, u.display_name, m.role, m.branch_codes, u.disabled_at, u.created_at from users u join memberships m using (user_id)
     where m.org_id = $1 order by lower(u.display_name), u.user_id`, [orgId]);
  return rows.map((r) => ({
    id: r.user_id, email: r.email, name: r.display_name, role: r.role, branches: r.role === 'branch_manager' ? [...r.branch_codes] : [],
    disabled: Boolean(r.disabled_at), createdAt: new Date(r.created_at).toISOString(),
  }));
}

export class EmailTaken extends Error {}

export async function addPerson(db: Database, workspaceKey: string, demo: boolean, p: { email: string; name: string; role: Role; branches: string[]; password: string }) {
  const orgId = await organisation(db, workspaceKey, demo);
  const hash = await hashPassword(p.password);
  try {
    return await db.transaction(async (sql) => {
      const { rows } = await sql.query<{ user_id: string }>('insert into users (email, display_name, password_hash) values ($1, $2, $3) returning user_id',
        [p.email.trim(), p.name.trim(), hash]);
      await sql.query('insert into memberships (org_id, user_id, role, branch_codes) values ($1, $2, $3, $4)',
        [orgId, rows[0].user_id, p.role, p.role === 'branch_manager' ? p.branches : []]);
      return rows[0].user_id;
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new EmailTaken('An account with this email already exists');
    throw error;
  }
}

/** Changes a person in this workspace. Returns false when there is no such person here. */
export async function updatePerson(db: Database, workspaceKey: string, demo: boolean, userId: string,
  change: { name?: string; role?: Role; branches?: string[]; disabled?: boolean; password?: string }) {
  const orgId = await organisation(db, workspaceKey, demo);
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return false;
  const hash = change.password ? await hashPassword(change.password) : null;
  return db.transaction(async (sql) => {
    const { rows } = await sql.query<{ role: Role }>('select role from memberships where org_id = $1 and user_id = $2', [orgId, userId]);
    if (!rows[0]) return false;
    const role = change.role ?? rows[0].role;
    if (change.role || change.branches) {
      await sql.query(`update memberships set role = $3, branch_codes = case when $3 = 'branch_manager' then coalesce($4::text[], branch_codes) else '{}' end
        where org_id = $1 and user_id = $2`, [orgId, userId, role, change.branches ?? null]);
    }
    if (change.name) await sql.query('update users set display_name = $2 where user_id = $1', [userId, change.name.trim()]);
    if (hash) await sql.query('update users set password_hash = $2 where user_id = $1', [userId, hash]);
    if (change.disabled !== undefined) {
      await sql.query(`update users set disabled_at = case when $2 then coalesce(disabled_at, now()) else null end where user_id = $1`, [userId, change.disabled]);
    }
    // A changed role, branch list, password or account state signs the person out everywhere.
    if (change.role || change.branches || hash || change.disabled) await sql.query('delete from user_sessions where user_id = $1', [userId]);
    return true;
  });
}

/** For a person changing their own password. */
export async function changeOwnPassword(db: Database, userId: string, current: string, next: string, keepToken: string | undefined) {
  const { rows } = await db.query<{ password_hash: string }>('select password_hash from users where user_id = $1', [userId]);
  if (!rows[0] || !(await verifyPassword(current, rows[0].password_hash))) return false;
  const hash = await hashPassword(next);
  await db.transaction(async (sql) => {
    await sql.query('update users set password_hash = $2 where user_id = $1', [userId, hash]);
    await sql.query('delete from user_sessions where user_id = $1 and session_digest <> $2', [userId, keepToken ? digest(keepToken) : '']);
  });
  return true;
}
