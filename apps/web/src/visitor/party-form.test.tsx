import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, Handlers, json, renderApp } from '../test/harness';

const BASE = '/public/premises/acme/head-office';
const info = (over: object = {}) => ({
  businessName: 'Acme Pvt Ltd',
  premisesName: 'Head Office',
  purposes: ['Meeting', 'Interview'],
  needsLocation: false,
  verifyPhone: false,
  needsApproval: false,
  partyForm: true,
  status: 'open',
  visitStart: null,
  visitEnd: null,
  ...over,
});

const PARTIES: Record<string, object[]> = {
  ram: [{ id: 'p1', name: 'RAM TEXTILES', marka: 'RAM TEX' }],
  gt: [{ id: 'p2', name: 'Gita Textiles', marka: 'GT' }],
};

function server(over: Handlers = {}) {
  return fakeServer({
    [`GET ${BASE}`]: () => json(200, info()),
    [`GET ${BASE}/parties`]: ({ url }) =>
      json(200, PARTIES[url.searchParams.get('q') ?? ''] ?? []),
    [`POST ${BASE}/start`]: () => json(200, { sessionToken: 'sess-u' }),
    [`POST ${BASE}/party-check-in`]: () => json(201, { status: 'CHECKED_IN', token: 'tok-9', existing: false }),
    'GET /public/invites/tok-9': () =>
      json(200, {
        status: 'CHECKED_IN',
        visitorName: 'RAM TEXTILES (RAM TEX)',
        hostName: 'Security gate',
        siteName: 'Head Office',
        validFrom: '2026-12-31T04:30:00.000Z',
        validTo: '2026-12-31T08:30:00.000Z',
        pass: 'v1.x.y',
      }),
    ...over,
  });
}

type User = ReturnType<typeof userEvent.setup>;
const sent = (s: ReturnType<typeof server>) => s.calls.filter((c) => c.key === `POST ${BASE}/party-check-in`);

const searches = (s: ReturnType<typeof server>) => s.calls.filter((c) => c.key === `GET ${BASE}/parties`).map((c) => new URL(c.url).searchParams.get('q'));

async function pickParty(user: User) {
  await user.type(await screen.findByLabelText('Party name or marka'), 'ram');
  await user.click(await screen.findByRole('button', { name: 'RAM TEXTILES · RAM TEX' }));
}

