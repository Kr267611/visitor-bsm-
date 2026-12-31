import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { fakeServer, Handlers, json, renderScreen, signIn, USERS } from '../../test/harness';
import { capturePhoto, compressUntilSmall } from './capturePhoto';
import { WalkInScreen } from './WalkInScreen';

jest.mock('./capturePhoto', () => ({
  ...jest.requireActual('./capturePhoto'),
  capturePhoto: jest.fn(),
}));

function server(over: Handlers = {}) {
  return fakeServer({
    'GET /gates': () => json(200, [{ id: 'g1', name: 'Main Gate 1', siteId: 's1' }]),
    'GET /gate/visitors/lookup': () => json(200, { found: false }),
    'POST /gate/walk-ins/otp': () => json(204),
    'GET /users/hosts': () => json(200, [{ id: 'h1', name: 'Anita Singh', department: 'Finance' }]),
    'POST /uploads/photo': () => json(201, { key: 'uploads/u/p.jpg' }),
    'POST /gate/walk-ins': () => json(201, { visitId: 'v1', code: 'VIS-2026-00001', status: 'CHECKED_IN' }),
    ...over,
  });
}

async function startFlow() {
  await fireEvent.changeText(await screen.findByLabelText('Visitor mobile'), '98765 43210');
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByLabelText('OTP');
}

async function fillDetails(opts: { photo?: boolean; consent?: boolean } = {}) {
  await fireEvent.changeText(screen.getByLabelText('OTP'), '123456');
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Rahul Verma');
  await fireEvent.changeText(screen.getByLabelText('Purpose'), 'Delivery');
  if (opts.photo !== false) {
    await fireEvent.press(screen.getByRole('button', { name: 'Take photo' }));
    await screen.findByLabelText('Captured photo');
  }
  await fireEvent.changeText(screen.getByLabelText('Who are they meeting?'), 'anita');
  await fireEvent.press(await screen.findByRole('button', { name: /Anita Singh/ }));
  if (opts.consent !== false) {
    await fireEvent.press(screen.getByRole('checkbox', { name: /The visitor has been told/ }));
  }
}

const submit = () => fireEvent.press(screen.getByRole('button', { name: 'Let in' }));

describe('walk-in', () => {
  beforeEach(async () => {
    (capturePhoto as jest.Mock).mockResolvedValue({ uri: 'file://photo.jpg' });
    await signIn(USERS.guard);
  });

  it('known visitor prefilled after lookup, no new photo needed', async () => {
    const s = server({
      'GET /gate/visitors/lookup': () =>
        json(200, { found: true, name: 'Rahul Verma', company: 'ACME', photoUrl: 'http://api.test/photos/old' }),
    });
    await renderScreen(<WalkInScreen />, s);
    await startFlow();
    expect(screen.getByLabelText('Name').props.value).toBe('Rahul Verma');
    expect(screen.getByLabelText('Company').props.value).toBe('ACME');
    await fillDetails({ photo: false });
    await submit();
    await screen.findByText('Rahul Verma is inside');
    const body = s.calls.find((c) => c.key === 'POST /gate/walk-ins')!.body;
    expect(body.photoKey).toBeUndefined();
    expect(s.calls.some((c) => c.key === 'POST /uploads/photo')).toBe(false);
  });

  it('invalid phone stopped before any request', async () => {
    const s = server();
    await renderScreen(<WalkInScreen />, s);
    await fireEvent.changeText(await screen.findByLabelText('Visitor mobile'), '123');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/Enter a valid 10-digit mobile number/)).toBeTruthy();
    expect(s.calls.filter((c) => c.key.includes('walk-ins'))).toHaveLength(0);
  });

  it('new visitor needs name and photo', async () => {
    await renderScreen(<WalkInScreen />, server());
    await startFlow();
    await fillDetails({ photo: false });
    expect(screen.getByRole('button', { name: 'Let in' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Take photo' }));
    await screen.findByLabelText('Captured photo');
    expect(screen.getByRole('button', { name: 'Let in' })).toBeEnabled();
  });

  it('submit blocked without consent', async () => {
    await renderScreen(<WalkInScreen />, server());
    await startFlow();
    await fillDetails({ consent: false });
    expect(screen.getByRole('button', { name: 'Let in' })).toBeDisabled();
  });

  it('wrong OTP stays on form with message, nothing lost', async () => {
    const s = server({ 'POST /gate/walk-ins': () => json(401, { error: 'INVALID_OTP', message: 'Incorrect OTP.' }) });
    await renderScreen(<WalkInScreen />, s);
    await startFlow();
    await fillDetails();
    await submit();
    expect(await screen.findByText('Incorrect OTP.')).toBeTruthy();
    expect(screen.getByLabelText('Name').props.value).toBe('Rahul Verma');
    expect(s.calls.filter((c) => c.key === 'POST /uploads/photo')).toHaveLength(1);
    await submit();
    await waitFor(() => expect(s.calls.filter((c) => c.key === 'POST /gate/walk-ins')).toHaveLength(2));
    expect(s.calls.filter((c) => c.key === 'POST /uploads/photo')).toHaveLength(1);
  });

  it('retry after network loss reuses clientEventId', async () => {
    let first = true;
    const s = server({
      'POST /gate/walk-ins': () => {
        if (first) {
          first = false;
          throw new TypeError('offline');
        }
        return json(201, { visitId: 'v1', code: 'c', status: 'CHECKED_IN' });
      },
    });
    await renderScreen(<WalkInScreen />, s);
    await startFlow();
    await fillDetails();
    await submit();
    await screen.findByText(/connection/);
    await submit();
    await screen.findByText('Rahul Verma is inside');
    const ids = s.calls.filter((c) => c.key === 'POST /gate/walk-ins').map((c) => c.body.clientEventId);
    expect(ids[0]).toBe(ids[1]);
  });

  it('the visitor is inside at once: no approval and no second check-in step', async () => {
    const s = server();
    await renderScreen(<WalkInScreen />, s);
    await startFlow();
    await fillDetails();
    await submit();
    expect(await screen.findByText('Rahul Verma is inside')).toBeTruthy();
    expect(screen.getByText('Anita Singh has been told they are here.')).toBeTruthy();
    expect(s.calls.find((c) => c.key === 'POST /gate/walk-ins')!.body).toMatchObject({ hostId: 'h1', gateId: 'g1' });
    expect(s.calls.some((c) => c.key === 'POST /visits/v1/check-in')).toBe(false);
    expect(screen.queryByText(/approv|waiting/i)).toBeNull();
  });

  it('resend OTP disabled for 30s', async () => {
    await renderScreen(<WalkInScreen resendDelayMs={100} />, server());
    await startFlow();
    expect(screen.getByRole('button', { name: /Resend OTP/ })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: /Resend OTP/ })).toBeEnabled());
  });

});

describe('compressUntilSmall', () => {
  it('lowers quality until under 200 KB', async () => {
    const seen: number[] = [];
    const uri = await compressUntilSmall(async (q) => {
      seen.push(q);
      return { uri: `file://${q}`, size: q > 0.5 ? 500_000 : 150_000 };
    }, 200_000);
    expect(uri).toBe(`file://${seen[seen.length - 1]}`);
    expect(seen[0]).toBeGreaterThan(seen[seen.length - 1]);
  });

  it('gives the smallest attempt if nothing fits', async () => {
    const uri = await compressUntilSmall(async (q) => ({ uri: `file://${q}`, size: 900_000 }), 200_000);
    expect(uri).toBe('file://0.35');
  });
});
