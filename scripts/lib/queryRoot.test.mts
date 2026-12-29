import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KEGG_NOTE, PUBLIC_RELEASE_MARKER } from './publicDataRelease.mjs';
import { queryRoot } from './queryRoot.mjs';

for (const marker of [PUBLIC_RELEASE_MARKER, KEGG_NOTE]) {
  test(`online catalog refresh preserves offline pointers with ${marker}`, t => {
    const root = mkdtempSync(join(tmpdir(), 'hypo-query-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const base = 'https://data.example.org';
    const local = join(root, 'public');
    assert.equal(queryRoot(root, base), local, 'a normal checkout keeps the existing build layout');
    mkdirSync(join(local, 'datasets'), { recursive: true });
    writeFileSync(join(local, marker), '');
    const online = queryRoot(root, base);
    assert.equal(queryRoot(root, ''), local);
    assert.notEqual(online, local);
    assert.equal(queryRoot(root, base + '/'), online);
    assert.notEqual(queryRoot(root, base + '/other'), online);
    for (const [directory, generation] of [[local, 'offline'], [online, 'published']] as const) {
      mkdirSync(join(directory, 'query'), { recursive: true });
      writeFileSync(join(directory, 'query', 'tracks.js'), generation);
    }
    assert.equal(readFileSync(join(queryRoot(root, ''), 'query', 'tracks.js'), 'utf8'), 'offline');
    assert.equal(readFileSync(join(queryRoot(root, base), 'query', 'tracks.js'), 'utf8'), 'published');
  });
}
