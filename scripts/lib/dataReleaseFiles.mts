// The pinned data release's file index, kept by fetch:data for later checks.
//
// data-release.json pins files.tsv by SHA-256, and fetch:data verifies every
// restored file against it. fetch:data keeps a copy in this clone's git
// directory, outside the working tree, so checks can tell which on-disk files
// are the released ones without going back to the network. A copy whose hash
// is not the pinned one, as after a later pin change, is refused.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Where fetch:data keeps files.tsv, relative to the git directory (`git rev-parse --git-path`). */
export const RELEASE_FILES_COPY = 'fetch-data/files.tsv';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The absolute path of the kept files.tsv in the checkout at `root`. */
export function releaseFilesCopyPath(root: string): string {
  const at = execFileSync('git', ['rev-parse', '--git-path', RELEASE_FILES_COPY], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  return path.isAbsolute(at) ? at : path.join(root, at);
}

/** files.tsv rows as path -> SHA-256. */
export function parseReleaseFiles(bytes: Buffer): Map<string, string> {
  const lines = bytes.toString('utf8').trim().split('\n');
  const header = lines.shift()?.split('\t') ?? [];
  const file = header.indexOf('path'), digest = header.indexOf('sha256');
  if (file < 0 || digest < 0) throw new Error('files.tsv has no path and sha256 columns');
  return new Map(lines.map((line) => {
    const cells = line.split('\t');
    return [cells[file], cells[digest]] as const;
  }));
}

/**
 * The files of the release data-release.json pins, or null when fetch:data has
 * not kept its index in this checkout. Throws when the kept copy is not the pinned one.
 */
export function readPinnedReleaseFiles(root: string): { tag: string; files: Map<string, string> } | null {
  const pin = JSON.parse(readFileSync(path.join(root, 'data-release.json'), 'utf8')) as { tag: string; files: { sha256: string } };
  const copy = releaseFilesCopyPath(root);
  if (!existsSync(copy)) return null;
  const bytes = readFileSync(copy);
  if (sha256(bytes) !== pin.files.sha256) {
    throw new Error(`${copy} is not the files.tsv data-release.json pins (${pin.tag}); run pnpm run fetch:data again`);
  }
  return { tag: pin.tag, files: parseReleaseFiles(bytes) };
}
