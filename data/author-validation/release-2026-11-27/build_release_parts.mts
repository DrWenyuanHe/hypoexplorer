// Builds the data-2026-11-27 hypoexplorer-data release parts: the evidence folders of the
// 2026-11-15/16 turbo passes and of the 2026-11-24 Codex not-comparable review. Same rules as
// codex-2026-11-21/build_release_bundle.mts and the data repository's README: the passes' own
// scripts and records are redistributed (scrubbed of personal addresses, pre-signed URLs and
// machine paths); third-party inputs, tables derived from them and records that reproduce author
// table rows are listed in sources.json with their SHA-256 instead.
//
//   pnpm exec tsx data/author-validation/release-2026-11-27/build_release_parts.mts \
//     --release <dir with the pinned release's files.tsv, scrubbed.json, sources.json> \
//     [--classify <out.tsv>] [--out <staging dir under .tmp/>]
//
// Differences from the 2026-11-21 packer:
// - SOURCES.tsv columns are found by header name: the turbo passes wrote the path column as
//   file, path, local_path or local_file, and some put url first.
// - third-party.json lists files a pass kept without a usable SOURCES.tsv URL (other authors'
//   code, rebuilt downloads, archive members described in prose); they are listed, never shipped.
// - author-tables.json withholds pass records reviewed as reproducing author table rows, cells
//   or sample-sheet entries.
// - Inputs the pinned release already carries or lists at the same path and SHA-256 are not
//   repeated; a pinned path whose bytes differ stops the build.
// - Archive members and SOURCES.tsv receipts whose file was not retained carry a `note`.
// - <out>/merged holds the release metadata (pinned plus new), with signing queries stripped
//   from every URL, inherited ones included.
// All three review lists must exist. Nothing is uploaded.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { tarEnd, tarEntry } from '../../../scripts/lib/tarball.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '../../..');
const posix = (p: string) => p.replaceAll('\\', '/');
const rel = (p: string) => posix(relative(ROOT, p));
const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const RELEASE_ARG = arg('--release');
if (!RELEASE_ARG) throw new Error('--release <dir> is required (the pinned release files.tsv, scrubbed.json and sources.json)');
const RELEASE = resolve(RELEASE_ARG);
const OUT = resolve(ROOT, arg('--out') ?? '.tmp/release-2026-11-27/stage');
const CLASSIFY = arg('--classify');
// The build empties --out, so it must be a staging folder under .tmp/ that is apart from the inputs.
const inside = (a: string, b: string) => { const r = relative(b, a); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };
if (!rel(OUT).startsWith('.tmp/') || inside(RELEASE, OUT) || inside(OUT, RELEASE)) {
  throw new Error(`--out must be a staging folder under .tmp/, apart from --release: ${OUT}`);
}

const PARTS = [
  { name: 'evidence-turbo-2026-11-15', pass: /^turbo-2026-11-1[56]-[a-z0-9]+$/, label: 'the 2026-11-15/16 turbo author-validation passes' },
  { name: 'evidence-codex-2026-11-24', pass: /^codex-2026-11-24$/, label: 'the 2026-11-24 Codex not-comparable review (GSE128537 and GSE314970, rebuilt 2026-11-27)' },
];

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

const base = join(ROOT, 'data/author-validation/continued-sources');
const passDirs = (re: RegExp) => readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory())
  .flatMap((acc) => readdirSync(join(base, acc.name), { withFileTypes: true })
    .filter((e) => e.isDirectory() && re.test(e.name)).map((e) => join(base, acc.name, e.name)));

