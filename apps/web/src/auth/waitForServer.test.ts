import { ApiError, NetworkError } from '@visitor/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForServer } from './waitForServer';

describe('waitForServer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps checking until the server answers', async () => {
    let checks = 0;
    const waiting = waitForServer(async () => {
      checks += 1;
      if (checks < 4) throw new NetworkError();
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(waiting).resolves.toBeUndefined();
    expect(checks).toBe(4);
  });

  it('an error reply still means the server is up', async () => {
    const check = async () => {
      throw new ApiError(503, 'INTERNAL', 'Database is down.', {});
    };
    await expect(waitForServer(check)).resolves.toBeUndefined();
  });

  it('gives up with a connection error after 90 seconds', async () => {
    const outcome = waitForServer(async () => {
      throw new NetworkError();
    }).catch((e: unknown) => e);
    let settled = false;
    void outcome.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(80_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await outcome).toBeInstanceOf(NetworkError);
  });

  it('does not wait when the device is offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const check = vi.fn(async () => undefined);
    await expect(waitForServer(check)).rejects.toBeInstanceOf(NetworkError);
    expect(check).not.toHaveBeenCalled();
  });
});
