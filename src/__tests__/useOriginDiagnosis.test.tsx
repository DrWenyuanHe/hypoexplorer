import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { _resetOriginHealth } from '../data/originHealth';
import { useOriginDiagnosis } from '../data/useOriginDiagnosis';

// The reason under a load error follows the connection while the error is up.

vi.mock('../data/bundleBase', () => ({
  BUNDLE_BASE: 'https://data.example.test',
  BUNDLE_BASE_IS_CORS_ENABLED: false,
}));

const realFetch = globalThis.fetch;
const probe = vi.fn();
const online = vi.spyOn(navigator, 'onLine', 'get');

/** The connection changes: the browser's flag first, then its event. */
const network = (up: boolean) => act(async () => {
  online.mockReturnValue(up);
  window.dispatchEvent(new Event(up ? 'online' : 'offline'));
});

beforeEach(() => {
  _resetOriginHealth();
  vi.useFakeTimers();
  online.mockReturnValue(true);
  probe.mockReset().mockResolvedValue(new Response(null));
  globalThis.fetch = probe;
});
afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = realFetch;
});

describe('useOriginDiagnosis', () => {
  it('asks again when the connection is lost or comes back while the error is up', async () => {
    online.mockReturnValue(false);
    const { result } = renderHook(() => useOriginDiagnosis(true));
    await act(async () => {});
    expect(result.current?.status).toBe('offline');
    expect(probe).not.toHaveBeenCalled();

    await network(true);
    expect(result.current?.status).toBe('origin-reachable');
    expect(probe).toHaveBeenCalledTimes(1);

    await network(false);
    expect(result.current?.status).toBe('offline');
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('looks once more when a connection that just came back refuses the first request', async () => {
    online.mockReturnValue(false);
    const { result } = renderHook(() => useOriginDiagnosis(true));
    await act(async () => {});
    probe.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await network(true);
    expect(result.current?.status).toBe('origin-unreachable');
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(result.current?.status).toBe('origin-reachable');
    // One second look, not a poll.
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('sends nothing while no error is up, and stops listening when it goes', async () => {
    const { rerender, result } = renderHook(({ active }) => useOriginDiagnosis(active), { initialProps: { active: false } });
    await network(false);
    await network(true);
    expect(probe).not.toHaveBeenCalled();

    rerender({ active: true });
    await act(async () => {});
    expect(probe).toHaveBeenCalledTimes(1);
    rerender({ active: false });
    expect(result.current).toBeNull();
    await network(false);
    await network(true);
    expect(probe).toHaveBeenCalledTimes(1);
  });
});
