import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const pin = vi.hoisted(() => ({ tag: 'hypomap-atlas-test', archive: 'hypomap-atlas.tar.gz', archiveSha256: '', manifestSha256: '' }));
const humanPin = vi.hoisted(() => ({ tag: 'hypomap-human-test', archive: 'hypomap-human-atlas.tar.gz', archiveSha256: '', manifestSha256: '' }));
const macaquePin = vi.hoisted(() => ({ tag: 'macaque-atlas-test', archive: 'macaque-atlas.tar.gz', archiveSha256: '', manifestSha256: '' }));
vi.mock('../../hypomap-release.json', () => ({ default: pin }));
vi.mock('../../hypomap-human-release.json', () => ({ default: humanPin }));
vi.mock('../../macaque-atlas-release.json', () => ({ default: macaquePin }));

const { AtlasUploadError, atlasUploads, installedAtlasRelease, installedHypomapAtlas } = await import('../../scripts/lib/hypomapAtlas.mjs');
const { ATLAS_RELEASES, HYPOMAP_KEY_PREFIX } = await import('../data/dataOriginLayout');

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

type Pin = typeof pin;

/** Install a small release for `target` under `root` (a new public/ root when omitted); returns the root and the atlas directory. */
async function install(files: Record<string, string>, target: { tree: string; pin: Pin } = { tree: 'hypomap', pin }, at?: string) {
  const root = at ?? await mkdtemp(path.join(os.tmpdir(), 'hypomap-atlas-test-'));
  if (!at) roots.push(root);
  const directory = path.join(root, target.tree, target.pin.tag);
  await mkdir(directory, { recursive: true });
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(directory, name), content);
  const manifest = JSON.stringify({
    schema_version: 2, shard_size: 2,
    files: Object.entries(files).map(([name, content]) => ({ path: name, bytes: Buffer.byteLength(content), sha256: sha(content) })),
  });
  await writeFile(path.join(directory, 'manifest.json'), manifest);
  target.pin.manifestSha256 = sha(manifest);
  return { root, directory };
}

/** One public/ root with all three releases installed and verified against their mocked pins. */
async function installAll() {
  const { root } = await install(release);
  await install(release, { tree: 'hypomap', pin: humanPin }, root);
  await install(release, { tree: 'macaque-atlas', pin: macaquePin }, root);
  return root;
}

const keys = (root: string, files: string[] | null) => (files ?? []).map((file) => path.relative(root, file).split(path.sep).join('/')).sort();

const release = { 'metadata.json.gz': 'm', 'search-index.json.gz': 's', 'genes-0000.json.gz': 'g0', 'genes-0001.json.gz': 'g1' };

describe('installedHypomapAtlas', () => {
  it('uses the pinned tag as the key prefix', () => {
    expect(HYPOMAP_KEY_PREFIX).toBe('hypomap/hypomap-atlas-test/');
  });

  it('returns null when the pinned tag is not installed', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'hypomap-atlas-test-'));
    roots.push(root);
    await mkdir(path.join(root, 'hypomap', 'hypomap-atlas-other'), { recursive: true });
    expect(await installedHypomapAtlas(root)).toBeNull();
  });

  it('lists the manifest and every file it names after verifying them', async () => {
    const { root, directory } = await install(release);
    const files = await installedHypomapAtlas(root);
    expect(files?.map((file) => path.relative(directory, file)).sort()).toEqual(['manifest.json', ...Object.keys(release)].sort());
  });

  it('refuses a manifest other than the pinned one', async () => {
    const { root } = await install(release);
    pin.manifestSha256 = '0'.repeat(64);
    await expect(installedHypomapAtlas(root)).rejects.toThrow(/does not match hypomap-release.json/);
  });

  it('refuses altered, extra or misnamed files', async () => {
    const altered = await install(release);
    await writeFile(path.join(altered.directory, 'genes-0001.json.gz'), 'changed');
    await expect(installedHypomapAtlas(altered.root)).rejects.toThrow(/genes-0001\.json\.gz does not match the manifest/);

    const extra = await install(release);
    await writeFile(path.join(extra.directory, 'notes.txt'), 'x');
    await expect(installedHypomapAtlas(extra.root)).rejects.toThrow(/Unexpected entry .*notes\.txt/);

    const misnamed = await install({ ...release, 'genes-abcd.json.gz': 'x' });
    await expect(installedHypomapAtlas(misnamed.root)).rejects.toThrow(/unexpected file: genes-abcd\.json\.gz/);
  });
});

