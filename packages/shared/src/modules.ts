import type { Role } from './types';

/**
 * Screens an admin can switch on or off for each member ("module access").
 * Any module can be given to any member; the role only sets the starting ticks.
 */
export const MODULES = [
  'dashboard',
  'approvals',
  'desk',
  'register',
  'visitors',
  'users',
  'parties',
  'premises',
  'departments',
  'devices',
] as const;
export type Module = (typeof MODULES)[number];

export const MODULE_LABEL: Record<Module, string> = {
  dashboard: 'Dashboard',
  approvals: 'Approvals',
  desk: 'Gate: check-in/out',
  register: 'Gate register',
  visitors: 'My visitors',
  users: 'Users & access',
  parties: 'Parties',
  premises: 'Premises & gates',
  departments: 'Departments & designations',
  devices: 'Devices',
};

/** Starting ticks for a new member of each role. An empty saved list also means these. */
export const ROLE_MODULES: Record<Role, readonly Module[]> = {
  super_admin: [],
  admin: MODULES,
  security: ['dashboard', 'approvals', 'desk', 'register', 'visitors', 'devices'],
  reception: ['dashboard', 'approvals', 'desk', 'register', 'visitors', 'parties'],
  guard: ['approvals', 'desk', 'register'],
  employee: ['visitors'],
};

/** Any one of these opens the live gate feed (waiting, expected and inside lists). */
export const DESK_FEED_MODULES: readonly Module[] = ['dashboard', 'approvals', 'desk', 'register'];

export function hasAny(modules: readonly string[], wanted: readonly Module[]): boolean {
  return wanted.some((m) => modules.includes(m));
}

/**
 * What the member can actually open. No ticks saved (empty list) means the role's starting ticks;
 * otherwise exactly the saved ticks. To take all access away, deactivate the member.
 */
export function effectiveModules(role: Role, chosen: readonly string[] | null | undefined): Module[] {
  if (role === 'super_admin') return [];
  return chosen?.length ? MODULES.filter((m) => chosen.includes(m)) : [...(ROLE_MODULES[role] ?? [])];
}
