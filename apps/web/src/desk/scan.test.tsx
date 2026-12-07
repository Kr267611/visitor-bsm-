import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, Handlers, json, renderApp, signIn, USERS } from '../test/harness';

/** Stands in for the phone camera: the test decides what it "sees". */
const camera = vi.hoisted(() => ({
  onCode: null as null | ((text: string) => void),
  fail: null as null | 'denied' | 'missing' | 'unsupported',
  stops: 0,
}));
vi.mock('./qrCamera', () => {
  class CameraError extends Error {
    constructor(readonly reason: 'denied' | 'missing' | 'unsupported') {
      super(reason);
    }
  }
  return {
    CameraError,
    startQrCamera: async (_video: HTMLVideoElement, onCode: (text: string) => void) => {
      if (camera.fail) throw new CameraError(camera.fail);
      camera.onCode = onCode;
      return () => {
        camera.stops += 1;
      };
    },
  };
});
vi.mock('socket.io-client', () => ({ io: () => ({ on: () => undefined, disconnect: () => undefined, connect: () => undefined }) }));

const result = (over: object = {}) => ({
  result: 'CHECKED_OUT',
  visitId: 'v1',
  visitor: { name: 'Suresh Kumar', company: 'Shree Tailors', photoUrl: null },
  host: 'Anita Singh',
  validTo: '2026-12-07T12:30:00.000Z',
  gatePassNo: 'GP-2026-00045',
  ...over,
});

function server(over: Handlers = {}) {
  return fakeServer({
    'GET /gates': () => json(200, [{ id: 'g1', name: 'Main Gate 1', premisesId: 'p1', isActive: true }]),
    'GET /dashboard/live': () => json(200, { inside: [], expected: [], pending: [], needsCall: [] }),
    'POST /gate/scan': () => json(200, result()),
    ...over,
  });
}

/** The camera reads a QR once the page has a gate to scan at. */
async function see(text: string) {
  await waitFor(() => expect(camera.onCode).not.toBeNull());
  await act(async () => camera.onCode?.(text));
}

const scans = (s: ReturnType<typeof server>) => s.calls.filter((c) => c.key === 'POST /gate/scan');

describe('scan pass page', () => {
  beforeEach(() => {
    camera.onCode = null;
    camera.fail = null;
    camera.stops = 0;
    signIn(USERS.guard);
  });

  it('exit scan checks the visitor out and shows the time and gate pass', async () => {
    const s = server();
    renderApp('/desk/scan', s);
    expect(await screen.findByRole('heading', { level: 1, name: 'Scan pass' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Exit' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(s.calls.some((c) => c.key === 'GET /gates')).toBe(true));
    await see('pass-token-1');

    await waitFor(() => expect(scans(s)).toHaveLength(1));
    expect(scans(s)[0].body).toMatchObject({ qr: 'pass-token-1', gateId: 'g1', mode: 'OUT' });
    const card = await screen.findByRole('status');
    expect(within(card).getByText('Checked out')).toBeInTheDocument();
    expect(within(card).getByText('Suresh Kumar')).toBeInTheDocument();
    expect(within(card).getByText(/Left at \d{1,2}:\d{2} (am|pm)/)).toBeInTheDocument();
    expect(within(card).getByText('GP-2026-00045')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Print gate pass' })).toHaveAttribute('href', '/desk/gate-pass/v1');
  });

  it('entry mode checks the visitor in', async () => {
    const s = server({ 'POST /gate/scan': () => json(200, result({ result: 'CHECKED_IN', gatePassNo: null })) });
    renderApp('/desk/scan', s);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Entry' }));
    await see('pass-token-2');
    await waitFor(() => expect(scans(s)[0]?.body).toMatchObject({ mode: 'IN' }));
    const card = await screen.findByRole('status');
    expect(within(card).getByText('Checked in')).toBeInTheDocument();
    expect(within(card).getByText(/Came in at/)).toBeInTheDocument();
  });

  it('a refusal from the server is shown, and scanning goes on', async () => {
    const s = server({
      'POST /gate/scan': () => json(409, { error: 'NOT_CHECKED_IN', message: 'This visitor is not checked in.' }),
    });
    renderApp('/desk/scan', s);
    await see('pass-token-3');
    expect(await screen.findByRole('alert')).toHaveTextContent('This visitor is not checked in.');
    expect(camera.stops).toBe(0);
  });

  it('the same pass seen again within 3 seconds is sent only once', async () => {
    const s = server();
    renderApp('/desk/scan', s);
    await see('pass-token-4');
    await waitFor(() => expect(scans(s)).toHaveLength(1));
    await see('pass-token-4');
    await see('pass-token-4');
    expect(scans(s)).toHaveLength(1);
    await see('pass-token-5');
    await waitFor(() => expect(scans(s)).toHaveLength(2));
  });

  it('a pass held in front of the camera is sent once; it is sent again only after leaving view for 3 seconds', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const s = server();
      renderApp('/desk/scan', s);
      await see('pass-token-6');
      await waitFor(() => expect(scans(s)).toHaveLength(1));
      // Still in view: the camera keeps reading it every moment.
      for (let i = 0; i < 6; i++) {
        now += 1500;
        await see('pass-token-6');
      }
      expect(scans(s)).toHaveLength(1);
      expect(await screen.findByRole('status')).toHaveTextContent('Checked out');
      // Taken away for 4 seconds, then shown again.
      now += 4000;
      await see('pass-token-6');
      await waitFor(() => expect(scans(s)).toHaveLength(2));
    } finally {
      clock.mockRestore();
    }
  });

  it('a blocked camera is explained, with a way to check out by hand', async () => {
    camera.fail = 'denied';
    renderApp('/desk/scan', server());
    expect(await screen.findByText(/Camera permission is blocked/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Inside list/ })).toHaveAttribute('href', '/desk/inside');
  });

  it('the camera stops when the guard leaves the page', async () => {
    const { unmount } = renderApp('/desk/scan', server());
    await waitFor(() => expect(camera.onCode).not.toBeNull());
    unmount();
    expect(camera.stops).toBe(1);
  });

  it('the menu has Scan pass, and the Inside list links to it', async () => {
    renderApp('/desk/inside', server());
    const menu = screen.getByRole('navigation', { name: 'Main' });
    expect(await within(menu).findByRole('link', { name: 'Scan pass' })).toHaveAttribute('href', '/desk/scan');
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Scan pass' })).toHaveAttribute('href', '/desk/scan');
  });
});