// Recorded download URLs and receipt hashes, keyed by repository path, read by column name.
const PATH_COLS = ['path', 'file', 'local_path', 'local_file'];
type Receipt = { url: string; sourcesFile: string; sha256?: string; bytes?: number };
const recorded = new Map<string, Receipt>();
function readSources(dir: string) {
  const sourcesFile = join(dir, 'SOURCES.tsv');
  if (!existsSync(sourcesFile)) return;
  const [header, ...rows] = readFileSync(sourcesFile, 'utf8').split(/\r?\n/).filter(Boolean);
  const cols = header.split('\t').map((c) => c.trim().toLowerCase());
  const pi = cols.findIndex((c) => PATH_COLS.includes(c));
  const ui = cols.indexOf('url');
  const si = cols.indexOf('sha256');
  const bi = cols.indexOf('bytes');
  if (pi < 0 || ui < 0) throw new Error(`${rel(sourcesFile)}: no path or url column in ${header}`);
  for (const row of rows) {
    const cells = row.split('\t');
    const p = (cells[pi] ?? '').trim();
    if (!p || PLACEHOLDER.test(p)) continue;
    const pp = posix(p);
    const at = pp.indexOf('data/author-validation/');
    const full = at >= 0 ? resolve(ROOT, pp.slice(at)) : isAbsolute(p) ? resolve(p) : resolve(dir, p);
    const digest = si >= 0 ? (cells[si] ?? '').trim() : '';
    const size = bi >= 0 ? Number((cells[bi] ?? '').trim()) : NaN;
    recorded.set(rel(full), {
      url: (cells[ui] ?? '').trim(), sourcesFile: rel(sourcesFile),
      ...(/^[0-9a-f]{64}$/.test(digest) ? { sha256: digest } : {}),
      ...(Number.isInteger(size) && size > 0 ? { bytes: size } : {}),
    });
  }
}

const releaseFiles = readFileSync(join(RELEASE, 'files.tsv'), 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split('\t'));
const inRelease = new Set(releaseFiles.map((c) => c[3]));
const releasePaths = new Map(releaseFiles.map((c) => [c[0], c[3]] as const));
const listedSources = JSON.parse(readFileSync(join(RELEASE, 'sources.json'), 'utf8'));
const listedPaths = new Map<string, string>(listedSources.entries.map((e: { path: string; sha256: string }) => [e.path, e.sha256]));

const OWN_CODE = /\.(py|mts|ts|mjs|cjs|js|R|r|sh|ps1)$/;
const OWN_RECORD = /\.(json|md)$/;
const AUTO_HOSTS = /(^|\.)(ncbi\.nlm\.nih\.gov|nih\.gov|ebi\.ac\.uk|europepmc\.org|zenodo\.org|figshare\.com|githubusercontent\.com|github\.com|osf\.io|datadryad\.org|biorxiv\.org|medrxiv\.org|crossref\.org|doi\.org|cran\.r-project\.org|bioconductor\.org|ensembl\.org|ddbj\.nig\.ac\.jp|amazonaws\.com)$/;
const DYNAMIC_URL = /api\.crossref\.org|eutils\.ncbi|\/rest\/search|api\.github\.com|\/api\/|esummary|esearch|efetch|query=/i;
const REGENERATED = /_family\.soft(\.gz)?$|family\.soft(\.gz)?$|series_matrix/i;
const PREVIEW_KEY = /preview|excerpt|cells|(^|_)rows?($|_)|first_.*rows|head_rows|sample_rows|row_values|headers?$/i;
function holdsTablePreview(bytes: Buffer): boolean {
  let doc: unknown;
  try { doc = JSON.parse(bytes.toString('utf8')); } catch { return false; }
  const visit = (node: unknown, depth: number): boolean => {
    if (depth > 12 || !node || typeof node !== 'object') return false;
    for (const [key, value] of Object.entries(node)) {
      if (PREVIEW_KEY.test(key) && Array.isArray(value) && value.some((v) => Array.isArray(v) || (v && typeof v === 'object') || typeof v === 'string')) return true;
      if (visit(value, depth + 1)) return true;
    }
    return false;
  };
  return visit(doc, 0);
}

// The review lists are required: a missing list would silently ship what it withholds.
const readList = (file: string) => {
  if (!existsSync(join(here, file))) throw new Error(`missing review list ${file}`);
  return JSON.parse(readFileSync(join(here, file), 'utf8'));
};
// check_copied_text.py: records carrying 40 or more words of copied publication text.
const copiedText = new Set<string>(readList('copied-text.json').files.map((f: { path: string }) => f.path));
// Reviewed by hand: files that are not the passes' own work and have no usable SOURCES.tsv URL.
type ThirdParty = { path: string; url?: string; urls?: string[]; note?: string; reason: string };
const thirdPartyList = readList('third-party.json');
const thirdParty = new Map<string, ThirdParty>(thirdPartyList.files.map((f: ThirdParty) => [f.path, f]));
// Receipts whose URL alone does not reproduce the hash (a POST body, a byte range).
const receiptNotes = new Map<string, string>((thirdPartyList.receipts ?? []).map((r: { path: string; note: string }) => [r.path, r.note]));
// Reviewed by hand: pass records that reproduce author table rows, cells or sample-sheet entries.
const authorTables = new Map<string, string>(readList('author-tables.json').files
  .map((f: { path: string; reason: string }) => [f.path, f.reason]));

