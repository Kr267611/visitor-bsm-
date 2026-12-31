import { NetworkError } from '@visitor/shared';

const GIVE_UP_MS = 90_000;
const PAUSE_MS = 2_000;

/** A server that is already up answers well within this time; after it, tell the person why they are waiting. */
export const STARTING_NOTICE_MS = 3_000;
export const SERVER_STARTING = 'The server is starting. This can take about a minute. Please keep this page open.';

/**
 * Waits until the API answers. On Render's free plan it sleeps when idle and takes about a minute to start.
 * Any reply counts, even an error: the server is up and can explain the problem itself.
 */
export async function waitForServer(check: () => Promise<unknown>): Promise<void> {
  const giveUpAt = Date.now() + GIVE_UP_MS;
  for (;;) {
    if (!navigator.onLine) throw new NetworkError();
    try {
      await check();
      return;
    } catch (error) {
      if (!(error instanceof NetworkError)) return;
      if (Date.now() + PAUSE_MS >= giveUpAt) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
}
