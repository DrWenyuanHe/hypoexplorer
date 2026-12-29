// Give corrected data files a new address on the data host, so that no cache has
// to be purged (src/data/bundleRevisions.ts says why).
//
//   pnpm run revise:bundles <dataset id> [...]   # or qc, for the QC report PDFs
//
// Run it in the checkout that holds the new files in public/, commit
// src/data/bundleRevisions.json, then upload. The uploader names the directories
// that need this when an upload would replace a stored file. Then upload with
// `pnpm run upload:bundles --only <dataset id>` (or `--only qc`).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describeDirectory, missingFiles, REVISIONS_FILE } from '../lib/bundleRevisions.mjs';

const targets = process.argv.slice(2);
if (!targets.length || targets.some((target) => !/^[a-z0-9_]+$/i.test(target))) {
  console.error('Usage: pnpm run revise:bundles <dataset id> [...]   (or qc)');
  process.exit(2);
}
const table = JSON.parse(readFileSync(REVISIONS_FILE, 'utf8')) as Record<string, { revision: string; files: string[] }>;
for (const target of targets) {
  const directory = target === 'qc' ? 'qc' : `datasets/${target}`;
  const entry = describeDirectory(path.resolve('public'), directory);
  if (!entry) {
    console.error(`public/${directory}/ holds no file to publish.`);
    process.exit(1);
  }
  const missing = missingFiles(path.resolve('public'), directory);
  if (missing.length) {
    console.error(`${directory}: ${missing.length} file(s) the app needs are not in public/: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}`);
    console.error('The new address has to hold the whole directory. Nothing was written.');
    process.exit(1);
  }
  const previous = table[directory]?.revision;
  console.log(`${directory}: ${previous ?? 'plain address'} -> ${entry.revision}${previous === entry.revision ? ' (unchanged)' : ''}, ${entry.files.length} files`);
  table[directory] = entry;
}
writeFileSync(REVISIONS_FILE, `${JSON.stringify(Object.fromEntries(Object.entries(table).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`);