// An archive download; a #fragment (Europe PMC's supplementaryFiles#Table1.xlsx) names the member.
const ARCHIVE_URL = /(\.(zip|tar\.gz|tgz|tar)(\/content)?|\/supplementaryFiles)(#.*)?$/i;
// The archive itself, or the error or challenge page a server returned in its place.
const NOT_MEMBER = /\.(zip|tar\.gz|tgz|tar|html?|xml|json|txt)$/i;
const memberNote = (path: string, url: string) => (ARCHIVE_URL.test(url) && !NOT_MEMBER.test(path)
  ? 'extracted from the archive at the URL; the SHA-256 is that of the extracted file' : undefined);
// SOURCES.tsv rows that record a URL without keeping a file name a placeholder, not a path.
const PLACEHOLDER = /\(|\)|\bnot (retained|retrieved)\b|access_blocked|\s|^-+$/;

type Kind = 'evidence' | 'source' | 'derived' | 'release-copy' | 'listed';
type Entry = { part: string; path: string; bytes: number; sha256: string; kind: Kind; why: string; urls?: string[]; recordedIn?: string; note?: string };
const entries: Entry[] = [];
const passRoots: string[] = [];
for (const part of PARTS) {
  const dirs = passDirs(part.pass);
  passRoots.push(...dirs.map(rel));
  for (const dir of dirs) readSources(dir);
  for (const p of dirs.flatMap(walk).map(rel).sort()) {
    const bytes = readFileSync(join(ROOT, p));
    const digest = sha256(bytes);
    const rec = recorded.get(p);
    const tp = thirdParty.get(p);
    const recUrl = rec && /^https?:\/\//.test(rec.url) ? rec.url : undefined;
    const pinned = releasePaths.get(p) ?? listedPaths.get(p);
    if (pinned && pinned !== digest) throw new Error(`${p}: the pinned release has other bytes at this path (${pinned})`);
    let kind: Kind; let why: string; let urls: string[] | undefined; let note: string | undefined;
    if (releasePaths.has(p) || inRelease.has(digest)) { kind = 'release-copy'; why = 'pinned release carries these bytes'; }
    else if (listedPaths.has(p)) { kind = 'listed'; why = 'pinned sources.json lists it'; }
    else if (tp) { kind = 'source'; why = `third-party.json: ${tp.reason}`; urls = tp.urls ?? (tp.url ? [tp.url] : []); note = tp.note; }
    else if (recUrl) { kind = 'source'; why = `download in ${rec!.sourcesFile}`; urls = [recUrl]; note = memberNote(p, recUrl); }
    else if (authorTables.has(p)) { kind = 'derived'; why = `author-tables.json: ${authorTables.get(p)}`; }
    else if (copiedText.has(p)) { kind = 'derived'; why = 'copied-text.json'; }
    else if (p.endsWith('.json') && holdsTablePreview(bytes)) { kind = 'derived'; why = 'JSON holds table rows or cells'; }
    else if (p.endsWith('/SOURCES.tsv') || OWN_CODE.test(p) || OWN_RECORD.test(p)) { kind = 'evidence'; why = 'pass script or record'; }
    else { kind = 'derived'; why = 'table, figure or other derived file'; }
    entries.push({ part: part.name, path: p, bytes: bytes.length, sha256: digest, kind, why, urls, note, recordedIn: rec?.sourcesFile ?? (tp ? 'data/author-validation/release-2026-11-27/third-party.json' : undefined) });
  }
}
const known = new Set(entries.map((e) => e.path));
for (const [list, paths] of [['third-party.json', thirdParty.keys()], ['copied-text.json', copiedText], ['author-tables.json', authorTables.keys()]] as const) {
  for (const p of paths) if (!known.has(p)) throw new Error(`${list} names a missing file: ${p}`);
}
// SOURCES.tsv receipts (URL and SHA-256) inside these passes whose named file was not retained.
// Rows with a placeholder instead of a file name stay only in their shipped SOURCES.tsv.
const receipts = [...recorded].filter(([p, r]) => !known.has(p) && !listedPaths.has(p) && !releasePaths.has(p)
  && r.sha256 && /^https?:\/\//.test(r.url) && !PLACEHOLDER.test(p.split('/').pop()!) && passRoots.some((d) => p.startsWith(`${d}/`)));
for (const p of receiptNotes.keys()) if (!receipts.some(([q]) => q === p)) throw new Error(`third-party.json receipts names no imported receipt: ${p}`);

if (CLASSIFY) {
  writeFileSync(resolve(CLASSIFY), ['part\tkind\tbytes\tpath\twhy', ...entries.map((e) => `${e.part}\t${e.kind}\t${e.bytes}\t${e.path}\t${e.why}`)].join('\n') + '\n');
}

const SCRUB: [string, RegExp, string][] = [
  ['pre-signed URL query', /([?&])(X-Amz-[A-Za-z-]+|x-oss-[A-Za-z-]+|Signature|Expires|AWSAccessKeyId|OSSAccessKeyId|security-token|Key-Pair-Id|Policy|sig|se|sp|sv|st|sr)=[^\s"'&)\]]+/g, '$1'],
  ['email address', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email redacted>'],
  ['maintainer checkout path', /[A-Za-z]:[\\/]+(?:Github Projects|Monkey Brain)[\\/]+(?:hypoexplorer|MONKEYBRAIN)(?:-review)?|\/[a-z]\/(?:Github Projects|Monkey Brain)\/(?:hypoexplorer|MONKEYBRAIN)(?:-review)?/gi, '<checkout>'],
  ['Windows home path', /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"']+|\/[a-z]\/Users\/[^/\s"']+/gi, '<home>'],
  ['machine tool path', /[A-Za-z]:[\\/]+Program Files[\\/]+Git[\\/]+mingw64[\\/]+etc[\\/]+ssl[\\/]+certs[\\/]+ca-bundle\.crt/g, '<ca-bundle>'],
  ['machine tool path', /[A-Za-z]:[\\/]+Program Files[^"'\n]*?[\\/]([A-Za-z0-9_.-]+)\.(?:exe|com)\b/g, '$1'],
  ['machine scratch path', /[A-Za-z]:[\\/]+hypoexplorer-(?:audit-cache|restore-2026-11-27|codex-logs-2026-11-24)/gi, '<retained-cache>'],
];
const scrubbed: { file: string; headBlobSha256: string; rules: Record<string, number> }[] = [];
const scrubText = (path: string, bytes: Buffer): Buffer => {
  if (bytes.includes(0)) return bytes;
  let text = bytes.toString('utf8');
  const rules: Record<string, number> = {};
  for (const [label, re, replacement] of SCRUB) {
    const hits = text.match(re)?.length ?? 0;
    if (hits) { rules[label] = (rules[label] ?? 0) + hits; text = text.replace(re, replacement); }
  }
  if (!Object.keys(rules).length) return bytes;
  scrubbed.push({ file: path, headBlobSha256: sha256(bytes), rules });
  return Buffer.from(text, 'utf8');
};

const fetchMode = (url: string) => (AUTO_HOSTS.test(new URL(url).hostname) ? 'auto' : 'manual');
const stability = (path: string, url: string) => (REGENERATED.test(path) ? 'regenerated' : DYNAMIC_URL.test(url) ? 'dynamic' : 'immutable');
// Strips signing parameters, then tidies the separators they leave behind.
const unsign = (url: string) => url.replace(SCRUB[0][1], SCRUB[0][2]).replace(/([?&])&+/g, '$1').replace(/[?&]+$/, '');
const sourceEntry = (e: { path: string; bytes: number; sha256: string; urls?: string[]; recordedIn?: string; note?: string; kind: string }) => {
  const urls = (e.urls ?? []).map(unsign);
  return {
    path: e.path, bytes: e.bytes, sha256: e.sha256, urls,
    urlSource: urls.length ? 'recorded' : 'none',
    recordedIn: e.recordedIn ? [e.recordedIn] : [],
    fetch: urls.length ? fetchMode(urls[0]) : e.kind === 'derived' ? 'not-fetchable' : 'unknown',
    stability: urls.length ? stability(e.path, urls[0]) : 'immutable',
    redistributable: false,
    ...(e.note ? { note: e.note } : {}),
  };
};
const sources = [
  ...entries.filter((e) => e.kind === 'source' || e.kind === 'derived').map(sourceEntry),
  ...receipts.map(([p, r]) => sourceEntry({
    path: p, bytes: r.bytes ?? 0, sha256: r.sha256!, urls: [r.url], recordedIn: r.sourcesFile, kind: 'source',
    note: [memberNote(p, r.url), receiptNotes.get(p), 'hash from the SOURCES.tsv receipt; the file was not retained'].filter(Boolean).join('; '),
  })),
];

const summary = Object.fromEntries(PARTS.map((part) => [part.name, Object.fromEntries((['evidence', 'source', 'derived', 'listed', 'release-copy'] as Kind[]).map((k) => {
  const xs = entries.filter((e) => e.part === part.name && e.kind === k);
  return [k, { files: xs.length, MB: +(xs.reduce((s, e) => s + e.bytes, 0) / 1e6).toFixed(1) }];
}))]));
console.log(JSON.stringify(summary, null, 2));
if (CLASSIFY) process.exit(0);

// Pack with the release archives' own deterministic ustar/PAX writer, which fetch:data reads.
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const files: string[] = ['path\tpart\tbytes\tsha256'];
const parts: unknown[] = [];
for (const part of PARTS) {
  const blocks: Buffer[] = [];
  let count = 0;
  for (const e of entries.filter((x) => x.part === part.name && x.kind === 'evidence')) {
    const out = scrubText(e.path, readFileSync(join(ROOT, e.path)));
    blocks.push(...tarEntry(e.path, out));
    files.push(`${e.path}\t${part.name}\t${out.length}\t${sha256(out)}`);
    count++;
  }
  const archive = join(OUT, `${part.name}.tar.gz`);
  writeFileSync(archive, gzipSync(Buffer.concat([...blocks, tarEnd()]), { level: 9 }));
  const bytes = readFileSync(archive);
  parts.push({ name: part.name, file: `${part.name}.tar.gz`, sha256: sha256(bytes), bytes: bytes.length, compression: 'gzip', optional: false, files: count });
  console.log(`${part.name}: ${count} files, ${(bytes.length / 1e6).toFixed(2)} MB packed`);
}
writeFileSync(join(OUT, 'files.tsv'), `${files.join('\n')}\n`);
writeFileSync(join(OUT, 'sources.json'), `${JSON.stringify({ schemaVersion: 1, note: 'Third-party inputs and derived tables behind the 2026-11-15/16 turbo passes and the 2026-11-24 Codex review. They are not redistributed: fetch each from its URL and check its SHA-256. "not-fetchable" entries are derived tables and withheld records the pass scripts rebuild from the listed inputs.', entries: sources }, null, 2)}\n`);
writeFileSync(join(OUT, 'scrubbed.json'), `${JSON.stringify(scrubbed, null, 2)}\n`);
writeFileSync(join(OUT, 'release-copies.tsv'), ['path\tsha256\tkind', ...entries.filter((e) => e.kind === 'release-copy' || e.kind === 'listed').map((e) => `${e.path}\t${e.sha256}\t${e.kind}`)].join('\n') + '\n');
writeFileSync(join(OUT, 'parts.json'), `${JSON.stringify(parts, null, 2)}\n`);
console.log(`${sources.length} sources.json entries (${receipts.length} from receipts only); ${scrubbed.length} scrubbed files`);

// Merged release metadata: the pinned release plus these parts. Inherited URLs are unsigned too.
const merged = join(OUT, 'merged');
mkdirSync(merged, { recursive: true });
const pinnedFiles = readFileSync(join(RELEASE, 'files.tsv'), 'utf8').replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
writeFileSync(join(merged, 'files.tsv'), pinnedFiles + files.slice(1).join('\n') + '\n');
const pinnedScrubbed = JSON.parse(readFileSync(join(RELEASE, 'scrubbed.json'), 'utf8'));
writeFileSync(join(merged, 'scrubbed.json'), `${JSON.stringify([...pinnedScrubbed, ...scrubbed], null, 2)}\n`);
let unsigned = 0;
const inherited = listedSources.entries.map((e: { urls: string[] }) => {
  const urls = e.urls.map(unsign);
  if (urls.some((u, i) => u !== e.urls[i])) unsigned++;
  return { ...e, urls };
});
writeFileSync(join(merged, 'sources.json'), `${JSON.stringify({ ...listedSources, entries: [...inherited, ...sources] }, null, 2)}\n`);
const paths = [...pinnedFiles.trim().split('\n').slice(1), ...files.slice(1)].map((l) => l.split('\t')[0].toLowerCase());
if (new Set(paths).size !== paths.length) throw new Error('merged files.tsv has a repeated path');
const sourcePaths = [...inherited, ...sources].map((e) => e.path.toLowerCase());
if (new Set(sourcePaths).size !== sourcePaths.length) throw new Error('merged sources.json has a repeated path');
console.log(`merged: ${paths.length} files.tsv rows, ${sourcePaths.length} sources.json entries (${unsigned} inherited entries unsigned)`);
