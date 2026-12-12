// The single-cell atlas releases the app reads from `${BUNDLE_BASE}/<tree>/<tag>/`:
// the mouse HypoMap release (src/search/hypomap/atlas.ts, hypomap-release.json),
// the human HYPOMAP snRNA-seq release (src/search/hypomapHuman/, hypomap-human-release.json)
// and the macaque atlas (src/search/macaqueAtlas/, macaque-atlas-release.json).
// Where each release sits, which names it may hold and which are published are
// part of the data-origin layout (src/data/dataOriginLayout.ts); this module adds
// the integrity checks the R2 uploader (upload_bundles_r2.mts) runs before
// publishing one, and decides which releases an upload may carry.
//
// Every release holds manifest.json, metadata.json.gz, search-index.json.gz and
// gene shards genes-NNNN.json.gz (scripts/fetch/fetch_hypomap.mts installs and
// verifies them under public/<tree>/<tag>/).
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ATLAS_RELEASES, type AtlasRelease, type AtlasReleaseId, HYPOMAP_FIXED_FILES, HYPOMAP_SHARD_DIGITS, HYPOMAP_SHARD_PREFIX,
  PUBLISHED_ATLAS_RELEASES,
} from '../../src/data/dataOriginLayout';

const SHARD = new RegExp(`^${HYPOMAP_SHARD_PREFIX}\\d{${HYPOMAP_SHARD_DIGITS}}\\.json\\.gz$`);

/** The exact file names a release may contain. Stricter than the edge rule, which cannot test for digits. */
export function hypomapFileAllowed(name: string): boolean {
  return (HYPOMAP_FIXED_FILES as readonly string[]).includes(name) || SHARD.test(name);
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/**
 * A release's installed files for its pinned tag, verified against the pinned
 * manifest checksum and every per-file size and checksum it lists, or null when
 * public/<tree>/<tag>/ is not installed. Throws on any extra, missing or altered
 * file, so the uploader never publishes a partial or edited release.
 */
export async function installedAtlasRelease(publicRoot: string, release: Pick<AtlasRelease, 'tree' | 'pin' | 'pinFile' | 'fetchScript'>): Promise<string[] | null> {
  const { tag, manifestSha256 } = release.pin;
  const prefix = `${release.tree}/${tag}/`;
  const directory = path.join(publicRoot, release.tree, tag);
  const manifestBytes = await readFile(path.join(directory, 'manifest.json')).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!manifestBytes) return null;
  if (!/^[a-f0-9]{64}$/.test(manifestSha256) || sha256(manifestBytes) !== manifestSha256) {
    throw new Error(`public/${prefix}manifest.json does not match ${release.pinFile}`);
  }
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as { files?: { path: string; bytes: number; sha256: string }[] };
  if (!Array.isArray(manifest.files) || !manifest.files.length) throw new Error(`public/${prefix}manifest.json lists no files`);
  const listed = new Set<string>();
  for (const file of manifest.files) {
    if (file.path === 'manifest.json' || !hypomapFileAllowed(file.path) || listed.has(file.path)) {
      throw new Error(`public/${prefix}manifest.json lists an unexpected file: ${file.path}`);
    }
    listed.add(file.path);
  }
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === 'manifest.json') continue;
    if (!entry.isFile() || !listed.has(entry.name)) throw new Error(`Unexpected entry in public/${prefix}: ${entry.name}`);
  }
  for (const file of manifest.files) {
    const bytes = await readFile(path.join(directory, file.path));
    if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) {
      throw new Error(`public/${prefix}${file.path} does not match the manifest; rerun pnpm run ${release.fetchScript}`);
    }
  }
  return ['manifest.json', ...listed].map((name) => path.join(directory, name));
}

/** The pinned mouse HypoMap release's installed files (installedAtlasRelease), or null when not installed. */
export const installedHypomapAtlas = (publicRoot: string): Promise<string[] | null> => installedAtlasRelease(publicRoot, ATLAS_RELEASES.hypomap);

/**
 * The atlas releases a full upload may carry: the mouse HypoMap release alone.
 * The human and macaque aggregates are never part of a full upload, published
 * or not; each goes up only with its own --<id>-only flag.
 */
export const FULL_UPLOAD_ATLAS_RELEASES: readonly AtlasReleaseId[] = ['hypomap'];

/**
 * Which atlas releases an upload carries:
 * - 'none' (--only, --expression-only, --query-only, --visium-only): none;
 * - 'full': FULL_UPLOAD_ATLAS_RELEASES that are published, each only when installed;
 * - an id (--<id>-only): that release alone, required, and refused unless the
 *   data host serves it (PUBLISHED_ATLAS_RELEASES), so nothing unapproved or
 *   unreachable is ever written to the bucket.
 */
export type AtlasUploadSelection = 'none' | 'full' | AtlasReleaseId;

export class AtlasUploadError extends Error {}

export interface AtlasUpload {
  release: AtlasRelease;
  /** The verified files, or null for an optional release that is not installed. */
  files: string[] | null;
}

export async function atlasUploads(
  publicRoot: string,
  selection: AtlasUploadSelection,
  published: readonly AtlasReleaseId[] = PUBLISHED_ATLAS_RELEASES,
): Promise<AtlasUpload[]> {
  if (selection === 'none') return [];
  if (selection === 'full') {
    const uploads: AtlasUpload[] = [];
    for (const id of FULL_UPLOAD_ATLAS_RELEASES.filter((id) => published.includes(id))) {
      uploads.push({ release: ATLAS_RELEASES[id], files: await installedAtlasRelease(publicRoot, ATLAS_RELEASES[id]) });
    }
    return uploads;
  }
  const release = ATLAS_RELEASES[selection];
  if (!published.includes(selection)) {
    throw new AtlasUploadError(`--${selection}-only: the ${release.name} (${release.pinFile}, ${release.tag}) is not in`
      + ' PUBLISHED_ATLAS_RELEASES (src/data/dataOriginLayout.ts), so the data host would refuse it. It is added there,'
      + ' and the edge rules applied, only in its approved go-live commit (docs/agent-context/delivery.md).');
  }
  const files = await installedAtlasRelease(publicRoot, release);
  if (!files) throw new AtlasUploadError(`--${selection}-only needs public/${release.keyPrefix}. Run pnpm run ${release.fetchScript} <archive> first.`);
  return [{ release, files }];
}
