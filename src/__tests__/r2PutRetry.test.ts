import { describe, expect, it } from 'vitest';
import {
  putAttemptsFromEnv, putRetryDelayMs, withPutRetries, wranglerFailureDetail,
} from '../../scripts/lib/r2PutRetry.mjs';

describe('R2 object PUT retries', () => {
  it('returns after a transient failure, waiting between tries', async () => {
    const waits: number[] = [];
    const retries: number[] = [];
    let calls = 0;
    const value = await withPutRetries(async () => {
      calls++;
      if (calls < 3) throw new Error(`exit ${calls}`);
      return 'ok';
    }, {
      attempts: 3, delayMs: putRetryDelayMs,
      sleep: async (ms) => { waits.push(ms); },
      onRetry: (attempt) => retries.push(attempt),
    });
    expect(value).toBe('ok');
    expect(calls).toBe(3);
    expect(retries).toEqual([2, 3]);
    expect(waits).toEqual([2_000, 8_000]);
  });

  it('throws the last error once the tries are used up', async () => {
    let calls = 0;
    await expect(withPutRetries(async () => { calls++; throw new Error(`exit ${calls}`); }, {
      attempts: 3, delayMs: () => 0, sleep: async () => {},
    })).rejects.toThrow('exit 3');
    expect(calls).toBe(3);
  });

  it('makes a single try when attempts is 1', async () => {
    let calls = 0;
    await expect(withPutRetries(async () => { calls++; throw new Error('no'); }, {
      attempts: 1, delayMs: () => 0, sleep: async () => { throw new Error('should not wait'); },
    })).rejects.toThrow('no');
    expect(calls).toBe(1);
  });

  it('reads R2_PUT_ATTEMPTS strictly', () => {
    expect(putAttemptsFromEnv(undefined)).toBe(3);
    expect(putAttemptsFromEnv('5')).toBe(5);
    for (const bad of ['0', '-1', '2.5', 'many', '']) expect(() => putAttemptsFromEnv(bad)).toThrow('R2_PUT_ATTEMPTS');
    expect(putRetryDelayMs(4)).toBe(30_000);
  });
});

describe('wrangler failure detail', () => {
  it('keeps the last error line without colour codes', () => {
    const stderr = '\u001b[33m▲ [WARNING]\u001b[0m update available\n\n\u001b[31m✘ [ERROR]\u001b[0m A request to the Cloudflare API failed. Internal authentication error [code: 10500]\n\nIf you think this is a bug...\n';
    expect(wranglerFailureDetail(stderr)).toBe('[ERROR] A request to the Cloudflare API failed. Internal authentication error [code: 10500]');
  });

  it('falls back to the last line and caps the length', () => {
    expect(wranglerFailureDetail('first\nsecond line\n')).toBe('second line');
    expect(wranglerFailureDetail('')).toBe('');
    expect(wranglerFailureDetail(`error ${'x '.repeat(200)}`).length).toBe(240);
  });

  it('removes known secrets and token-shaped runs', () => {
    const known = ['abcd', '1234', 'value'].join('-');
    const token = 'Z'.repeat(20) + '_-'.repeat(15);
    const detail = wranglerFailureDetail(`ERROR auth with ${known} and Bearer ${token} for visium/x/genes-0001.bin.gz`, [known]);
    expect(detail).not.toContain(known);
    expect(detail).not.toContain(token);
    expect(detail).toContain('visium/x/genes-0001.bin.gz');
  });
});
