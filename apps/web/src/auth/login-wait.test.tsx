import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer, fakeServer, json, renderApp } from '../test/harness';

/** Free API hosting sleeps when idle and needs about a minute to start. */
const STARTING = /server is starting/i;
const count = (server: FakeServer, key: string) => server.calls.filter((c) => c.key === key).length;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** No reply until `wake()`; each request is dropped when the client gives up, like a real fetch. */
function sleepingServer(handlers: Parameters<typeof fakeServer>[0]) {
  let awake = false;
  const server = fakeServer({
    ...handlers,
    'GET /health': ({ init }) =>
      awake
        ? json(200, { status: 'ok' })
        : new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
  });
  return { server, wake: () => (awake = true) };
}

function submitPassword() {
  fireEvent.change(screen.getByLabelText('Mobile or email'), { target: { value: '9876543210' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret-pass' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('login while the server is asleep', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('opening the login page wakes the server', async () => {
    const server = fakeServer({ 'GET /health': () => json(200, { status: 'ok' }) });
    renderApp('/login', server);
    await pass(0);
    expect(count(server, 'GET /health')).toBe(1);
  });

  it('shows a starting message instead of an error, then sends the password once', async () => {
    const { server, wake } = sleepingServer({
      'POST /auth/login': () => json(401, { error: 'INVALID_CREDENTIALS', message: 'Incorrect phone/email or password.' }),
    });
    renderApp('/login', server);
    submitPassword();
    await pass(40_000);
    expect(screen.getByRole('status')).toHaveTextContent(STARTING);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(count(server, 'POST /auth/login')).toBe(0);

    wake();
    await pass(20_000);
    expect(screen.queryByText(STARTING)).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect phone/email or password.');
    expect(count(server, 'POST /auth/login')).toBe(1);
  });

  it('sends the OTP once after the server starts', async () => {
    const { server, wake } = sleepingServer({ 'POST /auth/otp/request': () => json(204) });
    renderApp('/login', server);
    fireEvent.click(screen.getByRole('tab', { name: 'OTP' }));
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '9876543210' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send OTP' }));
    await pass(40_000);
    expect(screen.getByRole('status')).toHaveTextContent(STARTING);

    wake();
    await pass(20_000);
    expect(screen.getByLabelText('OTP')).toBeInTheDocument();
    expect(count(server, 'POST /auth/otp/request')).toBe(1);
  });

  it('a server that is already up never shows the starting message', async () => {
    const server = fakeServer({
      'GET /health': () => json(200, { status: 'ok' }),
      'POST /auth/login': () => json(401, { error: 'INVALID_CREDENTIALS', message: 'Incorrect phone/email or password.' }),
    });
    renderApp('/login', server);
    submitPassword();
    await pass(100);
    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect phone/email or password.');
    await pass(10_000);
    expect(screen.queryByText(STARTING)).not.toBeInTheDocument();
  });

  it('shows the connection error when the server never starts', async () => {
    const { server } = sleepingServer({});
    renderApp('/login', server);
    submitPassword();
    await pass(120_000);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach the server');
    expect(screen.queryByText(STARTING)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
});
