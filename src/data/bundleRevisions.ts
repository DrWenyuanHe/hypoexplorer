// Where the data host keeps a study's current files.
//
// The edge and every browser cache a data file for a year, and the edge ignores
// `?v=`, so a file rewritten under the address it already has keeps being served
// in its old version until someone purges the cache. Corrected files therefore
// get a new address instead: a directory listed in bundleRevisions.json is stored
// one level deeper, under the revision named there,
//   datasets/<id>/meta.js  ->  datasets/<id>/<revision>/meta.js
// and a directory that is not listed stays at its plain address.
//
// The revision is a hash of the directory's files (scripts/lib/bundleRevisions.mts),
// written by `pnpm run revise:bundles`. The uploader and the app read the same
// table, so a build asks only for the versions it was made with.
//
// Local files never move: public/ and same-origin builds keep the plain paths.
import listed from './bundleRevisions.json';

/** Directory key (`datasets/<id>` or `qc`) to its revision and the files stored under it. */
export type RevisedDirectories = Readonly<Record<string, { readonly revision: string; readonly files: readonly string[] }>>;
export const REVISED_DIRECTORIES: RevisedDirectories = listed;

/** Directory key to its revision. */
export type BundleRevisions = Readonly<Record<string, string>>;
export const BUNDLE_REVISIONS: BundleRevisions = Object.fromEntries(Object.entries(REVISED_DIRECTORIES).map(([directory, { revision }]) => [directory, revision]));

/** The object key that holds a file of public/, given its plain key (`datasets/<id>/<file>` or `qc/<file>`). */
export function storedKey(key: string, table: BundleRevisions = BUNDLE_REVISIONS): string {
  const match = /^(datasets\/[^/]+|qc)\/([^/]+)$/.exec(key);
  const revision = match && table[match[1]];
  return revision ? `${match[1]}/${revision}/${match[2]}` : key;
}

/** The address to request for a plain bundle URL. A same-origin URL (`/datasets/...`) is returned unchanged. */
export function storedUrl(url: string, table: BundleRevisions = BUNDLE_REVISIONS): string {
  const match = /^(https?:\/\/[^?#]*?\/)((?:datasets\/[^/?#]+|qc)\/[^/?#]+)([?#].*)?$/.exec(url);
  return match ? `${match[1]}${storedKey(match[2], table)}${match[3] ?? ''}` : url;
}
