import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminUser } from '@visitor/shared';
import { describe, expect, it, vi } from 'vitest';
import { fakeServer, Handlers, json, renderApp, signIn, unlabelledCells, USERS } from '../test/harness';

vi.mock('socket.io-client', () => ({
  io: () => ({ on() {}, disconnect() {}, connect() {} }),
}));

const member = (over: Partial<AdminUser> & Pick<AdminUser, 'id' | 'name' | 'role'>): AdminUser => ({
  phone: '+919811100001',
  email: null,
  departmentId: null,
  designation: null,
  joiningDate: null,
  isHost: true,
  isActive: true,
  premisesIds: ['p1'],
  premisesNames: ['Head Office'],
  modules: [],
  lastLoginAt: null,
  createdAt: '2026-10-08T07:46:00.000Z',
  ...over,
});
const people = [
  member({ id: USERS.admin.id, name: 'Deepak Mishra', role: 'admin' }),
  member({ id: 'u-ceo', name: 'Suresh Jain', role: 'employee' }),
  member({ id: 'u-gate', name: 'Raju Singh', role: 'guard', modules: ['desk'] }),
  member({ id: 'u-old', name: 'Zubin Old', role: 'employee', isActive: false }),
];

function server(over: Handlers = {}) {
  return fakeServer({
    'GET /admin/users': () => json(200, people),
    'GET /me': () => json(200, { delegateId: null, features: ['dashboard'] }),
    'GET /dashboard/live': () => json(200, { pending: [], needsCall: [], expected: [], inside: [] }),
    ...over,
  });
}

const box = (label: string, name: string) => screen.getByRole('checkbox', { name: `${label} for ${name}` }) as HTMLInputElement;
const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('access page', () => {
  it('shows every active member against every module, ticked as they are now', async () => {
    signIn(USERS.admin);
    renderApp('/admin/access', server());
    expect(await screen.findByRole('heading', { level: 1, name: 'Access' })).toBeInTheDocument();
    await screen.findByText('Suresh Jain');
    expect(screen.queryByText('Zubin Old')).toBeNull();
    // No ticks saved: the role's starting ticks.
    expect(box('Dashboard', 'Suresh Jain').checked).toBe(false);
    expect(box('My visitors', 'Suresh Jain').checked).toBe(true);
    // Saved ticks are shown as saved.
    expect(box('Gate: check-in/out', 'Raju Singh').checked).toBe(true);
    expect(box('Gate register', 'Raju Singh').checked).toBe(false);
    expect(screen.queryByLabelText('Approvals for Raju Singh')).toBeNull();
    expect(box('Users & access', 'Deepak Mishra').checked).toBe(true);
  });

  it('ticking Dashboard for an employee saves just that row', async () => {
    signIn(USERS.admin);
    // The server keeps what was saved, so the list comes back with the new ticks.
    let list = people;
    const s = server({
      'GET /admin/users': () => json(200, list),
      'PATCH /admin/users/u-ceo': ({ body }) => {
        list = people.map((p) => (p.id === 'u-ceo' ? { ...p, modules: body.modules } : p));
        return json(200, list[1]);
      },
    });
    renderApp('/admin/access', s);
    const user = userEvent.setup();
    await screen.findByText('Suresh Jain');
    await user.click(box('Dashboard', 'Suresh Jain'));
    await user.click(within(rowOf('Suresh Jain')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(s.calls.some((c) => c.key === 'PATCH /admin/users/u-ceo')).toBe(true));
    expect(s.calls.find((c) => c.key === 'PATCH /admin/users/u-ceo')!.body).toEqual({ modules: ['dashboard', 'visitors'] });
    expect(s.calls.some((c) => c.key.startsWith('PATCH') && c.key !== 'PATCH /admin/users/u-ceo')).toBe(false);
    expect(await within(rowOf('Suresh Jain')).findByText('Saved')).toBeInTheDocument();
  });

  it('back to the role’s usual ticks is saved as an empty list', async () => {
    signIn(USERS.admin);
    const s = server({ 'PATCH /admin/users/u-gate': () => json(200, people[2]) });
    renderApp('/admin/access', s);
    const user = userEvent.setup();
    await screen.findByText('Raju Singh');
    await user.click(box('Gate register', 'Raju Singh'));
    await user.click(within(rowOf('Raju Singh')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(s.calls.some((c) => c.key === 'PATCH /admin/users/u-gate')).toBe(true));
    expect(s.calls.find((c) => c.key === 'PATCH /admin/users/u-gate')!.body).toEqual({ modules: [] });
  });

  it('your own Users box is locked, and a row with nothing ticked cannot be saved', async () => {
    signIn(USERS.admin);
    renderApp('/admin/access', server());
    const user = userEvent.setup();
    await screen.findByText('Suresh Jain');
    expect(box('Users & access', 'Deepak Mishra')).toBeDisabled();
    await user.click(box('My visitors', 'Suresh Jain'));
    const row = rowOf('Suresh Jain');
    expect(within(row).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(within(row).getByText('Tick at least one, or deactivate the user.')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Undo' }));
    expect(box('My visitors', 'Suresh Jain').checked).toBe(true);
    expect(within(row).queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('someone who is not an admin sees admin rows read-only', async () => {
    signIn(USERS.reception);
    renderApp('/admin/access', server({ 'GET /me': () => json(200, { delegateId: null, modules: ['users'], features: ['dashboard'] }) }));
    await screen.findByText('Deepak Mishra');
    expect(box('Dashboard', 'Deepak Mishra')).toBeDisabled();
    expect(within(rowOf('Deepak Mishra')).getByText('Only an admin can change an admin.')).toBeInTheDocument();
    expect(box('Dashboard', 'Suresh Jain')).not.toBeDisabled();
    // Phone card view: read-only rows are labelled too.
    expect(unlabelledCells(screen.getByRole('table'))).toEqual([]);
  });

  it('search narrows the list by name', async () => {
    signIn(USERS.admin);
    renderApp('/admin/access', server());
    await screen.findByText('Suresh Jain');
    await userEvent.setup().type(screen.getByLabelText('Search people'), 'raju');
    expect(screen.queryByText('Suresh Jain')).toBeNull();
    expect(screen.getByText('Raju Singh')).toBeInTheDocument();
  });
});
