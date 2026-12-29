import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundleBaseFrom } from '../../src/data/bundleBase';
import { KEGG_NOTE, PUBLIC_RELEASE_MARKER } from './publicDataRelease.mjs';

/** Keep the offline pointers beside their shards. Never bind a hosted build to them. */
export function queryRoot(root: string, bundleBase: string): string {
  const local = resolve(root, 'public');
  const base = bundleBaseFrom(bundleBase);
  if (!base || ![PUBLIC_RELEASE_MARKER, KEGG_NOTE].some(key => existsSync(resolve(local, key)))) return local;
  // Origins may include a path. Keep their snapshots separate and outside the served tree.
  const origin = createHash('sha256').update(base).digest('hex').slice(0, 16);
  return resolve(root, '.tmp', 'online-query', origin);
}
