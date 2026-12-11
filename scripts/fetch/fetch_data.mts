// Restore the pinned data release into this checkout.
//
//   pnpm run fetch:data                 # every archive in data-release.json
//   pnpm run fetch:data --no-matrices   # skip the optional normalized-matrix archives
//
// data-release.json names a hypoexplorer-data release: archive URLs with their
// SHA-256, and files.tsv with every file's SHA-256. Each archive is downloaded,
// checked, and unpacked into its usual path (data/..., geo_replication/...), and
// each file is checked against files.tsv. The restored paths are listed in this
// clone's .git/info/exclude, so they never show up as changes to commit, and
// files.tsv itself is kept in the git directory (scripts/lib/dataReleaseFiles.mts)
// so later checks can tell which files on disk are the released ones.
//
// Only the analysis pipeline and the bundle builders need this; the app itself
// reads its bundles from the data origin (pnpm run fetch:query).

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { readTar } from '../lib/tarball.mjs';
import { PUBLIC_RELEASE_MARKER } from '../lib/publicDataRelease.mjs';
import { parseReleaseFiles, releaseFilesCopyPath } from '../lib/dataReleaseFiles.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const skipMatrices = process.argv.includes('--no-matrices');
const pin = JSON.parse(readFileSync(path.join(ROOT, 'data-release.json'), 'utf8')) as {
  tag: string;
  files: { url: string; sha256: string };
  parts: { name: string; url: string; sha256: string; compression: 'gzip' | 'none'; optional: boolean; files: number }[];
};
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const final = (message: string) => Object.assign(new Error(message), { final: true });

// hypoexplorer-data is private until publication, and a private release's
// download URLs answer 404 to everyone. With a GitHub token (GH_TOKEN,
// GITHUB_TOKEN, or a `gh auth login` session) each pinned URL is fetched through
// the releases API instead, which serves private and public releases alike; the
// API redirects to a signed storage URL, and fetch drops the token on that
// cross-origin hop. Without a token the pinned URLs are fetched as they are.
function githubToken(): string | null {
  const fromEnv = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (fromEnv) return fromEnv;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch { return null; }
}
const token = githubToken();
const releaseAsset = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/;
const releaseAssets = new Map<string, Map<string, string>>();
async function request(url: string): Promise<Response> {
  const match = token ? releaseAsset.exec(url) : null;
  if (!match) return fetch(url);
  const [, owner, repo, tag, name] = match;
  const auth = { Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
  const key = `${owner}/${repo}@${tag}`;
  let assets = releaseAssets.get(key);
  if (!assets) {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/tags/${tag}`, { headers: { ...auth, Accept: 'application/vnd.github+json' } });
    if (response.status >= 500) return response;
    if (!response.ok) throw final(`${key}: release lookup failed with HTTP ${response.status}; check that your GitHub account can read ${owner}/${repo}`);
    const release = await response.json() as { assets: { name: string; url: string }[] };
    assets = new Map(release.assets.map((asset) => [asset.name, asset.url]));
    releaseAssets.set(key, assets);
  }
  const api = assets.get(decodeURIComponent(name));
  if (!api) throw final(`${url}: release ${key} has no asset named ${decodeURIComponent(name)}`);
  return fetch(api, { headers: { ...auth, Accept: 'application/octet-stream' } });
}

// Retries a dropped connection or a 5xx up to four times with backoff; a 4xx or a
// hash mismatch fails at once, because retrying cannot fix either.
async function download(url: string, expected: string): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    let failure: string;
    try {
      const response = await request(url);
      if (response.ok) {
        const bytes = Buffer.from(await response.arrayBuffer());
        if (sha256(bytes) !== expected) throw final(`${url}: SHA-256 does not match data-release.json`);
        return bytes;
      }
      if (response.status === 404 && !token) throw final(`${url}: HTTP 404. The data repository is private until publication: sign in with \`gh auth login\` or set GH_TOKEN to an account that can read it`);
      if (response.status < 500) throw final(`${url}: HTTP ${response.status}`);
      failure = `HTTP ${response.status}`;
    } catch (error) {
      if ((error as { final?: boolean }).final) throw error;
      failure = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    }
    if (attempt === 4) throw new Error(`${url}: ${failure} (after ${attempt} attempts)`);
    console.warn(`  ${url}: ${failure}; retrying`);
    await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
  }
}

const filesTsv = await download(pin.files.url, pin.files.sha256);
const index = parseReleaseFiles(filesTsv);

