import { Router } from 'express';
import type { CookieOptions, RequestHandler, Response } from 'express';
import type { Database } from '../services/database.service.js';
import {
  addPerson, changeOwnPassword, cleanBranches, EmailTaken, emailProblem, isRole, listPeople, passwordProblem, sessionCookie,
  sessionHours, sessionToken, signIn, signOut, updatePerson, type access, type Actor,
} from '../services/accounts.service.js';
import { workspace } from '../services/workspace.service.js';

/**
 * Sign-in, sign-out and the people in a workspace (docs/openapi.json, "Accounts").
 * session() is mounted before the workspace is bound; people() after it, so it can read the actor.
 */

const wrap = (handler: RequestHandler): RequestHandler => (req, res, next) => { Promise.resolve(handler(req, res, next)).catch(next); };

function error(res: Response, status: number, code: string, message: string) {
  return res.status(status).json({ error: { code, message, requestId: res.locals.requestId } });
}

export function describeActor(actor: Actor | null) {
  return actor && { kind: actor.kind, name: actor.name, email: actor.email, role: actor.role, branches: actor.branches };
}

export function sessionRoutes(db: Database, auth: ReturnType<typeof access>, persistent: boolean, features: () => unknown) {
  const router = Router();
  const cookie: CookieOptions = { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/api/v1' };
  const body = (actor: Actor | null) => ({ authRequired: persistent, workspace: actor?.workspace ?? null, actor: describeActor(actor), features: features() });

  router.get('/session', wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(body(await auth.identify(req.get('Authorization'), req.get('Cookie'))));
  }));

  router.post('/session', wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { token, email, password } = req.body ?? {};
    if (typeof email === 'string' || typeof password === 'string') {
      if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password || password.length > 200) {
        return error(res, 401, 'UNAUTHENTICATED', 'Email or password is wrong');
      }
      const result = await signIn(db, email, password, req.ip ?? '');
      if (!result.ok) {
        return result.reason === 'throttled'
          ? error(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many wrong attempts. Wait 15 minutes, or ask an admin to reset your password.')
          : error(res, 401, 'UNAUTHENTICATED', 'Email or password is wrong');
      }
      if (req.get('Cookie')?.includes(auth.workspaceCookie + '=')) res.clearCookie(auth.workspaceCookie, cookie);
      return res.cookie(sessionCookie, result.token, { ...cookie, maxAge: sessionHours * 3600 * 1000 }).json(body(result.actor));
    }
    const actor = persistent && typeof token === 'string' ? auth.checkToken(token) : null;
    if (!actor) return error(res, 401, 'UNAUTHENTICATED', 'Workspace token is invalid');
    if (req.get('Cookie')?.includes(sessionCookie + '=')) res.clearCookie(sessionCookie, cookie);
    res.cookie(auth.workspaceCookie, token, cookie).json(body(actor));
  }));

  router.delete('/session', wrap(async (req, res) => {
    await signOut(db, sessionToken(req.get('Authorization'), req.get('Cookie')));
    res.clearCookie(sessionCookie, cookie).clearCookie(auth.workspaceCookie, cookie).status(204).end();
  }));
  return router;
}

export function peopleRoutes(db: Database) {
  const router = Router();
  const actor = (res: Response) => res.locals.actor as Actor;
  const adminOnly: RequestHandler = (_req, res, next) => {
    if (actor(res).role !== 'admin') return error(res, 403, 'FORBIDDEN', 'Only an admin can manage people');
    next();
  };
  const demo = () => workspace().mode === 'demo';

  router.get('/people', adminOnly, wrap(async (_req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ people: await listPeople(db, actor(res).workspace, demo()) });
  }));

  router.post('/people', adminOnly, wrap(async (req, res) => {
    const { email, name, role, branches, password } = req.body ?? {};
    const problem = emailProblem(email) ?? passwordProblem(password)
      ?? (typeof name !== 'string' || !name.trim() || name.length > 80 ? 'Enter a name of up to 80 characters' : null)
      ?? (!isRole(role) ? 'role must be admin, finance or branch_manager' : null);
    if (problem) return error(res, 400, 'VALIDATION_ERROR', problem);
    const list = cleanBranches(branches ?? []);
    if (!list || (role === 'branch_manager' && !list.length)) return error(res, 400, 'VALIDATION_ERROR', 'Give a branch manager at least one branch code');
    try {
      await addPerson(db, actor(res).workspace, demo(), { email, name, role, branches: list, password });
    } catch (e) {
      if (e instanceof EmailTaken) return error(res, 409, 'EMAIL_TAKEN', e.message);
      throw e;
    }
    res.status(201).json({ people: await listPeople(db, actor(res).workspace, demo()) });
  }));

  router.patch('/people/:id', adminOnly, wrap(async (req, res) => {
    const { name, role, branches, disabled, password } = req.body ?? {};
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) return error(res, 400, 'VALIDATION_ERROR', 'Enter a name of up to 80 characters');
    if (role !== undefined && !isRole(role)) return error(res, 400, 'VALIDATION_ERROR', 'role must be admin, finance or branch_manager');
    if (disabled !== undefined && typeof disabled !== 'boolean') return error(res, 400, 'VALIDATION_ERROR', 'disabled must be true or false');
    if (password !== undefined && passwordProblem(password)) return error(res, 400, 'VALIDATION_ERROR', passwordProblem(password)!);
    const list = branches === undefined ? undefined : cleanBranches(branches);
    if (list === null) return error(res, 400, 'VALIDATION_ERROR', 'branches must be a list of branch codes');
    if (role === 'branch_manager' && !list?.length) return error(res, 400, 'VALIDATION_ERROR', 'Give a branch manager at least one branch code');
    if (req.params.id === actor(res).userId && (disabled === true || (role !== undefined && role !== 'admin'))) {
      return error(res, 409, 'SELF_CHANGE', 'You cannot remove your own admin access. Ask another admin.');
    }
    const found = await updatePerson(db, actor(res).workspace, demo(), req.params.id, { name, role, branches: list, disabled, password });
    if (!found) return error(res, 404, 'NOT_FOUND', 'No such person in this workspace');
    res.json({ people: await listPeople(db, actor(res).workspace, demo()) });
  }));

  router.post('/me/password', wrap(async (req, res) => {
    const me = actor(res);
    if (me.kind !== 'user' || !me.userId) return error(res, 409, 'NOT_A_PERSON', 'Only personal accounts have a password');
    const { currentPassword, newPassword } = req.body ?? {};
    if (passwordProblem(newPassword)) return error(res, 400, 'VALIDATION_ERROR', passwordProblem(newPassword)!);
    if (typeof currentPassword !== 'string') return error(res, 400, 'VALIDATION_ERROR', 'Enter your current password');
    const changed = await changeOwnPassword(db, me.userId, currentPassword, newPassword, sessionToken(req.get('Authorization'), req.get('Cookie')));
    if (!changed) return error(res, 403, 'WRONG_PASSWORD', 'Your current password is wrong');
    res.status(204).end();
  }));
  return router;
}
