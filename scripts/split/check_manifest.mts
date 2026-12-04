// Check that every file has exactly one owner in the repository split manifest, and that no import
// crosses an owner boundary the split would break.
//
//   pnpm run check:split               # tracked files plus new files git does not ignore
//   pnpm run check:split --list data   # also print the files one owner gets
//
// Fails when a file has no owner, when two equally specific entries give a file different owners,
// when an entry owns no file (a stale or mistyped line), or when a file imports one that its side
// will not have after the split (MAY_IMPORT in imports.mts). Rules: scripts/split/manifest.txt.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crossings, importsOf, SOURCE } from './imports.mjs';
import { checkFiles, OWNERS, type Owner, parseManifest, resolveOwner } from './manifest.mjs';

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

const fileSet = new Set(files);
const ownerOf = (file: string): Owner | null => {
  const r = resolveOwner(file, entries);
  return r.kind === 'owned' ? r.owner : null;
};
const edges: [string, string[]][] = [];
for (const file of files) {
  const at = path.join(ROOT, file);
  if (SOURCE.test(file) && existsSync(at)) edges.push([file, importsOf(file, readFileSync(at, 'utf8'), fileSet)]);
}
const crossed = crossings(edges, ownerOf);

const failures: string[] = [
  ...errors.map((e) => `${MANIFEST}:${e.line}: ${e.detail}`),
  ...report.unowned.map((f) => `unowned ${f}: add an entry to ${MANIFEST}`),
  ...report.conflicts.map(
    (c) => `conflict ${c.file}: ${c.entries.map((e) => `${e.owner} ${e.pattern} (line ${e.line})`).join(' vs ')}`,
  ),
  ...report.unused.map((e) => `${MANIFEST}:${e.line}: "${e.owner} ${e.pattern}" owns no file; remove or fix it`),
  ...crossed.map((c) => `import ${c.fromOwner} -> ${c.toOwner}: ${c.from} imports ${c.to}`),
];

for (const line of failures) console.log(`[fail] ${line}`);
if (listOwner) for (const f of report.owners[listOwner as Owner]) console.log(f);
const counts = OWNERS.map((o) => `${o} ${report.owners[o].length}`).join(', ');
console.log(
  `split manifest: ${files.length} file(s), ${entries.length} entries; ${counts}; ${edges.length} source file(s) scanned, ${crossed.length} crossing import(s); ${failures.length} failure(s)`,
);
if (failures.length) process.exit(1);
