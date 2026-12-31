import { DESK_FEED_MODULES, effectiveModules, hasAny, MODULES, ROLE_MODULES } from './modules';

describe('effectiveModules', () => {
  it('no ticks saved means the role’s starting ticks', () => {
    expect(effectiveModules('admin', [])).toEqual([...MODULES]);
    expect(effectiveModules('guard', null)).toEqual(['desk', 'register']);
    expect(effectiveModules('employee', undefined)).toEqual(['visitors']);
    expect(effectiveModules('reception', [])).toEqual(['dashboard', 'desk', 'register', 'visitors', 'parties']);
    expect(effectiveModules('security', [])).toEqual(['dashboard', 'desk', 'register', 'visitors', 'devices']);
  });

  it('any module can be given to any member; unknown names are dropped', () => {
    expect(effectiveModules('employee', ['dashboard', 'visitors'])).toEqual(['dashboard', 'visitors']);
    expect(effectiveModules('guard', ['users', 'bogus'])).toEqual(['users']);
    // Approvals were a module once: a tick saved then opens nothing now.
    expect(effectiveModules('guard', ['approvals', 'desk'])).toEqual(['desk']);
    expect(effectiveModules('admin', ['users'])).toEqual(['users']);
  });

  it('a super admin has no business modules', () => {
    expect(ROLE_MODULES.super_admin).toEqual([]);
    expect(effectiveModules('super_admin', ['users'])).toEqual([]);
  });

  it('hasAny tells whether any wanted module is present', () => {
    expect(hasAny(['visitors'], DESK_FEED_MODULES)).toBe(false);
    expect(hasAny(['register'], DESK_FEED_MODULES)).toBe(true);
  });
});