describe('installedAtlasRelease', () => {
  it('verifies the human and macaque releases in their own trees against their own pins', async () => {
    const root = await installAll();
    expect(keys(root, await installedAtlasRelease(root, ATLAS_RELEASES['hypomap-human']))[0]).toBe('hypomap/hypomap-human-test/genes-0000.json.gz');
    expect(keys(root, await installedAtlasRelease(root, ATLAS_RELEASES['macaque-atlas']))).toHaveLength(5);
    macaquePin.manifestSha256 = '';
    await expect(installedAtlasRelease(root, ATLAS_RELEASES['macaque-atlas'])).rejects.toThrow(/macaque-atlas\/macaque-atlas-test\/manifest\.json does not match macaque-atlas-release\.json/);
  });
});

describe('atlasUploads', () => {
  it('carries only the mouse release in a full upload, with the human and macaque releases installed', async () => {
    const root = await installAll();
    const uploads = await atlasUploads(root, 'full');
    expect(uploads.map((upload) => upload.release.id)).toEqual(['hypomap']);
    expect(keys(root, uploads[0].files).every((key) => key.startsWith('hypomap/hypomap-atlas-test/'))).toBe(true);
    // Even once published, a full upload never carries them.
    const published = await atlasUploads(root, 'full', ['hypomap', 'hypomap-human', 'macaque-atlas']);
    expect(published.map((upload) => upload.release.id)).toEqual(['hypomap']);
  });

  it('reports an optional mouse release that is not installed, and carries nothing for the other modes', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'hypomap-atlas-test-'));
    roots.push(root);
    expect(await atlasUploads(root, 'full')).toEqual([{ release: ATLAS_RELEASES.hypomap, files: null }]);
    expect(await atlasUploads(await installAll(), 'none')).toEqual([]);
  });

  it('refuses --macaque-atlas-only while the release is unpublished, as it would any other', async () => {
    const root = await installAll();
    await expect(atlasUploads(root, 'macaque-atlas')).rejects.toThrow(AtlasUploadError);
    await expect(atlasUploads(root, 'macaque-atlas')).rejects.toThrow(/not in PUBLISHED_ATLAS_RELEASES/);
    await expect(atlasUploads(root, 'hypomap-human', ['hypomap'])).rejects.toThrow(/not in PUBLISHED_ATLAS_RELEASES/);
  });

  it('publishes one release alone with its --<id>-only flag once it is published', async () => {
    const root = await installAll();
    const human = await atlasUploads(root, 'hypomap-human');
    expect(human.map((upload) => upload.release.id)).toEqual(['hypomap-human']);
    expect(keys(root, human[0].files)).toEqual([
      'hypomap/hypomap-human-test/genes-0000.json.gz', 'hypomap/hypomap-human-test/genes-0001.json.gz', 'hypomap/hypomap-human-test/manifest.json',
      'hypomap/hypomap-human-test/metadata.json.gz', 'hypomap/hypomap-human-test/search-index.json.gz',
    ]);
    const macaque = await atlasUploads(root, 'macaque-atlas', ['hypomap', 'macaque-atlas']);
    expect(keys(root, macaque[0].files).every((key) => key.startsWith('macaque-atlas/macaque-atlas-test/'))).toBe(true);
    expect((await atlasUploads(root, 'hypomap')).map((upload) => upload.release.id)).toEqual(['hypomap']);
  });

  it('requires the release named by its --<id>-only flag to be installed', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'hypomap-atlas-test-'));
    roots.push(root);
    await expect(atlasUploads(root, 'hypomap')).rejects.toThrow(/--hypomap-only needs public\/hypomap\/hypomap-atlas-test\/\. Run pnpm run fetch:hypomap/);
    await expect(atlasUploads(root, 'macaque-atlas', ['macaque-atlas'])).rejects.toThrow(/Run pnpm run fetch:macaque-atlas/);
  });
});
