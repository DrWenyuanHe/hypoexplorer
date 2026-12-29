import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeDirectory, missingFiles, revisedDirectory, staleRevisions, verifyServedRevisions } from '../../scripts/lib/bundleRevisions.mjs';
import { BUNDLE_REVISIONS, REVISED_DIRECTORIES, storedKey, storedUrl } from '../data/bundleRevisions';
import { originObject } from '../data/dataOriginLayout';
import { listDatasets } from '../data/datasets';

const REV = '0123456789abcdef';
const table = { 'datasets/a': REV, qc: REV };
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'hypo-revisions-'));
  roots.push(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

describe('the committed table', () => {
  it('names registered studies and well-formed revisions, at addresses the edge admits', () => {
    for (const [directory, revision] of Object.entries(BUNDLE_REVISIONS)) {
      expect(['qc', ...listDatasets().map(({ id }) => `datasets/${id}`)]).toContain(directory);
      expect(revision).toMatch(/^[a-f0-9]{16}$/);
      expect(REVISED_DIRECTORIES[directory].files.length).toBeGreaterThan(0);
      const object = originObject(storedKey(`${directory}/${directory === 'qc' ? 'x.pdf' : 'meta.js'}`));
      expect(object).toMatchObject({ wafAllowed: true, mutable: false, cacheControl: 'public, max-age=31536000, immutable' });
    }
  });
});

describe('storedKey and storedUrl', () => {
  it('moves only the files of a listed directory', () => {
    expect(storedKey('datasets/a/meta.js', table)).toBe(`datasets/a/${REV}/meta.js`);
    expect(storedKey('qc/x.pdf', table)).toBe(`qc/${REV}/x.pdf`);
    for (const key of ['datasets/ab/meta.js', 'datasets/constructor/meta.js', 'query/tracks.js', `datasets/a/${REV}/meta.js`]) {
      expect(storedKey(key, table)).toBe(key);
    }
  });

  it('rewrites data-host URLs, keeps the query, and leaves same-origin paths alone', () => {
    expect(storedUrl('https://d.test/datasets/a/track_x.js?v=1', table)).toBe(`https://d.test/datasets/a/${REV}/track_x.js?v=1`);
    expect(storedUrl('https://d.test/base/qc/A%20b.pdf', table)).toBe(`https://d.test/base/qc/${REV}/A%20b.pdf`);
    for (const url of ['/datasets/a/meta.js', '/qc/x.pdf', 'https://d.test/datasets/b/meta.js', 'https://d.test/query/abc/genes/g001.js']) {
      expect(storedUrl(url, table)).toBe(url);
    }
  });
});

describe('describeDirectory and staleRevisions', () => {
  it('changes with any published file, and not with a local marker', () => {
    const files = { 'datasets/a/meta.js': 'm', 'datasets/a/track_x.js': 't' };
    const first = describeDirectory(tree(files), 'datasets/a')!;
    expect(first).toEqual({ revision: expect.stringMatching(/^[a-f0-9]{16}$/), files: ['meta.js', 'track_x.js'] });
    const revision = (more: Record<string, string>) => describeDirectory(tree({ ...files, ...more }), 'datasets/a')!.revision;
    expect(revision({ 'datasets/a/.htaccess': 'x' })).toBe(first.revision);
    expect(revision({ 'datasets/a/track_x.js': 'u' })).not.toBe(first.revision);
    expect(revision({ 'datasets/a/track_y.js': '' })).not.toBe(first.revision);
    expect(describeDirectory(tree(files), 'datasets/missing')).toBeNull();
  });

  it('reports a listed directory of this upload whose files are another version', () => {
    const root = tree({ 'datasets/a/meta.js': 'm', 'datasets/b/meta.js': 'm' });
    const good = { 'datasets/a': describeDirectory(root, 'datasets/a')!.revision };
    expect(staleRevisions(root, good, new Set(['datasets/a', 'datasets/b']))).toEqual([]);
    expect(staleRevisions(root, table, new Set(['datasets/a']))).toEqual(['datasets/a']);
    expect(staleRevisions(root, table, new Set(['datasets/b']))).toEqual([]);
  });

  it('names the directory to revise from a plain or a stored key', () => {
    expect(['datasets/a/meta.js', `datasets/a/${REV}/meta.js`, 'qc/x.pdf', 'query/tracks.js'].map(revisedDirectory))
      .toEqual(['datasets/a', 'datasets/a', 'qc', null]);
  });
});

describe('missingFiles', () => {
  const study = 'datasets/mouse_hypo_hfd_gse236077';
  const meta = { [`${study}/meta.js`]: readFileSync(`public/${study}/meta.js`, 'utf8') };
  const others = ['qc_global.js', 'pathways_index.js', 'track_hypothalamus.js', 'track_hypothalamus.pathways.js'].map((file) => `${study}/${file}`);

  it('names every file of a study that the app would ask for and public/ lacks', () => {
    expect(missingFiles(tree(meta), study)).toEqual(others);
    expect(missingFiles(tree({ ...meta, ...Object.fromEntries(others.map((key) => [key, ''])) }), study)).toEqual([]);
    expect(missingFiles(tree({}), study)).toContain(`${study}/meta.js`);
    expect(() => missingFiles(tree({}), 'datasets/no_such_study')).toThrow('not a registered study');
  });

  it('matches the committed table', () => {
    for (const [directory, { files }] of Object.entries(REVISED_DIRECTORIES).filter(([key]) => key !== 'qc')) {
      const root = tree({ [`${directory}/meta.js`]: readFileSync(`public/${directory}/meta.js`, 'utf8') });
      expect([`${directory}/meta.js`, ...missingFiles(root, directory)].sort()).toEqual(files.map((file) => `${directory}/${file}`).sort());
    }
  });
});

describe('verifyServedRevisions', () => {
  const setup = (files: Record<string, string> = { 'datasets/a/meta.js': 'meta', 'datasets/a/track_x.js': 'track', 'datasets/a/track_x.pathways.js': 'paths', 'qc/x.pdf': 'pdf' }) => {
    const local = tree(files);
    const listed = { 'datasets/a': describeDirectory(local, 'datasets/a')!, qc: describeDirectory(local, 'qc')! };
    // A deploy checkout holds the committed meta.js and none of the other files.
    const root = tree({ 'public/datasets/a/meta.js': files['datasets/a/meta.js'] });
    const served = new Map(Object.entries(files).map(([key, text]) => {
      const directory = revisedDirectory(key) as keyof typeof listed;
      return [`https://d.test/${directory}/${listed[directory].revision}/${key.slice(directory.length + 1)}`, text];
    }));
    const get = async (url: string) => ({ status: served.has(url) ? 200 : 404, body: Buffer.from(served.get(url) ?? '') });
    const address = (file: string) => [...served.keys()].find((url) => url.endsWith(`/${file}`))!;
    return { root, listed, served, get, address };
  };

  it('passes when every file of a study and of the QC reports is served at the new address', async () => {
    const { root, listed, get } = setup();
    expect(await verifyServedRevisions(root, 'https://d.test/', listed, get)).toMatchObject([{ ok: true, detail: '3 files match' }, { ok: true, detail: '1 files match' }]);
    expect(await verifyServedRevisions(root, 'https://d.test', {}, get)).toEqual([]);
  });

  it.each(['meta.js', 'track_x.js', 'track_x.pathways.js', 'x.pdf'])('fails when %s is missing or another version', async (file) => {
    const missing = setup();
    missing.served.delete(missing.address(file));
    const results = await verifyServedRevisions(missing.root, 'https://d.test', missing.listed, missing.get);
    expect(results.filter(({ ok }) => !ok)).toMatchObject([{ detail: expect.stringContaining('HTTP 404') }]);
    const old = setup();
    old.served.set(old.address(file), 'old');
    expect((await verifyServedRevisions(old.root, 'https://d.test', old.listed, old.get)).filter(({ ok }) => !ok)).toHaveLength(1);
  });

  it('fails when the committed meta.js is not the one the table describes', async () => {
    const { listed, get } = setup();
    const root = tree({ 'public/datasets/a/meta.js': 'another commit' });
    expect((await verifyServedRevisions(root, 'https://d.test', listed, get))[0]).toMatchObject({ ok: false, detail: expect.stringContaining('committed') });
  });
});
