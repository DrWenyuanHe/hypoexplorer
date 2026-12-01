// Retry and error reporting for the uploader's per-object `wrangler r2 object
// put`. A PUT writes the same verified bytes to the same key, so repeating it
// is safe; the publication re-list in r2Incremental.mts still decides whether
// the release is complete. Without retries, transient CLI failures (exit 1, or a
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
  let text = stderr.replace(ANSI, '');
  for (const secret of secrets) if (secret && secret.length >= 8) text = text.split(secret).join('[redacted]');
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const line = [...lines].reverse().find((entry) => /error|failed|denied|timed? ?out|ECONN|EAI_AGAIN|status/i.test(entry)) ?? lines.at(-1) ?? '';
  const clean = line.replace(TOKEN_LIKE, '[redacted]').replace(/^[^A-Za-z0-9[]+/, '');
  return clean.length > 240 ? `${clean.slice(0, 237)}...` : clean;
}
