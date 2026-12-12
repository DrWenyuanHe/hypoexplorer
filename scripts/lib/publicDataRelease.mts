// Recognize dataset bundles restored from the public data release.
//
// The hypoexplorer-data release that `pnpm run fetch:data` (and `data:offline`)
// restores is reduced: every KEGG collection is an empty list, KEGG names are
// gone from the pathway indexes, and the fields listed in withheldBundleFields.mts
// (the macaque per-animal CPM, the CircaDB per-sample values of two studies) are
// emptied (docs/DEVELOPMENT.md). Those bundles run the app offline, but
// uploading them to R2 would replace the full production bundles with them.
//
// Independent signs, so one surviving is enough:
// - the marker fetch:data writes beside the bundles (a dotfile, never uploaded);
// - the KEGG_NOT_INCLUDED.md note the release adds to public/datasets/;
// - a bundle a withheld-field rule covers whose field is present and empty, or
//   (outside the rule's `optional` files) absent;
// - a pathway bundle with no KEGG results: no KEGG collection, or every one
//   empty. Every pathway bundle of the full corpus holds a non-empty KEGG
//   collection, so each published one is checked on its own;
// - a pathway index that names no KEGG pathway (every full index does);
// - a QC bundle of a dataset in KEGG_QC that mentions no KEGG result: the
//   release strips the macaque QC summary's KEGG rows and counts, and no other
//   full QC bundle mentions KEGG.
// The two path-based signs apply to every upload, whatever its scope. The
// content signs cover the files the upload publishes: every dataset, or the
// one `--only` names. A full dataset that ever lacks KEGG results by design
// is a reviewed false positive for --allow-reduced-bundles.

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { uploadDecision } from '../../src/data/dataOriginLayout';
import { getDataset } from '../../src/data/datasets';
import { datasetBundlePaths, readOptionalJsonp } from './bundleReader.mjs';
import { WITHHELD_BUNDLE_FIELDS, type WithheldBundleField } from './withheldBundleFields.mjs';

/** Written by fetch:data, relative to public/. Dotfiles are never uploaded. */
export const PUBLIC_RELEASE_MARKER = 'datasets/.public-data-release.json';
/** Added by the release, relative to public/. */
export const KEGG_NOTE = 'datasets/KEGG_NOT_INCLUDED.md';
const PATHWAY_INDEX = 'pathways_index.js';
/** Datasets whose full qc_global.js carries KEGG results, which the release strips. */
const KEGG_QC = new Set(['macaque_snrna']);

export interface ReducedBundleScope {
  /** Only this dataset's bundles are being published (`upload:bundles --only`). */
  only?: string | null;
}

type BundleKind = 'track' | 'timeSeries' | 'pathways';

/** One file glob of a withheld-field rule, resolved to the dataset directory it covers. */
interface ResolvedRule {
  rule: WithheldBundleField;
  datasetId: string;
  /** Which bundle locator names the files. */
  kind: BundleKind;
  pattern: RegExp;
  /** Names this glob matches that another glob of the rule covers instead. */
  exclude: RegExp[];
  /** From `optional`: the files may lack the field (when present it is still emptied). */
  optional: boolean;
  /** File name = prefix + track id + suffix. */
  prefix: string;
  suffix: string;
}

