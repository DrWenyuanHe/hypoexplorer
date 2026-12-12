import { describe, expect, it } from 'vitest';
import { UPLOAD_FLAGS, unknownUploadArgument, uploadWithPublicationBarrier } from '../../scripts/lib/uploadPublication.mjs';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('R2 upload publication barrier', () => {
  it('waits for every active object before publishing the pointer', async () => {
    const slow = deferred();
    const fastFinished = deferred();
    const completed: string[] = [];
    const pending = uploadWithPublicationBarrier(['slow-shard', 'fast-shard'], ['tracks.js'], {
      concurrency: 2,
      upload: async (object) => {
        if (object === 'slow-shard') await slow.promise;
        completed.push(object);
        if (object === 'fast-shard') fastFinished.resolve();
      },
    });
    await fastFinished.promise;
    expect(completed).toEqual(['fast-shard']);
    slow.resolve();
    expect(await pending).toEqual({ failures: [], skippedPointers: [] });
    expect(completed).toEqual(['fast-shard', 'slow-shard', 'tracks.js']);
  });

  it('suppresses publication after an object fails while draining active uploads', async () => {
    const slow = deferred();
    const failed = deferred();
    const completed: string[] = [];
    const error = new Error('Shard upload failed after retry');
    const pending = uploadWithPublicationBarrier(['bad-shard', 'slow-shard', 'last-shard'], ['tracks.js'], {
      concurrency: 2,
      upload: async (object) => {
        if (object === 'bad-shard') { failed.resolve(); throw error; }
        if (object === 'slow-shard') await slow.promise;
        completed.push(object);
      },
    });
    await failed.promise;
    slow.resolve();
    expect(await pending).toEqual({
      failures: [{ object: 'bad-shard', error }],
      skippedPointers: ['tracks.js'],
    });
    expect(completed.sort()).toEqual(['last-shard', 'slow-shard']);
  });

  it('reports a pointer failure and supports dataset-only uploads', async () => {
    const error = new Error('Pointer write failed');
    expect(await uploadWithPublicationBarrier([], ['tracks.js'], {
      concurrency: 2,
      upload: async () => { throw error; },
    })).toEqual({ failures: [{ object: 'tracks.js', error }], skippedPointers: [] });
    const completed: string[] = [];
    expect(await uploadWithPublicationBarrier(['track.js'], [], {
      concurrency: 2,
      upload: async (object) => { completed.push(object); },
    })).toEqual({ failures: [], skippedPointers: [] });
    expect(completed).toEqual(['track.js']);
  });

  it('rejects invalid concurrency before any publication can happen', async () => {
    for (const concurrency of [0, -1, Number.NaN, 1.5]) {
      await expect(uploadWithPublicationBarrier([], ['tracks.js'], {
        concurrency,
        upload: async () => { throw new Error('Must not upload'); },
      })).rejects.toThrow('positive integer');
    }
  });
});

describe('upload:bundles arguments', () => {
  it('knows every flag the uploader reads, each atlas release\'s --<id>-only among them', () => {
    expect(UPLOAD_FLAGS).toEqual(expect.arrayContaining(['--hypomap-only', '--hypomap-human-only', '--macaque-atlas-only', '--visium-only']));
    expect(unknownUploadArgument([])).toBeNull();
    expect(unknownUploadArgument(['--macaque-atlas-only', '--remote-dry-run', '--env-file', '.env.local'])).toBeNull();
    expect(unknownUploadArgument(['--only', 'macaque_snrna', '--dry-run', '--no-purge', '--skip-index-check'])).toBeNull();
    expect(unknownUploadArgument(['--query-only', '--allow-reduced-bundles'])).toBeNull();
  });

  it('names a mistyped atlas flag, which would otherwise fall through to a full upload', () => {
    for (const typo of ['--macaque-only', '--human-only', '--hypomap-humans-only', '--hypomap']) {
      expect(unknownUploadArgument(['--remote-dry-run', typo])).toBe(typo);
    }
    // A literal `--` (pnpm passes it through) and a stray value are refused too.
    expect(unknownUploadArgument(['--', '--hypomap-only'])).toBe('--');
    expect(unknownUploadArgument(['--hypomap-only', 'extra'])).toBe('extra');
    // A value flag's value is never read as a flag.
    expect(unknownUploadArgument(['--env-file', '--weird-name'])).toBeNull();
  });
});
