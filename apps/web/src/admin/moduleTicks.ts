import { effectiveModules, MODULES, ROLE_MODULES, type Module, type Role } from '@visitor/shared';

/** Ticks shown for a member: what they can open now (no ticks saved means the role's starting ticks). */
export const ticksFor = (role: Role, saved: readonly Module[]): Module[] => effectiveModules(role, saved);

/** What we save: the role's starting ticks are stored as an empty list, anything else as the ticks themselves. */
export function modulesToSave(role: Role, ticks: readonly Module[]): Module[] {
  const start = ROLE_MODULES[role] ?? [];
  const same = start.length === ticks.length && start.every((m) => ticks.includes(m));
  return same ? [] : MODULES.filter((m) => ticks.includes(m));
}
