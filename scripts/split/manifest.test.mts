import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crossings, importsOf } from './imports.mjs';
import { checkFiles, checkSeeds, globToRegExp, type Owner, parseManifest, resolveOwner } from './manifest.mjs';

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

test('imports resolve to repository files, including .mjs specifiers of .mts sources', () => {
  const files = new Set(['src/a.ts', 'src/b.tsx', 'scripts/lib/c.mts', 'data/d.json', 'src/e/index.ts']);
  const text = [
    "import { x } from './b';",
    "import {\n  y,\n} from '../scripts/lib/c.mjs';",
    "export * from './e';",
    "const d = await import('../data/d.json');",
    "import 'react';",
    "// import nothing from './missing';",
  ].join('\n');
  assert.deepEqual(importsOf('src/a.ts', text, files).sort(), ['data/d.json', 'scripts/lib/c.mts', 'src/b.tsx', 'src/e/index.ts']);
});

test('each side may import itself and the contract; the contract imports only itself', () => {
  const owner: Record<string, Owner> = { 'a.ts': 'explorer', 'b.ts': 'analysis', 'c.ts': 'contract' };
  const found = crossings(
    [
      ['a.ts', ['c.ts', 'b.ts']],
      ['b.ts', ['c.ts', 'a.ts']],
      ['c.ts', ['a.ts']],
    ],
    (f) => owner[f] ?? null,
  );
  assert.deepEqual(found.map((c) => `${c.from}>${c.to}`), ['a.ts>b.ts', 'b.ts>a.ts', 'c.ts>a.ts']);
});

test('seed lines copy explorer files into analysis without changing their owner', () => {
  const { entries, seeds, errors } = parseManifest(
    ['explorer *', 'analysis scripts/**', 'seed package.json', 'seed scripts/a.mts', 'seed gone.json', 'seed package.json'].join('\n'),
  );
  assert.deepEqual(errors.map((e) => e.line), [6]);
  assert.equal(entries.length, 2);
  const files = ['package.json', 'README.md', 'scripts/a.mts'];
  assert.equal((resolveOwner('package.json', entries) as { owner: Owner }).owner, 'explorer');
  const report = checkSeeds(files, entries, seeds);
  assert.deepEqual(report.seeded, ['package.json']);
  assert.deepEqual(report.misowned.map((m) => `${m.file}:${m.owner}`), ['scripts/a.mts:analysis']);
  assert.deepEqual(report.unused.map((s) => s.pattern), ['gone.json']);
});

test('analysis may import seeded files, and seeded files may import only what analysis has', () => {
  const owner: Record<string, Owner> = { 'e.ts': 'explorer', 's.ts': 'explorer', 'a.ts': 'analysis', 'c.ts': 'contract' };
  const found = crossings(
    [
      ['a.ts', ['s.ts', 'e.ts']],
      ['s.ts', ['c.ts', 'a.ts', 'e.ts']],
    ],
    (f) => owner[f] ?? null,
    new Set(['s.ts']),
  );
  assert.deepEqual(found.map((c) => `${c.fromOwner}:${c.from}>${c.to}`), [
    'analysis:a.ts>e.ts',
    'explorer:s.ts>a.ts',
    'seed:s.ts>e.ts',
  ]);
});