describe('short QR form for regular parties', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('party and mobile are enough: Go in opens the pass', async () => {
    const s = server();
    renderApp('/p/acme/head-office', s);
    const user = userEvent.setup();
    expect(await screen.findByRole('tab', { name: 'Party / Marka' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Your photo')).not.toBeInTheDocument();

    await pickParty(user);
    expect(screen.getByText('Party: RAM TEXTILES (RAM TEX)')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Mobile number'), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Go in' }));

    expect(await screen.findByRole('img', { name: 'Visitor pass QR code' })).toBeInTheDocument();
    expect(screen.getByText('RAM TEXTILES (RAM TEX)')).toBeInTheDocument();
    expect(s.calls.find((c) => c.key === `POST ${BASE}/start`)!.body).toEqual({ phone: '+919876543210' });
    expect(sent(s)).toHaveLength(1);
    expect(sent(s)[0].body).toEqual({ partyId: 'p1', consent: true });
    expect((sent(s)[0].init.headers as Record<string, string>)['x-checkin-session']).toBe('sess-u');
    // The same phone can open the pass again after closing the page.
    expect(localStorage.getItem('visitor.request.acme/head-office')).toBe('tok-9');
  });

  it('Go in stays off until a party is picked from the list, and a party that is not there is pointed to the other form', async () => {
    renderApp('/p/acme/head-office', server());
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Party name or marka'), 'xyz');
    expect(await screen.findByText(/No party found/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Mobile number'), '9876543210');
    expect(screen.getByRole('button', { name: 'Go in' })).toBeDisabled();
  });

  it('a two letter marka shows its party, and a short text that matches nothing is not called missing yet', async () => {
    const s = server();
    renderApp('/p/acme/head-office', s);
    const user = userEvent.setup();
    const field = await screen.findByLabelText('Party name or marka');
    await user.type(field, 'gt');
    expect(await screen.findByRole('button', { name: 'Gita Textiles · GT' })).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, 'xy');
    await waitFor(() => expect(searches(s)).toContain('xy'));
    expect(screen.queryByText(/No party found/)).not.toBeInTheDocument();
  });

  it('typing fast sends one search, not one per letter', async () => {
    const s = server();
    renderApp('/p/acme/head-office', s);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Party name or marka'), 'ram');
    await screen.findByRole('button', { name: 'RAM TEXTILES · RAM TEX' });
    expect(searches(s)).toEqual(['ram']);
  });

  it('a search that fails is not shown as "No party found"', async () => {
    renderApp('/p/acme/head-office', server({ [`GET ${BASE}/parties`]: () => json(500, { error: 'INTERNAL', message: 'x' }) }));
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Party name or marka'), 'ram');
    expect(await screen.findByText(/The search did not work/)).toBeInTheDocument();
    expect(screen.queryByText(/No party found/)).not.toBeInTheDocument();
  });

  it('a wrong mobile number is caught before anything is sent', async () => {
    const s = server();
    renderApp('/p/acme/head-office', s);
    const user = userEvent.setup();
    await pickParty(user);
    await user.type(screen.getByLabelText('Mobile number'), '12345');
    await user.click(screen.getByRole('button', { name: 'Go in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid 10-digit mobile number.');
    expect(s.calls.some((c) => c.key === `POST ${BASE}/start`)).toBe(false);
  });

  it('a premises that checks location sends it with the check-in', async () => {
    const coords = { latitude: 21.17, longitude: 72.83, accuracy: 12 };
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { geolocation: { getCurrentPosition: (ok: (p: object) => void) => ok({ coords }) } }));
    const s = server({ [`GET ${BASE}`]: () => json(200, info({ needsLocation: true })) });
    renderApp('/p/acme/head-office', s);
    const user = userEvent.setup();
    await pickParty(user);
    await user.type(screen.getByLabelText('Mobile number'), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Go in' }));
    await waitFor(() => expect(sent(s)).toHaveLength(1));
    expect(sent(s)[0].body.location).toEqual({ lat: 21.17, lng: 72.83, accuracy: 12 });
  });

  it('a number already inside sees the server’s message', async () => {
    const message = 'A request from this mobile number is already open here. Please speak to the security guard at the gate.';
    renderApp('/p/acme/head-office', server({ [`POST ${BASE}/party-check-in`]: () => json(409, { error: 'REQUEST_OPEN', message }) }));
    const user = userEvent.setup();
    await pickParty(user);
    await user.type(screen.getByLabelText('Mobile number'), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Go in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('where approval is on, it sends a request to the guard instead', async () => {
    renderApp('/p/acme/head-office', server({ [`GET ${BASE}`]: () => json(200, info({ needsApproval: true })) }));
    expect(await screen.findByRole('button', { name: 'Send request' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go in' })).not.toBeInTheDocument();
    expect(screen.getByText(/guard at the gate will let you in/)).toBeInTheDocument();
  });

  it('Other visitor is the full form; the mobile number typed so far stays', async () => {
    renderApp('/p/acme/head-office', server());
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Mobile number'), '9876543210');
    await user.click(screen.getByRole('tab', { name: 'Other visitor' }));
    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
    expect(screen.getByLabelText('Your photo')).toBeInTheDocument();
    expect(screen.getByLabelText('Mobile number')).toHaveValue('9876543210');
  });

  it('without the short form there are no tabs, only the full form', async () => {
    renderApp('/p/acme/head-office', server({ [`GET ${BASE}`]: () => json(200, info({ partyForm: undefined })) }));
    expect(await screen.findByLabelText('Your name')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('a sleeping server shows a message, then the form, not an error', async () => {
    vi.useFakeTimers();
    let awake = false;
    const asleep = (init: RequestInit) =>
      new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    renderApp(
      '/p/acme/head-office',
      server({
        'GET /health': ({ init }) => (awake ? json(200, { status: 'ok' }) : asleep(init)),
        [`GET ${BASE}`]: ({ init }) => (awake ? json(200, info()) : asleep(init)),
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(40_000));
    expect(screen.getByRole('status')).toHaveTextContent(/server is starting/i);
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();

    awake = true;
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    vi.useRealTimers();
    await waitFor(() => expect(screen.getByLabelText('Party name or marka')).toBeInTheDocument());
  });
});
