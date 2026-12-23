import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { checkContract, contractPaths, LOCK, MANIFEST, publicSafetyOf, syncContract } from './contract.mjs';

// Two throwaway repositories, away from the user's git configuration: `analysis` authors the
// contract, `explorer` vendors it with core.autocrlf on, as a Windows checkout has it.
const work = mkdtempSync(path.join(os.tmpdir(), 'contract-test-'));
writeFileSync(path.join(work, 'gitconfig'), '[user]\n\tname = t\n\temail = t@example.com\n');
process.env.GIT_CONFIG_GLOBAL = path.join(work, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
after(() => rmSync(work, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (root: string, file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
const read = (root: string, file: string) => readFileSync(path.join(root, file), 'utf8');
const commit = (root: string, message: string) => {
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', message);
  return git(root, 'rev-parse', 'HEAD');
};
const publish = (root: string) => git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');

const ATTRIBUTES = '* text=auto\ndata/ledger.json -text\n';
let run = 0;
let analysis = '';
let explorer = '';
let base = '';

beforeEach(() => {
  analysis = path.join(work, `analysis-${++run}`);
  explorer = path.join(work, `explorer-${run}`);
  for (const root of [analysis, explorer]) {
    mkdirSync(root);
    git(root, 'init', '-q');
    write(root, '.gitattributes', ATTRIBUTES);
  }
  write(analysis, 'src/a.ts', 'export const a = 1;\n');
  write(analysis, 'src/b.ts', 'export const b = 1;\n');
  write(analysis, 'data/ledger.json', '{\r\n}\r\n');
  base = commit(analysis, 'base');
  publish(analysis);
  git(explorer, 'config', 'core.autocrlf', 'true');
  write(explorer, MANIFEST, 'explorer **\ncontract src/a.ts\ncontract data/ledger.json\n');
  commit(explorer, 'manifest');
  syncContract(explorer, analysis);
  commit(explorer, 'contract');
});

test('the contract is the manifest\'s exact contract paths', () => {
  assert.deepEqual(contractPaths('contract src/b.ts\nexplorer src/**\ncontract src/a.ts\n'), ['src/a.ts', 'src/b.ts']);
  assert.throws(() => contractPaths('contract src/**\n'), /must name one file/);
});

test('a sync copies the files byte for byte and pins the commit', () => {
  const lock = JSON.parse(read(explorer, LOCK));
  assert.equal(lock.commit, base);
  assert.deepEqual(Object.keys(lock.files), ['data/ledger.json', 'src/a.ts']);
  assert.equal(read(explorer, 'data/ledger.json'), '{\r\n}\r\n');
  assert.deepEqual(checkContract(explorer), []);
});

test('a CRLF working copy of a text file passes; a real edit fails before it is committed', () => {
  write(explorer, 'src/a.ts', 'export const a = 1;\r\n');
  assert.deepEqual(checkContract(explorer), []);
  write(explorer, 'src/a.ts', 'export const a = 2;\n');
  assert.match(checkContract(explorer).join('\n'), /^src\/a\.ts: differs from hypoexplorer-analysis/);
});

test('a line-ending change to a file stored with CRLF fails', () => {
  write(explorer, 'data/ledger.json', '{\n}\n');
  assert.match(checkContract(explorer).join('\n'), /^data\/ledger\.json: differs/);
});

test('a missing file, an unlocked line and a stale lock entry fail', () => {
  rmSync(path.join(explorer, 'src/a.ts'));
  assert.deepEqual(checkContract(explorer), ['src/a.ts: missing']);
  write(explorer, 'src/a.ts', 'export const a = 1;\n');
  write(explorer, 'src/b.ts', 'export const b = 1;\n');
  write(explorer, MANIFEST, 'explorer **\ncontract src/a.ts\ncontract src/b.ts\n');
  assert.deepEqual(checkContract(explorer), [
    `data/ledger.json: in the lock, but not a contract line in ${MANIFEST}`,
    `src/b.ts: a contract line in ${MANIFEST}, but not in the lock`,
  ]);
});

test('a sync takes analysis main, adds a newly listed file and refuses an unmerged commit', () => {
  write(analysis, 'src/a.ts', 'export const a = 2;\n');
  const next = commit(analysis, 'change');
  assert.throws(() => syncContract(explorer, analysis, next), /not on origin\/main/);
  assert.equal(syncContract(explorer, analysis).commit, base);
  publish(analysis);
  write(explorer, MANIFEST, 'explorer **\ncontract src/a.ts\ncontract src/b.ts\ncontract data/ledger.json\n');
  assert.deepEqual(syncContract(explorer, analysis), { commit: next, changed: ['src/a.ts', 'src/b.ts'] });
  assert.deepEqual(checkContract(explorer), []);
});

test('a sync refuses to overwrite uncommitted edits and a file analysis does not have', () => {
  write(explorer, 'src/a.ts', 'export const a = 3;\n');
  assert.throws(() => syncContract(explorer, analysis), /uncommitted edits[\s\S]*src\/a\.ts/);
  assert.equal(read(explorer, 'src/a.ts'), 'export const a = 3;\n');
  git(explorer, 'checkout', '--', 'src/a.ts');
  write(explorer, MANIFEST, 'explorer **\ncontract src/gone.ts\n');
  assert.throws(() => syncContract(explorer, analysis), /not in hypoexplorer-analysis at [\s\S]*src\/gone\.ts/);
});

test('a sync copies nothing when a changed file fails the public-safety rules', () => {
  write(explorer, 'public-safety.json', '{ "allowed": [], "requiredNotices": [] }\n');
  process.env.HYPOEXPLORER_PRIVATE_PATTERNS = '[{ "label": "test identifier", "pattern": "do-not-publish" }]';
  try {
    const safety = publicSafetyOf(explorer);
    assert.equal(safety.rules, 1);
    write(analysis, 'src/a.ts', 'export const a = "do-not-publish";\n');
    write(analysis, 'data/ledger.json', '{ }\n');
    commit(analysis, 'private text');
    publish(analysis);
    const lock = read(explorer, LOCK);
    assert.throws(() => syncContract(explorer, analysis, undefined, safety.failuresIn), /nothing was copied[\s\S]*src\/a\.ts: /);
    assert.equal(read(explorer, 'data/ledger.json'), '{\r\n}\r\n');
    assert.equal(read(explorer, LOCK), lock);
  } finally {
    delete process.env.HYPOEXPLORER_PRIVATE_PATTERNS;
  }
});
