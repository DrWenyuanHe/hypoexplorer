import { describe, expect, it } from 'vitest';
import {
  PutNotAttemptedError, putAttemptsFromEnv, putRetryDelayMs, retryingPut, withPutRetries, wranglerFailureDetail,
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

  it('removes URL userinfo and query strings', () => {
    const user = ['ops', 'pw9'].join(':');
    const ticket = ['t', 'k', '7'].join('');
    const detail = wranglerFailureDetail(`ERROR fetch failed: https://${user}@api.example.test/client/v4/accounts?ticket=${ticket}&x=1 (status 400)`);
    expect(detail).not.toContain('pw9');
    expect(detail).not.toContain(ticket);
    expect(detail).toBe('ERROR fetch failed: https://[redacted]@api.example.test/client/v4/accounts?[redacted] (status 400)');
    expect(wranglerFailureDetail('Error: Did you mean this? Try again.')).toBe('Error: Did you mean this? Try again.');
  });

  it('redacts the whole query even with brackets or a known secret inside it', () => {
    const ticket = ['t', 'k', '7'].join('');
    const known = ['abcd', '1234', 'value'].join('-');
    const withParen = wranglerFailureDetail(`ERROR GET https://api.example.test/x?filter=(map)&ticket=${ticket} failed`);
    expect(withParen).not.toContain(ticket);
    expect(withParen).toBe('ERROR GET https://api.example.test/x?[redacted] failed');
    const withSecret = wranglerFailureDetail(`ERROR GET https://api.example.test/x?a=${known}&ticket=${ticket} failed`, [known]);
    expect(withSecret).not.toContain(ticket);
    expect(withSecret).not.toContain(known);
  });

  it('keeps Windows paths, which are not URLs', () => {
    expect(wranglerFailureDetail('ERROR EACCES: open \\\\?\\C:\\deploy\\staging\\item.bin'))
      .toBe('ERROR EACCES: open \\\\?\\C:\\deploy\\staging\\item.bin');
  });
});

describe('retrying payload PUT with a breaker', () => {
  const fast = { attempts: 3, delayMs: () => 0, sleep: async () => {} };

  it('stops launching PUTs after enough objects in a row fail every try', async () => {
    const tried: string[] = [];
    const { put, stopped } = retryingPut(async (key: string) => { tried.push(key); throw new Error('403'); }, { ...fast, stopAfter: 2 });
    await expect(put('a')).rejects.toThrow('403');
    expect(stopped()).toBe(false);
    await expect(put('b')).rejects.toThrow('403');
    expect(stopped()).toBe(true);
    await expect(put('c')).rejects.toBeInstanceOf(PutNotAttemptedError);
    expect(tried).toEqual(['a', 'a', 'a', 'b', 'b', 'b']);
  });

  it('stays stopped when a PUT already in flight succeeds afterwards', async () => {
    let release!: () => void;
    const held = new Promise<void>((done) => { release = done; });
    const sent: string[] = [];
    const { put, stopped } = retryingPut(async (key: string) => {
      sent.push(key);
      if (key === 'slow') return held;
      throw new Error('403');
    }, { ...fast, stopAfter: 2 });
    const slow = put('slow');
    await put('a').catch(() => {});
    await put('b').catch(() => {});
    expect(stopped()).toBe(true);
    release();
    await slow;
    expect(stopped()).toBe(true);
    await expect(put('c')).rejects.toBeInstanceOf(PutNotAttemptedError);
    expect(sent).not.toContain('c');
  });

  it('resets the count after a success, so scattered failures never trip it', async () => {
    const outcomes = new Map([['a', false], ['b', true], ['c', false], ['d', true]]);
    const { put, stopped } = retryingPut(async (key: string) => { if (!outcomes.get(key)) throw new Error('exit 1'); }, { ...fast, stopAfter: 2 });
    for (const key of outcomes.keys()) await put(key).catch(() => {});
    expect(stopped()).toBe(false);
  });

  it('passes the object to onRetry and succeeds after a transient failure', async () => {
    const seen: string[] = [];
    let first = true;
    const { put } = retryingPut(async () => { if (first) { first = false; throw new Error('exit 3221226505'); } }, {
      ...fast, stopAfter: 8, onRetry: (key: string, attempt) => seen.push(`${key}@${attempt}`),
    });
    await put('genes-0001.bin.gz');
    expect(seen).toEqual(['genes-0001.bin.gz@2']);
  });
});
