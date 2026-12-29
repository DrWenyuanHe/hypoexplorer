// The write side of src/data/bundleRevisions.ts: what a directory's revision is,
// whether the table matches the local files, and whether the data host serves them.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type BundleRevisions, type RevisedDirectories, storedKey } from '../../src/data/bundleRevisions';
import { uploadDecision } from '../../src/data/dataOriginLayout';
import { listDatasets } from '../../src/data/datasets';
import type { Dataset, DatasetMeta } from '../../src/types';
import { datasetBundlePaths, readJsonp } from './bundleReader.mjs';
import { sha256 } from './releaseBuild.mjs';

export const REVISIONS_FILE = 'src/data/bundleRevisions.json';

/** The plain keys of the files the uploader publishes from one directory (`datasets/<id>` or `qc`). */
function publishedKeys(publicRoot: string, directory: string): string[] {
  const absolute = path.join(publicRoot, directory);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => `${directory}/${entry.name}`).filter((key) => uploadDecision(key, null) === 'selected').sort();
}

/** 16 hex characters over the plain key and SHA-256 of every file. */
function revisionOf(files: ReadonlyArray<readonly [key: string, digest: string]>): string {
  return sha256(files.map(([key, digest]) => `${key}\0${digest}\n`).join('')).slice(0, 16);
}

/** What the table records for a directory's local files, or null when there is none to publish. */
export function describeDirectory(publicRoot: string, directory: string): { revision: string; files: string[] } | null {
  const keys = publishedKeys(publicRoot, directory);
  if (!keys.length) return null;
  return {
    revision: revisionOf(keys.map((key) => [key, sha256(readFileSync(path.join(publicRoot, key)))])),
    files: keys.map((key) => key.slice(directory.length + 1)),
  };
}

/**
 * The files of a directory that the app asks for and public/ lacks. A revision has
 * to hold all of them, because the app never falls back to the plain address.
 */
export function missingFiles(publicRoot: string, directory: string): string[] {
  const locate = (dataset: Dataset) => datasetBundlePaths(dataset, { publicRoot });
  const readMeta = (dataset: Dataset) => readJsonp<DatasetMeta>(locate(dataset).meta.file, dataset.metaGlobalKey);
  let files: string[];
  if (directory === 'qc') {
    files = listDatasets().flatMap((dataset) => Object.values(readMeta(dataset).qaReportFilenames ?? {})).map((name) => path.join(publicRoot, 'qc', name));
  } else {
    const dataset = listDatasets().find(({ id }) => `datasets/${id}` === directory);
    if (!dataset) throw new Error(`${directory} is not a registered study.`);
    const paths = locate(dataset);
    const tracks = existsSync(paths.meta.file) ? readMeta(dataset).populations : [];
    files = [paths.meta, paths.qc, paths.pathwayIndex, ...tracks.flatMap((id) => [paths.track(id), paths.pathways(id)]),
      ...(dataset.timeSeries?.tracks ?? []).map(paths.timeSeries)].map(({ file }) => file);
  }
  return [...new Set(files)].filter((file) => !existsSync(file)).map((file) => path.relative(publicRoot, file).split(path.sep).join('/'));
}

/** Listed directories, among those an upload carries, whose local files are not the version the table names. */
export function staleRevisions(publicRoot: string, table: BundleRevisions, directories: ReadonlySet<string>): string[] {
  return Object.keys(table).filter((directory) => directories.has(directory) && describeDirectory(publicRoot, directory)?.revision !== table[directory]);
}

/** The directory a plain or stored key belongs to, as `revise:bundles` takes it; null outside the revised trees. */
export function revisedDirectory(key: string): string | null {
  return /^(datasets\/[^/]+|qc)\//.exec(key)?.[1] ?? null;
}

export interface ServedRevision { ok: boolean; name: string; detail: string }

/**
 * Whether the data host serves every file of every listed directory: the revision
 * is recomputed from the served bytes, and a study's meta.js must be the committed
 * one. Needs no other local bundle, so a deploy checkout can run it.
 */
export async function verifyServedRevisions(root: string, dataOrigin: string, listed: RevisedDirectories,
  fetchBytes: (url: string) => Promise<{ status: number; body: Buffer }>): Promise<ServedRevision[]> {
  const origin = dataOrigin.replace(/\/+$/, '');
  return Promise.all(Object.entries(listed).map(async ([directory, { revision, files }]) => {
    const name = `${directory} is served at its revision ${revision}`;
    try {
      const served: Array<readonly [string, string]> = [];
      for (const file of files) {
        const key = `${directory}/${file}`;
        const url = `${origin}/${storedKey(key, { [directory]: revision })}`;
        const { status, body } = await fetchBytes(url);
        if (status !== 200) throw new Error(`${url}: HTTP ${status}`);
        if (file === 'meta.js' && !body.equals(readFileSync(path.join(root, 'public', key)))) throw new Error(`${url} is not the committed public/${key}`);
        served.push([key, sha256(body)]);
      }
      if (revisionOf(served) !== revision) throw new Error(`the ${files.length} files served there are another version`);
      return { ok: true, name, detail: `${files.length} files match` };
    } catch (error) {
      return { ok: false, name, detail: error instanceof Error ? error.message : String(error) };
    }
  }));
}
