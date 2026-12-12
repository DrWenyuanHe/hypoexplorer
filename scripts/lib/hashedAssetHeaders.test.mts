import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  expandHashedAssetRules, hashedAssetHeaderProblems, HASHED_ASSETS_MARKER, IMMUTABLE_CACHE_CONTROL,
  listHashedAssets, MAX_HEADER_RULES, parseHeaderRules,
} from './hashedAssetHeaders.mjs';

const TEMPLATE = [
  '# comment',
  HASHED_ASSETS_MARKER,
  '',
  '/fonts/*',
  '  Cache-Control: public, max-age=86400',
  '',
  '/',
  '  Cache-Control: no-cache, must-revalidate',
  '',
].join('\n');
const ASSETS = ['/assets/vendor-BBBBBBBB.js', '/assets/index-AAAAAAAA.js'];

test('expands the marker into one exact immutable rule per asset and nothing for other paths', () => {
  const rules = parseHeaderRules(expandHashedAssetRules(TEMPLATE, ASSETS));
  assert.deepEqual(rules.map((rule) => rule.path), [
    '/assets/index-AAAAAAAA.js', '/assets/vendor-BBBBBBBB.js', '/fonts/*', '/',
  ]);
  for (const rule of rules.slice(0, 2)) assert.deepEqual(rule.headers, [`Cache-Control: ${IMMUTABLE_CACHE_CONTROL}`]);
  assert(!rules.some((rule) => rule.path.includes('*') && rule.path.startsWith('/assets/')));
});

test('the checked-in public/_headers expands cleanly and has no /assets/ wildcard', () => {
  const template = readFileSync(fileURLToPath(new URL('../../public/_headers', import.meta.url)), 'utf8');
  assert.deepEqual(hashedAssetHeaderProblems(expandHashedAssetRules(template, ASSETS), ASSETS), []);
  assert(!parseHeaderRules(template).some((rule) => rule.path.startsWith('/assets/')));
});

test('refuses a template without exactly one marker', () => {
  assert.throws(() => expandHashedAssetRules('/\n  Cache-Control: no-cache\n', ASSETS), /exactly once \(found 0\)/);
  assert.throws(() => expandHashedAssetRules(`${HASHED_ASSETS_MARKER}\n${HASHED_ASSETS_MARKER}\n`, ASSETS), /found 2/);
});

test('reports the wildcard rule that once froze 404s, and missing or stale exact rules', () => {
  const legacy = `/assets/*\n  Cache-Control: ${IMMUTABLE_CACHE_CONTROL}\n`;
  const problems = hashedAssetHeaderProblems(legacy, ASSETS);
  assert(problems.some((p) => p.startsWith('/assets/* is a pattern rule')));
  assert(problems.includes('/assets/index-AAAAAAAA.js has no Cache-Control rule'));

  const stale = `/assets/old-CCCCCCCC.js\n  Cache-Control: ${IMMUTABLE_CACHE_CONTROL}\n`
    + `/assets/index-AAAAAAAA.js\n  Cache-Control: no-cache\n`;
  const staleProblems = hashedAssetHeaderProblems(stale, ['/assets/index-AAAAAAAA.js']);
  assert(staleProblems.includes('/assets/old-CCCCCCCC.js has a rule but is not in the build'));
  assert(staleProblems.some((p) => p.startsWith('/assets/index-AAAAAAAA.js is not immutable')));
});

test('fails the build past Cloudflare\'s rule limit', () => {
  const many = Array.from({ length: MAX_HEADER_RULES }, (_, i) => `/assets/chunk${i}-HASHHASH.js`);
  assert.throws(() => expandHashedAssetRules(TEMPLATE, many), /rules exceed Cloudflare's limit of 100/);
});

test('lists uploadable files under assets/, skipping precompressed sidecars', () => {
  const dist = mkdtempSync(join(tmpdir(), 'hypoexplorer-hashed-assets-'));
  try {
    mkdirSync(join(dist, 'assets', 'nested'), { recursive: true });
    for (const name of ['index-AAAAAAAA.js', 'index-AAAAAAAA.js.br', 'index-AAAAAAAA.js.gz', 'nested/font-DDDDDDDD.woff2']) {
      writeFileSync(join(dist, 'assets', name), '');
    }
    writeFileSync(join(dist, 'index.html'), '');
    assert.deepEqual(listHashedAssets(dist), ['/assets/index-AAAAAAAA.js', '/assets/nested/font-DDDDDDDD.woff2']);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
