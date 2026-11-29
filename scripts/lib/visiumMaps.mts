// The interactive HYPOMAP Visium section maps the app reads
// (src/search/visiumMaps.ts) from `${BUNDLE_BASE}/visium/<tag>/`, with the tag
// and manifest pinned in visium-maps-release.json. Where the release sits and
// which names it may hold are part of the data-origin layout
// (src/data/dataOriginLayout.ts); its format is src/search/visiumMapFormat.ts.
// This module adds the integrity checks the R2 uploader (upload_bundles_r2.mts)
// runs before publishing it. scripts/build_visium_maps.mts writes the release
// under public/visium/<tag>/.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import release from '../../visium-maps-release.json';
import { VISIUM_KEY_PREFIX, VISIUM_TAG } from '../../src/data/dataOriginLayout';
import {
  GEOMETRY_FILE, MANIFEST_FILE, SHARD_COUNT, SHARD_DIGITS, SHARD_HASHES_FILE, SHARD_PREFIX, shardFile,
} from '../../src/search/visiumMapFormat';

const SHARD = new RegExp(`^${SHARD_PREFIX}\\d{${SHARD_DIGITS}}\\.bin\\.gz$`);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface VisiumMapsManifest {
  schemaVersion: 1;
  tag: string;
  files: Array<{ path: string; bytes: number; sha256: string; rawSha256?: string }>;
  shards: { count: number; written: number };
  [key: string]: unknown;
}

/** The exact file names a release may contain. Stricter than the edge rule, which cannot test for digits. */
export function visiumMapFileAllowed(name: string): boolean {
  return name === MANIFEST_FILE || name === GEOMETRY_FILE || name === SHARD_HASHES_FILE
    || (SHARD.test(name) && Number(name.slice(SHARD_PREFIX.length, SHARD_PREFIX.length + SHARD_DIGITS)) < SHARD_COUNT);
}

/**
 * Checks a release directory: the manifest against `manifestSha256`, the fixed
 * files against the manifest, and every shard against the hash table, with no
 * extra, missing or altered file. Returns the file names, manifest first.
 */
export async function checkVisiumMapsDir(directory: string, manifestSha256: string): Promise<string[]> {
  const manifestBytes = await readFile(path.join(directory, MANIFEST_FILE));
  if (sha256(manifestBytes) !== manifestSha256) throw new Error(`${directory}/${MANIFEST_FILE} does not match the pinned manifest SHA-256`);
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as VisiumMapsManifest;
  if (manifest.schemaVersion !== 1 || manifest.tag !== VISIUM_TAG || manifest.shards?.count !== SHARD_COUNT) {
    throw new Error('Visium maps manifest names another tag, schema or shard count');
  }
  const fixed = new Map(manifest.files.map((file) => [file.path, file]));
  if (fixed.size !== 2 || !fixed.has(GEOMETRY_FILE) || !fixed.has(SHARD_HASHES_FILE)) throw new Error('Visium maps manifest must list the geometry and the shard hashes');
  for (const file of fixed.values()) {
    const bytes = await readFile(path.join(directory, file.path));
    if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) throw new Error(`${file.path} does not match the Visium maps manifest`);
    if (file.path === GEOMETRY_FILE && sha256(gunzipSync(bytes)) !== file.rawSha256) throw new Error(`${file.path} does not decode to the manifest's rawSha256`);
  }
  const hashes = await readFile(path.join(directory, SHARD_HASHES_FILE));
  if (hashes.length !== SHARD_COUNT * 32) throw new Error('shard-hashes.bin has the wrong length');
  const expected = new Map<string, string>();
  for (let shard = 0; shard < SHARD_COUNT; shard++) {
    const hash = hashes.subarray(shard * 32, shard * 32 + 32);
    if (hash.some((byte) => byte !== 0)) expected.set(shardFile(shard), hash.toString('hex'));
  }
  if (expected.size !== manifest.shards.written) throw new Error('Visium maps manifest disagrees with the shard hashes on how many shards exist');
  const present = new Set<string>();
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !visiumMapFileAllowed(entry.name)) throw new Error(`Unexpected entry in ${directory}: ${entry.name}`);
    if (!SHARD.test(entry.name)) continue;
    const hash = expected.get(entry.name);
    if (!hash) throw new Error(`${entry.name} is not in the shard hash table`);
    // The table holds each shard's decoded hash (src/search/visiumMapFormat.ts).
    if (sha256(gunzipSync(await readFile(path.join(directory, entry.name)))) !== hash) throw new Error(`${entry.name} does not match its shard hash`);
    present.add(entry.name);
  }
  const missing = [...expected.keys()].filter((name) => !present.has(name));
  if (missing.length) throw new Error(`Visium maps are missing ${missing.length} shards, e.g. ${missing[0]}`);
  return [MANIFEST_FILE, GEOMETRY_FILE, SHARD_HASHES_FILE, ...[...present].sort()];
}

/**
 * The installed Visium map files for the pinned tag, verified, as absolute
 * paths, or null when public/visium/<tag>/ is not installed. Throws on any
 * extra, missing or altered file, so the uploader never publishes a partial
 * or edited release.
 */
export async function installedVisiumMaps(publicRoot: string): Promise<string[] | null> {
  const directory = path.join(publicRoot, 'visium', VISIUM_TAG);
  try {
    await readFile(path.join(directory, MANIFEST_FILE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (!release.manifestSha256) throw new Error(`public/${VISIUM_KEY_PREFIX} is installed but visium-maps-release.json pins no manifest`);
  return (await checkVisiumMapsDir(directory, release.manifestSha256)).map((name) => path.join(directory, name));
}
