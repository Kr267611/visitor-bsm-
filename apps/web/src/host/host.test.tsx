import type { VisitStatus } from '@visitor/shared';
import { STATUS_LABEL } from '../ui/StatusBadge';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, Handlers, json, renderApp, signIn, USERS } from '../test/harness';

const summary = (over: object = {}) => ({
  id: 'v1',
  code: 'VIS-2026-00001',
  status: 'INVITED',
  visitorName: 'Rahul Verma',
  company: 'ACME',
  photoUrl: null,
  hostName: 'Anita Singh',
  validFrom: '2026-11-05T04:30:00.000Z',
  validTo: '2026-11-05T07:30:00.000Z',
  checkedInAt: null,
  ...over,
});
const detail = (over: object = {}) => ({
  ...summary(),
  purpose: 'Meeting',
  hostId: 'u-emp',
  type: 'PRE',
  decisionNote: null,
  receptionCallRequestedAt: null,
  ...over,
});

function server(over: Handlers = {}) {
  return fakeServer({
    'GET /visits': () => json(200, [summary()]),
    'GET /me': () => json(200, { id: 'u-emp', delegateId: null, delegateName: null }),
    'GET /visits/v1': () => json(200, detail()),
    ...over,
  });
}

describe('host screens', () => {
  beforeEach(() => signIn(USERS.employee));

  it('lists own visitors with status and a link', async () => {
    renderApp('/my', server());
    expect(await screen.findByRole('link', { name: /Rahul Verma/ })).toHaveAttribute('href', '/my/visits/v1');
    expect(screen.getByText('Invited')).toBeInTheDocument();
  });

  it('empty list explains the next step', async () => {
    renderApp('/my', server({ 'GET /visits': () => json(200, []) }));
    expect(await screen.findByText(/No visitors yet/)).toBeInTheDocument();
  });

  describe('invite form', () => {
    // The form's date is 6 Nov 2026; it is 7:30 am in India unless a test says otherwise.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-06T02:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    async function fill(user: ReturnType<typeof userEvent.setup>, over: { phone?: string; start?: string; end?: string } = {}) {
      await user.type(await screen.findByLabelText('Visitor name'), 'Rahul Verma');
      await user.type(screen.getByLabelText('Visitor mobile'), over.phone ?? '98765 43210');
      await user.clear(screen.getByLabelText('Date'));
      await user.type(screen.getByLabelText('Date'), '2026-11-06');
      await user.clear(screen.getByLabelText('From'));
      await user.type(screen.getByLabelText('From'), over.start ?? '10:00');
      await user.clear(screen.getByLabelText('Until'));
      await user.type(screen.getByLabelText('Until'), over.end ?? '13:00');
      await user.type(screen.getByLabelText('Purpose'), 'Meeting');
    }

    it('invite form validates phone with normalizeIndianPhone', async () => {
      const s = server();
      renderApp('/my/invite', s);
      const user = userEvent.setup();
      await fill(user, { phone: '123' });
      await user.click(screen.getByRole('button', { name: 'Send invite' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid 10-digit mobile number');
      expect(s.calls.some((c) => c.key === 'POST /visits')).toBe(false);
    });

    it('end time before start is blocked', async () => {
      const s = server();
      renderApp('/my/invite', s);
      const user = userEvent.setup();
      await fill(user, { start: '13:00', end: '10:00' });
      await user.click(screen.getByRole('button', { name: 'Send invite' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('"Until" must be later');
      expect(s.calls.some((c) => c.key === 'POST /visits')).toBe(false);
    });

    it('a time that has already passed today is caught before sending', async () => {
      vi.setSystemTime(new Date('2026-11-06T08:00:00Z')); // 1:30 pm in India
      const s = server();
      renderApp('/my/invite', s);
      const user = userEvent.setup();
      await fill(user, { start: '10:00', end: '12:02' });
      await user.click(screen.getByRole('button', { name: 'Send invite' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('"Until" has already passed. Choose a later time.');
      expect(s.calls.some((c) => c.key === 'POST /visits')).toBe(false);
    });

    it('invite success sends IST times and shows new visit in list', async () => {
      const s = server({ 'POST /visits': () => json(201, { id: 'v2', code: 'VIS-2026-00002', status: 'INVITED' }) });
      renderApp('/my/invite', s);
      const user = userEvent.setup();
      await fill(user);
      await user.click(screen.getByRole('button', { name: 'Send invite' }));
      await screen.findByRole('heading', { level: 1, name: 'My visitors' });
      const body = s.calls.find((c) => c.key === 'POST /visits')!.body;
      expect(body).toEqual({
        visitorName: 'Rahul Verma',
        visitorPhone: '98765 43210',
        validFrom: '2026-11-06T10:00:00+05:30',
        validTo: '2026-11-06T13:00:00+05:30',
        purpose: 'Meeting',
      });
    });

    it('a company with two gates: the invite says where the visitor comes, the main one first', async () => {
      const s = server({
        'GET /me': () => json(200, { id: 'u-emp', delegateId: null, premises: [{ id: 'p1', name: 'Head Office', isDefault: true }, { id: 'p2', name: 'BSM 2', isDefault: false }], activePremisesId: 'p1' }),
        'POST /visits': () => json(201, { id: 'v2', code: 'VIS-2026-00002', status: 'INVITED' }),
      });
      renderApp('/my/invite', s);
      const user = userEvent.setup();
      const where = await screen.findByLabelText('Coming to');
      expect(where).toHaveDisplayValue('Head Office');
      await user.selectOptions(where, 'BSM 2');
      await fill(user);
      await user.click(screen.getByRole('button', { name: 'Send invite' }));
      await screen.findByRole('heading', { level: 1, name: 'My visitors' });
      expect(s.calls.find((c) => c.key === 'POST /visits')!.body.premisesId).toBe('p2');
    });

    it('server error keeps the form filled', async () => {
      const s = server({ 'POST /visits': () => json(422, { error: 'VALIDATION_FAILED', message: 'A pass cannot be longer than 24 hours.' }) });
      renderApp('/my/invite', s);
      const user = userEvent.setup();
      await fill(user);
      await user.click(screen.getByRole('button', { name: 'Send invite' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('24 hours');
      expect(screen.getByLabelText('Visitor name')).toHaveValue('Rahul Verma');
    });
  });

  describe('visit details', () => {
    it('shows the visit and its status; there is nothing to approve', async () => {
      renderApp('/my/visits/v1', server({ 'GET /visits/v1': () => json(200, detail({ status: 'CHECKED_IN', type: 'SELF' })) }));
      expect(await screen.findByRole('heading', { level: 1, name: 'Rahul Verma' })).toBeInTheDocument();
      expect(screen.getByText(STATUS_LABEL.CHECKED_IN)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /approve|reject/i })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Note for the guard')).not.toBeInTheDocument();
    });

    it('a visitor who filled in the invite shows as having a pass, not as approved', async () => {
      renderApp('/my/visits/v1', server({ 'GET /visits/v1': () => json(200, detail({ status: 'APPROVED' })) }));
      expect(await screen.findByText('Pass ready')).toBeInTheDocument();
    });

    it('an old rejected visit still shows its status and note', async () => {
      renderApp('/my/visits/v1', server({ 'GET /visits/v1': () => json(200, detail({ status: 'REJECTED', decisionNote: 'Not today' })) }));
      expect(await screen.findByText('Rejected')).toBeInTheDocument();
      expect(screen.getByText(/Not today/)).toBeInTheDocument();
    });

    it('a link opened while logged out returns here after login', async () => {
      localStorage.clear();
      const s = server({
        'POST /auth/otp/request': () => json(204),
        'POST /auth/otp/verify': () =>
          json(200, { accessToken: 'a', refreshToken: 'r', deviceId: 'd', user: USERS.employee }),
      });
      renderApp('/my/visits/v1', s);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('tab', { name: 'OTP' }));
      await user.type(await screen.findByLabelText('Mobile number'), '9876543210');
      await user.click(screen.getByRole('button', { name: 'Send OTP' }));
      await user.type(await screen.findByLabelText('OTP'), '123456');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));
      expect(await screen.findByRole('heading', { level: 1, name: 'Rahul Verma' })).toBeInTheDocument();
    });

    it('failed SMS is shown to the host', async () => {
      renderApp('/my/visits/v1', server({ 'GET /visits/v1': () => json(200, detail({ deliveryFailed: true })) }));
      expect(await screen.findByText(/The SMS could not be delivered/)).toBeInTheDocument();
    });

    it('no permission shows message', async () => {
      renderApp('/my/visits/v1', server({ 'GET /visits/v1': () => json(403, { error: 'FORBIDDEN', message: 'You do not have permission to do this.' }) }));
      expect(await screen.findByRole('alert')).toHaveTextContent('permission');
    });

    it.each([
      ['INVITED', true],
      ['APPROVED', true],
      ['CHECKED_IN', false],
      ['CHECKED_OUT', false],
    ])('cancel for %s available: %s', async (status, available) => {
      renderApp('/my/visits/v1', server({ 'GET /visits/v1': () => json(200, detail({ status })) }));
      await screen.findByText(STATUS_LABEL[status as VisitStatus]);
      expect(screen.queryByRole('button', { name: 'Cancel visit' }) !== null).toBe(available);
    });

    it('cancel confirms in page first', async () => {
      const s = server({ 'POST /visits/v1/cancel': () => json(200, { id: 'v1', status: 'CANCELLED' }) });
      renderApp('/my/visits/v1', s);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Cancel visit' }));
      expect(s.calls.some((c) => c.key === 'POST /visits/v1/cancel')).toBe(false);
      await user.click(screen.getByRole('button', { name: 'Yes, cancel' }));
      await waitFor(() => expect(s.calls.some((c) => c.key === 'POST /visits/v1/cancel')).toBe(true));
    });

    it('resend invite works and says so', async () => {
      const s = server({ 'POST /visits/v1/resend-invite': () => json(204) });
      renderApp('/my/visits/v1', s);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Resend link' }));
      expect(await screen.findByText(/New link sent/)).toBeInTheDocument();
    });
  });
});
