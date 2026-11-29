// Builds the data-2026-11-29 hypoexplorer-data release metadata: the pinned release's
// files.tsv and scrubbed.json with the reissued evidence-codex-2026-11-21 part's rows and
// entries swapped in place. Nothing is uploaded.
//
//   pnpm exec tsx data/author-validation/release-2026-11-29/build_release_metadata.mts \
//     --release <folder> --part <folder> --out .tmp/<folder>
//
// --release holds the pinned release's files.tsv, scrubbed.json and sources.json;
// --part is the folder build_release_bundle.mts wrote (archive, files.tsv, scrubbed.json,
// part.json). The script stops unless the reissue keeps the part's file set, keeps every
// original's SHA-256 in scrubbed.json and leaves no signing parameter in the part's files
// or in the merged metadata.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { readTar } from '../../../scripts/lib/tarball.mjs';

const ROOT = resolve(import.meta.dirname, '../../..');
const PART = 'evidence-codex-2026-11-21';
const arg = (name: string) => {
  const at = process.argv.indexOf(name);
  if (at < 0 || !process.argv[at + 1]) throw new Error(`${name} <folder> is required`);
  return resolve(process.argv[at + 1]);
};
const RELEASE = arg('--release');
const STAGED = arg('--part');
const OUT = arg('--out');
if (!relative(join(ROOT, '.tmp'), OUT) || relative(join(ROOT, '.tmp'), OUT).startsWith('..')) throw new Error('--out must be a folder under .tmp/');

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const lines = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\n*$/, '').split('\n');
type Scrub = { file: string; headBlobSha256: string; rules: Record<string, number> };

// A signing parameter with a value, in the query of a URL. Names inside code (a test for
// "X-Amz-Signature=" followed by a quote) carry no value and do not match.
const SIGNING = /[?&](?:X-Amz-[A-Za-z-]+|x-oss-[A-Za-z-]+|Signature|Expires|AWSAccessKeyId|OSSAccessKeyId|security-token|Key-Pair-Id|Policy)=[^\s"'&)\]]/;
const signed = (text: string) => text.split('\n').flatMap((line, i) => (SIGNING.test(line) ? [i + 1] : []));

// files.tsv: swap the part's rows in place.
const [header, ...pinnedRows] = lines(join(RELEASE, 'files.tsv'));
const [partHeader, ...partRows] = lines(join(STAGED, 'files.tsv'));
if (header !== partHeader) throw new Error('files.tsv headers differ');
const reissued = new Map(partRows.map((row) => [row.split('\t')[0], row]));
const changed: string[] = [];
let kept = 0;
const rows = pinnedRows.map((row) => {
  const [path, part] = row.split('\t');
  if (part !== PART) return row;
  const next = reissued.get(path);
  if (!next) throw new Error(`${path}: in the pinned part, not in the reissue`);
  reissued.delete(path);
  if (next === row) kept++; else changed.push(path);
  return next;
});
if (reissued.size) throw new Error(`reissue adds files: ${[...reissued.keys()].join(', ')}`);

// scrubbed.json: the reissued part's entries replace the pinned ones for its files.
const pinnedScrubbed: Scrub[] = JSON.parse(readFileSync(join(RELEASE, 'scrubbed.json'), 'utf8'));
const partScrubbed = new Map((JSON.parse(readFileSync(join(STAGED, 'scrubbed.json'), 'utf8')) as Scrub[]).map((e) => [e.file, e]));
const partPaths = new Set(partRows.map((row) => row.split('\t')[0]));
const scrubbed = pinnedScrubbed.map((entry) => {
  if (!partPaths.has(entry.file)) return entry;
  const next = partScrubbed.get(entry.file);
  if (!next) throw new Error(`${entry.file}: scrubbed in the pinned part, not in the reissue`);
  if (next.headBlobSha256 !== entry.headBlobSha256) throw new Error(`${entry.file}: original SHA-256 differs`);
  partScrubbed.delete(entry.file);
  return next;
});
scrubbed.push(...partScrubbed.values());

// The archive must unpack to exactly the reissued files.tsv rows, with no signing parameter.
const archive = readFileSync(join(STAGED, `${PART}.tar.gz`));
const part = JSON.parse(readFileSync(join(STAGED, 'part.json'), 'utf8'));
if (part.sha256 !== sha256(archive)) throw new Error('part.json does not match the archive');
const pinned = new Map(partRows.map((row) => { const [path, , , digest] = row.split('\t'); return [path, digest]; }));
let count = 0;
const findings: string[] = [];
for (const { path, bytes } of readTar(gunzipSync(archive))) {
  if (pinned.get(path) !== sha256(bytes)) throw new Error(`${path}: not the file files.tsv lists`);
  count++;
  if (!bytes.includes(0)) for (const line of signed(bytes.toString('utf8'))) findings.push(`${path}:${line}`);
}
if (count !== partRows.length || count !== part.files) throw new Error(`archive holds ${count} files, files.tsv ${partRows.length}`);

mkdirSync(OUT, { recursive: true });
const filesTsv = `${[header, ...rows].join('\n')}\n`;
const scrubbedJson = `${JSON.stringify(scrubbed, null, 2)}\n`;
const sourcesJson = readFileSync(join(RELEASE, 'sources.json'), 'utf8');
for (const [name, text] of [['files.tsv', filesTsv], ['scrubbed.json', scrubbedJson], ['sources.json', sourcesJson]]) {
  for (const line of signed(text)) findings.push(`${name}:${line}`);
}
if (findings.length) throw new Error(`signing parameters remain:\n${findings.join('\n')}`);

writeFileSync(join(OUT, 'files.tsv'), filesTsv);
writeFileSync(join(OUT, 'scrubbed.json'), scrubbedJson);
writeFileSync(join(OUT, `${PART}.tar.gz`), archive);
writeFileSync(join(OUT, 'part.json'), `${JSON.stringify(part, null, 2)}\n`);
console.log(`${PART}: ${count} files, ${changed.length} changed, ${kept} unchanged`);
for (const path of changed) console.log(`  changed ${path}`);
console.log(`files.tsv ${rows.length} rows, sha256 ${sha256(Buffer.from(filesTsv))}`);
console.log(`scrubbed.json ${scrubbed.length} entries, sha256 ${sha256(Buffer.from(scrubbedJson))}`);
console.log('no signing parameter in the part, files.tsv, scrubbed.json or sources.json');
