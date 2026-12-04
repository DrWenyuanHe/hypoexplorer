// Check that every file has exactly one owner in the repository split manifest.
//
//   pnpm run check:split               # tracked files plus new files git does not ignore
//   pnpm run check:split --list data   # also print the files one owner gets
//
// Fails when a file has no owner, when two equally specific entries give a file different owners,
// or when an entry owns no file (a stale or mistyped line). Rules: scripts/split/manifest.txt.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFiles, OWNERS, type Owner, parseManifest } from './manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MANIFEST = 'scripts/split/manifest.txt';
const args = process.argv.slice(2);
const listAt = args.indexOf('--list');
const listOwner = listAt >= 0 ? args[listAt + 1] : undefined;
if (listAt >= 0 && !(OWNERS as readonly string[]).includes(listOwner ?? '')) {
  console.error(`--list needs one of: ${OWNERS.join(', ')}`);
  process.exit(2);
}

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  cwd: ROOT,
  maxBuffer: 256 * 1024 * 1024,
  windowsHide: true,
})
  .toString('utf8')
  .split('\0')
  .filter(Boolean);

const { entries, errors } = parseManifest(readFileSync(path.join(ROOT, MANIFEST), 'utf8'));
const report = checkFiles(files, entries);

const failures: string[] = [
  ...errors.map((e) => `${MANIFEST}:${e.line}: ${e.detail}`),
  ...report.unowned.map((f) => `unowned ${f}: add an entry to ${MANIFEST}`),
  ...report.conflicts.map(
    (c) => `conflict ${c.file}: ${c.entries.map((e) => `${e.owner} ${e.pattern} (line ${e.line})`).join(' vs ')}`,
  ),
  ...report.unused.map((e) => `${MANIFEST}:${e.line}: "${e.owner} ${e.pattern}" owns no file; remove or fix it`),
];

for (const line of failures) console.log(`[fail] ${line}`);
if (listOwner) for (const f of report.owners[listOwner as Owner]) console.log(f);
const counts = OWNERS.map((o) => `${o} ${report.owners[o].length}`).join(', ');
console.log(`split manifest: ${files.length} file(s), ${entries.length} entries; ${counts}; ${failures.length} failure(s)`);
if (failures.length) process.exit(1);
