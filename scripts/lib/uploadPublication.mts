import { ATLAS_RELEASE_IDS } from '../../src/data/dataOriginLayout';

/**
 * Every flag upload:bundles takes. Anything else stops the run before any work: an
 * unknown flag would otherwise be ignored, and a mistyped --<id>-only would fall
 * through to a full upload.
 */
export const UPLOAD_FLAGS: readonly string[] = [
  '--dry-run', '--remote-dry-run', '--replace-in-place', '--no-purge', '--expression-only', '--query-only', '--allow-reduced-bundles',
  '--visium-only', '--skip-index-check', ...ATLAS_RELEASE_IDS.map((id) => `--${id}-only`),
];
/** The flags that take the next argument as their value. */
const UPLOAD_VALUE_FLAGS: readonly string[] = ['--only', '--env-file'];

/** The first argument upload:bundles does not know, or null when it knows them all. */
export function unknownUploadArgument(argv: readonly string[]): string | null {
  for (let index = 0; index < argv.length; index++) {
    if (UPLOAD_VALUE_FLAGS.includes(argv[index])) index++;
    else if (!UPLOAD_FLAGS.includes(argv[index])) return argv[index];
  }
  return null;
}

/** A mutable pointer can name a release only after all its objects are available. */
export async function uploadWithPublicationBarrier<T>(
  objects: readonly T[],
  pointers: readonly T[],
  options: {
    concurrency: number;
    upload: (object: T) => Promise<void>;
    onSettled?: (object: T, error?: unknown) => void;
  },
): Promise<{
  failures: Array<{ object: T; error: unknown }>;
  skippedPointers: readonly T[];
}> {
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1) {
    throw new Error('Upload concurrency must be a positive integer.');
  }
  const failures: Array<{ object: T; error: unknown }> = [];
  let cursor = 0;
  async function upload(object: T): Promise<void> {
    try {
      await options.upload(object);
    } catch (error) {
      failures.push({ object, error });
      options.onSettled?.(object, error);
      return;
    }
    options.onSettled?.(object);
  }
  async function worker(): Promise<void> {
    while (cursor < objects.length) await upload(objects[cursor++]);
  }
  await Promise.all(Array.from({ length: Math.min(options.concurrency, objects.length) }, worker));
  if (failures.length) return { failures, skippedPointers: pointers };

  // This is a completion barrier, not merely a last place in the work queue.
  for (let index = 0; index < pointers.length; index++) {
    await upload(pointers[index]);
    if (failures.length) return { failures, skippedPointers: pointers.slice(index + 1) };
  }
  return { failures, skippedPointers: [] };
}
