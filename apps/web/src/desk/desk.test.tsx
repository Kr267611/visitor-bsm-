import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, Handlers, json, renderApp, signIn, USERS } from '../test/harness';

type Listener = (payload?: unknown) => void;
const socket = vi.hoisted(() => ({
  listeners: new Map<string, Listener>(),
  on(event: string, fn: Listener) {
    this.listeners.set(event, fn);
    return this;
  },
  disconnect: () => undefined,
  connect: vi.fn(),
  fire(event: string, payload?: unknown) {
    this.listeners.get(event)?.(payload);
  },
}));
vi.mock('socket.io-client', () => ({ io: () => socket }));

const visit = (id: string, over: object = {}) => ({
  id,
  code: `VIS-2026-${id}`,
  status: 'APPROVED',
  visitorName: `Visitor ${id}`,
  company: 'ACME',
  photoUrl: null,
  hostName: 'Anita Singh',
  validFrom: '2026-11-05T04:30:00.000Z',
  validTo: '2026-11-05T07:30:00.000Z',
  checkedInAt: null,
  purpose: 'Meeting',
  purposeNote: null,
  ...over,
});

const dashboard = {
  inside: [visit('in1', { status: 'CHECKED_IN', checkedInAt: '2026-11-05T05:00:00.000Z' })],
  expected: [visit('ex1'), visit('ex2', { status: 'INVITED' })],
  pending: [visit('pe1', { status: 'PENDING_APPROVAL' })],
  needsCall: [visit('ca1', { status: 'PENDING_APPROVAL', hostPhone: '+919811111111' })],
};

function server(over: Handlers = {}) {
  return fakeServer({
    'GET /dashboard/live': () => json(200, dashboard),
    'GET /gates': () => json(200, [{ id: 'g1', name: 'Main Gate 1', siteId: 's1' }]),
    ...over,
  });
}

const main = () => screen.getByRole('main');
const liveCalls = (s: ReturnType<typeof server>) => s.calls.filter((c) => c.key === 'GET /dashboard/live').length;

