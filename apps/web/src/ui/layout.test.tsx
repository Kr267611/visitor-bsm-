import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, Handlers, json, renderApp, signIn, USERS } from '../test/harness';

vi.mock('socket.io-client', () => ({
  io: () => ({ on() {}, disconnect() {}, connect() {} }),
}));

const summary = (id: string) => ({
  id,
  code: id,
  status: 'APPROVED',
  visitorName: id,
  company: null,
  photoUrl: null,
  hostName: 'A',
  validFrom: '2026-11-05T04:30:00.000Z',
  validTo: '2026-11-05T07:30:00.000Z',
  checkedInAt: null,
});

function server(over: Handlers = {}) {
  return fakeServer({
    'GET /dashboard/live': () =>
      json(200, {
        inside: [summary('a')],
        expected: [summary('b'), summary('c')],
        pending: [],
        needsCall: [],
      }),
    'GET /gates': () => json(200, []),
    'GET /visits': () => json(200, []),
    'GET /admin/users': () => json(200, []),
    'GET /admin/premises': () => json(200, []),
    'GET /admin/departments': () => json(200, []),
    'GET /me': () => json(200, { delegateId: null, delegateName: null }),
    ...over,
  });
}

const menu = () => screen.getByRole('navigation', { name: 'Main' });
const groups = () => within(menu()).getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