const RULE_GLOB = /^public\/datasets\/([^/*{}]+)\/([^/{}]+)$/;
// The file-name globs the guard can locate, longest suffix first.
const KINDS: Record<string, { kind: BundleKind; prefix: string; suffix: string }> = {
  'track_*.pathways.js': { kind: 'pathways', prefix: 'track_', suffix: '.pathways.js' },
  'track_*.js': { kind: 'track', prefix: 'track_', suffix: '.js' },
  'timeseries_*.js': { kind: 'timeSeries', prefix: 'timeseries_', suffix: '.js' },
};
const nameRegExp = (glob: string) => new RegExp(`^${glob.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);

/** Expand `{a,b}` groups (not nested), as the analysis manifest writes them. */
export function expandBraces(glob: string): string[] {
  const match = /\{([^{}]*)\}/.exec(glob);
  if (!match) {
    if (/[{}]/.test(glob)) throw new Error(`withheld-field glob ${glob}: unbalanced braces`);
    return [glob];
  }
  const head = glob.slice(0, match.index);
  const tail = glob.slice(match.index + match[0].length);
  return match[1].split(',').flatMap((choice) => expandBraces(`${head}${choice}${tail}`));
}

function splitGlob(glob: string): { datasetId: string; name: string } {
  const match = RULE_GLOB.exec(glob);
  if (!match) throw new Error(`withheld-field glob ${glob}: expected public/datasets/<id>/<file name>`);
  return { datasetId: match[1], name: match[2] };
}

/** Every withheld-field rule, resolved per dataset; throws for one the guard cannot check. */
export function resolveWithheldRules(rules: readonly WithheldBundleField[] = WITHHELD_BUNDLE_FIELDS): ResolvedRule[] {
  const resolved: ResolvedRule[] = [];
  for (const rule of rules) {
    const globs = [
      ...rule.files.flatMap(expandBraces).map((glob) => ({ glob, optional: false })),
      ...(rule.optional ?? []).flatMap(expandBraces).map((glob) => ({ glob, optional: true })),
    ].map(({ glob, optional }) => {
      const { datasetId, name } = splitGlob(glob);
      const kind = KINDS[name];
      if (!kind) throw new Error(`withheld-field glob ${glob}: the upload guard checks only ${Object.keys(KINDS).join(', ')}`);
      return { datasetId, name, optional, ...kind };
    });
    for (const own of globs) {
      if (own.optional && !globs.some((other) => !other.optional && other.datasetId === own.datasetId)) {
        throw new Error(`withheld-field optional glob public/datasets/${own.datasetId}/${own.name}: no files glob of its rule names datasets/${own.datasetId}`);
      }
      // A file the more specific optional glob matches is that glob's alone.
      const exclude = own.optional ? [] : globs.filter((other) => other.optional && other.datasetId === own.datasetId).map((other) => nameRegExp(other.name));
      resolved.push({ rule, datasetId: own.datasetId, kind: own.kind, pattern: nameRegExp(own.name), exclude, optional: own.optional, prefix: own.prefix, suffix: own.suffix });
    }
  }
  return resolved;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** How many KEGG collections a pathway bundle's text holds, and how many are empty. */
export function keggCollections(text: string): { total: number; empty: number } {
  let total = 0;
  let empty = 0;
  for (const match of text.matchAll(/"KEGG"\s*:\s*\[\s*(\])?/g)) {
    total++;
    if (match[1]) empty++;
  }
  return { total, empty };
}

/** Whether a pathway index's text names at least one KEGG pathway. */
export const indexNamesKegg = (text: string): boolean => /"KEGG_/.test(text);

/**
 * Reasons to believe `publicRoot` (the checkout's public/) holds bundles from the
 * public data release. An empty list means none was found.
 */
export async function reducedBundleFindings(publicRoot: string, scope: ReducedBundleScope = {}): Promise<string[]> {
  if (scope.only != null && (!/^[A-Za-z0-9_.-]+$/.test(scope.only) || /^\.+$/.test(scope.only))) {
    throw new Error(`--only ${JSON.stringify(scope.only)}: expected a dataset id (one directory under public/datasets/)`);
  }
  const findings: string[] = [];
  const markerPath = path.join(publicRoot, PUBLIC_RELEASE_MARKER);
  if (existsSync(markerPath)) {
    let tag = '';
    try { tag = JSON.parse(await readFile(markerPath, 'utf8')).tag ?? ''; } catch { /* still a marker */ }
    findings.push(`public/${PUBLIC_RELEASE_MARKER} records a restore of the public data release${tag ? ` ${tag}` : ''} (pnpm run fetch:data)`);
  }
  if (existsSync(path.join(publicRoot, KEGG_NOTE))) {
    findings.push(`public/${KEGG_NOTE} is present; the public data release adds it beside its reduced bundles`);
  }

  const datasetsRoot = path.join(publicRoot, 'datasets');
  if (!existsSync(datasetsRoot)) return findings;

  for (const resolved of resolveWithheldRules()) {
    if (scope.only && scope.only !== resolved.datasetId) continue;
    findings.push(...(await withheldFieldFindings(publicRoot, resolved)));
  }

  const noKegg: string[] = [];
  const strippedIndexes: string[] = [];
  const strippedQc: string[] = [];
  for (const entry of (await readdir(datasetsRoot, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || (scope.only && entry.name !== scope.only)) continue;
    for (const key of await publishedKeys(publicRoot, `datasets/${entry.name}`)) {
      const name = key.slice(key.lastIndexOf('/') + 1);
      if (name.endsWith('.pathways.js')) {
        const counts = keggCollections(await readFile(path.join(publicRoot, key), 'utf8'));
        if (counts.empty === counts.total) noKegg.push(key);
      } else if (name === PATHWAY_INDEX && !indexNamesKegg(await readFile(path.join(publicRoot, key), 'utf8'))) {
        strippedIndexes.push(key);
      } else if (KEGG_QC.has(entry.name) && key === `datasets/${entry.name}/qc_global.js` && !/KEGG/i.test(await readFile(path.join(publicRoot, key), 'utf8'))) {
        strippedQc.push(key);
      }
    }
  }
  if (noKegg.length) {
    findings.push(`${counted(noKegg, 'pathway bundle')} ${noKegg.length === 1 ? 'holds' : 'hold'} no KEGG results (no KEGG collection, or every one empty), as in the public release: ${named(noKegg)}`);
  }
  if (strippedIndexes.length) {
    findings.push(`${counted(strippedIndexes, 'pathway index', 'pathway indexes')} ${strippedIndexes.length === 1 ? 'names' : 'name'} no KEGG pathway, as in the public release: ${named(strippedIndexes)}`);
  }
  if (strippedQc.length) {
    findings.push(`${counted(strippedQc, 'QC bundle')} ${strippedQc.length === 1 ? 'mentions' : 'mention'} no KEGG result where the full one carries them, as in the public release: ${named(strippedQc)}`);
  }
  return findings;
}

const counted = (keys: string[], one: string, many = `${one}s`) => `${keys.length} published ${keys.length === 1 ? one : many}`;
const named = (keys: string[]) => (keys.length > 5 ? `${keys.slice(0, 5).join(', ')} and ${keys.length - 5} more` : keys.join(', '));

/** The keys under `prefix` (relative to public/) that the uploader would publish, sorted. */
async function publishedKeys(publicRoot: string, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  const walk = async (relative: string): Promise<void> => {
    for (const entry of await readdir(path.join(publicRoot, relative), { withFileTypes: true })) {
      const key = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(key);
      else if (entry.isFile() && uploadDecision(key, null) === 'selected') keys.push(key);
    }
  };
  await walk(prefix);
  return keys.sort();
}

/**
 * Every bundle `resolved` covers that the upload would publish: the tracks
 * meta.js declares AND every matching file in the folder, since the uploader
 * walks the whole directory (a missing meta.js or an undeclared file must not
 * slip past the check). Each is named and parsed by the bundle reader; a
 * malformed or misplaced bundle throws (BundleReadError) rather than passing as
 * "not reduced": the upload stops on it in every mode.
 */
async function withheldFieldFindings(publicRoot: string, resolved: ResolvedRule): Promise<string[]> {
  const { rule, datasetId, kind, pattern, exclude, optional, prefix, suffix } = resolved;
  const dataset = getDataset(datasetId);
  if (!dataset) throw new Error(`${datasetId} is not in the dataset registry`);
  const paths = datasetBundlePaths(dataset, { publicRoot });
  const locate = (trackId: string) => (kind === 'track' ? paths.track(trackId) : kind === 'timeSeries' ? paths.timeSeries(trackId) : paths.pathways(trackId));
  const meta = readOptionalJsonp<{ populations?: string[] }>(paths.meta.file, paths.meta.global);
  const trackIds = new Set(meta?.populations ?? []);
  const keyOf = (file: string) => path.relative(publicRoot, file).split(path.sep).join('/');
  const published = (file: string) => uploadDecision(keyOf(file), null) === 'selected';
  if (existsSync(paths.dir)) {
    const dirKey = keyOf(paths.dir);
    const names = (await publishedKeys(publicRoot, dirKey)).map((key) => key.slice(dirKey.length + 1)).filter((name) => !name.includes('/'));
    for (const name of names) {
      if (!pattern.test(name) || exclude.some((skip) => skip.test(name))) continue;
      const trackId = name.slice(prefix.length, name.length - suffix.length);
      if (path.resolve(locate(trackId).file) !== path.resolve(paths.dir, name)) {
        throw new Error(`datasets/${datasetId}/${name}: not a bundle its locator names; cannot check it`);
      }
      trackIds.add(trackId);
    }
  }
  let present = 0;
  let withheld = 0;
  let missing = 0;
  for (const trackId of trackIds) {
    const bundle = locate(trackId);
    // A declared bundle the uploader would not publish cannot replace anything.
    if (!published(bundle.file)) continue;
    const payload = readOptionalJsonp<Record<string, unknown>>(bundle.file, bundle.global);
    if (!payload) continue;
    present++;
    const has = !!payload && typeof payload === 'object' && !Array.isArray(payload) && rule.field in payload;
    if (has && sameJson(payload[rule.field], rule.empty)) withheld++;
    else if (!has && !optional) missing++;
  }
  const files = `datasets/${datasetId} ${kind === 'track' ? 'track' : kind === 'timeSeries' ? 'time-series' : 'pathway'} bundles`;
  const findings: string[] = [];
  if (withheld) findings.push(`${withheld} of ${present} ${files} have an empty \`${rule.field}\` (${rule.label}), as the public release withholds it`);
  if (missing) findings.push(`${missing} of ${present} ${files} lack \`${rule.field}\` (${rule.label}), which every full one carries`);
  return findings;
}