describe('desk pages', () => {
  beforeEach(() => {
    socket.listeners.clear();
    signIn(USERS.reception);
  });
  afterEach(() => vi.useRealTimers());

  it('/desk opens the approval page', async () => {
    renderApp('/desk', server());
    expect(await screen.findByRole('heading', { level: 1, name: 'Awaiting approval' })).toBeInTheDocument();
  });

  it('shows why the visitor came: purpose and their own words', async () => {
    const withNote = { ...dashboard, pending: [visit('pe1', { status: 'PENDING_APPROVAL', purpose: 'Delivery / Dispatch', purposeNote: 'Yarn for order 452' })] };
    renderApp('/desk/pending', server({ 'GET /dashboard/live': () => json(200, withNote) }));
    expect(await within(main()).findByText('Visitor pe1')).toBeInTheDocument();
    expect(within(main()).getByText('Delivery / Dispatch')).toBeInTheDocument();
    expect(within(main()).getByText(/Yarn for order 452/)).toBeInTheDocument();
  });

  it('each page shows only its own list', async () => {
    renderApp('/desk/inside', server());
    expect(await screen.findByRole('heading', { level: 1, name: 'Inside' })).toBeInTheDocument();
    expect(await within(main()).findByText('Visitor in1')).toBeInTheDocument();
    expect(within(main()).queryByText('Visitor ex1')).not.toBeInTheDocument();
    expect(within(main()).queryByText('Visitor pe1')).not.toBeInTheDocument();
  });

  it('side menu moves between pages without reloading the list', async () => {
    const s = server();
    renderApp('/desk/pending', s);
    const user = userEvent.setup();
    expect(await within(main()).findByText('Visitor pe1')).toBeInTheDocument();
    const before = liveCalls(s);
    await user.click(screen.getByRole('link', { name: /Expected/ }));
    expect(await within(main()).findByText('Visitor ex1')).toBeInTheDocument();
    expect(within(main()).queryByText('Visitor pe1')).not.toBeInTheDocument();
    expect(liveCalls(s)).toBe(before);
  });

  it('approval page puts host calls first with host name and phone', async () => {
    renderApp('/desk/pending', server());
    const call = (await screen.findByRole('heading', { name: /Call the host/ })).closest('section') as HTMLElement;
    expect(within(call).getByText(/Call Anita Singh/)).toBeInTheDocument();
    expect(within(call).getByText(/\+919811111111/)).toBeInTheDocument();
    const headings = within(main()).getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings[0]).toMatch(/Call the host/);
  });

  it('call section hidden when nobody needs a call', async () => {
    renderApp('/desk/pending', server({ 'GET /dashboard/live': () => json(200, { ...dashboard, needsCall: [] }) }));
    await within(main()).findByText('Visitor pe1');
    expect(screen.queryByRole('heading', { name: /Call the host/ })).not.toBeInTheDocument();
  });

  it('other pages warn when a host call is waiting', async () => {
    const user = userEvent.setup();
    renderApp('/desk/inside', server());
    const notice = await screen.findByRole('link', { name: /Hosts waiting for a call: 1/ });
    await user.click(notice);
    expect(await screen.findByRole('heading', { level: 1, name: 'Awaiting approval' })).toBeInTheDocument();
  });

  it('empty page says so', async () => {
    renderApp('/desk/inside', server({ 'GET /dashboard/live': () => json(200, { ...dashboard, inside: [] }) }));
    expect(await screen.findByText('No visitors inside right now.')).toBeInTheDocument();
  });

  it('visit.updated refetches dashboard', async () => {
    const s = server();
    renderApp('/desk/inside', s);
    await within(main()).findByText('Visitor in1');
    const before = liveCalls(s);
    act(() => socket.fire('visit.updated', { visitId: 'x', status: 'CHECKED_IN' }));
    await waitFor(() => expect(liveCalls(s)).toBeGreaterThan(before));
  });

  it('socket down: shows "Live updates are off" and polls every 30s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const s = server();
    renderApp('/desk/inside', s);
    await within(main()).findByText('Visitor in1');
    expect(screen.getByText(/Live updates are off/)).toBeInTheDocument();
    const before = liveCalls(s);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    await waitFor(() => expect(liveCalls(s)).toBeGreaterThan(before));
  });

  it('socket connected: live message gone', async () => {
    renderApp('/desk/inside', server());
    await within(main()).findByText('Visitor in1');
    act(() => socket.fire('ready'));
    expect(screen.queryByText(/Live updates are off/)).not.toBeInTheDocument();
    act(() => socket.fire('disconnect'));
    expect(screen.getByText(/Live updates are off/)).toBeInTheDocument();
  });

  it('ready refetches, so changes during the gap are not missed', async () => {
    const s = server();
    renderApp('/desk/inside', s);
    await within(main()).findByText('Visitor in1');
    const before = liveCalls(s);
    act(() => socket.fire('ready'));
    await waitFor(() => expect(liveCalls(s)).toBeGreaterThan(before));
  });

  it('server disconnect (expired token) refreshes session and reconnects', async () => {
    const s = server({ 'GET /me': () => json(200, { id: 'u' }) });
    renderApp('/desk/inside', s);
    await within(main()).findByText('Visitor in1');
    socket.connect.mockClear();
    act(() => socket.fire('disconnect', 'io server disconnect'));
    await waitFor(() => expect(socket.connect).toHaveBeenCalled(), { timeout: 5000 });
    expect(s.calls.some((c) => c.key === 'GET /me')).toBe(true);
  }, 10_000);

  it('normal network drop leaves reconnecting to the socket library', async () => {
    renderApp('/desk/inside', server());
    await within(main()).findByText('Visitor in1');
    socket.connect.mockClear();
    act(() => socket.fire('disconnect', 'transport close'));
    await new Promise((r) => setTimeout(r, 50));
    expect(socket.connect).not.toHaveBeenCalled();
  });

  it('dashboard failure shows the message', async () => {
    renderApp('/desk/inside', server({ 'GET /dashboard/live': () => json(500, { error: 'INTERNAL', message: 'The server ran into a problem.' }) }));
    expect(await within(main()).findByRole('alert')).toHaveTextContent('The server ran into a problem.');
  });

  it('manual check-out confirms in page, notes items carried, then opens the gate pass', async () => {
    const s = server({
      'POST /visits/in1/check-out': () => json(200, { result: 'CHECKED_OUT', gatePassNo: 'GP-2026-00007' }),
      'GET /visits/in1/gate-pass': () =>
        json(200, {
          visitId: 'in1',
          gatePassNo: 'GP-2026-00007',
          visitCode: 'VIS-2026-00001',
          status: 'CHECKED_OUT',
          businessName: 'Acme Pvt Ltd',
          premisesName: 'Head Office',
          visitorName: 'Visitor in1',
          company: 'ABC Traders',
          phone: '+919876543210',
          photoUrl: null,
          hostName: 'Anita Singh',
          purpose: 'Meeting',
          purposeNote: null,
          inAt: '2026-11-27T04:45:00.000Z',
          outAt: '2026-11-27T06:10:00.000Z',
          inGate: 'Main Gate 1',
          outGate: 'Main Gate 1',
          itemsOut: '2 sample cones',
          checkedOutBy: 'Desk',
        }),
    });
    renderApp('/desk/inside', s);
    const user = userEvent.setup();
    await user.click(await within(main()).findByRole('button', { name: 'Check-out' }));
    expect(s.calls.some((c) => c.key === 'POST /visits/in1/check-out')).toBe(false);
    await user.type(within(main()).getByLabelText('Items Visitor in1 carries out'), '2 sample cones');
    s.handlers['GET /dashboard/live'] = () => json(200, { ...dashboard, inside: [] });
    await user.click(within(main()).getByRole('button', { name: 'Yes, check out' }));
    const call = s.calls.find((c) => c.key === 'POST /visits/in1/check-out')!;
    expect(call.body.gateId).toBe('g1');
    expect(call.body.itemsOut).toBe('2 sample cones');
    expect(call.body.clientEventId.length).toBeGreaterThanOrEqual(8);

    const slip = await screen.findByRole('article', { name: 'Gate pass GP-2026-00007' });
    expect(within(slip).getByText('1 h 25 min')).toBeInTheDocument();
    expect(within(slip).getByText('2 sample cones')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
  });

  it('confirm can be cancelled', async () => {
    const s = server();
    renderApp('/desk/inside', s);
    const user = userEvent.setup();
    await user.click(await within(main()).findByRole('button', { name: 'Check-out' }));
    await user.click(within(main()).getByRole('button', { name: 'No' }));
    expect(within(main()).getByRole('button', { name: 'Check-out' })).toBeInTheDocument();
    expect(s.calls.some((c) => c.key.includes('check-out'))).toBe(false);
  });

  it('check-out conflict shows server message', async () => {
    const s = server({
      'POST /visits/in1/check-out': () => json(409, { error: 'NOT_CHECKED_IN', message: 'This visitor is not checked in.' }),
    });
    renderApp('/desk/inside', s);
    const user = userEvent.setup();
    await user.click(await within(main()).findByRole('button', { name: 'Check-out' }));
    await user.click(within(main()).getByRole('button', { name: 'Yes, check out' }));
    expect(await within(main()).findByRole('alert')).toHaveTextContent('This visitor is not checked in.');
  });

  it('check-in only for registered visitors', async () => {
    const s = server({ 'POST /visits/ex1/check-in': () => json(200, { result: 'CHECKED_IN' }) });
    renderApp('/desk/expected', s);
    await within(main()).findByText('Visitor ex2');
    expect(within(main()).getAllByRole('button', { name: 'Check-in' })).toHaveLength(1);
    await userEvent.setup().click(within(main()).getByRole('button', { name: 'Check-in' }));
    await waitFor(() => expect(s.calls.some((c) => c.key === 'POST /visits/ex1/check-in')).toBe(true));
  });

  it('reception can approve from pending list', async () => {
    const s = server({
      'GET /dashboard/live': () => json(200, { ...dashboard, needsCall: [] }),
      'POST /visits/pe1/approve': () => json(200, { id: 'pe1', status: 'APPROVED' }),
    });
    renderApp('/desk/pending', s);
    await userEvent.setup().click(await within(main()).findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(s.calls.some((c) => c.key === 'POST /visits/pe1/approve')).toBe(true));
  });

  it('approvals without the gate: approve on the pending list, gate pages refused', async () => {
    signIn(USERS.guard);
    const me = () => json(200, { delegateId: null, modules: ['approvals'], features: ['dashboard', 'visitor_desk'] });
    renderApp('/desk/pending', server({ 'GET /me': me, 'GET /dashboard/live': () => json(200, { ...dashboard, needsCall: [] }) }));
    expect(await within(main()).findByRole('button', { name: 'Approve' })).toBeInTheDocument();
    cleanup();
    renderApp('/desk/expected', server({ 'GET /me': me }));
    expect(await screen.findByText(/You do not have access to this page/)).toBeInTheDocument();
  });

  it('the gate without approvals: check-in, but no approve buttons', async () => {
    signIn(USERS.guard);
    const me = () => json(200, { delegateId: null, modules: ['desk'], features: ['dashboard', 'visitor_desk'] });
    renderApp('/desk/expected', server({ 'GET /me': me }));
    expect(await within(main()).findByRole('button', { name: 'Check-in' })).toBeInTheDocument();
    cleanup();
    renderApp('/desk/pending', server({ 'GET /me': me }));
    expect(await screen.findByText(/You do not have access to this page/)).toBeInTheDocument();
  });

  it('security at the gate can check visitors out', async () => {
    signIn(USERS.security);
    renderApp('/desk/inside', server());
    await within(main()).findByText('Visitor in1');
    expect(within(main()).getByRole('button', { name: 'Check-out' })).toBeInTheDocument();
  });

  it('search filters by name or code', async () => {
    const twoInside = {
      ...dashboard,
      inside: [visit('in1', { status: 'CHECKED_IN' }), visit('in2', { status: 'CHECKED_IN' })],
    };
    renderApp('/desk/inside', server({ 'GET /dashboard/live': () => json(200, twoInside) }));
    const user = userEvent.setup();
    await within(main()).findByText('Visitor in1');
    await user.type(screen.getByLabelText('Search by name or code'), 'in2');
    expect(within(main()).getByText('Visitor in2')).toBeInTheDocument();
    expect(within(main()).queryByText('Visitor in1')).not.toBeInTheDocument();
  });

  it('several gates: chooses one and remembers it', async () => {
    const s = server({
      'GET /gates': () =>
        json(200, [
          { id: 'g1', name: 'Main Gate 1', siteId: 's1' },
          { id: 'g2', name: 'Gate 2', siteId: 's1' },
        ]),
    });
    const { unmount } = renderApp('/desk/inside', s);
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Your gate'), 'g2');
    unmount();
    renderApp('/desk/inside', s);
    expect(await screen.findByLabelText('Your gate')).toHaveValue('g2');
  });
});
