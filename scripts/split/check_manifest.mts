// Check that every file has exactly one owner in the repository split manifest, and that no import
// crosses an owner boundary the split would break.
//
//   pnpm run check:split               # tracked files plus new files git does not ignore
//   pnpm run check:split --list data   # also print the files one owner gets
//   pnpm run check:split --list seed   # the explorer files the cut also copies into analysis
//   pnpm run check:split --list cut    # every path the analysis cut keeps: analysis, contract, seed
//
// Fails when a file has no owner, when two equally specific entries give a file different owners,
// when a file belongs to hypoexplorer-analysis (it moved there and came back), when an entry of
// another owner owns no file (a stale or mistyped line), when a seed line matches no file or a file
// the explorer does not own, or when a file imports one that its side will not have after the split
// (MAY_IMPORT and seeds in imports.mts). Rules: scripts/split/manifest.txt.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crossings, importsOf, SOURCE } from './imports.mjs';
import { checkFiles, checkSeeds, OWNERS, type Owner, parseManifest, resolveOwner } from './manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MANIFEST = 'scripts/split/manifest.txt';
const args = process.argv.slice(2);
const listAt = args.indexOf('--list');
const listOwner = listAt >= 0 ? args[listAt + 1] : undefined;
const LISTS = [...OWNERS, 'seed', 'cut'];
if (listAt >= 0 && !LISTS.includes(listOwner ?? '')) {
  console.error(`--list needs one of: ${LISTS.join(', ')}`);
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

const { entries, seeds, errors } = parseManifest(readFileSync(path.join(ROOT, MANIFEST), 'utf8'));
const report = checkFiles(files, entries);
const seedReport = checkSeeds(files, entries, seeds);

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
const crossed = crossings(edges, ownerOf, new Set(seedReport.seeded));

const failures: string[] = [
  ...errors.map((e) => `${MANIFEST}:${e.line}: ${e.detail}`),
  ...report.unowned.map((f) => `unowned ${f}: add an entry to ${MANIFEST}`),
  ...report.conflicts.map(
    (c) => `conflict ${c.file}: ${c.entries.map((e) => `${e.owner} ${e.pattern} (line ${e.line})`).join(' vs ')}`,
  ),
  ...report.owners.analysis.map(
    (f) => `moved ${f}: it belongs in hypoexplorer-analysis; delete it here, or give it an exact entry in ${MANIFEST} if this repository needs it too`,
  ),
  ...report.unused.map((e) => `${MANIFEST}:${e.line}: "${e.owner} ${e.pattern}" owns no file; remove or fix it`),
  ...seedReport.unused.map((s) => `${MANIFEST}:${s.line}: "seed ${s.pattern}" seeds no file; remove or fix it`),
  ...seedReport.misowned.map(
    (m) => `${MANIFEST}:${m.seed.line}: seed ${m.file} is owned by ${m.owner ?? 'nobody'}; seed only explorer files`,
  ),
  ...crossed.map(
    (c) => `import ${c.fromOwner === 'seed' ? 'seed (analysis copy)' : c.fromOwner} -> ${c.toOwner}: ${c.from} imports ${c.to}`,
  ),
];

const say = listOwner ? console.error : console.log;
for (const line of failures) say(`[fail] ${line}`);
const listed =
  listOwner === 'seed'
    ? seedReport.seeded
    : listOwner === 'cut'
      ? [...report.owners.analysis, ...report.owners.contract, ...seedReport.seeded].sort()
      : listOwner
        ? report.owners[listOwner as Owner]
        : [];
for (const f of listed) console.log(f);
const counts = OWNERS.map((o) => `${o} ${report.owners[o].length}`).join(', ');
// The summary goes to stderr when listing, so `--list cut > paths.txt` is a clean filter-repo path file.
say(
  `split manifest: ${files.length} file(s), ${entries.length} entries, ${seeds.length} seed(s); ${counts}; ${seedReport.seeded.length} seeded into analysis; ${edges.length} source file(s) scanned, ${crossed.length} crossing import(s); ${failures.length} failure(s)`,
);
if (failures.length) process.exit(1);
