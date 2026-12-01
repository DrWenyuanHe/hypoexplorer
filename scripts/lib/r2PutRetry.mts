// Retry and error reporting for the uploader's per-object `wrangler r2 object
// put`. A payload PUT writes the same verified bytes to an immutable key, so
// repeating it is safe; the publication re-list in r2Incremental.mts still
// decides whether the release is complete. Mutable pointers are never retried
// here: r2Incremental checks for a concurrent publisher immediately before each
// pointer PUT, and a delayed retry would skip that check and could overwrite a
// newer release. A failed pointer is left for a fresh run to reconcile. Without retries, transient CLI failures (exit 1, or a
// Windows process crash such as 0xC0000409) left hundreds of objects for a
// second run, and with stderr discarded nobody could see why.

export interface PutRetryOptions {
  /** Total tries, including the first. */
  attempts: number;
  /** Wait before try number `attempt` (2, 3, ...). */
  delayMs: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (attempt: number, error: unknown) => void;
}

export async function withPutRetries<T>(put: () => Promise<T>, options: PutRetryOptions): Promise<T> {
  if (!Number.isInteger(options.attempts) || options.attempts < 1) throw new Error('PUT attempts must be a positive integer.');
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt++) {
    try {
      return await put();
    } catch (error) {
      if (attempt >= options.attempts) throw error;
      options.onRetry?.(attempt + 1, error);
      await sleep(options.delayMs(attempt + 1));
    }
  }
}

export class PutNotAttemptedError extends Error {
  constructor(readonly key: string, readonly afterFailures: number) {
    super(`not attempted: ${afterFailures} objects in a row failed every try`);
    this.name = 'PutNotAttemptedError';
  }
}

/**
 * Wraps a payload PUT with retries and a breaker. After `stopAfter` objects in a
 * row have failed every try (a permanent fault such as a token without R2 write
 * permission, which exit codes cannot tell from a transient one), later objects
 * fail at once with PutNotAttemptedError instead of each spending its retries.
 * Transient failures do not trip it: on 2026-11-29 12% of first tries failed,
 * so eight objects in a row failing three tries each is not a transient pattern.
 */
export function retryingPut<T>(
  put: (object: T) => Promise<void>,
  options: Omit<PutRetryOptions, 'onRetry'> & {
    stopAfter: number;
    onRetry?: (object: T, attempt: number, error: unknown) => void;
    describe?: (object: T) => string;
  },
): { put: (object: T) => Promise<void>; stopped: () => boolean } {
  if (!Number.isInteger(options.stopAfter) || options.stopAfter < 1) throw new Error('stopAfter must be a positive integer.');
  let consecutive = 0;
  // Latched: once tripped it stays tripped for the run, even if a PUT that was
  // already in flight succeeds afterwards (that would otherwise reopen it and
  // leave holes in the batch).
  let tripped = false;
  const stopped = () => tripped;
  const guarded = async (object: T) => {
    if (tripped) throw new PutNotAttemptedError(options.describe?.(object) ?? String(object), options.stopAfter);
    try {
      await withPutRetries(() => put(object), { ...options, onRetry: (attempt, error) => options.onRetry?.(object, attempt, error) });
    } catch (error) {
      consecutive++;
      if (consecutive >= options.stopAfter) tripped = true;
      throw error;
    }
    consecutive = 0;
  };
  return { put: guarded, stopped };
}

/** 2 s before the second try, 8 s before the third, then 30 s. */
export const putRetryDelayMs = (attempt: number): number => [2_000, 8_000][attempt - 2] ?? 30_000;

/** R2_PUT_ATTEMPTS, default 3; anything but a positive integer is refused. */
export function putAttemptsFromEnv(value: string | undefined): number {
  const attempts = Number(value ?? 3);
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error('R2_PUT_ATTEMPTS must be a positive integer.');
  return attempts;
}

// Token-shaped runs: Cloudflare API tokens and OAuth tokens are long runs of
// these characters. Object keys never contain a run this long.
const TOKEN_LIKE = /[A-Za-z0-9_\-.]{40,}/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes from CLI output.
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

/**
 * A short, printable reason from a failed wrangler run's stderr: the last error
 * line (or the last non-empty line), at most 240 characters, with the known
 * secrets and anything token-shaped removed. Never print raw child buffers.
 */
export function wranglerFailureDetail(stderr: string, secrets: readonly string[] = []): string {
  // URLs first, before secret substitution can insert brackets into them: drop
  // userinfo (user:password@) and everything from '?' to the end of the URL,
  // which can carry short credentials the token pattern below would miss. Only
  // scheme://… text counts as a URL, so a Windows path such as \\?\C:\… keeps its path.
  let text = stderr.replace(ANSI, '').replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^\s"'<>]*)/gi, (_match, scheme: string, rest: string) => {
    const query = rest.indexOf('?');
    const withoutQuery = query === -1 ? rest : `${rest.slice(0, query)}?[redacted]`;
    return scheme + withoutQuery.replace(/^[^/?#@]*@/, '[redacted]@');
  });
  for (const secret of secrets) if (secret && secret.length >= 8) text = text.split(secret).join('[redacted]');
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const line = [...lines].reverse().find((entry) => /error|failed|denied|timed? ?out|ECONN|EAI_AGAIN|status/i.test(entry)) ?? lines.at(-1) ?? '';
  const clean = line.replace(TOKEN_LIKE, '[redacted]').replace(/^[^A-Za-z0-9[]+/, '');
  return clean.length > 240 ? `${clean.slice(0, 237)}...` : clean;
}