// Phase 1: download and verify every selected archive and member. Nothing is
// written until all of them check out, so a failed fetch leaves the checkout as it was.
const staged: { file: string; bytes: Buffer }[] = [];
for (const part of pin.parts) {
  if (part.optional && skipMatrices) { console.log(`skipped ${part.name} (--no-matrices)`); continue; }
  const archive = await download(part.url, part.sha256);
  let count = 0;
  for (const { path: file, bytes } of readTar(part.compression === 'gzip' ? gunzipSync(archive) : archive)) {
    if (index.get(file) !== sha256(bytes)) throw new Error(`${file}: not the file files.tsv pins`);
    staged.push({ file, bytes });
    count++;
  }
  if (count !== part.files) throw new Error(`${part.name}: expected ${part.files} files, unpacked ${count}`);
  console.log(`verified ${part.name}: ${count.toLocaleString()} files`);
}

// The release's bundles are reduced (KEGG emptied, macaque per-animal CPM
// withheld). Mark them, so upload:bundles refuses to publish them over the full
// production bundles. The marker is a dotfile, which the uploader never sends.
if (staged.some(({ file }) => file.startsWith('public/datasets/'))) {
  staged.push({
    file: `public/${PUBLIC_RELEASE_MARKER}`,
    bytes: Buffer.from(`${JSON.stringify({
      tag: pin.tag,
      note: 'Bundles restored from the public data release by pnpm run fetch:data. KEGG and the macaque per-animal CPM are not included; do not upload them to the data origin.',
    }, null, 2)}\n`, 'utf8'),
  });
}

// Phase 2: install. Each target must resolve inside this checkout with no
// symlink or junction on the way, so an archive cannot write elsewhere.
const realRoot = realpathSync(ROOT);
// lstat, not existsSync: existsSync follows links, so a dangling link would look absent.
const entryAt = (at: string) => { try { return lstatSync(at); } catch { return null; } };
function confined(file: string): string {
  const target = path.join(realRoot, ...file.split('/'));
  if (!target.startsWith(realRoot + path.sep)) throw new Error(`${file}: resolves outside the checkout`);
  for (let dir = path.dirname(target); dir.length > realRoot.length; dir = path.dirname(dir)) {
    const stat = entryAt(dir);
    if (stat && (stat.isSymbolicLink() || !stat.isDirectory() || realpathSync(dir) !== dir)) throw new Error(`${file}: ${path.relative(realRoot, dir)} is a link or not a directory; refusing to write through it`);
  }
  const stat = entryAt(target);
  if (stat && !stat.isFile()) throw new Error(`${file}: target is a link or not a regular file; refusing to overwrite it`);
  return target;
}
const targets = staged.map(({ file }) => confined(file));

// Install as one transaction. Each file is written to a temporary sibling and
// renamed over its target: the old directory entry is replaced, never written
// through, so a hardlinked copy elsewhere keeps its bytes. An overwritten
// target is first renamed to a backup. The git-exclude update (which keeps
// restored files out of `git status` in this clone) is part of the same
// transaction. On any failure every step is undone, and an undo that itself
// fails is reported by name with where its original now is.
const exclude = execFileSync('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: ROOT, encoding: 'utf8' }).trim();
const excludePath = path.isAbsolute(exclude) ? exclude : path.join(ROOT, exclude);
const begin = '# >>> fetch:data (managed; do not edit)', end = '# <<< fetch:data';
const stamp = `.fetch-data-${process.pid}`;
type Step = { target: string; backup: string | null };
const done: Step[] = [];
const install = (target: string, bytes: Buffer) => {
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}${stamp}.new`;
  writeFileSync(temp, bytes, { flag: 'wx' });
  const backup = entryAt(target) ? `${target}${stamp}.old` : null;
  if (backup) renameSync(target, backup);
  done.push({ target, backup });
  renameSync(temp, target);
};
try {
  for (const [i, { bytes }] of staged.entries()) install(targets[i], bytes);
  const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : '';
  const kept = current.replace(new RegExp(`${begin}[\\s\\S]*?${end}\\n?`), '');
  install(releaseFilesCopyPath(ROOT), filesTsv);
  install(excludePath, Buffer.from(`${kept.trimEnd()}\n${begin}\n${[...new Set(staged.map((s) => s.file))].sort().map((f) => `/${f}`).join('\n')}\n${end}\n`, 'utf8'));
} catch (error) {
  const unrecovered: string[] = [];
  for (const { target, backup } of done.reverse()) {
    try {
      rmSync(target, { force: true });
      if (backup) renameSync(backup, target);
    } catch { unrecovered.push(backup ? `${target} (original kept at ${backup})` : target); }
  }
  for (const target of targets) rmSync(`${target}${stamp}.new`, { force: true });
  throw new Error(unrecovered.length
    ? `install failed and ${unrecovered.length} file(s) could not be restored: ${unrecovered.join('; ')}`
    : `install failed and was rolled back: ${error instanceof Error ? error.message : String(error)}`);
}
// Committed: drop the backups.
for (const { backup } of done) if (backup) rmSync(backup, { force: true });
console.log(`data release ${pin.tag}: ${staged.length.toLocaleString()} files installed and excluded from git status`);
