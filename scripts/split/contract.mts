// The vendored contract: files that hypoexplorer-analysis authors and this repository also needs at
// the same paths. scripts/split/manifest.txt lists them (its `contract` lines), and
// scripts/split/contract-lock.json records the analysis commit they were copied from with the
// SHA-256 of each file.
//
//   pnpm run contract:check                                       # compare the files with the lock
//   pnpm run contract:sync --from <analysis checkout> [--commit <rev>]   # copy them, rewrite the lock
//
// The hashes are of the git blob: the bytes git stores. Working-tree bytes differ between machines
// (core.autocrlf writes CRLF copies on Windows), and hashing LF-normalized text would miss a change
// to a file that is stored with CRLF on purpose (.gitattributes -text). The check asks git to
// convert each working file as `git add` would, so it also sees uncommitted edits.
//
// The check needs no access to hypoexplorer-analysis, so it cannot tell a lock edited by hand from a
// synced one: review a lock change against the commit it names. The sync reads a local checkout of it, takes
// the commit from its origin/main by default and refuses a commit that is not on origin/main. That
// repository is private and this one is public, so the sync also refuses a changed file that fails
// the public-safety rules (scripts/lib/publicSafety.mts), before it writes anything.
// docs/runbooks/REPOSITORY_SPLIT.md describes when to run it.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from '../lib/entryPoint.mjs';
import { loadPrivateRules, scanFile, type SafetyConfig } from '../lib/publicSafety.mjs';
import { parseManifest } from './manifest.mjs';

export const MANIFEST = 'scripts/split/manifest.txt';
export const LOCK = 'scripts/split/contract-lock.json';
const REPOSITORY = 'DrWenyuanHe/hypoexplorer-analysis';
const ANALYSIS_MAIN = 'refs/remotes/origin/main';

export interface ContractLock {
  repository: string;
  /** The hypoexplorer-analysis commit the files were copied from. */
  commit: string;
  /** SHA-256 of each contract file's git blob, by path. */
  files: Record<string, string>;
}

/** Set by git inside hooks; any of them would point a command at another repository than its cwd. */
const REPO_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_NAMESPACE'];

