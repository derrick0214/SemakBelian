import { createContext, useContext } from 'react';
import type { AiFeatures } from './services/api';

export type Role = 'admin' | 'finance' | 'branch_manager';

/** Who is signed in: a personal account (user), the workspace owner's token, or a demo visitor. */
export interface Actor {
  kind: 'user' | 'token' | 'demo';
  name: string;
  email: string | null;
  role: Role;
  /** Branch codes a branch manager may see; null for every branch. */
  branches: string[] | null;
}

export interface Session {
  authRequired: boolean;
  workspace: string | null;
  actor?: Actor | null;
  features?: AiFeatures;
}

export const ROLE_LABELS: Record<Role, string> = { admin: 'Admin', finance: 'Finance', branch_manager: 'Branch manager' };

const DEMO: Actor = { kind: 'demo', name: 'Demo user', email: null, role: 'admin', branches: null };
export const ActorContext = createContext<Actor>(DEMO);
export const useActor = () => useContext(ActorContext);

/** A personal account is recorded by its own name, so the UI does not ask for one. */
export const namedByAccount = (actor: Actor) => actor.kind === 'user';
export const canDecide = (actor: Actor) => actor.role !== 'branch_manager';
