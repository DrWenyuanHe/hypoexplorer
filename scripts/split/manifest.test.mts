import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFiles, globToRegExp, parseManifest, resolveOwner } from './manifest.mjs';

test('globs match within or across path segments', () => {
  assert.ok(globToRegExp('*').test('package.json'));
  assert.ok(!globToRegExp('*').test('src/main.tsx'));
  assert.ok(globToRegExp('src/**').test('src/a/b/c.ts'));
  assert.ok(globToRegExp('src/**/x.ts').test('src/x.ts'));
  assert.ok(globToRegExp('src/**/x.ts').test('src/a/b/x.ts'));
  assert.ok(globToRegExp('a?.md').test('ab.md'));
  assert.ok(!globToRegExp('a.md').test('aXmd'));
});

test('the most specific entry owns a file', () => {
  const { entries, errors } = parseManifest(['analysis scripts/**', 'explorer scripts/deploy/**', 'contract scripts/lib/x.mts', 'analysis scripts/lib/**'].join('\n'));
  assert.deepEqual(errors, []);
  const owner = (f: string) => {
    const r = resolveOwner(f, entries);
    return r.kind === 'owned' ? r.owner : r.kind;
  };
  assert.equal(owner('scripts/a.R'), 'analysis');
  assert.equal(owner('scripts/deploy/up.mts'), 'explorer');
  assert.equal(owner('scripts/lib/x.mts'), 'contract');
  assert.equal(owner('docs/x.md'), 'unowned');
});

test('equal-rank entries with different owners conflict; unused entries are reported', () => {
  const { entries } = parseManifest('explorer src/*.ts\nanalysis src/**\ndata nothing/**\n');
  const report = checkFiles(['src/a.ts'], entries);
  assert.equal(report.conflicts.length, 1);
  assert.deepEqual(report.unused.map((e) => e.pattern), ['nothing/**']);
});

test('malformed lines are errors', () => {
  const { errors } = parseManifest('owner\nnobody src/**\nexplorer ../x\nexplorer a\nexplorer a # dup\n');
  assert.deepEqual(errors.map((e) => e.line), [1, 2, 3, 5]);
});