function git(cwd: string, args: string[], input = ''): Buffer {
  const env = { ...process.env };
  for (const name of REPO_ENV) delete env[name];
  return execFileSync('git', args, { cwd, env, input, maxBuffer: 1024 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The manifest's contract paths, sorted. Each must be an exact path, so a missing file is noticed. */
export function contractPaths(manifest: string): string[] {
  const { entries, errors } = parseManifest(manifest);
  if (errors.length) throw new Error(errors.map((e) => `${MANIFEST}:${e.line}: ${e.detail}`).join('\n'));
  const contract = entries.filter((e) => e.owner === 'contract');
  for (const e of contract) {
    if (Number.isFinite(e.rank)) throw new Error(`${MANIFEST}:${e.line}: "contract ${e.pattern}" must name one file, not a pattern`);
  }
  return contract.map((e) => e.pattern).sort();
}

/** The blobs git names by `objects` (an object id or <commit>:<path>); null where there is none. */
function readBlobs(repo: string, objects: string[]): (Buffer | null)[] {
  if (!objects.length) return [];
  const out = git(repo, ['cat-file', '--batch'], `${objects.join('\n')}\n`);
  let at = 0;
  return objects.map((object) => {
    const eol = out.indexOf(10, at);
    const header = out.toString('utf8', at, eol);
    at = eol + 1;
    if (header.endsWith(' missing')) return null;
    const [, type, size] = header.split(' ');
    if (type !== 'blob') throw new Error(`${object} is not a file in ${repo}`);
    const bytes = Buffer.from(out.subarray(at, at + Number(size)));
    at += Number(size) + 1;
    return bytes;
  });
}

/**
 * What git would store for each working file, after its line-ending rules. `-w` adds a changed
 * file's blob to the object store, as `git add` does; it leaves the index alone.
 */
function workingBlobs(root: string, files: string[]): (Buffer | null)[] {
  const present = files.filter((file) => {
    const at = path.join(root, file);
    return existsSync(at) && statSync(at).isFile();
  });
  if (!present.length) return files.map(() => null);
  const ids = git(root, ['hash-object', '-w', '--stdin-paths'], `${present.join('\n')}\n`).toString('utf8').trim().split('\n');
  const blobs = new Map(readBlobs(root, ids).map((bytes, i) => [present[i], bytes]));
  return files.map((file) => blobs.get(file) ?? null);
}

/** Every difference between the contract files, the manifest and the lock; empty when they agree. */
export function checkContract(root: string): string[] {
  const paths = contractPaths(readFileSync(path.join(root, MANIFEST), 'utf8'));
  const lock = JSON.parse(readFileSync(path.join(root, LOCK), 'utf8')) as ContractLock;
  const failures: string[] = [];
  if (!/^[0-9a-f]{40}$/.test(lock.commit)) failures.push(`${LOCK}: commit must be a full SHA, not "${lock.commit}"`);
  const listed = new Set(paths);
  for (const file of Object.keys(lock.files)) if (!listed.has(file)) failures.push(`${file}: in the lock, but not a contract line in ${MANIFEST}`);
  workingBlobs(root, paths).forEach((bytes, i) => {
    const file = paths[i];
    const pinned = lock.files[file];
    if (!bytes) failures.push(`${file}: missing`);
    else if (!pinned) failures.push(`${file}: a contract line in ${MANIFEST}, but not in the lock`);
    else if (sha256(bytes) !== pinned) failures.push(`${file}: differs from hypoexplorer-analysis ${lock.commit.slice(0, 8)}`);
  });
  return failures;
}

/** The public-safety failures in one incoming file, by the rules `check:public-safety` applies here. */
export function publicSafetyOf(root: string): { rules: number; failuresIn: (file: string, bytes: Buffer) => string[] } {
  const config = JSON.parse(readFileSync(path.join(root, 'public-safety.json'), 'utf8')) as SafetyConfig;
  const rules = loadPrivateRules(root);
  return {
    rules: rules.length,
    failuresIn: (file, bytes) => scanFile(file, bytes, config, rules).filter((f) => f.level === 'fail').map((f) => `${file}: ${f.check}, ${f.detail}`),
  };
}

/**
 * Copy the contract files from a commit of the analysis checkout `from` and rewrite the lock.
 * `failuresIn` names what keeps a changed file out of this public repository.
 */
export function syncContract(
  root: string,
  from: string,
  rev = ANALYSIS_MAIN,
  failuresIn: (file: string, bytes: Buffer) => string[] = () => [],
): { commit: string; changed: string[] } {
  const paths = contractPaths(readFileSync(path.join(root, MANIFEST), 'utf8'));
  const commit = git(from, ['rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`]).toString('utf8').trim();
  try {
    git(from, ['merge-base', '--is-ancestor', commit, ANALYSIS_MAIN]);
  } catch {
    throw new Error(`${commit.slice(0, 8)} is not on origin/main of ${from}; merge the change there and fetch first`);
  }
  const incoming = readBlobs(from, paths.map((file) => `${commit}:${file}`));
  const absent = paths.filter((_, i) => !incoming[i]);
  if (absent.length) throw new Error(`not in hypoexplorer-analysis at ${commit.slice(0, 8)}:\n${absent.join('\n')}`);

  const current = workingBlobs(root, paths);
  const changed = paths.filter((_, i) => !current[i]?.equals(incoming[i] as Buffer));
  // Overwriting is safe only where git still holds the replaced version. A deleted file has nothing to lose.
  const edited = new Set(git(root, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...paths])
    .toString('utf8').split('\0').filter((line) => line && !/^.?D/.test(line)).map((line) => line.slice(3)));
  const unsaved = changed.filter((file) => edited.has(file));
  if (unsaved.length) throw new Error(`these files have uncommitted edits the sync would overwrite; commit or discard them:\n${unsaved.join('\n')}`);

  const unsafe = paths.flatMap((file, i) => (changed.includes(file) ? failuresIn(file, incoming[i] as Buffer) : []));
  if (unsafe.length) throw new Error(`nothing was copied; public-safety failures in the incoming files:\n${unsafe.join('\n')}\nRemove the text in hypoexplorer-analysis, or add a reviewed allowance to public-safety.json`);

  const files: Record<string, string> = {};
  paths.forEach((file, i) => {
    const bytes = incoming[i] as Buffer;
    files[file] = sha256(bytes);
    if (!changed.includes(file)) return;
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), bytes);
  });
  const lock: ContractLock = { repository: REPOSITORY, commit, files };
  writeFileSync(path.join(root, LOCK), `${JSON.stringify(lock, null, 2)}\n`);
  return { commit, changed };
}

function main(argv: string[]): number {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const option = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  if (argv.length === 1 && argv[0] === '--check') {
    const failures = checkContract(root);
    for (const failure of failures) console.log(`[fail] ${failure}`);
    console.log(failures.length
      ? `contract: ${failures.length} failure(s). These files are edited in hypoexplorer-analysis and copied here with pnpm run contract:sync (docs/runbooks/REPOSITORY_SPLIT.md).`
      : `contract: ${contractPaths(readFileSync(path.join(root, MANIFEST), 'utf8')).length} files match the lock`);
    return failures.length ? 1 : 0;
  }
  const from = option('--from');
  const rev = option('--commit');
  if (!from || argv.length !== (rev ? 4 : 2)) {
    console.error('usage: contract.mts --check | --from <hypoexplorer-analysis checkout> [--commit <rev>]');
    return 2;
  }
  const safety = publicSafetyOf(root);
  const { commit, changed } = syncContract(root, path.resolve(from), rev, safety.failuresIn);
  for (const file of changed) console.log(`updated ${file}`);
  console.log(`public safety: ${changed.length} changed file(s) checked, ${safety.rules} private rule(s)`);
  console.log(`contract: ${changed.length} file(s) updated; locked to hypoexplorer-analysis ${commit}`);
  return 0;
}

if (isEntryPoint(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`contract: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
