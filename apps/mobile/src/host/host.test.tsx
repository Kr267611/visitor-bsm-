import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { fakeServer, Handlers, json, renderScreen, signIn, USERS } from '../../test/harness';
import { routeForNotification } from '../notifications/handleTap';
import { HostHomeScreen } from './HostHomeScreen';
import { InviteScreen } from './InviteScreen';
import { SettingsScreen } from './SettingsScreen';
import { VisitScreen } from './VisitScreen';

const { __router: router } = jest.requireMock('expo-router');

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
    'GET /visits/v1': () => json(200, detail()),
    ...over,
  });
}

describe('routeForNotification', () => {
  it.each(['VISITOR_ARRIVED', 'VISITOR_WAITING'])('%s opens the visit', (template) => {
    expect(routeForNotification({ visitId: 'v1', template })).toBe('/(host)/visits/v1');
  });
  it.each([[{}], [{ visitId: '', template: 'VISITOR_ARRIVED' }], [{ visitId: 'v1', template: 'APPROVAL_REQUEST' }], [undefined]])('unknown %j returns home', (data) => {
    expect(routeForNotification(data as never)).toBe('/(host)');
  });
  it('odd visit id cannot change the route', () => {
    expect(routeForNotification({ visitId: '../../login', template: 'VISITOR_ARRIVED' })).toBe('/(host)');
  });
});

describe('host screens', () => {
  beforeEach(async () => {
    await signIn(USERS.employee);
    (useLocalSearchParams as jest.Mock).mockReturnValue({ id: 'v1' });
  });

  it('home lists visitors and opens one', async () => {
    await renderScreen(<HostHomeScreen />, server());
    await fireEvent.press(await screen.findByRole('button', { name: /Rahul Verma/ }));
    expect(router.push).toHaveBeenCalledWith('/(host)/visits/v1');
  });

  it('home with nothing explains next step', async () => {
    await renderScreen(<HostHomeScreen />, server({ 'GET /visits': () => json(200, []) }));
    expect(await screen.findByText(/No visitors yet/)).toBeTruthy();
  });

  it('a visit shows its status; there is nothing to approve', async () => {
    await renderScreen(<VisitScreen />, server({ 'GET /visits/v1': () => json(200, detail({ status: 'CHECKED_IN', type: 'WALKIN' })) }));
    expect(await screen.findByText('Checked in')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /approve|reject/i })).toBeNull();
    expect(screen.queryByLabelText('Note for the guard')).toBeNull();
  });

  it('an old rejected visit still shows its status and note', async () => {
    await renderScreen(<VisitScreen />, server({ 'GET /visits/v1': () => json(200, detail({ status: 'REJECTED', decisionNote: 'Not today' })) }));
    expect(await screen.findByText('Rejected')).toBeTruthy();
    expect(screen.getByText(/Not today/)).toBeTruthy();
  });

  it('failed SMS is shown to the host', async () => {
    await renderScreen(<VisitScreen />, server({ 'GET /visits/v1': () => json(200, detail({ deliveryFailed: true })) }));
    expect(await screen.findByText(/The SMS could not be delivered/)).toBeTruthy();
  });

  it('visit not allowed shows message', async () => {
    await renderScreen(<VisitScreen />, server({ 'GET /visits/v1': () => json(403, { error: 'FORBIDDEN', message: 'You do not have permission to do this.' }) }));
    expect(await screen.findByText('You do not have permission to do this.')).toBeTruthy();
  });

  it('cancel and resend work for open visits', async () => {
    const s = server({
      'POST /visits/v1/resend-invite': () => json(204),
      'POST /visits/v1/cancel': () => json(200, { id: 'v1', status: 'CANCELLED' }),
    });
    await renderScreen(<VisitScreen />, s);
    await fireEvent.press(await screen.findByRole('button', { name: 'Resend link' }));
    expect(await screen.findByText(/New link sent/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel visit' }));
    expect(s.calls.some((c) => c.key === 'POST /visits/v1/cancel')).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Yes, cancel' }));
    await waitFor(() => expect(s.calls.some((c) => c.key === 'POST /visits/v1/cancel')).toBe(true));
  });

  describe('invite', () => {
    async function fill(over: { phone?: string; start?: string; end?: string; date?: string } = {}) {
      await fireEvent.changeText(await screen.findByLabelText('Visitor name'), 'Rahul Verma');
      await fireEvent.changeText(screen.getByLabelText('Visitor mobile'), over.phone ?? '98765 43210');
      await fireEvent.changeText(screen.getByLabelText('Date (YYYY-MM-DD)'), over.date ?? '2026-11-06');
      await fireEvent.changeText(screen.getByLabelText('From (HH:MM)'), over.start ?? '10:00');
      await fireEvent.changeText(screen.getByLabelText('Until (HH:MM)'), over.end ?? '13:00');
      await fireEvent.changeText(screen.getByLabelText('Purpose'), 'Meeting');
      await fireEvent.press(screen.getByRole('button', { name: 'Send invite' }));
    }

    it('invite validates phone and time', async () => {
      const s = server();
      await renderScreen(<InviteScreen />, s);
      await fill({ phone: '123' });
      expect(await screen.findByText(/Enter a valid 10-digit mobile number/)).toBeTruthy();
      await fill({ start: '13:00', end: '10:00' });
      expect(await screen.findByText(/"Until" must be later/)).toBeTruthy();
      await fill({ start: '25:00' });
      expect(await screen.findByText(/Enter times as HH:MM/)).toBeTruthy();
      await fill({ date: '06-11-2026' });
      expect(await screen.findByText(/Enter the date as YYYY-MM-DD/)).toBeTruthy();
      expect(s.calls.some((c) => c.key === 'POST /visits')).toBe(false);
    });

    it('sends IST times, then goes back', async () => {
      const s = server({ 'POST /visits': () => json(201, { id: 'v2', code: 'c', status: 'INVITED' }) });
      await renderScreen(<InviteScreen />, s);
      await fill();
      await waitFor(() => expect(router.back).toHaveBeenCalled());
      expect(s.calls.find((c) => c.key === 'POST /visits')!.body).toEqual({
        visitorName: 'Rahul Verma',
        visitorPhone: '98765 43210',
        validFrom: '2026-11-06T10:00:00+05:30',
        validTo: '2026-11-06T13:00:00+05:30',
        purpose: 'Meeting',
      });
    });
  });

  describe('settings', () => {
    it('has no backup person: nobody approves visits any more', async () => {
      await renderScreen(<SettingsScreen />, server());
      expect(await screen.findByRole('button', { name: 'Log out' })).toBeTruthy();
      expect(screen.queryByText(/approv|backup/i)).toBeNull();
      expect(screen.queryByLabelText('Search for a backup person')).toBeNull();
    });

    it('logout is available', async () => {
      const s = server({ 'POST /auth/logout': () => json(204) });
      await renderScreen(<SettingsScreen />, s);
      await fireEvent.press(await screen.findByRole('button', { name: 'Log out' }));
      await waitFor(() => expect(s.calls.some((c) => c.key === 'POST /auth/logout')).toBe(true));
    });
  });
});