describe('side menu', () => {
  beforeEach(() => localStorage.clear());

  it('reception sees Gate desk, My visitors, and Parties under Admin', async () => {
    signIn(USERS.reception);
    renderApp('/desk/inside', server());
    await screen.findByRole('heading', { level: 1, name: 'Inside' });
    expect(groups()).toEqual(['Gate desk', 'My visitors', 'Admin']);
    expect(within(menu()).getByRole('link', { name: 'Parties' })).toBeInTheDocument();
    expect(within(menu()).queryByRole('link', { name: 'Users' })).toBeNull();
  });

  it('employee sees only My visitors, with no live connection needed', async () => {
    signIn(USERS.employee);
    const s = server();
    renderApp('/my', s);
    await screen.findByRole('heading', { level: 1, name: 'My visitors' });
    expect(groups()).toEqual(['My visitors']);
    expect(within(menu()).getByRole('link', { name: 'New invite' })).toHaveAttribute('href', '/my/invite');
    expect(s.calls.some((c) => c.key === 'GET /dashboard/live')).toBe(false);
  });

  it('admin sees all three groups', async () => {
    signIn(USERS.admin);
    renderApp('/admin/users', server());
    await screen.findByRole('heading', { level: 1, name: 'Users' });
    expect(groups()).toEqual(['Gate desk', 'My visitors', 'Admin']);
    expect(within(menu()).getByRole('link', { name: 'Premises & gates' })).toBeInTheDocument();
    expect(within(menu()).getByRole('link', { name: 'Departments' })).toBeInTheDocument();
    expect(within(menu()).getByRole('link', { name: 'Designations' })).toBeInTheDocument();
    expect(within(menu()).getByRole('link', { name: 'Devices' })).toBeInTheDocument();
  });

  it('guard sees only the desk group', async () => {
    signIn(USERS.guard);
    renderApp('/desk/inside', server());
    await screen.findByRole('heading', { level: 1, name: 'Inside' });
    expect(groups()).toEqual(['Gate desk']);
  });

  it('security also sees Devices', async () => {
    signIn(USERS.security);
    renderApp('/admin/devices', server({ 'GET /admin/devices': () => json(200, []) }));
    await screen.findByRole('heading', { level: 1, name: 'Devices' });
    expect(within(menu()).getByRole('link', { name: 'Devices' })).toBeInTheDocument();
    expect(within(menu()).queryByRole('link', { name: 'Users' })).toBeNull();
  });

  it('counts show next to each desk page', async () => {
    signIn(USERS.reception);
    renderApp('/desk/inside', server());
    expect(await within(menu()).findByRole('link', { name: 'Expected 2' })).toBeInTheDocument();
    expect(within(menu()).getByRole('link', { name: 'Inside 1' })).toBeInTheDocument();
  });

  it('current page is marked in the menu', async () => {
    signIn(USERS.employee);
    renderApp('/my/invite', server());
    await screen.findByRole('heading', { level: 1, name: 'New invite' });
    expect(within(menu()).getByRole('link', { name: 'New invite' })).toHaveAttribute('aria-current', 'page');
    expect(within(menu()).getByRole('link', { name: 'Visitor list' })).not.toHaveAttribute('aria-current');
  });

  it('phone: Menu button opens the menu and choosing a page closes it', async () => {
    signIn(USERS.employee);
    renderApp('/my', server());
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(menu()).getByRole('link', { name: 'New invite' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'New invite' })).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('phone: the menu sheet closes on a tap outside it or on Escape, and the page behind does not scroll', async () => {
    signIn(USERS.employee);
    const { container } = renderApp('/my', server());
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Menu' });
    await user.click(button);
    expect(document.body.style.overflow).toBe('hidden');
    await user.click(container.querySelector('.menu-backdrop') as HTMLElement);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(document.body.style.overflow).toBe('');

    await user.click(button);
    await user.keyboard('{Escape}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('approvals are gone from the menu: no waiting list, no backup person', async () => {
    signIn(USERS.admin);
    renderApp('/my/backup', server());
    // An old bookmark of the backup page opens the visitor list.
    await screen.findByRole('heading', { level: 1, name: 'My visitors' });
    expect(within(menu()).getAllByRole('link').map((l) => l.textContent?.trim())).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/approv|backup/i)]),
    );
    expect(document.body).not.toHaveTextContent(/approv|backup/i);
  });

  it('whoever runs the gate can switch the sound for new visitors', async () => {
    signIn(USERS.guard);
    renderApp('/desk/inside', server());
    const sound = await within(menu()).findByRole('button', { name: 'Sound for new visitors: on' });
    await userEvent.setup().click(sound);
    expect(within(menu()).getByRole('button', { name: 'Sound for new visitors: off' })).toBeInTheDocument();
  });

  it('without the gate there is no sound switch', async () => {
    signIn(USERS.guard);
    renderApp('/desk/register', server({ 'GET /me': () => json(200, { delegateId: null, modules: ['register'], features: ['dashboard'] }), 'GET /gate-passes': () => json(200, []) }));
    // The menu narrows once the profile has loaded.
    await vi.waitFor(() => expect(within(menu()).queryByRole('link', { name: 'Scan pass' })).toBeNull());
    expect(within(menu()).getByRole('link', { name: 'Gate register' })).toBeInTheDocument();
    expect(within(menu()).queryByRole('button', { name: /Sound for new visitors/ })).toBeNull();
  });

  describe('business, premises and plan', () => {
    const profile = (over: object = {}) => ({
      delegateId: null,
      delegateName: null,
      business: { id: 'b1', name: 'Acme Pvt Ltd', slug: 'acme' },
      premises: [
        { id: 'p1', name: 'Head Office', isDefault: true },
        { id: 'p2', name: 'Plant 2', isDefault: false },
      ],
      activePremisesId: 'p1',
      features: ['dashboard', 'invites', 'visitor_desk'],
      ...over,
    });

    it('shows business name and switches premises for every request', async () => {
      signIn(USERS.reception);
      localStorage.setItem('visitor.premises', '"p1"');
      const s = server({ 'GET /me': () => json(200, profile()) });
      renderApp('/desk/inside', s);
      expect(await within(menu().parentElement as HTMLElement).findByText('Acme Pvt Ltd')).toBeInTheDocument();
      // Both gates together until someone picks one; a choice saved before that meant "all" is forgotten.
      const select = await screen.findByLabelText('Premises');
      expect(select).toHaveDisplayValue('All premises');
      const premisesOf = (c?: { init: RequestInit }) => (c?.init.headers as Record<string, string>)['X-Premises-Id'];
      expect(premisesOf(s.calls.find((c) => c.key === 'GET /dashboard/live'))).toBeUndefined();
      const before = s.calls.length;
      await userEvent.setup().selectOptions(select, 'p2');
      await screen.findByRole('heading', { level: 1, name: 'Inside' });
      await vi.waitFor(() => {
        const later = s.calls.slice(before).find((c) => c.key === 'GET /dashboard/live');
        expect(premisesOf(later)).toBe('p2');
      });
      const again = s.calls.length;
      await userEvent.setup().selectOptions(await screen.findByLabelText('Premises'), 'All premises');
      await vi.waitFor(() => {
        const later = s.calls.slice(again).find((c) => c.key === 'GET /dashboard/live');
        expect(later).toBeDefined();
        expect(premisesOf(later)).toBeUndefined();
      });
    });

    it('a guard always works from every gate: no switcher that could hide a visitor', async () => {
      signIn(USERS.guard);
      renderApp('/desk/inside', server({ 'GET /me': () => json(200, profile()) }));
      expect(await screen.findByText('Head Office, Plant 2')).toBeInTheDocument();
      expect(screen.queryByLabelText('Premises')).toBeNull();
    });

    it('one premises shows its name, no switcher', async () => {
      signIn(USERS.employee);
      renderApp('/my', server({ 'GET /me': () => json(200, profile({ premises: [{ id: 'p1', name: 'Head Office', isDefault: true }] })) }));
      expect(await screen.findByText('Head Office')).toBeInTheDocument();
      expect(screen.queryByLabelText('Premises')).toBeNull();
    });

    it('modules not in the plan are hidden from the menu', async () => {
      signIn(USERS.reception);
      renderApp('/my', server({ 'GET /me': () => json(200, profile({ features: ['visitor_desk'] })) }));
      await screen.findByRole('heading', { level: 1, name: 'My visitors' });
      await vi.waitFor(() => expect(groups()).toEqual(['My visitors', 'Admin']));
      expect(within(menu()).queryByRole('link', { name: 'New invite' })).toBeNull();
    });
  });
});
