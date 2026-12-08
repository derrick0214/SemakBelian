import type { DocumentRole } from '../../../shared/types/reconciliation.js';

/** The documents every check has. */
export const MAIN_ROLES = ['po', 'do', 'invoice'] as const;
/** Optional documents: a second and third delivery order, a return note and a credit note. */
export const EXTRA_ROLES = ['do2', 'do3', 'return', 'credit'] as const;
export const ALL_ROLES: DocumentRole[] = [...MAIN_ROLES, ...EXTRA_ROLES];
/** Roles whose lines carry no price. */
export const QUANTITY_ONLY_ROLES: DocumentRole[] = ['do', 'do2', 'do3', 'return'];
